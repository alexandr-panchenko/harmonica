import abcjs from "abcjs";
import { adaptAbc, bindAbcRender, extendStaffLines } from "../notation/abc/AbcAdapter";
import {
  CANONICAL_PPQ,
  type EditableArrangement,
  type EditableEvent,
} from "../score-editor/editorTypes";
import { serializeArrangementToAbcWithMap } from "../score-editor/serialization";

export interface EngravedNoteBox {
  readonly eventId: string;
  readonly kind: "note" | "rest";
  readonly midi: number | undefined;
  readonly startTick: number;
  readonly durationTick: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly noteheadY: number;
  readonly staffTop: number;
  readonly staffBottom: number;
}

export interface EngravedScoreSurface {
  readonly abc: string;
  readonly width: number;
  readonly height: number;
  readonly image: HTMLImageElement;
  readonly noteBoxes: readonly EngravedNoteBox[];
  readonly primaryBoxByEventId: ReadonlyMap<string, EngravedNoteBox>;
}

/**
 * Finds the canonical event sounding at `playheadBeat` for synchronized playhead + instrument visualization.
 */
export function findActiveEventAtBeat(
  arrangement: EditableArrangement,
  playheadBeat: number | undefined,
): EditableEvent | undefined {
  if (playheadBeat === undefined || arrangement.events.length === 0) return undefined;
  const tick = playheadBeat * CANONICAL_PPQ;
  return (
    arrangement.events.find(
      (ev) => tick >= ev.startTick && tick < ev.startTick + Math.max(1, ev.durationTick),
    ) ?? arrangement.events.at(-1)
  );
}

/**
 * Engraves a canonical `EditableArrangement` using real `abcjs` in a detached offscreen DOM container,
 * measures exact notehead/event bounding boxes mapped by stable `EditableEvent.id`, and produces
 * a crisp vector `HTMLImageElement` ready for `CanvasIR` (`rec.drawImage`).
 */
export function engraveArrangementToCanvasImage(
  arrangement: EditableArrangement,
  options: {
    readonly width: number;
    readonly dark: boolean;
  },
): Promise<EngravedScoreSurface> {
  const serialized = serializeArrangementToAbcWithMap(arrangement);
  const documentModel = adaptAbc(serialized.abc);
  const cleanAbc = serialized.abc.replace(/^[TC]:.*$/gm, (line) => " ".repeat(line.length));

  const host = document.createElement("div");
  host.style.position = "fixed";
  host.style.left = "-99999px";
  host.style.top = "0";
  host.style.width = `${Math.max(420, Math.round(options.width))}px`;
  host.style.visibility = "hidden";
  host.style.pointerEvents = "none";
  document.body.appendChild(host);

  const renderBox = document.createElement("div");
  renderBox.style.position = "relative";
  host.appendChild(renderBox);

  const inkColor = options.dark ? "#f4f2ec" : "#1f2421";
  const scale = 1.08;
  const staffWidth = Math.max(360, Math.round(options.width / scale) - 24);

  try {
    const visual = abcjs.renderAbc(renderBox, cleanAbc, {
      add_classes: true,
      staffwidth: staffWidth,
      scale,
      wrap: {
        minSpacing: 1.8,
        maxSpacing: 2.8,
        preferredMeasuresPerLine: options.width < 600 ? 2 : 4,
      },
      paddingleft: 14,
      paddingright: 14,
      paddingtop: 18,
      paddingbottom: 22,
    });

    extendStaffLines(renderBox);
    const anchors = bindAbcRender(renderBox, renderBox, documentModel.writtenEvents, visual[0]);
    const svg = renderBox.querySelector("svg");
    if (!svg) {
      throw new Error("abcjs did not emit an SVG element.");
    }

    const svgRect = svg.getBoundingClientRect();
    const hostRect = renderBox.getBoundingClientRect();
    const offsetX = svgRect.left - hostRect.left;
    const offsetY = svgRect.top - hostRect.top;

    const width = Math.max(
      320,
      Math.ceil(svgRect.width || Number(svg.getAttribute("width")) || options.width),
    );
    const height = Math.max(
      120,
      Math.ceil(svgRect.height || Number(svg.getAttribute("height")) || 180),
    );

    const eventById = new Map(arrangement.events.map((ev) => [ev.id, ev]));
    const noteBoxes: EngravedNoteBox[] = [];
    const primaryBoxByEventId = new Map<string, EngravedNoteBox>();

    for (const anchor of anchors) {
      const wIdx = documentModel.writtenEvents.findIndex((w) => w.id === anchor.eventId);
      const canonicalEventId =
        serialized.writtenTokenEventIds[wIdx] ??
        arrangement.events[Math.min(Math.max(0, wIdx), arrangement.events.length - 1)]?.id ??
        anchor.eventId;
      const ev = eventById.get(canonicalEventId);
      if (!ev) continue;

      const relTop = Math.max(0, anchor.eventBounds.top - offsetY);
      const relHeight = Math.max(20, anchor.eventBounds.height);
      const box: EngravedNoteBox = {
        eventId: ev.id,
        kind: ev.kind,
        midi: ev.midi,
        startTick: ev.startTick,
        durationTick: ev.durationTick,
        x: Math.max(0, anchor.eventBounds.left - offsetX),
        y: relTop,
        width: Math.max(14, anchor.eventBounds.width),
        height: relHeight,
        noteheadY: Math.max(
          0,
          (anchor.notehead?.centerY ?? anchor.eventBounds.top + anchor.eventBounds.height / 2) -
            offsetY,
        ),
        staffTop: Math.max(0, relTop - 6),
        staffBottom: relTop + relHeight + 6,
      };
      noteBoxes.push(box);
      if (!primaryBoxByEventId.has(ev.id)) {
        primaryBoxByEventId.set(ev.id, box);
      }
    }

    // Clone and normalize SVG for standalone crisp rasterization via Image()
    const cloned = svg.cloneNode(true) as SVGSVGElement;
    cloned.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    cloned.setAttribute("width", String(width));
    cloned.setAttribute("height", String(height));
    if (!cloned.getAttribute("viewBox")) {
      cloned.setAttribute("viewBox", `0 0 ${width} ${height}`);
    }

    const styleEl = document.createElementNS("http://www.w3.org/2000/svg", "style");
    styleEl.textContent = `
      svg { color: ${inkColor}; fill: ${inkColor}; stroke: ${inkColor}; }
      path, line, rect, polygon, circle, ellipse, text { fill: currentColor; }
      path[fill="none"], line, .abcjs-staff, .abcjs-bar, .abcjs-ledger { stroke: currentColor; }
    `;
    cloned.insertBefore(styleEl, cloned.firstChild);

    const svgXml = new XMLSerializer().serializeToString(cloned);
    const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgXml)}`;

    return new Promise<EngravedScoreSurface>((resolve, reject) => {
      const img = new Image();
      img.decoding = "sync";
      img.onload = () => {
        resolve({
          abc: serialized.abc,
          width,
          height,
          image: img,
          noteBoxes,
          primaryBoxByEventId,
        });
      };
      img.onerror = () => {
        reject(new Error("Failed to rasterize abcjs SVG onto canvas image."));
      };
      img.src = dataUrl;
    });
  } finally {
    host.remove();
  }
}

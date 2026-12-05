import abcjs from "abcjs";
import { RecordingContext, RecordingPath2D, Scene } from "canvas-ir";
import { adaptAbc, bindAbcRender, extendStaffLines } from "../notation/abc/AbcAdapter";
import { teachingNoteName, type NamingSystem } from "../music/naming";
import { noteName } from "../music/pitch";
import {
  CANONICAL_PPQ,
  type EditableArrangement,
  type EditableEvent,
} from "../score-editor/editorTypes";
import { serializeArrangementToAbcWithMap } from "../score-editor/serialization";

export interface SvgTransformOp {
  readonly kind: "translate" | "scale" | "rotate" | "matrix";
  readonly values: readonly number[];
}

export interface VectorPaint {
  readonly fill: string;
  readonly stroke: string;
  readonly strokeWidth: number;
  readonly opacity: number;
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly fontWeight: string;
  readonly fontStyle: string;
  readonly textAnchor: "start" | "middle" | "end";
}

export type VectorGraphicNode =
  | {
      readonly kind: "path";
      readonly path: RecordingPath2D;
      readonly paint: VectorPaint;
      readonly transforms: readonly SvgTransformOp[];
    }
  | {
      readonly kind: "line";
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly paint: VectorPaint;
      readonly transforms: readonly SvgTransformOp[];
    }
  | {
      readonly kind: "rect";
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
      readonly rx: number;
      readonly ry: number;
      readonly paint: VectorPaint;
      readonly transforms: readonly SvgTransformOp[];
    }
  | {
      readonly kind: "ellipse";
      readonly cx: number;
      readonly cy: number;
      readonly rx: number;
      readonly ry: number;
      readonly paint: VectorPaint;
      readonly transforms: readonly SvgTransformOp[];
    }
  | {
      readonly kind: "text";
      readonly text: string;
      readonly x: number;
      readonly y: number;
      readonly paint: VectorPaint;
      readonly transforms: readonly SvgTransformOp[];
    };

export interface EngravedEventVectorGroup {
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
  readonly nodes: readonly VectorGraphicNode[];
}

export interface EngravedVectorScore {
  readonly abc: string;
  readonly width: number;
  readonly height: number;
  readonly viewBox: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly chromeNodes: readonly VectorGraphicNode[];
  readonly eventGroups: readonly EngravedEventVectorGroup[];
  readonly primaryGroupByEventId: ReadonlyMap<string, EngravedEventVectorGroup>;
}

const DEFAULT_PAINT: VectorPaint = {
  fill: "currentColor",
  stroke: "none",
  strokeWidth: 1,
  opacity: 1,
  fontFamily: "Georgia, serif",
  fontSize: 14,
  fontWeight: "400",
  fontStyle: "normal",
  textAnchor: "start",
};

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
 * Parses an SVG `transform` attribute string into ordered transform ops.
 */
export function parseSvgTransformList(raw: string | null): SvgTransformOp[] {
  if (!raw) return [];
  const ops: SvgTransformOp[] = [];
  const regex = /(translate|scale|rotate|matrix)\s*\(([^)]+)\)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const kind = match[1]!.toLowerCase() as SvgTransformOp["kind"];
    const values = match[2]!
      .trim()
      .split(/[\s,]+/)
      .map((n) => Number.parseFloat(n))
      .filter((n) => Number.isFinite(n));
    if (values.length > 0) {
      ops.push({ kind, values });
    }
  }
  return ops;
}

function parseStyleDeclarations(styleAttr: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!styleAttr) return map;
  for (const part of styleAttr.split(";")) {
    const idx = part.indexOf(":");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim();
    if (key && val) map.set(key, val);
  }
  return map;
}

function readPaintAttr(el: Element, styleMap: Map<string, string>, name: string): string | null {
  return styleMap.get(name) ?? el.getAttribute(name);
}

function inheritPaint(el: Element, parent: VectorPaint): VectorPaint {
  const styleMap = parseStyleDeclarations(el.getAttribute("style"));
  const fillRaw = readPaintAttr(el, styleMap, "fill");
  const strokeRaw = readPaintAttr(el, styleMap, "stroke");
  const strokeWidthRaw = readPaintAttr(el, styleMap, "stroke-width");
  const opacityRaw = readPaintAttr(el, styleMap, "opacity");
  const fontFamilyRaw = readPaintAttr(el, styleMap, "font-family");
  const fontSizeRaw = readPaintAttr(el, styleMap, "font-size");
  const fontWeightRaw = readPaintAttr(el, styleMap, "font-weight");
  const fontStyleRaw = readPaintAttr(el, styleMap, "font-style");
  const textAnchorRaw = readPaintAttr(el, styleMap, "text-anchor");

  const parsedStrokeWidth = strokeWidthRaw ? Number.parseFloat(strokeWidthRaw) : NaN;
  const parsedOpacity = opacityRaw ? Number.parseFloat(opacityRaw) : NaN;
  const parsedFontSize = fontSizeRaw ? Number.parseFloat(fontSizeRaw) : NaN;

  const textAnchor =
    textAnchorRaw === "middle" || textAnchorRaw === "end" || textAnchorRaw === "start"
      ? textAnchorRaw
      : parent.textAnchor;

  return {
    fill: fillRaw ?? parent.fill,
    stroke: strokeRaw ?? parent.stroke,
    strokeWidth: Number.isFinite(parsedStrokeWidth) ? parsedStrokeWidth : parent.strokeWidth,
    opacity: Number.isFinite(parsedOpacity) ? parent.opacity * parsedOpacity : parent.opacity,
    fontFamily: fontFamilyRaw ?? parent.fontFamily,
    fontSize: Number.isFinite(parsedFontSize) ? parsedFontSize : parent.fontSize,
    fontWeight: fontWeightRaw ?? parent.fontWeight,
    fontStyle: fontStyleRaw ?? parent.fontStyle,
    textAnchor,
  };
}

function parsePointsToPath(pointsAttr: string | null, close: boolean): RecordingPath2D | null {
  if (!pointsAttr) return null;
  const nums = pointsAttr
    .trim()
    .split(/[\s,]+/)
    .map((n) => Number.parseFloat(n))
    .filter((n) => Number.isFinite(n));
  if (nums.length < 4) return null;
  const p = new RecordingPath2D();
  p.moveTo(nums[0]!, nums[1]!);
  for (let i = 2; i + 1 < nums.length; i += 2) {
    p.lineTo(nums[i]!, nums[i + 1]!);
  }
  if (close) p.closePath();
  return p;
}

function collectSvgNodes(
  el: Element,
  parentPaint: VectorPaint,
  parentTransforms: readonly SvgTransformOp[],
  activeEventId: string | null,
  chromeNodes: VectorGraphicNode[],
  eventNodesMap: Map<string, VectorGraphicNode[]>,
): void {
  const tag = el.tagName.toLowerCase();
  if (tag === "defs" || tag === "style" || tag === "title" || tag === "desc") {
    return;
  }

  const paint = inheritPaint(el, parentPaint);
  const localTransforms = parseSvgTransformList(el.getAttribute("transform"));
  const transforms =
    localTransforms.length > 0 ? [...parentTransforms, ...localTransforms] : parentTransforms;

  const ownEventId = el.getAttribute("data-canonical-event-id") ?? activeEventId;
  const pushNode = (node: VectorGraphicNode) => {
    if (ownEventId) {
      const bucket = eventNodesMap.get(ownEventId) ?? [];
      bucket.push(node);
      eventNodesMap.set(ownEventId, bucket);
    } else {
      chromeNodes.push(node);
    }
  };

  if (tag === "path") {
    const d = el.getAttribute("d");
    if (d && d.trim().length > 0) {
      pushNode({
        kind: "path",
        path: new RecordingPath2D(d),
        paint,
        transforms,
      });
    }
    return;
  }

  if (tag === "line") {
    const x1 = Number.parseFloat(el.getAttribute("x1") ?? "0");
    const y1 = Number.parseFloat(el.getAttribute("y1") ?? "0");
    const x2 = Number.parseFloat(el.getAttribute("x2") ?? "0");
    const y2 = Number.parseFloat(el.getAttribute("y2") ?? "0");
    if ([x1, y1, x2, y2].every(Number.isFinite)) {
      pushNode({ kind: "line", x1, y1, x2, y2, paint, transforms });
    }
    return;
  }

  if (tag === "rect") {
    const x = Number.parseFloat(el.getAttribute("x") ?? "0");
    const y = Number.parseFloat(el.getAttribute("y") ?? "0");
    const width = Number.parseFloat(el.getAttribute("width") ?? "0");
    const height = Number.parseFloat(el.getAttribute("height") ?? "0");
    const rx = Number.parseFloat(el.getAttribute("rx") ?? "0");
    const ry = Number.parseFloat(el.getAttribute("ry") ?? String(rx));
    if ([x, y, width, height].every(Number.isFinite) && width > 0 && height > 0) {
      pushNode({
        kind: "rect",
        x,
        y,
        width,
        height,
        rx: Number.isFinite(rx) ? rx : 0,
        ry: Number.isFinite(ry) ? ry : 0,
        paint,
        transforms,
      });
    }
    return;
  }

  if (tag === "circle" || tag === "ellipse") {
    const cx = Number.parseFloat(el.getAttribute("cx") ?? "0");
    const cy = Number.parseFloat(el.getAttribute("cy") ?? "0");
    const rx =
      tag === "circle"
        ? Number.parseFloat(el.getAttribute("r") ?? "0")
        : Number.parseFloat(el.getAttribute("rx") ?? "0");
    const ry = tag === "circle" ? rx : Number.parseFloat(el.getAttribute("ry") ?? "0");
    if ([cx, cy, rx, ry].every(Number.isFinite) && rx > 0 && ry > 0) {
      pushNode({ kind: "ellipse", cx, cy, rx, ry, paint, transforms });
    }
    return;
  }

  if (tag === "polygon" || tag === "polyline") {
    const p = parsePointsToPath(el.getAttribute("points"), tag === "polygon");
    if (p) {
      pushNode({ kind: "path", path: p, paint, transforms });
    }
    return;
  }

  if (tag === "text") {
    const baseX = Number.parseFloat(el.getAttribute("x") ?? "0");
    const baseY = Number.parseFloat(el.getAttribute("y") ?? "0");
    const tspans = el.querySelectorAll("tspan");
    if (tspans.length > 0) {
      for (const span of tspans) {
        const txt = span.textContent?.trim();
        if (!txt) continue;
        const spanPaint = inheritPaint(span, paint);
        const sx = Number.parseFloat(span.getAttribute("x") ?? String(baseX));
        const sy = Number.parseFloat(span.getAttribute("y") ?? String(baseY));
        const dx = Number.parseFloat(span.getAttribute("dx") ?? "0");
        const dy = Number.parseFloat(span.getAttribute("dy") ?? "0");
        pushNode({
          kind: "text",
          text: txt,
          x: (Number.isFinite(sx) ? sx : baseX) + (Number.isFinite(dx) ? dx : 0),
          y: (Number.isFinite(sy) ? sy : baseY) + (Number.isFinite(dy) ? dy : 0),
          paint: spanPaint,
          transforms,
        });
      }
    } else {
      const txt = el.textContent?.trim();
      if (txt && Number.isFinite(baseX) && Number.isFinite(baseY)) {
        pushNode({ kind: "text", text: txt, x: baseX, y: baseY, paint, transforms });
      }
    }
    return;
  }

  for (const child of el.children) {
    collectSvgNodes(child, paint, transforms, ownEventId, chromeNodes, eventNodesMap);
  }
}

/**
 * Engraves a canonical `EditableArrangement` using real `abcjs` and compiles its SVG DOM tree
 * into native `CanvasIR` vector drawing primitives (`RecordingPath2D`, lines, rects, text)
 * grouped by stable `EditableEvent.id`. Zero bitmap/SVG `drawImage` rasterization.
 */
export function engraveArrangementToCanvasIrVectors(
  arrangement: EditableArrangement,
  options: {
    readonly width: number;
    readonly startMeasure?: number;
    readonly endMeasure?: number;
    readonly showTempo?: boolean;
    readonly showMeter?: boolean;
  },
): EngravedVectorScore {
  const isSlice = options.startMeasure !== undefined && options.endMeasure !== undefined;
  const serialized = serializeArrangementToAbcWithMap(
    arrangement,
    isSlice || options.showTempo !== undefined || options.showMeter !== undefined
      ? {
          startMeasure: options.startMeasure,
          endMeasure: options.endMeasure,
          showTempo: options.showTempo,
          showMeter: options.showMeter,
        }
      : undefined,
  );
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

  const scale = 1.08;
  const staffWidth = Math.max(360, Math.round(options.width / scale) - 24);

  try {
    const visual = abcjs.renderAbc(renderBox, cleanAbc, {
      add_classes: true,
      staffwidth: staffWidth,
      scale,
      ...(isSlice
        ? { format: { stretchlast: 1 } }
        : {
            wrap: {
              minSpacing: 1.8,
              maxSpacing: 2.8,
              preferredMeasuresPerLine: options.width < 600 ? 2 : 4,
            },
          }),
      paddingleft: 14,
      paddingright: 14,
      paddingtop: options.showTempo === false ? 10 : 18,
      paddingbottom: 16,
    });

    extendStaffLines(renderBox);
    const anchors = bindAbcRender(renderBox, renderBox, documentModel.writtenEvents, visual[0]);
    const svg = renderBox.querySelector("svg");
    if (!svg) {
      throw new Error("abcjs did not emit an SVG element.");
    }

    // Stamp canonical event IDs directly onto the SVG groups before vector extraction
    for (const svgEl of renderBox.querySelectorAll<SVGElement>("[data-written-event-id]")) {
      const wId = svgEl.dataset.writtenEventId!;
      const wIdx = documentModel.writtenEvents.findIndex((w) => w.id === wId);
      const mappedId = serialized.writtenTokenEventIds[wIdx];
      // Empty string sentinel "" marks a non-editable padding rest in shorter ensemble parts
      if (mappedId === "") continue;
      const canonicalId =
        mappedId ??
        arrangement.events[Math.min(Math.max(0, wIdx), arrangement.events.length - 1)]?.id;
      if (canonicalId) {
        svgEl.setAttribute("data-canonical-event-id", canonicalId);
      }
    }

    const svgRect = svg.getBoundingClientRect();
    const hostRect = renderBox.getBoundingClientRect();
    const offsetX = svgRect.left - hostRect.left;
    const offsetY = svgRect.top - hostRect.top;

    const vbParts = (svg.getAttribute("viewBox") ?? "")
      .trim()
      .split(/[\s,]+/)
      .map((n) => Number.parseFloat(n));
    const parsedVbWidth =
      vbParts.length === 4 && Number.isFinite(vbParts[2]) && vbParts[2]! > 0 ? vbParts[2]! : 0;
    const parsedVbHeight =
      vbParts.length === 4 && Number.isFinite(vbParts[3]) && vbParts[3]! > 0 ? vbParts[3]! : 0;

    const rawWidth =
      svgRect.width > 0
        ? svgRect.width
        : Number(svg.getAttribute("width")) || parsedVbWidth || options.width;
    const rawHeight =
      svgRect.height > 0
        ? svgRect.height
        : Number(svg.getAttribute("height")) || parsedVbHeight || 120;

    const viewBox =
      vbParts.length === 4 &&
      vbParts.every(Number.isFinite) &&
      parsedVbWidth > 0 &&
      parsedVbHeight > 0
        ? { x: vbParts[0]!, y: vbParts[1]!, width: parsedVbWidth, height: parsedVbHeight }
        : { x: 0, y: 0, width: rawWidth, height: rawHeight };

    // Always use uniform scale so glyphs, hitboxes, selection halos, and playhead share one exact coordinate transform
    const width = rawWidth;
    const uniformScale = width / Math.max(1, viewBox.width);
    const height = viewBox.height * uniformScale;

    const chromeNodes: VectorGraphicNode[] = [];
    const eventNodesMap = new Map<string, VectorGraphicNode[]>();
    collectSvgNodes(svg, DEFAULT_PAINT, [], null, chromeNodes, eventNodesMap);

    const eventById = new Map(arrangement.events.map((ev) => [ev.id, ev]));
    const eventGroups: EngravedEventVectorGroup[] = [];
    const primaryGroupByEventId = new Map<string, EngravedEventVectorGroup>();
    const seenEventIds = new Set<string>();

    for (const anchor of anchors) {
      const wIdx = documentModel.writtenEvents.findIndex((w) => w.id === anchor.eventId);
      const mappedId = serialized.writtenTokenEventIds[wIdx];
      if (mappedId === "") continue;
      const canonicalEventId =
        mappedId ??
        arrangement.events[Math.min(Math.max(0, wIdx), arrangement.events.length - 1)]?.id ??
        anchor.eventId;
      const ev = eventById.get(canonicalEventId);
      if (!ev || seenEventIds.has(ev.id)) continue;
      seenEventIds.add(ev.id);

      const nodes = eventNodesMap.get(ev.id) ?? [];
      const exactBox = measureNodesBoundsInCanvasIr(nodes, uniformScale, uniformScale, viewBox);
      let gx: number;
      let gy: number;
      let gw: number;
      let gh: number;
      if (exactBox) {
        gx = exactBox.x;
        gy = exactBox.y;
        gw = Math.max(10, exactBox.width);
        gh = Math.max(16, exactBox.height);
      } else {
        gx = Math.max(0, anchor.eventBounds.left - offsetX);
        gy = Math.max(0, anchor.eventBounds.top - offsetY);
        gw = Math.max(14, anchor.eventBounds.width);
        gh = Math.max(20, anchor.eventBounds.height);
      }

      const group: EngravedEventVectorGroup = {
        eventId: ev.id,
        kind: ev.kind,
        midi: ev.midi,
        startTick: ev.startTick,
        durationTick: ev.durationTick,
        x: gx,
        y: gy,
        width: gw,
        height: gh,
        noteheadY: gy + gh / 2,
        staffTop: Math.max(0, gy - 6),
        staffBottom: gy + gh + 6,
        nodes,
      };
      eventGroups.push(group);
      primaryGroupByEventId.set(ev.id, group);
    }

    return {
      abc: serialized.abc,
      width,
      height,
      viewBox,
      chromeNodes,
      eventGroups,
      primaryGroupByEventId,
    };
  } finally {
    host.remove();
  }
}

/**
 * Computes the exact bounding box of an event's vector glyphs by replaying them through
 * the same CanvasIR transform (`scale` + `-viewBox` translation) that renders them on screen.
 * This eliminates browser-specific SVG `getCTM()` / `preserveAspectRatio` double-scaling drift.
 */
function measureNodesBoundsInCanvasIr(
  nodes: readonly VectorGraphicNode[],
  scaleX: number,
  scaleY: number,
  viewBox: { readonly x: number; readonly y: number },
): { x: number; y: number; width: number; height: number } | null {
  if (nodes.length === 0) return null;
  const rec = new RecordingContext();
  rec.beginGroup({ id: "measure" });
  rec.scale(scaleX, scaleY);
  rec.translate(-viewBox.x, -viewBox.y);
  for (const node of nodes) {
    replayVectorNode(rec, node, "#000000");
  }
  rec.endGroup();
  const scene = new Scene(rec.getDocument());
  const b = scene.bounds("measure", "geometry");
  if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y) || b.width <= 0 || b.height <= 0) {
    return null;
  }
  return { x: b.x, y: b.y, width: b.width, height: b.height };
}

function resolveColor(raw: string, overrideColor: string): string | null {
  const lower = raw.trim().toLowerCase();
  if (!lower || lower === "none" || lower === "transparent") return null;
  if (lower === "currentcolor" || lower === "#000000" || lower === "#000" || lower === "black") {
    return overrideColor;
  }
  return overrideColor;
}

function applyTransforms(rec: RecordingContext, transforms: readonly SvgTransformOp[]): void {
  for (const op of transforms) {
    if (op.kind === "translate") {
      rec.translate(op.values[0] ?? 0, op.values[1] ?? 0);
    } else if (op.kind === "scale") {
      const sx = op.values[0] ?? 1;
      const sy = op.values[1] ?? sx;
      rec.scale(sx, sy);
    } else if (op.kind === "rotate") {
      const rad = ((op.values[0] ?? 0) * Math.PI) / 180;
      if (op.values.length >= 3) {
        const cx = op.values[1]!;
        const cy = op.values[2]!;
        rec.translate(cx, cy);
        rec.rotate(rad);
        rec.translate(-cx, -cy);
      } else {
        rec.rotate(rad);
      }
    } else if (op.kind === "matrix" && op.values.length >= 6) {
      rec.transform(
        op.values[0]!,
        op.values[1]!,
        op.values[2]!,
        op.values[3]!,
        op.values[4]!,
        op.values[5]!,
      );
    }
  }
}

function replayVectorNode(rec: RecordingContext, node: VectorGraphicNode, color: string): void {
  rec.save();
  if (node.transforms.length > 0) {
    applyTransforms(rec, node.transforms);
  }
  if (node.paint.opacity < 1) {
    rec.globalAlpha *= node.paint.opacity;
  }

  const fillCol = resolveColor(node.paint.fill, color);
  const strokeCol = resolveColor(node.paint.stroke, color);

  if (node.kind === "path") {
    if (fillCol) {
      rec.fillStyle = fillCol;
      rec.fill(node.path);
    }
    if (strokeCol) {
      rec.strokeStyle = strokeCol;
      rec.lineWidth = Math.max(0.5, node.paint.strokeWidth);
      rec.stroke(node.path);
    }
  } else if (node.kind === "line") {
    rec.beginPath();
    rec.moveTo(node.x1, node.y1);
    rec.lineTo(node.x2, node.y2);
    rec.strokeStyle = strokeCol ?? color;
    rec.lineWidth = Math.max(0.75, node.paint.strokeWidth);
    rec.stroke();
  } else if (node.kind === "rect") {
    rec.beginPath();
    if (node.rx > 0 || node.ry > 0) {
      rec.roundRect(node.x, node.y, node.width, node.height, Math.max(node.rx, node.ry));
    } else {
      rec.rect(node.x, node.y, node.width, node.height);
    }
    if (fillCol) {
      rec.fillStyle = fillCol;
      rec.fill();
    }
    if (strokeCol) {
      rec.strokeStyle = strokeCol;
      rec.lineWidth = Math.max(0.5, node.paint.strokeWidth);
      rec.stroke();
    }
  } else if (node.kind === "ellipse") {
    rec.beginPath();
    rec.ellipse(node.cx, node.cy, node.rx, node.ry, 0, 0, Math.PI * 2);
    if (fillCol) {
      rec.fillStyle = fillCol;
      rec.fill();
    }
    if (strokeCol) {
      rec.strokeStyle = strokeCol;
      rec.lineWidth = Math.max(0.5, node.paint.strokeWidth);
      rec.stroke();
    }
  } else if (node.kind === "text") {
    rec.font = `${node.paint.fontStyle} ${node.paint.fontWeight} ${node.paint.fontSize}px ${node.paint.fontFamily}`;
    rec.textAlign =
      node.paint.textAnchor === "middle"
        ? "center"
        : node.paint.textAnchor === "end"
          ? "right"
          : "left";
    rec.fillStyle = fillCol ?? color;
    rec.fillText(node.text, node.x, node.y);
  }

  rec.restore();
}

export interface DrawEngravedVectorScoreOptions {
  readonly x: number;
  readonly y: number;
  readonly inkColor: string;
  readonly accentColor: string;
  readonly playingColor: string;
  readonly warnColor: string;
  readonly dark: boolean;
  readonly selectedEventIds: ReadonlySet<string>;
  readonly outOfRangeEventIds: ReadonlySet<string>;
  readonly playingEventId?: string;
  readonly completedEventIds?: ReadonlySet<string>;
  readonly wrongEventId?: string;
  readonly showStaffLabels?: boolean;
  readonly namingSystem?: NamingSystem;
  readonly dragPreview?: {
    readonly eventId: string;
    readonly deltaSteps: number;
    readonly deltaX?: number;
    readonly deleteIntent?: boolean;
    readonly previewLabel?: string;
  } | null;
}

export function drawEngravedChromeToCanvasIr(
  rec: RecordingContext,
  score: EngravedVectorScore,
  x: number,
  y: number,
  inkColor: string,
): void {
  const scaleX = score.width / Math.max(1, score.viewBox.width);
  const scaleY = score.height / Math.max(1, score.viewBox.height);

  rec.save();
  rec.translate(x, y);
  rec.scale(scaleX, scaleY);
  rec.translate(-score.viewBox.x, -score.viewBox.y);
  for (const node of score.chromeNodes) {
    replayVectorNode(rec, node, inkColor);
  }
  rec.restore();
}

export function drawEngravedEventGroupToCanvasIr(
  rec: RecordingContext,
  score: EngravedVectorScore,
  group: EngravedEventVectorGroup,
  opts: DrawEngravedVectorScoreOptions,
): void {
  const scaleX = score.width / Math.max(1, score.viewBox.width);
  const scaleY = score.height / Math.max(1, score.viewBox.height);

  const isPlaying = opts.playingEventId === group.eventId;
  const isWrong = opts.wrongEventId === group.eventId;
  const isCompleted = Boolean(opts.completedEventIds?.has(group.eventId));
  const isSelected = opts.selectedEventIds.has(group.eventId);
  const isOutOfRange = opts.outOfRangeEventIds.has(group.eventId);
  const isDraggingThis = opts.dragPreview?.eventId === group.eventId;
  const isDeleteIntent = Boolean(isDraggingThis && opts.dragPreview?.deleteIntent);
  const dragOffsetX = isDraggingThis ? (opts.dragPreview?.deltaX ?? 0) : 0;
  const isDragging = Boolean(
    isDraggingThis &&
    ((opts.dragPreview?.deltaSteps ?? 0) !== 0 || Math.abs(dragOffsetX) > 4 || isDeleteIntent),
  );

  const deleteCol = "#dc2626";
  const completedCol = opts.dark ? "#4ade80" : "#15803d";
  const glyphColor =
    isDeleteIntent || isWrong
      ? deleteCol
      : isPlaying
        ? opts.playingColor
        : isCompleted
          ? completedCol
          : isSelected
            ? opts.accentColor
            : isOutOfRange
              ? opts.warnColor
              : opts.inkColor;

  const dragSteps = isDragging ? (opts.dragPreview?.deltaSteps ?? 0) : 0;
  const dragOffsetY = isDeleteIntent ? Math.max(-44, Math.min(44, -dragSteps * 5)) : -dragSteps * 5;

  // Subtle selection / active playing / practice feedback halo aligned directly to the note's exact measured box
  const bx = opts.x + group.x - 4 + dragOffsetX;
  const by = opts.y + group.y - 4 + dragOffsetY;
  const bw = group.width + 8;
  const bh = group.height + 8;

  rec.save();
  if (isDeleteIntent) {
    rec.globalAlpha = 0.65;
  }

  rec.beginPath();
  rec.roundRect(bx, by, bw, bh, 6);
  if (isDeleteIntent || isWrong) {
    rec.fillStyle = "rgba(220, 38, 38, 0.2)";
    rec.fill();
    rec.strokeStyle = deleteCol;
    rec.lineWidth = 2;
    rec.stroke();
  } else if (isPlaying) {
    rec.fillStyle = opts.dark ? "rgba(74, 222, 128, 0.24)" : "rgba(21, 128, 61, 0.16)";
    rec.fill();
    rec.strokeStyle = opts.playingColor;
    rec.lineWidth = 2;
    rec.stroke();
  } else if (isCompleted) {
    rec.fillStyle = opts.dark ? "rgba(74, 222, 128, 0.14)" : "rgba(21, 128, 61, 0.1)";
    rec.fill();
  } else if (isSelected) {
    rec.fillStyle = opts.dark ? "rgba(142, 192, 255, 0.2)" : "rgba(27, 82, 147, 0.12)";
    rec.fill();
    rec.strokeStyle = opts.accentColor;
    rec.lineWidth = 1.8;
    rec.stroke();
  } else if (isOutOfRange) {
    rec.fillStyle = opts.dark ? "rgba(251, 146, 60, 0.16)" : "rgba(194, 65, 12, 0.1)";
    rec.fill();
    rec.strokeStyle = opts.warnColor;
    rec.lineWidth = 1.3;
    rec.stroke();
  } else {
    // Minimal hit padding around thin stems/noteheads for effortless clicking and dragging
    rec.fillStyle = "rgba(0, 0, 0, 0.001)";
    rec.fill();
  }

  // Replay the actual abcjs vector notehead / stem / accidental / flag commands directly!
  rec.save();
  rec.translate(opts.x + dragOffsetX, opts.y + dragOffsetY);
  rec.scale(scaleX, scaleY);
  rec.translate(-score.viewBox.x, -score.viewBox.y);
  for (const node of group.nodes) {
    replayVectorNode(rec, node, glyphColor);
  }
  rec.restore();

  // Optional note name label above the staff notehead (Letters or Solfège)
  if (opts.showStaffLabels && !isDragging && group.kind === "note" && group.midi !== undefined) {
    rec.font = "600 9.5px Inter, ui-sans-serif, system-ui, sans-serif";
    rec.fillStyle = isSelected || isPlaying ? glyphColor : opts.dark ? "#9ca3af" : "#6b7280";
    rec.textAlign = "center";
    rec.fillText(
      teachingNoteName(group.midi, opts.namingSystem ?? "letters"),
      opts.x + group.x + group.width / 2,
      Math.min(opts.y + group.y - 4, opts.y + group.staffTop - 6),
    );
    rec.textAlign = "start";
  }

  // Live drag pitch / horizontal swap / delete-off-staff readout
  if (isDragging) {
    rec.font = "700 11px Inter, ui-sans-serif, system-ui, sans-serif";
    rec.fillStyle = isDeleteIntent ? deleteCol : opts.accentColor;
    rec.textAlign = "center";
    const label = isDeleteIntent
      ? "Drop to delete"
      : (opts.dragPreview?.previewLabel ?? `${dragSteps > 0 ? "+" : ""}${dragSteps} step`);
    rec.fillText(
      label,
      opts.x + group.x + group.width / 2 + dragOffsetX,
      opts.y + group.y + dragOffsetY - 8,
    );
    rec.textAlign = "start";
  }

  rec.restore();
}

/**
 * Replays an `EngravedVectorScore` directly into a `CanvasIR` `RecordingContext` as native
 * vector primitives, placing each note/rest inside its own interactive `canvas-note:<id>` group.
 */
export function drawEngravedVectorScoreToCanvasIr(
  rec: RecordingContext,
  score: EngravedVectorScore,
  opts: DrawEngravedVectorScoreOptions,
): void {
  rec.beginGroup({ id: "abc-score-chrome", meta: { hit: false, role: "presentation" } });
  drawEngravedChromeToCanvasIr(rec, score, opts.x, opts.y, opts.inkColor);
  rec.endGroup();

  for (const group of score.eventGroups) {
    rec.beginGroup({
      id: `canvas-note:${group.eventId}`,
      meta: {
        role: "button",
        label:
          group.kind === "note" && group.midi !== undefined
            ? `Note ${noteName(group.midi)}`
            : "Rest",
        eventId: group.eventId,
        pitchMidi: group.midi ?? null,
      },
    });
    drawEngravedEventGroupToCanvasIr(rec, score, group, opts);
    rec.endGroup();
  }
}

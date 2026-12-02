import type { RecordingContext } from "canvas-ir";
import { noteName } from "../music/pitch";
import {
  CANONICAL_PPQ,
  DURATION_PRESETS,
  type EditableArrangement,
} from "../score-editor/editorTypes";
import type { EngravedVectorScore } from "./abcCanvasEngraver";

const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif";
const BLACK_KEY_PCS = new Set([1, 3, 6, 8, 10]);

export type ScoreViewMode = "staff" | "piano-roll" | "overlay";

export interface PianoRollBar {
  readonly eventId: string;
  readonly midi: number;
  readonly startTick: number;
  readonly durationTick: number;
  readonly velocity: number;
  readonly midiStartOffsetTick: number;
  readonly midiGateRatio: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly leftHandleX: number;
  readonly handleX: number;
  readonly handleW: number;
}

export interface PianoRollLayout {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly keyGutterW: number;
  readonly headerH: number;
  readonly gridX: number;
  readonly gridY: number;
  readonly gridW: number;
  readonly gridH: number;
  readonly velocityLaneY: number;
  readonly velocityLaneH: number;
  readonly minMidi: number;
  readonly maxMidi: number;
  readonly rowCount: number;
  readonly rowHeight: number;
  readonly totalTicks: number;
  readonly measureTicks: number;
  readonly pxPerTick: number;
  readonly bars: readonly PianoRollBar[];
  readonly barByEventId: ReadonlyMap<string, PianoRollBar>;
}

export interface StaffInsertSlot {
  readonly midi: number;
  readonly targetEventId?: string;
  readonly placement: "before" | "after";
  readonly cursorX: number;
  readonly noteY: number;
  readonly staffTop: number;
  readonly staffBottom: number;
}

export function isBlackKey(midi: number): boolean {
  return BLACK_KEY_PCS.has(((midi % 12) + 12) % 12);
}

/**
 * Snaps an arbitrary tick duration to the closest musical duration preset (1/16 to 1/1, plus dotted 1/4 & 1/2).
 */
export function snapDurationTick(rawTicks: number): number {
  const candidates = [...DURATION_PRESETS.map((p) => p.ticks), 720, 1440, 2880];
  let best = 960;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const c of candidates) {
    const d = Math.abs(rawTicks - c);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

/**
 * Computes deterministic pixel layout for the CanvasIR MIDI Piano Roll.
 */
export function computePianoRollLayout(
  arrangement: EditableArrangement,
  rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  extraArrangements?: readonly EditableArrangement[],
): PianoRollLayout {
  const keyGutterW = 54;
  const headerH = 22;
  const velocityLaneH = rect.height >= 210 ? 44 : 0;
  const gridX = rect.x + keyGutterW;
  const gridY = rect.y + headerH;
  const gridW = Math.max(200, rect.width - keyGutterW - 6);
  const gridH = Math.max(120, rect.height - headerH - velocityLaneH - (velocityLaneH > 0 ? 10 : 6));
  const velocityLaneY = gridY + gridH + 6;

  const allArrangements = extraArrangements ? [arrangement, ...extraArrangements] : [arrangement];
  const noteMidis = allArrangements.flatMap((arr) =>
    arr.events
      .filter((e) => e.kind === "note" && typeof e.midi === "number")
      .map((e) => e.midi as number),
  );

  const rawMin = noteMidis.length > 0 ? Math.min(...noteMidis) : 60;
  const rawMax = noteMidis.length > 0 ? Math.max(...noteMidis) : 72;

  // Keep a comfortable playable window of at least 16 semitones around the melody
  let minMidi = Math.max(36, rawMin - 3);
  let maxMidi = Math.min(96, rawMax + 4);
  while (maxMidi - minMidi + 1 < 16) {
    if (maxMidi < 96) maxMidi += 1;
    if (maxMidi - minMidi + 1 < 16 && minMidi > 36) minMidi -= 1;
  }

  const rowCount = maxMidi - minMidi + 1;
  const rowHeight = gridH / rowCount;

  const measureTicks = Math.max(
    CANONICAL_PPQ,
    Math.round((arrangement.meter.numerator * 4 * CANONICAL_PPQ) / arrangement.meter.denominator),
  );
  const lastEnd = allArrangements.reduce(
    (outerMax, arr) =>
      arr.events.reduce((max, ev) => Math.max(max, ev.startTick + ev.durationTick), outerMax),
    measureTicks * 2,
  );
  // Add one extra beat of breathing room on the right for inserting/appending notes
  const totalTicks = Math.max(measureTicks * 2, lastEnd + CANONICAL_PPQ);
  const pxPerTick = gridW / totalTicks;

  const bars: PianoRollBar[] = [];
  const barByEventId = new Map<string, PianoRollBar>();

  for (const ev of arrangement.events) {
    if (ev.kind !== "note" || typeof ev.midi !== "number") continue;
    const clampedMidi = Math.max(minMidi, Math.min(maxMidi, ev.midi));
    const rowIdx = maxMidi - clampedMidi;
    const effectiveStartTick = Math.max(0, ev.startTick + (ev.midiStartOffsetTick ?? 0));
    const effectiveDurTick = Math.max(60, Math.round(ev.durationTick * (ev.midiGateRatio ?? 1)));
    const bx = gridX + effectiveStartTick * pxPerTick;
    const by = gridY + rowIdx * rowHeight + 1.5;
    const bw = Math.max(12, effectiveDurTick * pxPerTick - 2);
    const bh = Math.max(8, rowHeight - 3);
    const handleW = Math.min(10, Math.max(6, bw * 0.25));
    const bar: PianoRollBar = {
      eventId: ev.id,
      midi: ev.midi,
      startTick: ev.startTick,
      durationTick: ev.durationTick,
      velocity: ev.velocity ?? 0.68,
      midiStartOffsetTick: ev.midiStartOffsetTick ?? 0,
      midiGateRatio: ev.midiGateRatio ?? 1,
      x: bx,
      y: by,
      width: bw,
      height: bh,
      leftHandleX: bx,
      handleX: bx + bw - handleW,
      handleW,
    };
    bars.push(bar);
    barByEventId.set(ev.id, bar);
  }

  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    keyGutterW,
    headerH,
    gridX,
    gridY,
    gridW,
    gridH,
    velocityLaneY,
    velocityLaneH,
    minMidi,
    maxMidi,
    rowCount,
    rowHeight,
    totalTicks,
    measureTicks,
    pxPerTick,
    bars,
    barByEventId,
  };
}

/**
 * Maps a world pointer coordinate inside the piano roll grid to an exact chromatic MIDI note & quantized tick.
 */
export function pianoRollPointToMidiAndTick(
  layout: PianoRollLayout,
  worldX: number,
  worldY: number,
): { readonly midi: number; readonly tick: number } | null {
  if (
    worldX < layout.gridX ||
    worldX > layout.gridX + layout.gridW ||
    worldY < layout.gridY ||
    worldY > layout.gridY + layout.gridH
  ) {
    return null;
  }
  const rowIdx = Math.floor((worldY - layout.gridY) / layout.rowHeight);
  const midi = Math.max(layout.minMidi, Math.min(layout.maxMidi, layout.maxMidi - rowIdx));
  const rawTick = (worldX - layout.gridX) / layout.pxPerTick;
  const tick = Math.max(0, Math.round(rawTick / 240) * 240);
  return { midi, tick };
}

/**
 * Maps a world pointer coordinate over the engraved staff to the closest diatonic MIDI pitch and insertion slot.
 */
export function staffPointToMidiAndSlot(
  score: EngravedVectorScore,
  scoreX: number,
  scoreY: number,
  worldX: number,
  worldY: number,
): StaffInsertSlot | null {
  const pad = 28;
  if (
    worldX < scoreX - pad ||
    worldX > scoreX + score.width + pad ||
    worldY < scoreY - pad ||
    worldY > scoreY + score.height + pad
  ) {
    return null;
  }

  const localX = worldX - scoreX;
  const localY = worldY - scoreY;

  // Estimate diatonic pitch from actual engraved noteheads (linear regression on noteheadY -> diatonic step)
  const noteGroups = score.eventGroups.filter(
    (g) => g.kind === "note" && typeof g.midi === "number",
  );
  const cMajorMidis = [
    48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84,
  ];
  const midiToStep = (m: number): number => {
    let bestIdx = 7;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < cMajorMidis.length; i++) {
      const d = Math.abs(cMajorMidis[i]! - m);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  let estimatedMidi = 64; // E4 default
  if (noteGroups.length >= 2) {
    // Fit y = a + b * step using min/max pitched notes so slope is stable
    const sortedByMidi = [...noteGroups].sort((a, b) => (a.midi ?? 60) - (b.midi ?? 60));
    const low = sortedByMidi[0]!;
    const high = sortedByMidi[sortedByMidi.length - 1]!;
    const lowStep = midiToStep(low.midi ?? 60);
    const highStep = midiToStep(high.midi ?? 60);
    if (highStep !== lowStep && Math.abs(high.noteheadY - low.noteheadY) > 2) {
      const pxPerStep = (low.noteheadY - high.noteheadY) / (highStep - lowStep);
      const rawStep = lowStep + (low.noteheadY - localY) / pxPerStep;
      const clampedStep = Math.max(0, Math.min(cMajorMidis.length - 1, Math.round(rawStep)));
      estimatedMidi = cMajorMidis[clampedStep]!;
    } else {
      const refStep = midiToStep(low.midi ?? 64);
      const rawStep = refStep + (low.noteheadY - localY) / 4.5;
      const clampedStep = Math.max(0, Math.min(cMajorMidis.length - 1, Math.round(rawStep)));
      estimatedMidi = cMajorMidis[clampedStep]!;
    }
  } else if (noteGroups.length === 1) {
    const ref = noteGroups[0]!;
    const refStep = midiToStep(ref.midi ?? 64);
    const rawStep = refStep + (ref.noteheadY - localY) / 4.5;
    const clampedStep = Math.max(0, Math.min(cMajorMidis.length - 1, Math.round(rawStep)));
    estimatedMidi = cMajorMidis[clampedStep]!;
  }

  // Find horizontal insertion slot relative to existing engraved events
  const allGroups = score.eventGroups;
  if (allGroups.length === 0) {
    return {
      midi: estimatedMidi,
      placement: "after",
      cursorX: scoreX + Math.max(60, localX),
      noteY: worldY,
      staffTop: scoreY + 24,
      staffBottom: scoreY + Math.max(72, score.height - 12),
    };
  }

  // Pick nearest event on the same system (closest vertical staff band, then X)
  let nearest = allGroups[0]!;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const g of allGroups) {
    const cx = g.x + g.width / 2;
    const cy = g.y + g.height / 2;
    const dist = Math.abs(localY - cy) * 2.5 + Math.abs(localX - cx);
    if (dist < bestDist) {
      bestDist = dist;
      nearest = g;
    }
  }

  const centerX = nearest.x + nearest.width / 2;
  const placement: "before" | "after" = localX < centerX ? "before" : "after";
  const cursorX = scoreX + (placement === "before" ? nearest.x - 6 : nearest.x + nearest.width + 6);

  return {
    midi: estimatedMidi,
    targetEventId: nearest.eventId,
    placement,
    cursorX,
    noteY: Math.max(scoreY + 12, Math.min(scoreY + score.height - 12, worldY)),
    staffTop: scoreY + nearest.staffTop - 4,
    staffBottom: scoreY + nearest.staffBottom + 4,
  };
}

export interface PianoRollTheme {
  readonly dark: boolean;
  readonly textCol: string;
  readonly mutedCol: string;
  readonly borderCol: string;
  readonly accentCol: string;
  readonly playingCol: string;
  readonly warnCol: string;
}

export function drawPianoRollGridToCanvasIr(
  rec: RecordingContext,
  layout: PianoRollLayout,
  theme: PianoRollTheme,
): void {
  const { gridX, gridY, gridW, gridH, headerH, keyGutterW, maxMidi, minMidi, rowHeight } = layout;

  // Header bar for beat / measure ruler
  rec.fillStyle = theme.dark ? "#252926" : "#f4f2ec";
  rec.fillRect(layout.x, layout.y, layout.width, headerH);

  // Horizontal semitone rows (subtle shading for black keys)
  for (let m = maxMidi; m >= minMidi; m--) {
    const rowIdx = maxMidi - m;
    const ry = gridY + rowIdx * rowHeight;
    const black = isBlackKey(m);
    rec.fillStyle = black
      ? theme.dark
        ? "rgba(0,0,0,0.28)"
        : "rgba(31,36,33,0.055)"
      : theme.dark
        ? "rgba(255,255,255,0.015)"
        : "rgba(255,255,255,0.75)";
    rec.fillRect(gridX, ry, gridW, rowHeight);

    // Subtle row separator (stronger below C keys)
    rec.beginPath();
    rec.moveTo(gridX, ry + rowHeight);
    rec.lineTo(gridX + gridW, ry + rowHeight);
    rec.strokeStyle =
      m % 12 === 0
        ? theme.dark
          ? "rgba(255,255,255,0.18)"
          : "rgba(31,36,33,0.18)"
        : theme.dark
          ? "rgba(255,255,255,0.06)"
          : "rgba(31,36,33,0.07)";
    rec.lineWidth = m % 12 === 0 ? 1.1 : 0.6;
    rec.stroke();
  }

  // Vertical beat & measure grid lines
  const stepTick = CANONICAL_PPQ / 2; // eighth-note subgrid
  for (let t = 0; t <= layout.totalTicks; t += stepTick) {
    const gx = gridX + t * layout.pxPerTick;
    const isMeasure = t % layout.measureTicks === 0;
    const isBeat = t % CANONICAL_PPQ === 0;
    rec.beginPath();
    rec.moveTo(gx, isMeasure ? layout.y : gridY);
    rec.lineTo(gx, gridY + gridH);
    rec.strokeStyle = isMeasure
      ? theme.dark
        ? "rgba(255,255,255,0.22)"
        : "rgba(31,36,33,0.22)"
      : isBeat
        ? theme.dark
          ? "rgba(255,255,255,0.1)"
          : "rgba(31,36,33,0.1)"
        : theme.dark
          ? "rgba(255,255,255,0.04)"
          : "rgba(31,36,33,0.04)";
    rec.lineWidth = isMeasure ? 1.2 : 0.7;
    rec.stroke();

    if (isMeasure) {
      const measureNum = Math.floor(t / layout.measureTicks) + 1;
      rec.font = `600 10px ${FONT}`;
      rec.fillStyle = theme.mutedCol;
      rec.fillText(`M${measureNum}`, gx + 4, layout.y + 14);
    }
  }

  // Piano key gutter border
  rec.beginPath();
  rec.moveTo(layout.x + keyGutterW, layout.y);
  rec.lineTo(layout.x + keyGutterW, gridY + gridH);
  rec.strokeStyle = theme.borderCol;
  rec.lineWidth = 1;
  rec.stroke();

  // Outer border
  rec.strokeStyle = theme.borderCol;
  rec.lineWidth = 1;
  rec.strokeRect(layout.x, layout.y, layout.width, layout.height);

  // Header label
  rec.font = `600 10px ${FONT}`;
  rec.fillStyle = theme.mutedCol;
  rec.fillText("MIDI", layout.x + 12, layout.y + 14);
}

export function drawPianoRollKeyToCanvasIr(
  rec: RecordingContext,
  layout: PianoRollLayout,
  midi: number,
  opts: {
    readonly dark: boolean;
    readonly highlighted: boolean;
    readonly accentCol: string;
    readonly borderCol: string;
  },
): void {
  const rowIdx = layout.maxMidi - midi;
  const ky = layout.gridY + rowIdx * layout.rowHeight;
  const black = isBlackKey(midi);

  rec.fillStyle = opts.highlighted
    ? opts.accentCol
    : black
      ? opts.dark
        ? "#1a1d1b"
        : "#2b302d"
      : opts.dark
        ? "#2c312e"
        : "#ffffff";
  rec.fillRect(layout.x + 1, ky + 0.5, layout.keyGutterW - 2, layout.rowHeight - 1);

  rec.strokeStyle = opts.borderCol;
  rec.lineWidth = 0.6;
  rec.strokeRect(layout.x + 1, ky + 0.5, layout.keyGutterW - 2, layout.rowHeight - 1);

  if (midi % 12 === 0 || opts.highlighted || layout.rowHeight >= 13) {
    rec.font = `${midi % 12 === 0 || opts.highlighted ? "700" : "500"} ${Math.min(10.5, Math.max(8.5, layout.rowHeight - 3))}px ${FONT}`;
    rec.fillStyle = opts.highlighted
      ? "#ffffff"
      : black
        ? "#e5e7eb"
        : opts.dark
          ? "#d7dbd6"
          : "#374151";
    rec.fillText(noteName(midi), layout.x + 6, ky + layout.rowHeight - 3);
  }
}

export function drawPianoRollBarToCanvasIr(
  rec: RecordingContext,
  layout: PianoRollLayout,
  bar: PianoRollBar,
  opts: {
    readonly theme: PianoRollTheme;
    readonly isSelected: boolean;
    readonly isPlaying: boolean;
    readonly isOutOfRange: boolean;
    readonly dragMidiDelta?: number;
    readonly dragDeltaX?: number;
    readonly dragDelete?: boolean;
    readonly resizeDurationTick?: number;
  },
): void {
  const deltaSemitones = opts.dragMidiDelta ?? 0;
  const previewMidi = Math.max(24, Math.min(108, bar.midi + deltaSemitones));
  const offsetY = -deltaSemitones * layout.rowHeight;
  const previewWidth =
    opts.resizeDurationTick !== undefined
      ? Math.max(14, opts.resizeDurationTick * layout.pxPerTick - 2)
      : bar.width;

  const bx = bar.x + (opts.dragDeltaX ?? 0);
  const by = bar.y + offsetY;
  const bw = previewWidth;
  const bh = bar.height;

  const fill = opts.dragDelete
    ? "rgba(220, 38, 38, 0.78)"
    : opts.isPlaying
      ? opts.theme.playingCol
      : opts.isSelected
        ? opts.theme.accentCol
        : opts.isOutOfRange
          ? opts.theme.warnCol
          : opts.theme.dark
            ? "#3b6da8"
            : "#2e6ab5";

  rec.save();
  if (opts.dragDelete) {
    rec.globalAlpha = 0.72;
  }
  rec.beginPath();
  rec.roundRect(bx, by, bw, bh, 4);
  rec.fillStyle = fill;
  rec.fill();

  rec.strokeStyle = opts.dragDelete
    ? "#991b1b"
    : opts.isSelected || opts.isPlaying
      ? "#ffffff"
      : "rgba(0,0,0,0.22)";
  rec.lineWidth = opts.isSelected || opts.isPlaying ? 1.8 : 0.9;
  rec.stroke();

  if (bw >= 24) {
    rec.font = `700 ${Math.min(11, Math.max(8.5, bh - 2))}px ${FONT}`;
    rec.fillStyle = "#ffffff";
    const label = opts.dragDelete ? "Drop to delete" : noteName(previewMidi);
    rec.fillText(label, bx + 5, by + bh - 3);
  }
  rec.restore();
}

export function drawPianoRollResizeHandleToCanvasIr(
  rec: RecordingContext,
  bar: PianoRollBar,
  opts: {
    readonly active: boolean;
    readonly previewWidth?: number;
  },
): void {
  const bw = opts.previewWidth ?? bar.width;
  const hx = bar.x + bw - bar.handleW;
  rec.beginPath();
  rec.roundRect(hx, bar.y + 1, bar.handleW, Math.max(6, bar.height - 2), 2);
  rec.fillStyle = opts.active ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.28)";
  rec.fill();
}

export function drawPianoRollLeftStartHandleToCanvasIr(
  rec: RecordingContext,
  bar: PianoRollBar,
  opts: {
    readonly active: boolean;
    readonly previewOffsetX?: number;
  },
): void {
  const lx = bar.leftHandleX + (opts.previewOffsetX ?? 0);
  const w = Math.min(7, bar.handleW);
  rec.beginPath();
  rec.roundRect(lx, bar.y + 1, w, Math.max(6, bar.height - 2), 2);
  rec.fillStyle = opts.active ? "rgba(251,191,36,0.95)" : "rgba(255,255,255,0.34)";
  rec.fill();
}

export function drawPianoRollVelocityLaneToCanvasIr(
  rec: RecordingContext,
  layout: PianoRollLayout,
  theme: PianoRollTheme,
): void {
  if (layout.velocityLaneH <= 0) return;
  const y = layout.velocityLaneY;
  const h = layout.velocityLaneH;

  rec.save();
  rec.beginPath();
  rec.roundRect(layout.x, y, layout.width, h, 6);
  rec.fillStyle = theme.dark ? "#171a18" : "#f7f6f1";
  rec.fill();
  rec.strokeStyle = theme.borderCol;
  rec.lineWidth = 1;
  rec.stroke();

  // Left label gutter
  rec.font = `700 9.5px ${FONT}`;
  rec.fillStyle = theme.mutedCol;
  rec.fillText("VEL", layout.x + 8, y + 14);
  rec.font = `500 8.5px ${FONT}`;
  rec.fillText("ff / pp", layout.x + 8, y + h - 8);

  // Midline (mf ~ 68%)
  const midY = y + h - 4 - 0.68 * (h - 10);
  rec.beginPath();
  rec.moveTo(layout.gridX, midY);
  rec.lineTo(layout.gridX + layout.gridW, midY);
  rec.strokeStyle = theme.dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)";
  rec.lineWidth = 0.8;
  rec.stroke();
  rec.restore();
}

export function drawPianoRollVelocityStemToCanvasIr(
  rec: RecordingContext,
  layout: PianoRollLayout,
  bar: PianoRollBar,
  opts: {
    readonly isSelected: boolean;
    readonly isActive: boolean;
    readonly previewVelocity?: number;
    readonly accentCol: string;
    readonly dark: boolean;
  },
): void {
  if (layout.velocityLaneH <= 0) return;
  const vel = Math.max(0.05, Math.min(1, opts.previewVelocity ?? bar.velocity));
  const laneTop = layout.velocityLaneY + 5;
  const laneBottom = layout.velocityLaneY + layout.velocityLaneH - 4;
  const stemX = bar.x + Math.min(8, bar.width * 0.35);
  const stemTopY = laneBottom - vel * (laneBottom - laneTop);
  const col = opts.isActive
    ? "#7c3aed"
    : opts.isSelected
      ? opts.accentCol
      : vel >= 0.88
        ? "#dc2626"
        : vel <= 0.42
          ? "#0284c7"
          : opts.dark
            ? "#60a5fa"
            : "#2563eb";

  rec.save();
  // Invisible wider hit pad for easy pointer grabbing
  rec.fillStyle = "rgba(0,0,0,0.001)";
  rec.fillRect(stemX - 8, layout.velocityLaneY, 16, layout.velocityLaneH);

  rec.beginPath();
  rec.moveTo(stemX, laneBottom);
  rec.lineTo(stemX, stemTopY);
  rec.strokeStyle = col;
  rec.lineWidth = opts.isSelected || opts.isActive ? 2.8 : 2;
  rec.stroke();

  rec.beginPath();
  rec.arc(stemX, stemTopY, opts.isSelected || opts.isActive ? 4.4 : 3.4, 0, Math.PI * 2);
  rec.fillStyle = col;
  rec.fill();
  rec.strokeStyle = "#ffffff";
  rec.lineWidth = 1.1;
  rec.stroke();
  rec.restore();
}

export function drawPianoRollPlayheadToCanvasIr(
  rec: RecordingContext,
  layout: PianoRollLayout,
  playheadBeat: number,
  playingCol: string,
): void {
  const tick = playheadBeat * CANONICAL_PPQ;
  const px = layout.gridX + Math.max(0, Math.min(layout.totalTicks, tick)) * layout.pxPerTick;
  rec.beginPath();
  rec.moveTo(px, layout.y);
  rec.lineTo(px, layout.gridY + layout.gridH);
  rec.strokeStyle = playingCol;
  rec.lineWidth = 2.4;
  rec.stroke();

  rec.beginPath();
  rec.arc(px, layout.y + 5, 4, 0, Math.PI * 2);
  rec.fillStyle = playingCol;
  rec.fill();
}

export interface StaffDurationSpan {
  readonly startX: number;
  readonly endX: number;
  readonly width: number;
  readonly y: number;
  readonly height: number;
}

/**
 * Computes the actual horizontal musical space (slot width) occupied by an engraved note/rest
 * on the staff — up to the next event on the same system, or proportional to duration on the last event.
 */
export function computeEngravedEventDurationSpan(
  score: EngravedVectorScore,
  eventId: string,
  scoreX: number,
  scoreY: number,
): StaffDurationSpan | null {
  const idx = score.eventGroups.findIndex((g) => g.eventId === eventId);
  if (idx < 0) return null;
  const g = score.eventGroups[idx]!;
  const next = score.eventGroups[idx + 1];
  const sameSystem = next && Math.abs(next.staffTop - g.staffTop) < 30 && next.x > g.x;
  const spanW = sameSystem
    ? Math.max(22, next.x - g.x - 4)
    : Math.max(22, (g.durationTick / CANONICAL_PPQ) * 32);
  const startX = scoreX + g.x;
  const endX = startX + spanW;
  const y = scoreY + Math.min(g.y, g.staffTop);
  const bottom = scoreY + Math.max(g.y + g.height, g.staffBottom);
  return {
    startX,
    endX,
    width: spanW,
    y,
    height: Math.max(24, bottom - y),
  };
}

/**
 * Overlay mode: draws semi-transparent MIDI pitch/duration ribbons directly aligned to each
 * engraved notehead on the staff, showing exact MIDI pitch + duration proportion.
 */
export function drawStaffMidiOverlayToCanvasIr(
  rec: RecordingContext,
  score: EngravedVectorScore,
  opts: {
    readonly x: number;
    readonly y: number;
    readonly dark: boolean;
    readonly accentCol: string;
    readonly playingCol: string;
    readonly warnCol: string;
    readonly selectedEventIds: ReadonlySet<string>;
    readonly outOfRangeEventIds: ReadonlySet<string>;
    readonly playingEventId?: string;
  },
): void {
  const groups = score.eventGroups;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!;
    if (g.kind !== "note" || typeof g.midi !== "number") continue;

    // Estimate ribbon length up to next note on the same system (or proportional to duration)
    const next = groups[i + 1];
    const sameSystem = next && Math.abs(next.staffTop - g.staffTop) < 30 && next.x > g.x;
    const rawRibbonW = sameSystem
      ? Math.max(16, next.x - g.x - 4)
      : Math.max(18, (g.durationTick / CANONICAL_PPQ) * 28);
    const rx = opts.x + g.x;
    const ry = opts.y + g.noteheadY - 6;
    const rh = 12;

    const isPlaying = opts.playingEventId === g.eventId;
    const isSelected = opts.selectedEventIds.has(g.eventId);
    const isWarn = opts.outOfRangeEventIds.has(g.eventId);

    const fill = isPlaying
      ? opts.dark
        ? "rgba(74, 222, 128, 0.34)"
        : "rgba(21, 128, 61, 0.24)"
      : isSelected
        ? opts.dark
          ? "rgba(142, 192, 255, 0.34)"
          : "rgba(27, 82, 147, 0.22)"
        : isWarn
          ? opts.dark
            ? "rgba(251, 146, 60, 0.3)"
            : "rgba(194, 65, 12, 0.2)"
          : opts.dark
            ? "rgba(142, 192, 255, 0.18)"
            : "rgba(46, 106, 181, 0.14)";

    const stroke = isPlaying
      ? opts.playingCol
      : isSelected
        ? opts.accentCol
        : isWarn
          ? opts.warnCol
          : opts.dark
            ? "rgba(142, 192, 255, 0.45)"
            : "rgba(46, 106, 181, 0.4)";

    rec.beginPath();
    rec.roundRect(rx, ry, rawRibbonW, rh, 4);
    rec.fillStyle = fill;
    rec.fill();
    rec.strokeStyle = stroke;
    rec.lineWidth = isSelected || isPlaying ? 1.5 : 0.9;
    rec.stroke();

    // Compact MIDI note badge directly above the ribbon
    rec.font = `700 9.5px ${FONT}`;
    rec.fillStyle = stroke;
    rec.fillText(noteName(g.midi), rx + 2, ry - 3);
  }
}

export interface ReorderTarget {
  readonly targetIndex: number;
  readonly cursorX: number;
  readonly topY: number;
  readonly bottomY: number;
}

/**
 * Resolves which arrangement index a dragged staff note should move/swap to based on horizontal pointer position.
 */
export function resolveStaffReorderTarget(
  score: EngravedVectorScore,
  events: readonly { readonly id: string }[],
  draggedEventId: string,
  scoreX: number,
  scoreY: number,
  worldX: number,
  worldY: number,
): ReorderTarget | null {
  const fromIdx = events.findIndex((e) => e.id === draggedEventId);
  if (fromIdx < 0 || score.eventGroups.length < 2) return null;

  const localX = worldX - scoreX;
  const localY = worldY - scoreY;

  let nearest = score.eventGroups[0]!;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const g of score.eventGroups) {
    const cx = g.x + g.width / 2;
    const cy = g.y + g.height / 2;
    const dist = Math.abs(localY - cy) * 2.2 + Math.abs(localX - cx);
    if (dist < bestDist) {
      bestDist = dist;
      nearest = g;
    }
  }

  const nearestIdx = events.findIndex((e) => e.id === nearest.eventId);
  if (nearestIdx < 0) return null;

  const centerX = nearest.x + nearest.width / 2;
  const placeBefore = localX < centerX;
  let targetIndex = placeBefore ? nearestIdx : nearestIdx + 1;
  if (targetIndex > fromIdx) {
    targetIndex -= 1;
  }
  targetIndex = Math.max(0, Math.min(events.length - 1, targetIndex));
  if (targetIndex === fromIdx) return null;

  const cursorX = scoreX + (placeBefore ? nearest.x - 6 : nearest.x + nearest.width + 6);
  return {
    targetIndex,
    cursorX,
    topY: scoreY + nearest.staffTop - 6,
    bottomY: scoreY + nearest.staffBottom + 6,
  };
}

/**
 * Resolves which arrangement index a dragged Piano Roll note should move/swap to based on horizontal pointer position.
 */
export function resolvePianoRollReorderTarget(
  layout: PianoRollLayout,
  events: readonly { readonly id: string }[],
  draggedEventId: string,
  worldX: number,
): ReorderTarget | null {
  const fromIdx = events.findIndex((e) => e.id === draggedEventId);
  if (fromIdx < 0 || layout.bars.length < 2) return null;

  let nearest = layout.bars[0]!;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const bar of layout.bars) {
    const cx = bar.x + bar.width / 2;
    const dist = Math.abs(worldX - cx);
    if (dist < bestDist) {
      bestDist = dist;
      nearest = bar;
    }
  }

  const nearestIdx = events.findIndex((e) => e.id === nearest.eventId);
  if (nearestIdx < 0) return null;

  const centerX = nearest.x + nearest.width / 2;
  const placeBefore = worldX < centerX;
  let targetIndex = placeBefore ? nearestIdx : nearestIdx + 1;
  if (targetIndex > fromIdx) {
    targetIndex -= 1;
  }
  targetIndex = Math.max(0, Math.min(events.length - 1, targetIndex));
  if (targetIndex === fromIdx) return null;

  const cursorX = placeBefore ? nearest.x - 3 : nearest.x + nearest.width + 3;
  return {
    targetIndex,
    cursorX,
    topY: layout.gridY,
    bottomY: layout.gridY + layout.gridH,
  };
}

/**
 * Draws a real, tactile musical note (or rest) in native CanvasIR vectors for the visual Note Shelf
 * sitting directly above the score — users see actual notes and drag them straight onto the score.
 */
export function drawDraggableNoteTokenToCanvasIr(
  rec: RecordingContext,
  opts: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly ticks: number;
    readonly kind: "note" | "rest";
    readonly label: string;
    readonly accidental?: "sharp" | "flat" | "natural";
    readonly dark: boolean;
    readonly inkCol: string;
    readonly mutedCol: string;
    readonly borderCol: string;
    readonly accentCol: string;
    readonly active?: boolean;
  },
): void {
  const {
    x,
    y,
    width,
    height,
    ticks,
    kind,
    label,
    accidental,
    dark,
    inkCol,
    mutedCol,
    borderCol,
    accentCol,
  } = opts;

  // Tactile note tile background
  rec.beginPath();
  rec.roundRect(x, y, width, height, 10);
  rec.fillStyle = opts.active
    ? dark
      ? "rgba(142, 192, 255, 0.2)"
      : "rgba(27, 82, 147, 0.1)"
    : dark
      ? "#252926"
      : "#ffffff";
  rec.fill();
  rec.strokeStyle = opts.active ? accentCol : borderCol;
  rec.lineWidth = opts.active ? 1.6 : 1;
  rec.stroke();

  const hasAcc = kind === "note" && (accidental === "sharp" || accidental === "flat");
  const cx = x + width / 2 + (hasAcc ? 4 : 0);
  const headY = y + height - 19;
  const glyphCol = opts.active ? accentCol : inkCol;

  if (kind === "rest") {
    // Crisp quarter-rest zig-zag glyph
    rec.beginPath();
    rec.moveTo(cx - 3, y + 10);
    rec.lineTo(cx + 3, y + 16);
    rec.lineTo(cx - 3, y + 22);
    rec.lineTo(cx + 3, y + 28);
    rec.quadraticCurveTo(cx - 3, y + 30, cx - 1, y + 34);
    rec.strokeStyle = glyphCol;
    rec.lineWidth = 2.1;
    rec.lineCap = "round";
    rec.lineJoin = "round";
    rec.stroke();
  } else {
    const isHollow = ticks >= 1920; // Whole (3840) or Half (1920)
    const hasStem = ticks < 3840;
    const flagCount = ticks <= 240 ? 2 : ticks <= 480 ? 1 : 0;

    if (hasAcc) {
      rec.font = `700 13px ${FONT}`;
      rec.fillStyle = accentCol;
      rec.textAlign = "center";
      rec.fillText(accidental === "sharp" ? "♯" : "♭", cx - 13, headY + 4);
      rec.textAlign = "start";
    }

    // Tilted oval notehead
    rec.save();
    rec.translate(cx - (hasStem ? 2 : 0), headY);
    rec.rotate(-0.34);
    rec.beginPath();
    rec.ellipse(0, 0, 6.2, 4.3, 0, 0, Math.PI * 2);
    if (isHollow) {
      rec.strokeStyle = glyphCol;
      rec.lineWidth = 2;
      rec.stroke();
    } else {
      rec.fillStyle = glyphCol;
      rec.fill();
    }
    rec.restore();

    // Stem
    if (hasStem) {
      const stemX = cx + 3.5;
      const stemTopY = y + 9;
      rec.beginPath();
      rec.moveTo(stemX, headY - 1);
      rec.lineTo(stemX, stemTopY);
      rec.strokeStyle = glyphCol;
      rec.lineWidth = 1.8;
      rec.stroke();

      // Eighth / Sixteenth curved flags
      for (let f = 0; f < flagCount; f++) {
        const fy = stemTopY + f * 6;
        rec.beginPath();
        rec.moveTo(stemX, fy);
        rec.bezierCurveTo(stemX + 8, fy + 2, stemX + 10, fy + 9, stemX + 5, fy + 14);
        rec.strokeStyle = glyphCol;
        rec.lineWidth = 1.9;
        rec.lineCap = "round";
        rec.stroke();
      }
    }
  }

  // Subtle duration caption at bottom of tile
  rec.font = `600 9.5px ${FONT}`;
  rec.fillStyle = opts.active ? accentCol : mutedCol;
  rec.textAlign = "center";
  rec.fillText(label, x + width / 2, y + height - 4);
  rec.textAlign = "start";
}

/**
 * Draws translucent, part-colored ghost MIDI bars for inactive score parts behind the active part's
 * editable bars in Piano Roll mode so harmonizing across parts is effortless.
 */
export function drawPianoRollGhostPartsToCanvasIr(
  rec: RecordingContext,
  layout: PianoRollLayout,
  ghostParts: readonly {
    readonly id: string;
    readonly label: string;
    readonly color: string;
    readonly muted: boolean;
    readonly arrangement: EditableArrangement;
  }[],
): void {
  const prevAlpha = rec.globalAlpha;
  for (const part of ghostParts) {
    const baseAlpha = part.muted ? 0.14 : 0.28;
    for (const ev of part.arrangement.events) {
      if (ev.kind !== "note" || typeof ev.midi !== "number") continue;
      if (ev.midi < layout.minMidi || ev.midi > layout.maxMidi) continue;
      const rowIdx = layout.maxMidi - ev.midi;
      const bx = layout.gridX + ev.startTick * layout.pxPerTick;
      const by = layout.gridY + rowIdx * layout.rowHeight + 2;
      const bw = Math.max(12, ev.durationTick * layout.pxPerTick - 2);
      const bh = Math.max(6, layout.rowHeight - 4);

      rec.globalAlpha = baseAlpha;
      rec.beginPath();
      rec.roundRect(bx, by, bw, bh, 3.5);
      rec.fillStyle = part.color;
      rec.fill();

      rec.globalAlpha = part.muted ? 0.25 : 0.55;
      rec.strokeStyle = part.color;
      rec.lineWidth = 1;
      rec.stroke();

      if (bw >= 34 && bh >= 9) {
        rec.globalAlpha = part.muted ? 0.35 : 0.72;
        rec.font = `600 8.5px ${FONT}`;
        rec.fillStyle = part.color;
        rec.fillText(noteName(ev.midi), bx + 4, by + bh - 2);
      }
    }
  }
  rec.globalAlpha = prevAlpha;
}

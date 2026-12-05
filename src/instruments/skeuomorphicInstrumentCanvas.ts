import type { RecordingContext } from "canvas-ir";
import { teachingNoteName, type NamingSystem } from "../music/naming";
import { noteName } from "../music/pitch";
import {
  getPrimaryInstrumentPlacement,
  type InstrumentPlacement,
  type PortableInstrumentProfile,
} from "./instrumentProfiles";

const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif";

export interface SkeuomorphicAssetSpec {
  readonly instrumentId: string;
  readonly assetKey: string;
  readonly relativePath: string;
  readonly width: number;
  readonly height: number;
}

export const SKEUOMORPHIC_ASSETS: Readonly<Record<string, SkeuomorphicAssetSpec>> = {
  "harmonica-c12": {
    instrumentId: "harmonica-c12",
    assetKey: "skeuo:harmonica-c12",
    relativePath: "assets/instruments/harmonica-12h.webp",
    width: 680,
    height: 192,
  },
  "harmonica-c10": {
    instrumentId: "harmonica-c10",
    assetKey: "skeuo:harmonica-c10",
    relativePath: "assets/instruments/harmonica-10h.webp",
    width: 640,
    height: 176,
  },
  "melodica-37": {
    instrumentId: "melodica-37",
    assetKey: "skeuo:melodica-37",
    relativePath: "assets/instruments/melodica-37.webp",
    width: 740,
    height: 190,
  },
  "kalimba-17c": {
    instrumentId: "kalimba-17c",
    assetKey: "skeuo:kalimba-17c",
    relativePath: "assets/instruments/kalimba-17.webp",
    width: 248,
    height: 346,
  },
  "kalimba-34c": {
    instrumentId: "kalimba-34c",
    assetKey: "skeuo:kalimba-34c",
    relativePath: "assets/instruments/kalimba-34.webp",
    width: 244,
    height: 356,
  },
  "kalimba-41c": {
    instrumentId: "kalimba-41c",
    assetKey: "skeuo:kalimba-41c",
    relativePath: "assets/instruments/kalimba-41.webp",
    width: 248,
    height: 358,
  },
  "pontic-lyra": {
    instrumentId: "pontic-lyra",
    assetKey: "skeuo:pontic-lyra",
    relativePath: "assets/instruments/pontic-lyra.webp",
    width: 112,
    height: 360,
  },
};

export function getSkeuomorphicAssetSpec(instrumentId: string): SkeuomorphicAssetSpec | null {
  return SKEUOMORPHIC_ASSETS[instrumentId] ?? null;
}

export function resolveInstrumentAssetUrl(relativePath: string): string {
  const base =
    typeof import.meta !== "undefined" && typeof import.meta.env?.BASE_URL === "string"
      ? import.meta.env.BASE_URL
      : "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  return `${normalizedBase}${relativePath.replace(/^\/+/, "")}`;
}

export interface SkeuomorphicHitZone {
  readonly id: string;
  readonly label: string;
  readonly pitchMidi: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Computes exact interactive hit-zone rectangles for every hole, key, tine, or string on a
 * skeuomorphic studio instrument so each one can be mounted as a top-level clickable CanvasIR group.
 */
export function computeSkeuomorphicHitZones(
  profile: PortableInstrumentProfile,
  spec: SkeuomorphicAssetSpec,
  x: number,
  y: number,
): SkeuomorphicHitZone[] {
  const w = spec.width;
  const h = spec.height;
  const zones: SkeuomorphicHitZone[] = [];

  if (profile.family === "harmonica") {
    const isTenHole = profile.id === "harmonica-c10";
    const holeCount = isTenHole ? 10 : 12;
    const holesStartX = x + w * (isTenHole ? 0.122 : 0.104);
    const holesSpanW = w * (isTenHole ? 0.688 : 0.728);
    const holeSlotW = holesSpanW / holeCount;
    const holeY = y + h * (isTenHole ? 0.625 : 0.605);
    const holeH = h * (isTenHole ? 0.175 : 0.195);
    const all = profile.allPlacements();
    for (let hole = 1; hole <= holeCount; hole++) {
      const blowOut = all.find((p) => p.hole === hole && p.breath === "blow" && p.slide !== "in");
      const drawOut = all.find((p) => p.hole === hole && p.breath === "draw" && p.slide !== "in");
      const hx = holesStartX + (hole - 1) * holeSlotW + 2;
      const hw = holeSlotW - 4;
      const halfH = holeH * 0.5;
      zones.push({
        id: `hole-${hole}-blow`,
        label: `Harmonica hole ${hole} blow (${noteName(blowOut?.pitchMidi ?? 60)})`,
        pitchMidi: blowOut?.pitchMidi ?? 60,
        x: hx,
        y: holeY,
        w: hw,
        h: halfH,
      });
      zones.push({
        id: `hole-${hole}-draw`,
        label: `Harmonica hole ${hole} draw (${noteName(drawOut?.pitchMidi ?? (blowOut?.pitchMidi ?? 60) + 2)})`,
        pitchMidi: drawOut?.pitchMidi ?? (blowOut?.pitchMidi ?? 60) + 2,
        x: hx,
        y: holeY + halfH,
        w: hw,
        h: halfH,
      });
    }
  } else if (profile.family === "melodica") {
    const keysX = x + w * 0.1217;
    const keysW = w * 0.8163;
    const keysY = y + h * 0.1144;
    const whiteH = h * 0.6992;
    const blackH = whiteH * 0.625;
    const all = profile.allPlacements();
    const whiteKeys = all.filter((k) => !k.isBlackKey);
    const whiteW = keysW / Math.max(1, whiteKeys.length);

    whiteKeys.forEach((k, idx) => {
      zones.push({
        id: `key-${k.pitchMidi}`,
        label: k.label,
        pitchMidi: k.pitchMidi,
        x: keysX + idx * whiteW + 0.8,
        y: keysY + 1,
        w: whiteW - 1.6,
        h: whiteH - 2,
      });
    });

    let whiteIdx = 0;
    for (const k of all) {
      if (!k.isBlackKey) {
        whiteIdx++;
        continue;
      }
      const bw = whiteW * 0.6;
      zones.push({
        id: `key-${k.pitchMidi}`,
        label: k.label,
        pitchMidi: k.pitchMidi,
        x: keysX + whiteIdx * whiteW - bw / 2,
        y: keysY + 1,
        w: bw,
        h: blackH,
      });
    }
  } else if (profile.family === "kalimba") {
    const all = profile.allPlacements();
    const lower = all.filter((p) => p.layer === "lower");
    const middle = all.filter((p) => p.layer === "middle" || !p.layer);
    const upper = all.filter((p) => p.layer === "upper");
    const isMultiRow = lower.length > 0 || upper.length > 0;
    const spanX = x + w * (isMultiRow ? 0.048 : 0.075);
    const spanW = w * (isMultiRow ? 0.904 : 0.85);
    const colStep = spanW / 17;

    const pushTier = (row: readonly InstrumentPlacement[], tier: "lower" | "middle" | "upper") => {
      for (const p of row) {
        const col = p.tineIndex ?? 8;
        const rank = p.rankFromCenter ?? Math.abs(col - 8);
        const frac = 1 - (rank / 8) * 0.48;
        const ty =
          tier === "upper"
            ? y + h * 0.135
            : tier === "middle"
              ? y + h * (isMultiRow ? 0.165 : 0.22)
              : y + h * 0.2;
        const tineLen =
          tier === "upper"
            ? h * 0.29 * frac
            : tier === "middle"
              ? h * (isMultiRow ? 0.38 : 0.35) * frac
              : h * 0.44 * frac;
        zones.push({
          id: p.id,
          label: p.label,
          pitchMidi: p.pitchMidi,
          x: spanX + col * colStep + 0.8,
          y: ty,
          w: Math.max(4.5, colStep - 1.6),
          h: tineLen,
        });
      }
    };
    if (lower.length > 0) pushTier(lower, "lower");
    pushTier(middle, "middle");
    if (upper.length > 0) pushTier(upper, "upper");
  } else if (profile.family === "pontic-lyra") {
    const openMidis = [57, 62, 67];
    const stringXs = [x + w * 0.44, x + w * 0.5, x + w * 0.56];
    const nutY = y + h * 0.25;
    const bridgeY = y + h * 0.72;
    stringXs.forEach((sx, idx) => {
      zones.push({
        id: `lyra-string-${idx}`,
        label: `Pontic Lyra string ${idx + 1} (${noteName(openMidis[idx]!)})`,
        pitchMidi: openMidis[idx]!,
        x: sx - 5,
        y: nutY,
        w: 10,
        h: bridgeY - nutY,
      });
    });
  }

  return zones;
}

export interface DrawSkeuomorphicInstrumentOptions {
  readonly profile: PortableInstrumentProfile;
  readonly spec: SkeuomorphicAssetSpec;
  readonly image: HTMLImageElement;
  readonly x: number;
  readonly y: number;
  readonly targetMidi?: number;
  readonly detectedMidis: readonly number[];
  readonly highlightMidis?: ReadonlySet<number>;
  readonly showHoleNumbers?: boolean;
  readonly showNoteNames?: boolean;
  readonly namingSystem?: NamingSystem;
  readonly isPlaying: boolean;
  readonly isPlaybackVoice?: boolean;
  readonly canRemove?: boolean;
  readonly partLabel?: string;
  readonly dark: boolean;
}

export interface InstrumentPillControls {
  readonly pillX: number;
  readonly pillY: number;
  readonly pillW: number;
  readonly pillH: number;
  readonly soundBtn: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
  readonly removeBtn?: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
}

export function computeInstrumentPillControls(
  spec: SkeuomorphicAssetSpec,
  x: number,
  y: number,
  statusText: string,
  canRemove: boolean,
): InstrumentPillControls {
  const pillH = 24;
  const extraW = canRemove ? 62 : 36;
  const pillW = Math.min(spec.width + 140, Math.max(260, statusText.length * 6.2 + 30 + extraW));
  const pillX = x + (spec.width - pillW) / 2;
  const pillY = y - 30;
  const soundBtn = {
    x: pillX + pillW - (canRemove ? 52 : 28),
    y: pillY + 2,
    w: 22,
    h: pillH - 4,
  };
  const removeBtn = canRemove
    ? {
        x: pillX + pillW - 26,
        y: pillY + 2,
        w: 22,
        h: pillH - 4,
      }
    : undefined;
  return { pillX, pillY, pillW, pillH, soundBtn, removeBtn };
}

/**
 * Draws a standalone skeuomorphic studio instrument directly onto the CanvasIR board
 * (no boxy card frame — just the real instrument floating naturally on the canvas)
 * with interactive CanvasIR hit-zones and live playing/selected glow animations mapped
 * directly onto the real holes, tines, keys, or strings.
 */
export function drawSkeuomorphicInstrumentToCanvasIr(
  rec: RecordingContext,
  opts: DrawSkeuomorphicInstrumentOptions,
): void {
  const {
    profile,
    spec,
    image,
    x,
    y,
    targetMidi,
    detectedMidis,
    highlightMidis,
    showHoleNumbers = true,
    showNoteNames = true,
    namingSystem = "letters",
    isPlaying,
    isPlaybackVoice = true,
    canRemove = false,
    partLabel,
    dark,
  } = opts;
  const w = spec.width;
  const h = spec.height;

  const activeMidis = new Set<number>(detectedMidis);
  if (highlightMidis) {
    for (const m of highlightMidis) activeMidis.add(m);
  }
  const primaryPlacement =
    targetMidi !== undefined ? getPrimaryInstrumentPlacement(profile, targetMidi) : null;

  const accentCol = dark ? "#8ec0ff" : "#1b5293";
  const playingCol = dark ? "#4ade80" : "#15803d";
  const drawCol = dark ? "#fbbf24" : "#d97706";
  const mutedCol = dark ? "#a6aaa3" : "#5e6560";
  const textCol = dark ? "#f4f2ec" : "#1f2421";

  // Subtle floating drag-handle / status pill right above the instrument
  const prefix = partLabel ? `${partLabel} · ${profile.shortName}` : profile.shortName;
  const targetLabel =
    targetMidi !== undefined
      ? showNoteNames
        ? teachingNoteName(targetMidi, namingSystem)
        : ""
      : "";
  const placementLabel = primaryPlacement && showHoleNumbers ? ` · ${primaryPlacement.label}` : "";
  const statusText =
    targetMidi !== undefined
      ? `${prefix} · ${isPlaying ? "Playing" : "Selected"}${targetLabel ? ` ${targetLabel}` : ""}${primaryPlacement ? placementLabel : " · Out of range"}`
      : `${prefix} · Press keys to play · Drag to move`;

  const ctrl = computeInstrumentPillControls(spec, x, y, statusText, canRemove);

  rec.beginGroup({
    id: `inst-drag-handle:${profile.id}`,
    meta: { role: "button", label: `Move ${profile.name} on canvas`, snap: false },
  });
  rec.beginPath();
  rec.roundRect(ctrl.pillX, ctrl.pillY, ctrl.pillW, ctrl.pillH, 12);
  rec.fillStyle = dark ? "rgba(32, 35, 33, 0.9)" : "rgba(255, 255, 255, 0.92)";
  rec.fill();
  rec.strokeStyle = isPlaybackVoice ? accentCol : dark ? "#3f4540" : "#d5d2c8";
  rec.lineWidth = isPlaybackVoice ? 1.5 : 1;
  rec.stroke();

  const textRight = ctrl.soundBtn.x - 6;
  const textCenterX = ctrl.pillX + (textRight - ctrl.pillX) / 2;
  rec.font = `600 11px ${FONT}`;
  rec.fillStyle = targetMidi !== undefined ? textCol : mutedCol;
  rec.textAlign = "center";
  rec.fillText(`⠿  ${statusText}`, textCenterX, ctrl.pillY + 16);

  // Playback voice indicator button (🔊 active / 🔇 muted)
  rec.beginPath();
  rec.roundRect(ctrl.soundBtn.x, ctrl.soundBtn.y, ctrl.soundBtn.w, ctrl.soundBtn.h, 8);
  rec.fillStyle = isPlaybackVoice
    ? dark
      ? "rgba(142, 192, 255, 0.24)"
      : "rgba(27, 82, 147, 0.14)"
    : "transparent";
  rec.fill();
  rec.font = `600 11px ${FONT}`;
  rec.fillStyle = isPlaybackVoice ? accentCol : mutedCol;
  rec.fillText(
    isPlaybackVoice ? "🔊" : "🔇",
    ctrl.soundBtn.x + ctrl.soundBtn.w / 2,
    ctrl.pillY + 16,
  );

  // Remove button (×) when multiple instruments are active
  if (ctrl.removeBtn) {
    rec.beginPath();
    rec.roundRect(ctrl.removeBtn.x, ctrl.removeBtn.y, ctrl.removeBtn.w, ctrl.removeBtn.h, 8);
    rec.fillStyle = dark ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.05)";
    rec.fill();
    rec.font = `700 12px ${FONT}`;
    rec.fillStyle = mutedCol;
    rec.fillText("×", ctrl.removeBtn.x + ctrl.removeBtn.w / 2, ctrl.pillY + 16);
  }
  rec.textAlign = "start";
  rec.endGroup();

  // Draw the real studio-lit transparent instrument image
  rec.beginGroup({
    id: `inst-body:${profile.id}`,
    meta: { role: "img", label: profile.name, snap: false },
  });
  rec.drawImage(image, x, y, w, h);
  rec.endGroup();

  // Layer interactive CanvasIR hit-zones & live animations onto the real instrument parts
  if (profile.family === "harmonica") {
    drawHarmonica12Overlay(rec, profile, {
      x,
      y,
      w,
      h,
      primaryPlacement,
      activeMidis,
      isPlaying,
      accentCol,
      playingCol,
      drawCol,
    });
  } else if (profile.family === "melodica") {
    drawMelodica37Overlay(rec, profile, {
      x,
      y,
      w,
      h,
      targetMidi,
      activeMidis,
      isPlaying,
      accentCol,
      playingCol,
    });
  } else if (profile.family === "kalimba") {
    drawChromaticKalimbaOverlay(rec, profile, {
      x,
      y,
      w,
      h,
      primaryPlacement,
      activeMidis,
      isPlaying,
      accentCol,
      playingCol,
    });
  } else if (profile.family === "pontic-lyra") {
    drawPonticLyraOverlay(rec, profile, {
      x,
      y,
      w,
      h,
      primaryPlacement,
      isPlaying,
      accentCol,
      playingCol,
    });
  }
}

function drawHarmonica12Overlay(
  rec: RecordingContext,
  profile: PortableInstrumentProfile,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    primaryPlacement: InstrumentPlacement | null;
    activeMidis: ReadonlySet<number>;
    isPlaying: boolean;
    accentCol: string;
    playingCol: string;
    drawCol: string;
  },
): void {
  const { x, y, w, h, primaryPlacement, activeMidis, isPlaying, accentCol, playingCol, drawCol } =
    opts;
  const isTenHole = profile.id === "harmonica-c10";
  const holeCount = isTenHole ? 10 : 12;
  // Calibrated directly to harmonica-10h.webp (10 holes) and harmonica-12h.webp (12 holes)
  const holesStartX = x + w * (isTenHole ? 0.122 : 0.104);
  const holesSpanW = w * (isTenHole ? 0.688 : 0.728);
  const holeSlotW = holesSpanW / holeCount;
  const holeY = y + h * (isTenHole ? 0.625 : 0.605);
  const holeH = h * (isTenHole ? 0.175 : 0.195);

  const all = profile.allPlacements();
  for (let hole = 1; hole <= holeCount; hole++) {
    const blowOut = all.find((p) => p.hole === hole && p.breath === "blow" && p.slide !== "in");
    const holeMidis = all.filter((p) => p.hole === hole).map((p) => p.pitchMidi);
    const isTarget = primaryPlacement?.hole === hole;
    const isDetected = holeMidis.some((m) => activeMidis.has(m));
    const isActive = isTarget || isDetected;
    const isDraw = isTarget && primaryPlacement?.breath === "draw";
    const hx = holesStartX + (hole - 1) * holeSlotW + 2;
    const hw = holeSlotW - 4;

    rec.beginGroup({
      id: `hole-${hole}`,
      meta: {
        role: "button",
        label: `Harmonica hole ${hole}`,
        pitchMidi: blowOut?.pitchMidi ?? 60,
        snap: false,
      },
    });
    rec.beginPath();
    rec.roundRect(hx, holeY, hw, holeH, 5);
    if (isActive) {
      const col = isPlaying ? playingCol : isDraw ? drawCol : accentCol;
      rec.fillStyle = isPlaying
        ? "rgba(74, 222, 128, 0.52)"
        : isDraw
          ? "rgba(251, 191, 36, 0.5)"
          : "rgba(56, 189, 248, 0.48)";
      rec.fill();
      rec.strokeStyle = col;
      rec.lineWidth = 2.4;
      rec.stroke();

      // Crisp blow/draw arrow + pitch pill directly below the glowing hole
      const arrow = isDraw ? "↓" : "↑";
      const badgeText = `${arrow} ${noteName(primaryPlacement?.pitchMidi ?? blowOut?.pitchMidi ?? 60)}`;
      const bw = 48;
      const bx = hx + hw / 2 - bw / 2;
      const by = holeY + holeH + 6;
      rec.beginPath();
      rec.roundRect(bx, by, bw, 18, 9);
      rec.fillStyle = col;
      rec.fill();
      rec.font = `700 10px ${FONT}`;
      rec.fillStyle = "#ffffff";
      rec.textAlign = "center";
      rec.fillText(badgeText, bx + bw / 2, by + 12.5);
      rec.textAlign = "start";
    } else {
      rec.fillStyle = "rgba(255, 255, 255, 0.001)";
      rec.fill();
    }
    rec.endGroup();
  }

  // Animated slide button glow when slide is pressed IN (chromatic sharp/flat)
  const slideIn = primaryPlacement?.slide === "in";
  if (slideIn) {
    const sx = x + w * 0.905;
    const sy = y + h * 0.54;
    const sw = w * 0.088;
    const sh = h * 0.28;
    rec.beginPath();
    rec.roundRect(sx, sy, sw, sh, 8);
    rec.fillStyle = "rgba(251, 191, 36, 0.38)";
    rec.fill();
    rec.strokeStyle = drawCol;
    rec.lineWidth = 2.4;
    rec.stroke();

    rec.font = `700 10px ${FONT}`;
    rec.fillStyle = drawCol;
    rec.textAlign = "center";
    rec.fillText("SLIDE IN", sx + sw / 2, sy - 6);
    rec.textAlign = "start";
  }
}

function drawMelodica37Overlay(
  rec: RecordingContext,
  profile: PortableInstrumentProfile,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    targetMidi?: number;
    activeMidis: ReadonlySet<number>;
    isPlaying: boolean;
    accentCol: string;
    playingCol: string;
  },
): void {
  const { x, y, w, h, targetMidi, activeMidis, isPlaying, accentCol, playingCol } = opts;
  // Exact keybed opening ratios matching melodica-37.webp (F3–F6: 22 white + 15 black keys)
  const keysX = x + w * 0.1217;
  const keysW = w * 0.8163;
  const keysY = y + h * 0.1144;
  const whiteH = h * 0.6992;
  const blackH = whiteH * 0.625;

  const all = profile.allPlacements();
  const whiteKeys = all.filter((k) => !k.isBlackKey);
  const whiteW = keysW / Math.max(1, whiteKeys.length);

  // White key hitboxes + depressed key glow
  whiteKeys.forEach((k, idx) => {
    const kx = keysX + idx * whiteW;
    const isActive = k.pitchMidi === targetMidi || activeMidis.has(k.pitchMidi);
    rec.beginGroup({
      id: `key-${k.pitchMidi}`,
      meta: { role: "button", label: k.label, pitchMidi: k.pitchMidi, snap: false },
    });
    rec.beginPath();
    rec.roundRect(kx + 0.8, keysY + 1, whiteW - 1.6, whiteH - 2, 2.5);
    if (isActive) {
      rec.fillStyle = isPlaying ? "rgba(74, 222, 128, 0.45)" : "rgba(56, 189, 248, 0.38)";
      rec.fill();
      rec.strokeStyle = isPlaying ? playingCol : accentCol;
      rec.lineWidth = 2;
      rec.stroke();
    } else {
      rec.fillStyle = "rgba(0, 0, 0, 0.001)";
      rec.fill();
    }
    rec.endGroup();
  });

  // Black key hitboxes + depressed key glow
  let whiteIdx = 0;
  for (const k of all) {
    if (!k.isBlackKey) {
      whiteIdx++;
      continue;
    }
    const bw = whiteW * 0.6;
    const bx = keysX + whiteIdx * whiteW - bw / 2;
    const isActive = k.pitchMidi === targetMidi || activeMidis.has(k.pitchMidi);
    rec.beginGroup({
      id: `key-${k.pitchMidi}`,
      meta: { role: "button", label: k.label, pitchMidi: k.pitchMidi, snap: false },
    });
    rec.beginPath();
    rec.roundRect(bx, keysY + 1, bw, blackH, 2.5);
    if (isActive) {
      rec.fillStyle = isPlaying ? "rgba(74, 222, 128, 0.68)" : "rgba(56, 189, 248, 0.62)";
      rec.fill();
      rec.strokeStyle = "#ffffff";
      rec.lineWidth = 1.6;
      rec.stroke();
    } else {
      rec.fillStyle = "rgba(0, 0, 0, 0.001)";
      rec.fill();
    }
    rec.endGroup();
  }
}

function drawChromaticKalimbaOverlay(
  rec: RecordingContext,
  profile: PortableInstrumentProfile,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    primaryPlacement: InstrumentPlacement | null;
    activeMidis: ReadonlySet<number>;
    isPlaying: boolean;
    accentCol: string;
    playingCol: string;
  },
): void {
  const { x, y, w, h, primaryPlacement, activeMidis, isPlaying, accentCol, playingCol } = opts;
  const all = profile.allPlacements();
  const lower = all.filter((p) => p.layer === "lower");
  const middle = all.filter((p) => p.layer === "middle" || !p.layer);
  const upper = all.filter((p) => p.layer === "upper");
  const isMultiRow = lower.length > 0 || upper.length > 0;

  // All Seeds 17 / 34 / 41 kalimbas share the exact 17-column grid (col 0..16, center = 8)
  const colCount = 17;
  const spanX = x + w * (isMultiRow ? 0.048 : 0.075);
  const spanW = w * (isMultiRow ? 0.904 : 0.85);
  const colStep = spanW / colCount;

  const drawTier = (row: readonly InstrumentPlacement[], tier: "lower" | "middle" | "upper") => {
    for (const p of row) {
      const col = p.tineIndex ?? 8;
      const rank = p.rankFromCenter ?? Math.abs(col - 8);
      const frac = 1 - (rank / 8) * (isMultiRow ? 0.48 : 0.48);

      const ty =
        tier === "upper"
          ? y + h * 0.135
          : tier === "middle"
            ? y + h * (isMultiRow ? 0.165 : 0.22)
            : y + h * 0.2;

      const tineLen =
        tier === "upper"
          ? h * 0.29 * frac
          : tier === "middle"
            ? h * (isMultiRow ? 0.38 : 0.35) * frac
            : h * 0.44 * frac;

      const tx = spanX + col * colStep + 0.8;
      const tw = Math.max(4.5, colStep - 1.6);
      const isActive = primaryPlacement?.id === p.id || activeMidis.has(p.pitchMidi);

      rec.beginGroup({
        id: p.id,
        meta: { role: "button", label: p.label, pitchMidi: p.pitchMidi, snap: false },
      });
      rec.beginPath();
      rec.roundRect(tx, ty, tw, tineLen, 2.5);
      if (isActive) {
        const colColor = isPlaying ? playingCol : accentCol;
        rec.fillStyle = isPlaying ? "rgba(74, 222, 128, 0.56)" : "rgba(56, 189, 248, 0.5)";
        rec.fill();
        rec.strokeStyle = colColor;
        rec.lineWidth = 2;
        rec.stroke();

        // Floating note pill at the vibrating tine tip
        const tipY = ty + tineLen + 4;
        rec.beginPath();
        rec.roundRect(tx + tw / 2 - 20, tipY, 40, 17, 8);
        rec.fillStyle = colColor;
        rec.fill();
        rec.font = `700 10px ${FONT}`;
        rec.fillStyle = "#ffffff";
        rec.textAlign = "center";
        rec.fillText(noteName(p.pitchMidi), tx + tw / 2, tipY + 12);
        rec.textAlign = "start";
      } else {
        rec.fillStyle = "rgba(0, 0, 0, 0.001)";
        rec.fill();
      }
      rec.endGroup();
    }
  };

  // Draw bottom-to-top so protruding tips of lower bass tines remain directly clickable
  if (lower.length > 0) drawTier(lower, "lower");
  drawTier(middle, "middle");
  if (upper.length > 0) drawTier(upper, "upper");
}

function drawPonticLyraOverlay(
  rec: RecordingContext,
  _profile: PortableInstrumentProfile,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    primaryPlacement: InstrumentPlacement | null;
    isPlaying: boolean;
    accentCol: string;
    playingCol: string;
  },
): void {
  const { x, y, w, h, primaryPlacement, isPlaying, accentCol, playingCol } = opts;
  const openMidis = [57, 62, 67]; // A3, D4, G4 matching instrumentProfiles.ts
  const stringXs = [x + w * 0.44, x + w * 0.5, x + w * 0.56];
  const nutY = y + h * 0.25;
  const bridgeY = y + h * 0.72;
  const fingerSpan = h * 0.36;

  stringXs.forEach((sx, idx) => {
    const isActiveString = primaryPlacement?.stringIndex === idx;
    rec.beginGroup({
      id: `lyra-string-${idx}`,
      meta: {
        role: "button",
        label: `Pontic Lyra string ${idx + 1}`,
        pitchMidi: openMidis[idx]!,
        snap: false,
      },
    });
    rec.beginPath();
    rec.rect(sx - 5, nutY, 10, bridgeY - nutY);
    rec.fillStyle = "rgba(0, 0, 0, 0.001)";
    rec.fill();

    if (isActiveString && primaryPlacement) {
      const col = isPlaying ? playingCol : accentCol;
      rec.beginPath();
      rec.moveTo(sx, nutY);
      rec.lineTo(sx, bridgeY);
      rec.strokeStyle = col;
      rec.lineWidth = 2.6;
      rec.stroke();

      const normPos = primaryPlacement.normalizedPosition ?? 0;
      const dotY = nutY + normPos * fingerSpan;
      rec.beginPath();
      rec.arc(sx, dotY, 7, 0, Math.PI * 2);
      rec.fillStyle = col;
      rec.fill();
      rec.strokeStyle = "#ffffff";
      rec.lineWidth = 2;
      rec.stroke();

      // Pitch pill beside finger dot
      rec.beginPath();
      rec.roundRect(sx + 12, dotY - 9, 36, 18, 9);
      rec.fillStyle = col;
      rec.fill();
      rec.font = `700 10px ${FONT}`;
      rec.fillStyle = "#ffffff";
      rec.textAlign = "center";
      rec.fillText(noteName(primaryPlacement.pitchMidi), sx + 30, dotY + 3.5);
      rec.textAlign = "start";
    }
    rec.endGroup();
  });
}

import type { RecordingContext } from "canvas-ir";
import { PORTABLE_INSTRUMENTS, type PortableInstrumentId } from "../instruments/instrumentProfiles";
import { SONGS } from "../music/melody";
import type { NamingSystem } from "../music/naming";
import type {
  StudioMode,
  StudioPracticeControllerState,
} from "../score-import/useStudioPracticeController";
import {
  DURATION_PRESETS,
  dynamicMarkingForVelocity,
  type DynamicMarking,
  type EditableEvent,
} from "../score-editor/editorTypes";
import type { ScoreViewMode } from "./pianoRollCanvas";

const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif";

export interface SurfaceTheme {
  readonly dark: boolean;
  readonly canvasBg: string;
  readonly cardBg: string;
  readonly headerBg: string;
  readonly borderCol: string;
  readonly textCol: string;
  readonly mutedCol: string;
  readonly accentCol: string;
  readonly accentFill: string;
  readonly playingCol: string;
  readonly targetCol: string;
}

export interface SurfaceButtonDef {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly label: string;
  readonly ariaLabel?: string;
  readonly active?: boolean;
  readonly primary?: boolean;
  readonly disabled?: boolean;
  readonly dotColor?: string;
}

export function drawSurfacePillButton(
  rec: RecordingContext,
  btn: SurfaceButtonDef,
  theme: SurfaceTheme,
  hovered = false,
): void {
  rec.save();
  if (btn.disabled) rec.globalAlpha = 0.42;
  rec.beginPath();
  rec.roundRect(btn.x, btn.y, btn.w, btn.h, 7);
  rec.fillStyle = btn.primary
    ? theme.accentCol
    : btn.active
      ? theme.accentFill
      : hovered && !btn.disabled
        ? theme.headerBg
        : theme.cardBg;
  rec.fill();
  rec.strokeStyle =
    btn.primary || btn.active || (hovered && !btn.disabled) ? theme.accentCol : theme.borderCol;
  rec.lineWidth = btn.primary || btn.active ? 1.4 : hovered && !btn.disabled ? 1.25 : 1;
  rec.stroke();

  if (btn.dotColor) {
    rec.beginPath();
    rec.arc(btn.x + 10, btn.y + btn.h / 2, 4, 0, Math.PI * 2);
    rec.fillStyle = btn.dotColor;
    rec.fill();
  }

  rec.font = `600 11.5px ${FONT}`;
  rec.fillStyle = btn.primary
    ? theme.dark
      ? theme.canvasBg
      : "#ffffff"
    : btn.active
      ? theme.accentCol
      : theme.textCol;
  rec.textAlign = "center";
  rec.fillText(
    btn.label,
    btn.x + (btn.dotColor ? (btn.w + 10) / 2 : btn.w / 2),
    btn.y + btn.h / 2 + 4,
  );
  rec.textAlign = "start";
  rec.restore();
}

let metronomeAudioCtx: AudioContext | null = null;

/** Crisp woodblock click for the Physical Metronome (accented on beat 1). */
export function playMetronomeClick(accent: boolean): void {
  if (typeof window === "undefined") return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  if (!metronomeAudioCtx) {
    metronomeAudioCtx = new AudioCtx();
  }
  const ctx = metronomeAudioCtx;
  if (ctx.state === "suspended") {
    void ctx.resume();
  }
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(accent ? 1320 : 880, now);
  osc.frequency.exponentialRampToValueAtTime(accent ? 640 : 420, now + 0.035);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(accent ? 0.24 : 0.14, now + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.048);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.052);
}

export const METRONOME_W = 176;
export const METRONOME_H = 242;

export function metronomeBpmToWeightY(bpm: number, y: number): number {
  const topY = y + 50;
  const botY = y + 122;
  const t = Math.max(0, Math.min(1, (bpm - 40) / (220 - 40)));
  // Higher BPM = lower weight on a real physical metronome!
  return topY + t * (botY - topY);
}

export function metronomeWeightYToBpm(worldY: number, y: number): number {
  const topY = y + 50;
  const botY = y + 122;
  const t = Math.max(0, Math.min(1, (worldY - topY) / (botY - topY)));
  return Math.round((40 + t * (220 - 40)) / 2) * 2;
}

export function drawMetronomeSurfaceChrome(
  rec: RecordingContext,
  opts: {
    readonly x: number;
    readonly y: number;
    readonly bpm: number;
    readonly isPlaying: boolean;
    readonly clickEnabled: boolean;
    readonly playheadBeat: number | undefined;
    readonly standaloneBeat?: number;
    readonly theme: SurfaceTheme;
  },
): {
  readonly playBtn: SurfaceButtonDef;
  readonly loopBtn: SurfaceButtonDef;
  readonly minusBtn: SurfaceButtonDef;
  readonly plusBtn: SurfaceButtonDef;
  readonly clickBtn: SurfaceButtonDef;
  readonly tapBtn: SurfaceButtonDef;
  readonly weightRect: { x: number; y: number; w: number; h: number };
} {
  const { x, y, bpm, isPlaying, clickEnabled, playheadBeat, standaloneBeat, theme } = opts;

  // Clean geometric surface shell
  rec.beginPath();
  rec.roundRect(x, y, METRONOME_W, METRONOME_H, 12);
  rec.fillStyle = theme.cardBg;
  rec.fill();
  rec.strokeStyle = theme.borderCol;
  rec.lineWidth = 1.2;
  rec.stroke();

  // Header drag strip
  rec.font = `700 11px ${FONT}`;
  rec.fillStyle = theme.mutedCol;
  rec.fillText("⠿ METRONOME", x + 10, y + 19);

  // Pyramid metronome silhouette
  const cx = x + METRONOME_W / 2;
  const topY = y + 32;
  const baseY = y + 146;
  rec.beginPath();
  rec.moveTo(cx - 22, topY);
  rec.lineTo(cx + 22, topY);
  rec.lineTo(cx + 50, baseY);
  rec.lineTo(cx - 50, baseY);
  rec.closePath();
  rec.fillStyle = theme.dark ? "#222623" : "#f3f0e7";
  rec.fill();
  rec.strokeStyle = theme.borderCol;
  rec.lineWidth = 1.2;
  rec.stroke();

  // Scale ticks on the metronome face
  for (let i = 0; i <= 6; i++) {
    const ty = y + 50 + (i / 6) * 72;
    rec.beginPath();
    rec.moveTo(cx - 12, ty);
    rec.lineTo(cx + 12, ty);
    rec.strokeStyle = theme.dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.12)";
    rec.lineWidth = 1;
    rec.stroke();
  }

  // Swinging pendulum rod (swings smoothly at beat phase when playing OR when standalone click is active)
  const pivotY = y + 138;
  const activeBeat = isPlaying ? playheadBeat : clickEnabled ? standaloneBeat : undefined;
  const swinging = activeBeat !== undefined;
  const angle = swinging ? Math.sin(activeBeat * Math.PI) * 0.42 : 0;
  const rodLen = 96;
  const tipX = cx + Math.sin(angle) * rodLen;
  const tipY = pivotY - Math.cos(angle) * rodLen;

  rec.beginPath();
  rec.moveTo(cx, pivotY);
  rec.lineTo(tipX, tipY);
  rec.strokeStyle = swinging ? theme.playingCol : theme.accentCol;
  rec.lineWidth = 2.6;
  rec.stroke();

  // Pivot screw
  rec.beginPath();
  rec.arc(cx, pivotY, 4.5, 0, Math.PI * 2);
  rec.fillStyle = theme.mutedCol;
  rec.fill();

  // Draggable brass tempo weight along the rod
  const weightY = metronomeBpmToWeightY(bpm, y);
  const weightDist = Math.max(16, pivotY - weightY);
  const wx = cx + Math.sin(angle) * weightDist;
  const wy = pivotY - Math.cos(angle) * weightDist;
  const weightRect = { x: wx - 16, y: wy - 9, w: 32, h: 18 };

  rec.beginPath();
  rec.roundRect(weightRect.x, weightRect.y, weightRect.w, weightRect.h, 5);
  rec.fillStyle = theme.accentCol;
  rec.fill();
  rec.strokeStyle = "#ffffff";
  rec.lineWidth = 1.4;
  rec.stroke();

  // BPM readout on metronome base
  rec.font = `700 12px ${FONT}`;
  rec.fillStyle = theme.textCol;
  rec.textAlign = "center";
  rec.fillText(`${bpm} BPM`, cx, y + 166);
  rec.textAlign = "start";

  const playBtn: SurfaceButtonDef = {
    id: "metronome-play",
    x: x + 10,
    y: y + 176,
    w: 76,
    h: 26,
    label: isPlaying ? "■ Stop" : "▶ Play",
    ariaLabel: isPlaying ? "Stop playback" : "Start playback",
    primary: !isPlaying,
    active: isPlaying,
  };
  const loopBtn: SurfaceButtonDef = {
    id: "metronome-loop",
    x: x + 90,
    y: y + 176,
    w: 28,
    h: 26,
    label: "↻",
    ariaLabel: "Toggle loop playback",
  };
  const minusBtn: SurfaceButtonDef = {
    id: "metronome-bpm-minus",
    x: x + 122,
    y: y + 176,
    w: 20,
    h: 26,
    label: "−",
    ariaLabel: "Decrease tempo BPM",
  };
  const plusBtn: SurfaceButtonDef = {
    id: "metronome-bpm-plus",
    x: x + 146,
    y: y + 176,
    w: 20,
    h: 26,
    label: "+",
    ariaLabel: "Increase tempo BPM",
  };
  const clickBtn: SurfaceButtonDef = {
    id: "metronome-click",
    x: x + 10,
    y: y + 208,
    w: 88,
    h: 24,
    label: clickEnabled ? "🔔 Click On" : "🔕 Click",
    ariaLabel: clickEnabled ? "Turn metronome click off" : "Turn metronome click on",
    active: clickEnabled,
  };
  const tapBtn: SurfaceButtonDef = {
    id: "metronome-tap",
    x: x + 102,
    y: y + 208,
    w: 64,
    h: 24,
    label: "Tap BPM",
    ariaLabel: "Tap tempo",
  };

  return { playBtn, loopBtn, minusBtn, plusBtn, clickBtn, tapBtn, weightRect };
}

export const INST_RACK_W = 176;

export function computeInstrumentRackLayout(
  x: number,
  y: number,
  activeInstrumentIds: readonly PortableInstrumentId[],
  playbackInstrumentId: PortableInstrumentId,
): {
  readonly height: number;
  readonly items: readonly {
    readonly id: PortableInstrumentId;
    readonly shortName: string;
    readonly isActive: boolean;
    readonly isPlaybackVoice: boolean;
    readonly btn: SurfaceButtonDef;
    readonly voiceBtn: SurfaceButtonDef;
  }[];
} {
  const rowH = 30;
  const gap = 4;
  const topPad = 30;
  const items = PORTABLE_INSTRUMENTS.map((inst, idx) => {
    const ry = y + topPad + idx * (rowH + gap);
    const isActive = activeInstrumentIds.includes(inst.id);
    const isPlaybackVoice = playbackInstrumentId === inst.id;
    return {
      id: inst.id,
      shortName: inst.shortName,
      isActive,
      isPlaybackVoice,
      btn: {
        id: `rack-inst:${inst.id}`,
        x: x + 8,
        y: ry,
        w: isActive ? INST_RACK_W - 44 : INST_RACK_W - 16,
        h: rowH,
        label: inst.shortName,
        ariaLabel: `Toggle ${inst.name}`,
        active: isActive,
      },
      voiceBtn: {
        id: `rack-voice:${inst.id}`,
        x: x + INST_RACK_W - 32,
        y: ry + 2,
        w: 24,
        h: rowH - 4,
        label: isPlaybackVoice ? "🔊" : "○",
        ariaLabel: `Set ${inst.name} as playback sound`,
        active: isPlaybackVoice,
      },
    };
  });
  return {
    height: topPad + items.length * (rowH + gap) + 8,
    items,
  };
}

export function drawInstrumentRackChrome(
  rec: RecordingContext,
  x: number,
  y: number,
  height: number,
  theme: SurfaceTheme,
): void {
  rec.beginPath();
  rec.roundRect(x, y, INST_RACK_W, height, 12);
  rec.fillStyle = theme.cardBg;
  rec.fill();
  rec.strokeStyle = theme.borderCol;
  rec.lineWidth = 1.2;
  rec.stroke();

  rec.font = `700 11px ${FONT}`;
  rec.fillStyle = theme.mutedCol;
  rec.fillText("⠿ INSTRUMENTS", x + 10, y + 19);
}

export const SCORE_TOOLBAR_H = 38;
export const SCORE_PARTS_ROW_H = 32;

export function computeScoreTopBarButtons(opts: {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly studioMode: StudioMode;
  readonly viewMode: ScoreViewMode;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly namingSystem: NamingSystem;
  readonly showStaffLabels: boolean;
  readonly showInstrumentLabels: boolean;
  readonly openSurfaceCard: "songs" | "export" | null;
  readonly dark: boolean;
}): SurfaceButtonDef[] {
  const {
    x,
    y,
    w,
    studioMode,
    viewMode,
    canUndo,
    canRedo,
    namingSystem,
    showStaffLabels,
    showInstrumentLabels,
    openSurfaceCard,
    dark,
  } = opts;
  const buttons: SurfaceButtonDef[] = [];
  const by = y + 6;
  const bh = 26;
  let cx = x + 10;

  // Mode tabs on left
  const modes: readonly [StudioMode, string, number][] = [
    ["compose", "Compose", 64],
    ["practice", "Practice", 58],
    ["find", "Find", 40],
    ["ear", "Ear", 34],
    ["rhythm", "Rhythm", 54],
    ["scales", "Scales", 50],
  ];
  for (const [id, label, bw] of modes) {
    buttons.push({
      id: `surface-mode:${id}`,
      x: cx,
      y: by,
      w: bw,
      h: bh,
      label,
      ariaLabel: `Switch to ${label} mode`,
      primary: studioMode === id,
    });
    cx += bw + 3;
  }

  cx += 6;
  // View mode tabs
  const views: readonly [ScoreViewMode, string, number][] = [
    ["staff", "Staff", 42],
    ["piano-roll", "Roll", 36],
    ["overlay", "Overlay", 54],
  ];
  for (const [vid, label, bw] of views) {
    buttons.push({
      id: `surface-view:${vid}`,
      x: cx,
      y: by,
      w: bw,
      h: bh,
      label,
      ariaLabel: `${label} view`,
      active: viewMode === vid,
    });
    cx += bw + 3;
  }

  // Right-aligned utility controls on the same surface bar
  const rightSpecs: readonly {
    id: string;
    label: string;
    ariaLabel: string;
    w: number;
    active?: boolean;
    disabled?: boolean;
  }[] = [
    { id: "surface-undo", label: "↶", ariaLabel: "Undo (Ctrl/Cmd+Z)", w: 26, disabled: !canUndo },
    {
      id: "surface-redo",
      label: "↷",
      ariaLabel: "Redo (Ctrl/Cmd+Shift+Z)",
      w: 26,
      disabled: !canRedo,
    },
    {
      id: "surface-songs",
      label: "Songs",
      ariaLabel: "Open Songbook and Import",
      w: 50,
      active: openSurfaceCard === "songs",
    },
    {
      id: "surface-export",
      label: "Export",
      ariaLabel: "Open Export options",
      w: 50,
      active: openSurfaceCard === "export",
    },
    {
      id: "surface-naming",
      label: namingSystem === "solfege" ? "Do" : "C",
      ariaLabel: "Toggle Letters and Solfege naming",
      w: 28,
      active: namingSystem === "solfege",
    },
    {
      id: "surface-staff-labels",
      label: "Lbl",
      ariaLabel: "Toggle staff note labels",
      w: 32,
      active: showStaffLabels,
    },
    {
      id: "surface-inst-labels",
      label: "Inst",
      ariaLabel: "Toggle instrument hole and note labels",
      w: 34,
      active: showInstrumentLabels,
    },
    {
      id: "surface-theme",
      label: dark ? "☀" : "☾",
      ariaLabel: "Toggle light and dark theme",
      w: 26,
    },
    { id: "surface-fit", label: "Fit", ariaLabel: "Fit canvas view", w: 30 },
  ];

  let rx = x + w - 10;
  for (let i = rightSpecs.length - 1; i >= 0; i--) {
    const spec = rightSpecs[i]!;
    rx -= spec.w;
    buttons.push({
      id: spec.id,
      x: rx,
      y: by,
      w: spec.w,
      h: bh,
      label: spec.label,
      ariaLabel: spec.ariaLabel,
      active: spec.active,
      disabled: spec.disabled,
    });
    rx -= 3;
  }

  return buttons;
}

export function computeInlineNoteStripButtons(opts: {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly selectedEvent: EditableEvent;
  readonly selectedCount: number;
  readonly canTie: boolean;
  readonly canMerge: boolean;
}): SurfaceButtonDef[] {
  const { x, y, selectedEvent, canTie, canMerge } = opts;
  const by = y + 5;
  const bh = 24;
  const isNote = selectedEvent.kind === "note";
  const activeAcc = selectedEvent.writtenPitch?.accidental ?? "natural";
  const activeDyn = dynamicMarkingForVelocity(selectedEvent.velocity);
  const buttons: SurfaceButtonDef[] = [];
  let cx = x + 172;

  const push = (id: string, label: string, w: number, extra?: Partial<SurfaceButtonDef>) => {
    buttons.push({ id, x: cx, y: by, w, h: bh, label, ...extra });
    cx += w + 3;
  };

  push("inline-pitch-up", "↑", 24, { ariaLabel: "Pitch up", disabled: !isNote });
  push("inline-pitch-down", "↓", 24, { ariaLabel: "Pitch down", disabled: !isNote });
  push("inline-acc-flat", "♭", 24, {
    ariaLabel: "Flat",
    active: isNote && activeAcc === "flat",
    disabled: !isNote,
  });
  push("inline-acc-natural", "♮", 24, {
    ariaLabel: "Natural",
    active: isNote && activeAcc !== "flat" && activeAcc !== "sharp",
    disabled: !isNote,
  });
  push("inline-acc-sharp", "♯", 24, {
    ariaLabel: "Sharp",
    active: isNote && activeAcc === "sharp",
    disabled: !isNote,
  });
  cx += 4;
  for (const preset of DURATION_PRESETS.filter((p) =>
    ["1/1", "1/2", "1/4", "1/8", "1/16"].includes(p.id),
  )) {
    push(`inline-dur:${preset.ticks}`, preset.id, 34, {
      ariaLabel: `Duration ${preset.id}`,
      active: selectedEvent.durationTick === preset.ticks,
    });
  }
  cx += 4;
  push("inline-tie", "Tie", 32, {
    ariaLabel: "Toggle tie",
    active: Boolean(selectedEvent.tieOut),
    disabled: !canTie,
  });
  push("inline-rest", isNote ? "Rest" : "Note", 42, {
    ariaLabel: isNote ? "Convert to Rest" : "Convert to Note",
  });
  push("inline-split", "Split", 38, { ariaLabel: "Split event" });
  push("inline-merge", "Merge", 46, { ariaLabel: "Merge selected", disabled: !canMerge });
  push("inline-dup", "Dup", 36, { ariaLabel: "Duplicate selection" });
  push("inline-dyn-cycle", `${activeDyn}`, 30, {
    ariaLabel: `Cycle dynamic (${activeDyn})`,
    disabled: !isNote,
    active: activeDyn !== "mf",
  });
  push("inline-delete", "Del", 34, { ariaLabel: "Delete event" });

  return buttons;
}

export const TRAINER_SURFACE_H = 88;

export function drawTrainerSurfaceChromeAndButtons(
  rec: RecordingContext,
  opts: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly mode: StudioMode;
    readonly state: StudioPracticeControllerState;
    readonly theme: SurfaceTheme;
  },
): SurfaceButtonDef[] {
  const { x, y, w, mode, state, theme } = opts;
  const buttons: SurfaceButtonDef[] = [];

  rec.beginPath();
  rec.roundRect(x, y, w, TRAINER_SURFACE_H, 12);
  rec.fillStyle = theme.cardBg;
  rec.fill();
  rec.strokeStyle = theme.borderCol;
  rec.lineWidth = 1.2;
  rec.stroke();

  // Left section: Analog Chromatic Needle Tuner + Input selector (w = 294)
  const tunerW = 294;
  rec.beginPath();
  rec.moveTo(x + tunerW, y + 8);
  rec.lineTo(x + tunerW, y + TRAINER_SURFACE_H - 8);
  rec.strokeStyle = theme.borderCol;
  rec.lineWidth = 1;
  rec.stroke();

  rec.font = `700 10.5px ${FONT}`;
  rec.fillStyle = theme.mutedCol;
  rec.fillText("⠿ INPUT & TUNER", x + 10, y + 17);

  // Input source buttons
  const inY = y + 24;
  buttons.push(
    {
      id: "tr-in:touch",
      x: x + 10,
      y: inY,
      w: 76,
      h: 24,
      label: "Instrument",
      active: state.inputSource === "touch",
    },
    {
      id: "tr-in:mic",
      x: x + 89,
      y: inY,
      w: 58,
      h: 24,
      label: state.micEnabled ? "■ Mic" : "🎙 Mic",
      primary: state.micEnabled,
      active: state.inputSource === "mic" && !state.micEnabled,
    },
    {
      id: "tr-in:midi",
      x: x + 150,
      y: inY,
      w: 68,
      h: 24,
      label: `MIDI (${state.midiDeviceCount})`,
      active: state.inputSource === "midi",
    },
    {
      id: "tr-mic-sens",
      x: x + 221,
      y: inY,
      w: 62,
      h: 24,
      label: `Sens: ${state.micSensitivity[0]!.toUpperCase()}`,
    },
  );

  // Mini analog needle gauge inside tuner box
  const gx = x + 12;
  const gy = y + 58;
  const gw = 160;
  rec.font = `700 14px ${FONT}`;
  rec.fillStyle = state.tunerActive ? theme.playingCol : theme.textCol;
  rec.fillText(state.tunerNoteLabel, gx, gy + 14);

  const barX = gx + 42;
  const barW = gw;
  rec.beginPath();
  rec.roundRect(barX, gy + 4, barW, 8, 4);
  rec.fillStyle = theme.dark ? "#222623" : "#ece9df";
  rec.fill();

  // Center tick
  rec.beginPath();
  rec.moveTo(barX + barW / 2, gy + 1);
  rec.lineTo(barX + barW / 2, gy + 15);
  rec.strokeStyle = theme.mutedCol;
  rec.lineWidth = 1.2;
  rec.stroke();

  // Live needle dot
  const clampedCents = Math.max(-50, Math.min(50, state.tunerCents));
  const needleX = barX + ((clampedCents + 50) / 100) * barW;
  rec.beginPath();
  rec.arc(needleX, gy + 8, 5, 0, Math.PI * 2);
  rec.fillStyle = state.tunerActive
    ? Math.abs(clampedCents) <= 12
      ? theme.playingCol
      : theme.targetCol
    : theme.mutedCol;
  rec.fill();

  rec.font = `600 10.5px ${FONT}`;
  rec.fillStyle = theme.mutedCol;
  rec.fillText(state.tunerStatusText, barX + barW + 8, gy + 12);

  // Right section: Mode-specific controls & live status
  let rx = x + tunerW + 14;
  const row1Y = y + 14;
  const row2Y = y + 56;
  const pushR = (id: string, label: string, bw: number, extra?: Partial<SurfaceButtonDef>) => {
    buttons.push({ id, x: rx, y: row1Y, w: bw, h: 28, label, ...extra });
    rx += bw + 6;
  };

  if (mode === "practice") {
    pushR("tr-prac-step", "Wait for me", 84, { active: state.practiceStyle === "step" });
    pushR("tr-prac-rt", "In time", 60, { active: state.practiceStyle === "realtime" });
    if (state.practiceStyle === "step") {
      pushR("tr-prac-policy", `Policy: ${state.mistakePolicy}`, 136);
    }
    pushR("tr-prac-toggle", state.practiceRunning ? "■ Stop" : "▶ Start Practice", 112, {
      primary: !state.practiceRunning,
      active: state.practiceRunning,
    });
    rec.font = `600 12px ${FONT}`;
    rec.fillStyle = theme.textCol;
    const extra = state.takeSummary ? ` · ${state.takeSummary}` : "";
    rec.fillText(`${state.practiceStatus}${extra}`, x + tunerW + 14, row2Y + 14);
  } else if (mode === "find") {
    rec.font = `700 16px ${FONT}`;
    rec.fillStyle = theme.accentCol;
    rec.fillText(`Target: ${state.findTargetLabel}`, rx, row1Y + 19);
    rx += 112;
    pushR("tr-find-listen", "🔊 Listen", 76, { primary: true });
    pushR("tr-find-range", `Range: ${state.findRange}`, 108);
    pushR("tr-find-acc", `${state.findAccidentals}`, 82);
    rec.font = `600 12px ${FONT}`;
    rec.fillStyle = theme.textCol;
    rec.fillText(
      `Hits: ${state.findHits}/${state.findAttempts}  ·  ${state.findFeedback}`,
      x + tunerW + 14,
      row2Y + 14,
    );
  } else if (mode === "ear") {
    pushR("tr-ear-listen", `🔊 Listen (${state.earTargetCount})`, 94, { primary: true });
    pushR("tr-ear-new", "New Motif", 78);
    pushR("tr-ear-reveal", "Reveal", 58);
    pushR("tr-ear-mode", state.earMode === "relative" ? "Relative" : "Absolute", 72);
    pushR("tr-ear-scale", state.earScale, 118);
    pushR("tr-ear-stream", state.earStreaming ? "Stream ✓" : "Stream", 72, {
      active: state.earStreaming,
    });
    rec.font = `600 12px ${FONT}`;
    rec.fillStyle = theme.textCol;
    const ans = state.earRevealed ? `  ·  Answer: ${state.earRevealedText}` : "";
    rec.fillText(
      `Streak: ${state.earStreak} · Done: ${state.earCompleted}${ans}  ·  ${state.earFeedback}`,
      x + tunerW + 14,
      row2Y + 14,
    );
  } else if (mode === "rhythm") {
    pushR("tr-rhy-diff", `Diff: ${state.rhythmDifficulty}`, 82);
    pushR("tr-rhy-meter", state.rhythmMeter, 46);
    pushR("tr-rhy-pitch", state.rhythmPitchPolicy === "fixed" ? "Fixed C4" : "Any Pitch", 76);
    pushR("tr-rhy-gen", "Generate Rhythm", 116, { primary: true });
    pushR("tr-rhy-preset", "Next Preset", 84);
    pushR("tr-prac-toggle", state.practiceRunning ? "■ Stop" : "▶ Practice", 82, {
      active: state.practiceRunning,
    });
    rec.font = `600 12px ${FONT}`;
    rec.fillStyle = theme.textCol;
    rec.fillText(state.practiceStatus, x + tunerW + 14, row2Y + 14);
  } else if (mode === "scales") {
    pushR("tr-scale-root", `Root ${state.scaleRootName}`, 68);
    pushR("tr-scale-formula", state.scaleFormulaLabel, 134);
    pushR("tr-scale-play", "🔊 Play", 66);
    pushR("tr-scale-load", "Load Score", 82, { primary: true });
    pushR("tr-scale-constraint", `🎯 ${state.constraintTitle.slice(0, 14)}`, 112);
    pushR("tr-scale-call", `🎺 Call`, 58);
    rec.font = `600 12px ${FONT}`;
    rec.fillStyle = theme.textCol;
    rec.fillText(state.scaleNotesText, x + tunerW + 14, row2Y + 14);
  }

  return buttons;
}

export interface SongbookCandidateItem {
  readonly id: string;
  readonly label: string;
  readonly noteCount: number;
}

export function drawSongbookSurfaceChromeAndButtons(
  rec: RecordingContext,
  x: number,
  y: number,
  theme: SurfaceTheme,
  opts?: {
    readonly candidates?: readonly SongbookCandidateItem[];
    readonly selectedCandidateId?: string;
  },
): SurfaceButtonDef[] {
  const entries = Object.entries(SONGS);
  const candidates = (opts?.candidates ?? []).slice(0, 6);
  const hasMultiTracks = candidates.length > 1;
  const w = 260;
  const rowH = 26;
  const tracksBlockH = hasMultiTracks ? 56 + candidates.length * (rowH + 3) : 0;
  const h = 76 + tracksBlockH + entries.length * (rowH + 3);

  rec.beginPath();
  rec.roundRect(x, y, w, h, 12);
  rec.fillStyle = theme.cardBg;
  rec.fill();
  rec.strokeStyle = theme.accentCol;
  rec.lineWidth = 1.5;
  rec.stroke();

  rec.font = `700 11.5px ${FONT}`;
  rec.fillStyle = theme.textCol;
  rec.fillText("⠿ SONGBOOK & IMPORT", x + 12, y + 21);

  const buttons: SurfaceButtonDef[] = [
    {
      id: "card-close",
      x: x + w - 30,
      y: y + 6,
      w: 22,
      h: 22,
      label: "×",
      ariaLabel: "Close Songbook",
    },
    {
      id: "songbook-open-file",
      x: x + 10,
      y: y + 32,
      w: w - 20,
      h: 28,
      label: "Open MIDI / MusicXML / WAV / JSON…",
      primary: true,
    },
  ];

  let cy = y + 68;
  if (hasMultiTracks) {
    rec.font = `700 10px ${FONT}`;
    rec.fillStyle = theme.mutedCol;
    rec.fillText(`IMPORTED TRACKS (${candidates.length})`, x + 12, cy + 10);
    cy += 16;
    buttons.push({
      id: "songbook-load-all",
      x: x + 10,
      y: cy,
      w: w - 20,
      h: 26,
      label: `+ Load All ${candidates.length} Tracks as Parts`,
      ariaLabel: "Load all imported tracks as stacked parts",
      active: true,
    });
    cy += 32;
    for (const cand of candidates) {
      const shortTitle = cand.label.length > 22 ? `${cand.label.slice(0, 21)}…` : cand.label;
      buttons.push({
        id: `songbook-cand:${cand.id}`,
        x: x + 10,
        y: cy,
        w: w - 20,
        h: rowH,
        label: `${shortTitle} (${cand.noteCount})`,
        ariaLabel: `Select track ${cand.label}`,
        active: opts?.selectedCandidateId === cand.id,
      });
      cy += rowH + 3;
    }
    cy += 6;
  }

  entries.forEach(([key, song], idx) => {
    buttons.push({
      id: `songbook-load:${key}`,
      x: x + 10,
      y: cy + idx * (rowH + 3),
      w: w - 20,
      h: rowH,
      label: `♫ ${song.title}`,
      ariaLabel: `Load ${song.title}`,
    });
  });

  return buttons;
}

export function drawExportSurfaceChromeAndButtons(
  rec: RecordingContext,
  x: number,
  y: number,
  partCount: number,
  theme: SurfaceTheme,
): SurfaceButtonDef[] {
  const w = 224;
  const h = 212;

  rec.beginPath();
  rec.roundRect(x, y, w, h, 12);
  rec.fillStyle = theme.cardBg;
  rec.fill();
  rec.strokeStyle = theme.accentCol;
  rec.lineWidth = 1.5;
  rec.stroke();

  rec.font = `700 11.5px ${FONT}`;
  rec.fillStyle = theme.textCol;
  rec.fillText(partCount > 1 ? `⠿ EXPORT (${partCount} PARTS)` : "⠿ EXPORT", x + 12, y + 21);

  return [
    {
      id: "card-close",
      x: x + w - 30,
      y: y + 6,
      w: 22,
      h: 22,
      label: "×",
      ariaLabel: "Close Export",
    },
    {
      id: "export-mid",
      x: x + 10,
      y: y + 36,
      w: w - 20,
      h: 28,
      label: "Standard MIDI (.mid)",
      primary: true,
    },
    { id: "export-xml", x: x + 10, y: y + 70, w: w - 20, h: 28, label: "MusicXML 4.0 (.musicxml)" },
    { id: "export-abc", x: x + 10, y: y + 104, w: w - 20, h: 28, label: "ABC Notation (.abc)" },
    { id: "export-json", x: x + 10, y: y + 138, w: w - 20, h: 28, label: "Project File (.json)" },
    { id: "export-trainer", x: x + 10, y: y + 172, w: w - 20, h: 28, label: "Legacy Trainer →" },
  ];
}

export const DYNAMIC_ORDER: readonly DynamicMarking[] = ["pp", "p", "mp", "mf", "f", "ff"];

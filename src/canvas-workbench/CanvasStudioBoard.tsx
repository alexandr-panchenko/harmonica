import { useEffect, useMemo, useRef, useState } from "react";
import type { RecordingContext } from "canvas-ir";
import { fillFitted, fixedTheme, snapControls, snapSettings } from "@canvas-ir/toolkit";
import { BoardStage, useBoard } from "@canvas-ir/toolkit/react";
import type { PlaybackVoiceFamily } from "../audio/PlaybackEngine";
import { useWebMidi } from "../audio/useWebMidi";
import { drawPortableInstrumentToCanvasIr } from "../instruments/instrumentCanvasRenderer";
import {
  PORTABLE_INSTRUMENTS,
  getPortableInstrumentProfile,
  getPrimaryInstrumentPlacement,
  type PortableInstrumentId,
} from "../instruments/instrumentProfiles";
import {
  SKEUOMORPHIC_ASSETS,
  computeInstrumentPillControls,
  computeSkeuomorphicHitZones,
  drawSkeuomorphicInstrumentToCanvasIr,
  getSkeuomorphicAssetSpec,
  resolveInstrumentAssetUrl,
  type SkeuomorphicHitZone,
} from "../instruments/skeuomorphicInstrumentCanvas";
import type { WrittenPitch } from "../music/melody";
import { teachingNoteName, type NamingSystem } from "../music/naming";
import { noteName } from "../music/pitch";
import type { StudioMode, StudioPracticeVisualState } from "../score-import/StudioPracticeDock";
import {
  formatWrittenPitch,
  midiFromWrittenPitch,
  writtenPitchFromMidiAndPolicy,
} from "../score-editor/EditableArrangement";
import {
  CANONICAL_PPQ,
  DURATION_PRESETS,
  VELOCITY_FOR_DYNAMIC,
  dynamicMarkingForVelocity,
  type DynamicMarking,
  type EditCommand,
  type EditableArrangement,
  type EditableEvent,
} from "../score-editor/editorTypes";
import { getArrangementMeasureCount } from "../score-editor/serialization";
import { measureTicksForMeter } from "../score-editor/validation";
import {
  drawEngravedChromeToCanvasIr,
  drawEngravedEventGroupToCanvasIr,
  engraveArrangementToCanvasIrVectors,
  findActiveEventAtBeat,
  type EngravedEventVectorGroup,
  type EngravedVectorScore,
} from "./abcCanvasEngraver";
import {
  computeEngravedEventDurationSpan,
  computePianoRollLayout,
  drawDraggableNoteTokenToCanvasIr,
  drawPianoRollBarToCanvasIr,
  drawPianoRollGhostPartsToCanvasIr,
  drawPianoRollGridToCanvasIr,
  drawPianoRollKeyToCanvasIr,
  drawPianoRollLeftStartHandleToCanvasIr,
  drawPianoRollPlayheadToCanvasIr,
  drawPianoRollResizeHandleToCanvasIr,
  drawPianoRollVelocityLaneToCanvasIr,
  drawPianoRollVelocityStemToCanvasIr,
  drawStaffMidiOverlayToCanvasIr,
  pianoRollPointToMidiAndTick,
  resolvePianoRollReorderTarget,
  resolveStaffReorderTarget,
  snapDurationTick,
  staffPointToMidiAndSlot,
  type PianoRollLayout,
  type ReorderTarget,
  type ScoreViewMode,
  type StaffInsertSlot,
} from "./pianoRollCanvas";

export interface StudioScorePartView {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly instrumentId: PortableInstrumentId;
  readonly muted: boolean;
  readonly arrangement: EditableArrangement;
}

export interface CanvasStudioBoardProps {
  readonly arrangement: EditableArrangement;
  readonly parts: readonly StudioScorePartView[];
  readonly activePartId: string;
  readonly activeInstrumentIds: readonly PortableInstrumentId[];
  readonly playbackInstrumentId: PortableInstrumentId;
  readonly viewMode: ScoreViewMode;
  readonly layoutMode?: "stack" | "side";
  readonly selectedEventIds: readonly string[];
  readonly outOfRangeEventIds: ReadonlySet<string>;
  readonly playheadBeat: number | undefined;
  readonly isPlaying: boolean;
  readonly dark: boolean;
  readonly studioMode?: StudioMode;
  readonly namingSystem?: NamingSystem;
  readonly showHoleNumbers?: boolean;
  readonly showNoteNames?: boolean;
  readonly showStaffLabels?: boolean;
  readonly practiceVisualState?: StudioPracticeVisualState;
  readonly onToggleInstrument: (instrumentId: PortableInstrumentId) => void;
  readonly onSelectPlaybackInstrument: (instrumentId: PortableInstrumentId) => void;
  readonly onSelectPart: (partId: string, eventId?: string) => void;
  readonly onInputFromInstrument: (
    instrumentId: PortableInstrumentId,
    midi: number,
    writtenPitch: WrittenPitch,
    voiceFamily: PlaybackVoiceFamily,
  ) => void;
  readonly onSelectEvent: (eventId: string, shiftKey: boolean) => void;
  readonly onSelectEvents?: (eventIds: string[]) => void;
  readonly onCopySelection?: () => void;
  readonly onPasteSelection?: () => void;
  readonly onDuplicateSelection?: () => void;
  readonly canPaste?: boolean;
  readonly onExecuteCommand: (command: EditCommand, targetPartId?: string) => void;
  readonly onAuditionNote: (midi: number, voiceFamily?: PlaybackVoiceFamily) => void;
  readonly onWebMidiStatusChange?: (info: {
    status: string;
    deviceCount: number;
    activeNotes: readonly number[];
  }) => void;
}

const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif";
const CARD_WIDTH = 920;
const CARD_X = 60;
const NOTE_TRAY_Y = 12;
const NOTE_TRAY_H = 56;
const SCORE_CARD_Y = NOTE_TRAY_Y + NOTE_TRAY_H + 10;
const TITLE_BAR_H = 34;
const PIANO_ROLL_CONTENT_H = 250;
const INST_CARD_H = 204;
const CARD_GAP = 14;
const PART_LABEL_GUTTER = 114;
const PART_LANE_GAP = 6;
const MEASURES_PER_SYSTEM = 4;
const SYSTEM_GAP = 22;

function stripSystemSuffix(raw: string): string {
  const idx = raw.indexOf("@s");
  return idx >= 0 ? raw.slice(0, idx) : raw;
}

const TRAY_NOTES = [
  { id: "palette-note:3840", ticks: 3840, kind: "note" as const, label: "1/1", name: "Whole note" },
  { id: "palette-note:1920", ticks: 1920, kind: "note" as const, label: "1/2", name: "Half note" },
  { id: "palette-note:960", ticks: 960, kind: "note" as const, label: "1/4", name: "Quarter note" },
  { id: "palette-note:480", ticks: 480, kind: "note" as const, label: "1/8", name: "Eighth note" },
  { id: "palette-note:240", ticks: 240, kind: "note" as const, label: "1/16", name: "16th note" },
  {
    id: "palette-rest:960",
    ticks: 960,
    kind: "rest" as const,
    label: "Rest",
    name: "Quarter rest",
  },
] as const;

const TRAY_ACCIDENTALS = [
  { id: "tray-accidental:flat", value: "flat" as const, glyph: "♭", name: "Flat" },
  { id: "tray-accidental:natural", value: "natural" as const, glyph: "♮", name: "Natural" },
  { id: "tray-accidental:sharp", value: "sharp" as const, glyph: "♯", name: "Sharp" },
] as const;

function applyAccidentalToNaturalMidi(
  naturalMidi: number,
  accidental: "flat" | "natural" | "sharp",
): { midi: number; writtenPitch: WrittenPitch } {
  const base = writtenPitchFromMidiAndPolicy(
    naturalMidi,
    accidental === "flat" ? "flats" : "sharps",
  );
  const writtenPitch: WrittenPitch = {
    step: base.step,
    octave: base.octave,
    accidental: accidental === "natural" ? undefined : accidental,
  };
  return { midi: midiFromWrittenPitch(writtenPitch), writtenPitch };
}

interface TaggedInstrumentHitZone extends SkeuomorphicHitZone {
  readonly instrumentId: PortableInstrumentId;
  readonly voiceFamily: PlaybackVoiceFamily;
}

interface InstrumentPillActionHit {
  readonly instrumentId: PortableInstrumentId;
  readonly action: "sound" | "remove";
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface EngravedPartLane {
  readonly systemIndex: number;
  readonly startMeasure: number;
  readonly endMeasure: number;
  readonly part: StudioScorePartView;
  readonly engraved: EngravedVectorScore | null;
  readonly laneTop: number;
  readonly laneHeight: number;
  readonly staffX: number;
  readonly staffY: number;
  readonly staffWidth: number;
}

export function CanvasStudioBoard({
  arrangement,
  parts,
  activePartId,
  activeInstrumentIds,
  playbackInstrumentId,
  viewMode,
  layoutMode = "stack",
  selectedEventIds,
  outOfRangeEventIds,
  playheadBeat,
  isPlaying,
  dark,
  studioMode = "compose",
  namingSystem = "letters",
  showHoleNumbers = true,
  showNoteNames = true,
  showStaffLabels = false,
  practiceVisualState,
  onToggleInstrument,
  onSelectPlaybackInstrument,
  onSelectPart,
  onInputFromInstrument,
  onSelectEvent,
  onSelectEvents,
  onDuplicateSelection,
  onExecuteCommand,
  onAuditionNote,
}: CanvasStudioBoardProps) {
  const [trayAccidental, setTrayAccidental] = useState<"flat" | "natural" | "sharp">("natural");
  const [editPillCollapsed, setEditPillCollapsed] = useState(false);
  const [showExpressionPanel, setShowExpressionPanel] = useState(false);
  const [marqueeBox, setMarqueeBox] = useState<{
    surface: "staff" | "piano-roll";
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);
  const [prStartDrag, setPrStartDrag] = useState<{
    eventId: string;
    offsetTick: number;
    previewOffsetX: number;
  } | null>(null);
  const [prVelocityDrag, setPrVelocityDrag] = useState<{
    eventId: string;
    velocity: number;
  } | null>(null);
  const [selectionStretch, setSelectionStretch] = useState<{
    eventIds: readonly string[];
    scaleFactor: number;
    anchorStartX: number;
    baseWidth: number;
    previewDeltaX: number;
    y: number;
    height: number;
  } | null>(null);
  const [dragPreview, setDragPreview] = useState<{
    eventId: string;
    deltaSteps: number;
    deltaX?: number;
    deleteIntent?: boolean;
    previewLabel?: string;
    reorderTarget?: ReorderTarget | null;
  } | null>(null);
  const [staffResize, setStaffResize] = useState<{
    eventId: string;
    durationTick: number;
    previewDeltaX: number;
  } | null>(null);
  const [pianoRollDrag, setPianoRollDrag] = useState<{
    eventId: string;
    deltaSemitones: number;
    deltaX?: number;
    deleteIntent?: boolean;
    reorderTarget?: ReorderTarget | null;
  } | null>(null);
  const [pianoRollResize, setPianoRollResize] = useState<{
    eventId: string;
    durationTick: number;
    gateRatio?: number;
  } | null>(null);
  const [paletteGhost, setPaletteGhost] = useState<{
    tokenId: string;
    kind: "note" | "rest";
    durationTick: number;
    worldX: number;
    worldY: number;
    staffSlot: (StaffInsertSlot & { readonly writtenPitch?: WrittenPitch }) | null;
    prTarget: { readonly midi: number; readonly tick: number } | null;
  } | null>(null);

  const mountedDynamicIdsRef = useRef<Set<string>>(new Set());
  const shiftKeyHeldRef = useRef(false);
  const altKeyHeldRef = useRef(false);
  const exprSliderDraggingRef = useRef(false);
  const syncingBoardSelectionRef = useRef(false);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      shiftKeyHeldRef.current = ev.shiftKey;
      altKeyHeldRef.current = ev.altKey;
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, []);

  const playbackInstrument = useMemo(
    () => getPortableInstrumentProfile(playbackInstrumentId),
    [playbackInstrumentId],
  );
  const activeProfiles = useMemo(
    () => activeInstrumentIds.map((id) => getPortableInstrumentProfile(id)),
    [activeInstrumentIds],
  );

  const webMidi = useWebMidi({
    onNoteOn: (note) => {
      onAuditionNote(note.midi);
    },
  });

  // Live playing event (when playing) OR primary selected event (when paused)
  const playingEvent = useMemo(
    () => (isPlaying ? findActiveEventAtBeat(arrangement, playheadBeat) : undefined),
    [arrangement, isPlaying, playheadBeat],
  );
  const selectedEvent: EditableEvent | undefined = useMemo(
    () =>
      arrangement.events.find((e) => e.id === selectedEventIds[0]) ??
      arrangement.events.find((e) => e.kind === "note") ??
      arrangement.events[0],
    [arrangement.events, selectedEventIds],
  );

  const visualizedEvent = playingEvent ?? selectedEvent;
  const visualizedMidi = visualizedEvent?.kind === "note" ? visualizedEvent.midi : undefined;
  const selectedPlacement = useMemo(
    () =>
      selectedEvent?.kind === "note" && selectedEvent.midi !== undefined
        ? getPrimaryInstrumentPlacement(playbackInstrument, selectedEvent.midi)
        : null,
    [playbackInstrument, selectedEvent],
  );

  const [trayOffset, setTrayOffset] = useState({ x: 0, y: 0 });
  const [scoreOffset, setScoreOffset] = useState({ x: 0, y: 0 });
  const [instOffsets, setInstOffsets] = useState<Record<string, { x: number; y: number }>>({});
  const [imageLoadTick, setImageLoadTick] = useState(0);
  const skeuoImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const instHitZonesRef = useRef<readonly TaggedInstrumentHitZone[]>([]);
  const instPillActionsRef = useRef<readonly InstrumentPillActionHit[]>([]);

  // Preload standalone transparent skeuomorphic instrument WebP assets once locally
  useEffect(() => {
    if (typeof Image === "undefined") return;
    let cancelled = false;
    for (const spec of Object.values(SKEUOMORPHIC_ASSETS)) {
      if (skeuoImagesRef.current.has(spec.assetKey)) continue;
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        if (cancelled) return;
        skeuoImagesRef.current.set(spec.assetKey, img);
        skeuoImagesRef.current.set(img.src, img);
        skeuoImagesRef.current.set(resolveInstrumentAssetUrl(spec.relativePath), img);
        setImageLoadTick((t) => t + 1);
      };
      img.src = resolveInstrumentAssetUrl(spec.relativePath);
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const isComposeMode = studioMode === "compose";
  const scoreCardX = CARD_X + scoreOffset.x;
  const scoreCardY = (isComposeMode ? SCORE_CARD_Y : NOTE_TRAY_Y) + scoreOffset.y;
  const isMultiPart = parts.length > 1;

  // Compile real abcjs SVG for every part directly into native CanvasIR vector commands,
  // wrapping multi-part scores system-by-system (all parts move to the next line together!)
  const rawPartEngravings = useMemo(() => {
    const staffWidth = isMultiPart ? CARD_WIDTH - PART_LABEL_GUTTER - 22 : CARD_WIDTH - 28;
    const list: readonly StudioScorePartView[] =
      parts.length > 0
        ? parts
        : [
            {
              id: activePartId,
              label: "Part 1",
              color: "#1b5293",
              instrumentId: playbackInstrumentId,
              muted: false,
              arrangement,
            },
          ];

    if (!isMultiPart) {
      const part = list[0]!;
      let eng: EngravedVectorScore | null = null;
      try {
        eng = engraveArrangementToCanvasIrVectors(part.arrangement, { width: staffWidth });
      } catch {
        eng = null;
      }
      return [
        {
          systemIndex: 0,
          startMeasure: 0,
          endMeasure: getArrangementMeasureCount(part.arrangement),
          part,
          engraved: eng,
          staffWidth,
        },
      ];
    }

    const maxMeasures = Math.max(1, ...list.map((p) => getArrangementMeasureCount(p.arrangement)));
    const systemCount = Math.ceil(maxMeasures / MEASURES_PER_SYSTEM);
    const entries: {
      systemIndex: number;
      startMeasure: number;
      endMeasure: number;
      part: StudioScorePartView;
      engraved: EngravedVectorScore | null;
      staffWidth: number;
    }[] = [];

    for (let sys = 0; sys < systemCount; sys++) {
      const startMeasure = sys * MEASURES_PER_SYSTEM;
      const endMeasure = Math.min(maxMeasures, startMeasure + MEASURES_PER_SYSTEM);
      list.forEach((part, partIdx) => {
        let eng: EngravedVectorScore | null = null;
        try {
          eng = engraveArrangementToCanvasIrVectors(part.arrangement, {
            width: staffWidth,
            startMeasure,
            endMeasure,
            showTempo: sys === 0 && partIdx === 0,
            showMeter: sys === 0,
          });
        } catch {
          eng = null;
        }
        entries.push({
          systemIndex: sys,
          startMeasure,
          endMeasure,
          part,
          engraved: eng,
          staffWidth,
        });
      });
    }
    return entries;
  }, [activePartId, arrangement, isMultiPart, parts, playbackInstrumentId]);

  const partLanes: readonly EngravedPartLane[] = useMemo(() => {
    if (!isMultiPart) {
      const first = rawPartEngravings[0];
      if (!first) return [];
      const laneTop = scoreCardY + TITLE_BAR_H + 10;
      const laneHeight = first.engraved ? Math.max(158, first.engraved.height + 14) : 186;
      return [
        {
          systemIndex: 0,
          startMeasure: first.startMeasure,
          endMeasure: first.endMeasure,
          part: first.part,
          engraved: first.engraved,
          laneTop,
          laneHeight,
          staffX: scoreCardX + 14,
          staffY: laneTop,
          staffWidth: first.staffWidth,
        },
      ];
    }

    let cursorY = scoreCardY + TITLE_BAR_H + 10;
    let prevSystem = 0;
    return rawPartEngravings.map((item, idx) => {
      if (idx > 0 && item.systemIndex !== prevSystem) {
        cursorY += SYSTEM_GAP;
        prevSystem = item.systemIndex;
      }
      const laneTop = cursorY;
      const laneHeight = item.engraved ? Math.max(94, item.engraved.height + 10) : 112;
      const staffX = scoreCardX + PART_LABEL_GUTTER + 8;
      const staffY = laneTop + 3;
      cursorY += laneHeight + PART_LANE_GAP;
      return {
        systemIndex: item.systemIndex,
        startMeasure: item.startMeasure,
        endMeasure: item.endMeasure,
        part: item.part,
        engraved: item.engraved,
        laneTop,
        laneHeight,
        staffX,
        staffY,
        staffWidth: item.staffWidth,
      };
    });
  }, [isMultiPart, rawPartEngravings, scoreCardX, scoreCardY]);

  const activePartLanes = useMemo(
    () => partLanes.filter((l) => l.part.id === activePartId),
    [partLanes, activePartId],
  );
  const activeLane = activePartLanes[0] ?? partLanes[0];
  const engraved: EngravedVectorScore | null = activeLane?.engraved ?? null;
  const scoreX = activeLane?.staffX ?? scoreCardX + 14;
  const scoreY = activeLane?.staffY ?? scoreCardY + TITLE_BAR_H + 10;
  const lastLane = partLanes[partLanes.length - 1];
  const scoreContentH =
    viewMode === "piano-roll"
      ? PIANO_ROLL_CONTENT_H
      : isMultiPart && lastLane
        ? Math.max(220, lastLane.laneTop + lastLane.laneHeight - (scoreCardY + TITLE_BAR_H) + 12)
        : engraved
          ? Math.max(168, engraved.height + 24)
          : 210;
  const scoreCardH = TITLE_BAR_H + scoreContentH;

  const pianoRollLayout: PianoRollLayout = useMemo(() => {
    const ghostArrs =
      parts.length > 1
        ? parts.filter((p) => p.id !== activePartId).map((p) => p.arrangement)
        : undefined;
    return computePianoRollLayout(
      arrangement,
      {
        x: scoreCardX + 12,
        y: scoreCardY + TITLE_BAR_H + 10,
        width: CARD_WIDTH - 24,
        height: PIANO_ROLL_CONTENT_H - 20,
      },
      ghostArrs,
    );
  }, [activePartId, arrangement, parts, scoreCardX, scoreCardY]);

  const callbacksRef = useRef({
    arrangement,
    activePartId,
    partLanes,
    viewMode,
    engraved,
    pianoRollLayout,
    selectedEvent,
    selectedEventIds,
    trayAccidental,
    scoreCardX,
    scoreCardY,
    scoreCardH,
    scoreX,
    scoreY,
    trayOffset,
    scoreOffset,
    instOffsets,
    onSelectPart,
    onSelectEvent,
    onSelectEvents,
    onExecuteCommand,
    onAuditionNote,
  });
  callbacksRef.current = {
    arrangement,
    activePartId,
    partLanes,
    viewMode,
    engraved,
    pianoRollLayout,
    selectedEvent,
    selectedEventIds,
    trayAccidental,
    scoreCardX,
    scoreCardY,
    scoreCardH,
    scoreX,
    scoreY,
    trayOffset,
    scoreOffset,
    instOffsets,
    onSelectPart,
    onSelectEvent,
    onSelectEvents,
    onExecuteCommand,
    onAuditionNote,
  };

  const snapRef = useRef(snapControls());

  const { refs, board } = useBoard({
    board: {
      theme: fixedTheme({
        bg: dark ? "#161817" : "#f3f1ec",
        panel: dark ? "#202321" : "#ffffff",
        text: dark ? "#f4f2ec" : "#1f2421",
        muted: dark ? "#a6aaa3" : "#5e6560",
        border: dark ? "#3f4540" : "#d5d2c8",
        accent: dark ? "#8ec0ff" : "#1b5293",
        hover: "#f59e0b",
      }),
      renderer: () => ({
        background: dark ? "#161817" : "#f3f1ec",
        images: (src: string) => skeuoImagesRef.current.get(src),
      }),
      snap: () => snapSettings(snapRef.current),
      hooks: {
        selected: (ids) => {
          if (syncingBoardSelectionRef.current) return;
          const reversed = [...ids].reverse();

          // Clicking ♭ / ♮ / ♯ in the Visual Note Tray toggles the accidental for dragged notes
          const accId = reversed.find(
            (id) => id.startsWith("tray-accidental:") && !id.includes("/"),
          );
          if (accId) {
            const val = accId.slice("tray-accidental:".length);
            if (val === "flat" || val === "natural" || val === "sharp") {
              setTrayAccidental(val);
            }
            return;
          }

          // Clicking a note on another part's stacked staff switches to that part & selects that note
          const partNoteId = reversed.find(
            (id) => id.startsWith("part-note:") && !id.includes("/"),
          );
          if (partNoteId) {
            const rest = stripSystemSuffix(partNoteId.slice("part-note:".length));
            const sep = rest.indexOf(":");
            if (sep > 0) {
              const pid = rest.slice(0, sep);
              const evId = rest.slice(sep + 1);
              callbacksRef.current.onSelectPart(pid, evId);
              const lane = callbacksRef.current.partLanes.find((l) => l.part.id === pid);
              const ev = lane?.part.arrangement.events.find((item) => item.id === evId);
              if (ev?.kind === "note" && ev.midi !== undefined && lane) {
                callbacksRef.current.onAuditionNote(
                  ev.midi,
                  getPortableInstrumentProfile(lane.part.instrumentId).family,
                );
              }
            }
            return;
          }

          // Clicking an inactive part's staff lane or left label switches to that part
          const partLaneId = reversed.find(
            (id) => id.startsWith("part-lane:") && !id.includes("/"),
          );
          if (partLaneId) {
            const pid = stripSystemSuffix(partLaneId.slice("part-lane:".length));
            callbacksRef.current.onSelectPart(pid);
            return;
          }

          const noteGroupId = reversed.find(
            (id) =>
              (id.startsWith("canvas-note:") || id.startsWith("pr-note:")) && !id.includes("/"),
          );
          if (noteGroupId) {
            const evId = noteGroupId.startsWith("canvas-note:")
              ? stripSystemSuffix(noteGroupId.slice("canvas-note:".length))
              : noteGroupId.slice("pr-note:".length);
            callbacksRef.current.onSelectEvent(evId, shiftKeyHeldRef.current);
            const ev = callbacksRef.current.arrangement.events.find((item) => item.id === evId);
            if (ev?.kind === "note" && ev.midi !== undefined) {
              callbacksRef.current.onAuditionNote(ev.midi);
            }
            return;
          }

          // Clicking a Note Tray token without dragging auditions a subtle preview pitch (drag onto score to add)
          const paletteId = reversed.find(
            (id) =>
              (id.startsWith("palette-note:") || id.startsWith("palette-rest:")) &&
              !id.includes("/"),
          );
          if (paletteId) {
            if (paletteId.startsWith("palette-note:")) {
              const refEv = callbacksRef.current.selectedEvent;
              const baseMidi = refEv?.kind === "note" && refEv.midi !== undefined ? refEv.midi : 64;
              const { midi } = applyAccidentalToNaturalMidi(
                baseMidi,
                callbacksRef.current.trayAccidental,
              );
              callbacksRef.current.onAuditionNote(midi);
            }
            return;
          }

          // Click on a Piano Roll keyboard gutter key auditions that MIDI pitch
          const keyId = reversed.find((id) => id.startsWith("pr-key:") && !id.includes("/"));
          if (keyId) {
            const midi = Number(keyId.slice("pr-key:".length));
            if (Number.isFinite(midi)) {
              callbacksRef.current.onAuditionNote(midi);
            }
            return;
          }

          // Instrument key/tine/hole/string presses are handled immediately on pointerdown in hooks.grab
          const instId = reversed.find(
            (id) =>
              !id.includes("/") &&
              (id.startsWith("inst-input:") ||
                id.startsWith("hole-") ||
                id.startsWith("key-") ||
                id.startsWith("tine-") ||
                id.startsWith("lyra-")),
          );
          if (instId) {
            return;
          }
        },
        grab: (e) => {
          // NOTE: e.target is a child op ID (e.g. "canvas-note:ev_3/0"); the outermost group is at the end of e.path
          const reversedPath = [...e.path].reverse();

          // 0. Click on ♭ / ♮ / ♯ in the Visual Note Tray toggles the accidental mode immediately
          const accId = reversedPath.find(
            (id) => id.startsWith("tray-accidental:") && !id.includes("/"),
          );
          if (accId) {
            const val = accId.slice("tray-accidental:".length);
            if (val === "flat" || val === "natural" || val === "sharp") {
              setTrayAccidental(val);
            }
            return null;
          }

          // 0b. Click on an inactive stacked part's note or staff lane activates that part immediately
          const grabPartNoteId = reversedPath.find(
            (id) => id.startsWith("part-note:") && !id.includes("/"),
          );
          if (grabPartNoteId) {
            const rest = stripSystemSuffix(grabPartNoteId.slice("part-note:".length));
            const sep = rest.indexOf(":");
            if (sep > 0) {
              const pid = rest.slice(0, sep);
              const evId = rest.slice(sep + 1);
              callbacksRef.current.onSelectPart(pid, evId);
              const lane = callbacksRef.current.partLanes.find((l) => l.part.id === pid);
              const ev = lane?.part.arrangement.events.find((item) => item.id === evId);
              if (ev?.kind === "note" && ev.midi !== undefined && lane) {
                callbacksRef.current.onAuditionNote(
                  ev.midi,
                  getPortableInstrumentProfile(lane.part.instrumentId).family,
                );
              }
            }
            return null;
          }

          const grabPartLaneId = reversedPath.find(
            (id) => id.startsWith("part-lane:") && !id.includes("/"),
          );
          if (grabPartLaneId) {
            const pid = stripSystemSuffix(grabPartLaneId.slice("part-lane:".length));
            callbacksRef.current.onSelectPart(pid);
            return null;
          }

          // 1. Drag a Note/Rest token from the visual Note Tray above the score directly onto ANY part's Staff or Piano Roll
          const paletteId = reversedPath.find(
            (id) =>
              (id.startsWith("palette-note:") || id.startsWith("palette-rest:")) &&
              !id.includes("/"),
          );
          if (paletteId) {
            const isRest = paletteId.startsWith("palette-rest:");
            const durationTick =
              Number(paletteId.slice(isRest ? "palette-rest:".length : "palette-note:".length)) ||
              960;
            const kind: "note" | "rest" = isRest ? "rest" : "note";
            const activeAccidental = callbacksRef.current.trayAccidental;
            let lastStaffSlot: (StaffInsertSlot & { readonly writtenPitch?: WrittenPitch }) | null =
              null;
            let lastTargetPartId: string | undefined = undefined;
            let lastPrTarget: { readonly midi: number; readonly tick: number } | null = null;
            let lastAuditionedMidi: number | null = null;

            const updateGhost = (world: { x: number; y: number }) => {
              const {
                viewMode: vm,
                engraved: eng,
                partLanes: lanes,
                pianoRollLayout: pr,
              } = callbacksRef.current;
              if (vm === "piano-roll") {
                lastStaffSlot = null;
                lastTargetPartId = undefined;
                lastPrTarget = pianoRollPointToMidiAndTick(pr, world.x, world.y);
                if (!isRest && lastPrTarget && lastPrTarget.midi !== lastAuditionedMidi) {
                  lastAuditionedMidi = lastPrTarget.midi;
                  callbacksRef.current.onAuditionNote(lastPrTarget.midi);
                }
              } else {
                lastPrTarget = null;
                // Resolve whichever part lane the cursor is hovering over on the stacked score page
                const hoveredLane =
                  lanes.find(
                    (l) => world.y >= l.laneTop - 6 && world.y <= l.laneTop + l.laneHeight + 6,
                  ) ??
                  lanes.find((l) => l.part.id === callbacksRef.current.activePartId) ??
                  lanes[0];
                const targetEng = hoveredLane?.engraved ?? eng;
                const targetX = hoveredLane?.staffX ?? callbacksRef.current.scoreX;
                const targetY = hoveredLane?.staffY ?? callbacksRef.current.scoreY;
                lastTargetPartId = hoveredLane?.part.id;

                const rawSlot = targetEng
                  ? staffPointToMidiAndSlot(targetEng, targetX, targetY, world.x, world.y)
                  : null;
                if (rawSlot && !isRest) {
                  const pitched = applyAccidentalToNaturalMidi(rawSlot.midi, activeAccidental);
                  lastStaffSlot = {
                    ...rawSlot,
                    midi: pitched.midi,
                    writtenPitch: pitched.writtenPitch,
                  };
                } else {
                  lastStaffSlot = rawSlot;
                }
                if (!isRest && lastStaffSlot && lastStaffSlot.midi !== lastAuditionedMidi) {
                  lastAuditionedMidi = lastStaffSlot.midi;
                  const voiceFam = hoveredLane
                    ? getPortableInstrumentProfile(hoveredLane.part.instrumentId).family
                    : undefined;
                  callbacksRef.current.onAuditionNote(lastStaffSlot.midi, voiceFam);
                }
              }
              setPaletteGhost({
                tokenId: paletteId,
                kind,
                durationTick,
                worldX: world.x,
                worldY: world.y,
                staffSlot: lastStaffSlot,
                prTarget: lastPrTarget,
              });
            };

            updateGhost(e.point);
            return {
              drag: (world) => updateGhost(world),
              end: () => {
                setPaletteGhost(null);
                if (lastPrTarget) {
                  callbacksRef.current.onExecuteCommand({
                    type: "insert-event",
                    placement: "at-tick",
                    atTick: lastPrTarget.tick,
                    kind,
                    durationTick,
                    midi: isRest ? undefined : lastPrTarget.midi,
                  });
                } else if (lastStaffSlot) {
                  if (lastTargetPartId && lastTargetPartId !== callbacksRef.current.activePartId) {
                    callbacksRef.current.onSelectPart(lastTargetPartId);
                  }
                  callbacksRef.current.onExecuteCommand(
                    {
                      type: "insert-event",
                      targetEventId: lastStaffSlot.targetEventId,
                      placement: lastStaffSlot.placement,
                      kind,
                      durationTick,
                      midi: isRest ? undefined : lastStaffSlot.midi,
                      writtenPitch: isRest ? undefined : lastStaffSlot.writtenPitch,
                    },
                    lastTargetPartId,
                  );
                }
              },
            };
          }

          // 1b. Drag a Staff note's horizontal duration-span anchor left/right to shorten or lengthen its duration proportionally!
          const staffResizeId = reversedPath.find(
            (id) => id.startsWith("canvas-note-resize:") && !id.includes("/"),
          );
          if (staffResizeId) {
            const evId = stripSystemSuffix(staffResizeId.slice("canvas-note-resize:".length));
            const ev = callbacksRef.current.arrangement.events.find((item) => item.id === evId);
            const eventLane =
              callbacksRef.current.partLanes.find(
                (l) =>
                  l.part.id === callbacksRef.current.activePartId &&
                  l.engraved?.primaryGroupByEventId.has(evId),
              ) ?? null;
            const eng = eventLane?.engraved ?? callbacksRef.current.engraved;
            const laneX = eventLane?.staffX ?? callbacksRef.current.scoreX;
            const laneY = eventLane?.staffY ?? callbacksRef.current.scoreY;
            if (!ev || !eng) return null;
            const span = computeEngravedEventDurationSpan(eng, evId, laneX, laneY);
            if (!span) return null;
            callbacksRef.current.onSelectEvent(evId, false);
            const staffSnapTicks = [240, 480, 960, 1440, 1920, 2880, 3840];
            let nextTicks = ev.durationTick;
            return {
              drag: (world) => {
                const draggedW = Math.max(8, world.x - span.startX);
                const rawTicks = ev.durationTick * (draggedW / Math.max(12, span.width));
                let snapped = 960;
                let bestDist = Number.POSITIVE_INFINITY;
                for (const candidate of staffSnapTicks) {
                  const d = Math.abs(rawTicks - candidate);
                  if (d < bestDist) {
                    bestDist = d;
                    snapped = candidate;
                  }
                }
                nextTicks = snapped;
                setStaffResize({
                  eventId: evId,
                  durationTick: snapped,
                  previewDeltaX: draggedW - span.width,
                });
              },
              end: () => {
                setStaffResize(null);
                if (nextTicks !== ev.durationTick) {
                  callbacksRef.current.onExecuteCommand({
                    type: "set-duration",
                    eventId: evId,
                    durationTick: nextTicks,
                  });
                }
              },
            };
          }

          // 1c. Drag a multi-note selection's right-edge time-stretch handle left/right to make the whole phrase longer or shorter!
          const selectionStretchId = reversedPath.find(
            (id) =>
              (id === "canvas-selection-stretch" || id === "pr-selection-stretch") &&
              !id.includes("/"),
          );
          if (selectionStretchId) {
            const selIds = callbacksRef.current.selectedEventIds;
            if (selIds.length < 2) return null;
            const selSet = new Set(selIds);
            const orderedSel = callbacksRef.current.arrangement.events.filter((ev) =>
              selSet.has(ev.id),
            );
            if (orderedSel.length < 2) return null;
            const firstEv = orderedSel[0]!;
            const lastEv = orderedSel[orderedSel.length - 1]!;

            let anchorStartX = 0;
            let anchorEndX = 0;
            let boxY = 0;
            let boxH = 44;

            if (selectionStretchId === "pr-selection-stretch") {
              const pr = callbacksRef.current.pianoRollLayout;
              const firstBar = pr.barByEventId.get(firstEv.id);
              const lastBar = pr.barByEventId.get(lastEv.id);
              if (!firstBar || !lastBar) return null;
              anchorStartX = firstBar.x;
              anchorEndX = lastBar.x + lastBar.width;
              boxY = pr.gridY + 4;
              boxH = pr.gridH - 8;
            } else {
              const activeLanes = callbacksRef.current.partLanes.filter(
                (l) => l.part.id === callbacksRef.current.activePartId && l.engraved,
              );
              const firstLane = activeLanes.find((l) =>
                l.engraved?.primaryGroupByEventId.has(firstEv.id),
              );
              const lastLane = activeLanes.find((l) =>
                l.engraved?.primaryGroupByEventId.has(lastEv.id),
              );
              if (!firstLane?.engraved || !lastLane?.engraved) return null;
              const firstSpan = computeEngravedEventDurationSpan(
                firstLane.engraved,
                firstEv.id,
                firstLane.staffX,
                firstLane.staffY,
              );
              const lastSpan = computeEngravedEventDurationSpan(
                lastLane.engraved,
                lastEv.id,
                lastLane.staffX,
                lastLane.staffY,
              );
              if (!firstSpan || !lastSpan) return null;
              anchorStartX = firstSpan.startX;
              anchorEndX = lastSpan.endX;
              boxY = lastSpan.y;
              boxH = lastSpan.height;
            }

            const baseWidth = Math.max(24, anchorEndX - anchorStartX);
            const scalePresets = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
            let nextScale = 1;
            const capturedIds = [...selIds];

            return {
              drag: (world) => {
                const draggedW = Math.max(12, world.x - anchorStartX);
                const rawFactor = draggedW / baseWidth;
                let snapped = 1;
                let bestDist = Number.POSITIVE_INFINITY;
                for (const preset of scalePresets) {
                  const d = Math.abs(rawFactor - preset);
                  if (d < bestDist) {
                    bestDist = d;
                    snapped = preset;
                  }
                }
                nextScale = snapped;
                setSelectionStretch({
                  eventIds: capturedIds,
                  scaleFactor: snapped,
                  anchorStartX,
                  baseWidth,
                  previewDeltaX: draggedW - baseWidth,
                  y: boxY,
                  height: boxH,
                });
              },
              end: () => {
                setSelectionStretch(null);
                if (nextScale !== 1) {
                  callbacksRef.current.onExecuteCommand({
                    type: "scale-selection-durations",
                    eventIds: capturedIds,
                    scaleFactor: nextScale,
                  });
                }
              },
            };
          }

          // 2. Drag an engraved Staff note vertically (chromatic pitch or multi-note transpose), horizontally (swap/reorder), or OFF the staff (delete!)
          const noteGroup = reversedPath.find(
            (id) => id.startsWith("canvas-note:") && !id.includes("/"),
          );
          if (noteGroup) {
            const evId = stripSystemSuffix(noteGroup.slice("canvas-note:".length));
            const ev = callbacksRef.current.arrangement.events.find((item) => item.id === evId);
            if (!ev) return null;
            const activeSelectionIds = callbacksRef.current.selectedEventIds;
            const isMultiSelectionDrag =
              !shiftKeyHeldRef.current &&
              activeSelectionIds.length > 1 &&
              activeSelectionIds.includes(evId);
            if (!isMultiSelectionDrag) {
              callbacksRef.current.onSelectEvent(evId, shiftKeyHeldRef.current);
            }
            if (ev.kind === "note" && ev.midi !== undefined) {
              callbacksRef.current.onAuditionNote(ev.midi);
            }

            const startX = e.point.x;
            const startY = e.point.y;
            let lastSemitones = 0;
            let lastDx = 0;
            let deleteIntent = false;
            let lastReorder: ReorderTarget | null = null;
            const capturedSelectionIds = isMultiSelectionDrag ? [...activeSelectionIds] : [evId];
            return {
              drag: (world) => {
                const {
                  scoreCardX: scx,
                  scoreCardY: scy,
                  scoreCardH: sch,
                  scoreX: sx,
                  scoreY: sy,
                  partLanes: lanes,
                  activePartId: activePid,
                } = callbacksRef.current;
                const cardBottom = scy + sch;
                const offStaff =
                  !isMultiSelectionDrag &&
                  (world.y < scy + TITLE_BAR_H - 12 ||
                    world.y > cardBottom + 8 ||
                    world.x < scx - 18 ||
                    world.x > scx + CARD_WIDTH + 18);
                const dx = world.x - startX;
                const semitones =
                  ev.kind === "note" && ev.midi !== undefined
                    ? Math.round((startY - world.y) / 5)
                    : 0;
                const hoveredActiveLane =
                  lanes.find(
                    (l) =>
                      l.part.id === activePid &&
                      world.y >= l.laneTop - 8 &&
                      world.y <= l.laneTop + l.laneHeight + 8,
                  ) ??
                  lanes.find(
                    (l) => l.part.id === activePid && l.engraved?.primaryGroupByEventId.has(evId),
                  );
                const eng = hoveredActiveLane?.engraved ?? callbacksRef.current.engraved;
                const reorderX = hoveredActiveLane?.staffX ?? sx;
                const reorderY = hoveredActiveLane?.staffY ?? sy;
                const reorder =
                  !isMultiSelectionDrag && !offStaff && eng && Math.abs(dx) > 14
                    ? resolveStaffReorderTarget(
                        eng,
                        callbacksRef.current.arrangement.events,
                        evId,
                        reorderX,
                        reorderY,
                        world.x,
                        world.y,
                      )
                    : null;

                if (
                  semitones !== lastSemitones ||
                  Math.abs(dx - lastDx) >= 2 ||
                  offStaff !== deleteIntent ||
                  reorder?.targetIndex !== lastReorder?.targetIndex
                ) {
                  const nextMidi =
                    ev.kind === "note" && ev.midi !== undefined
                      ? Math.max(24, Math.min(108, ev.midi + semitones))
                      : undefined;
                  const prefer: "sharps" | "flats" = semitones >= 0 ? "sharps" : "flats";
                  const nextPitch =
                    nextMidi !== undefined
                      ? writtenPitchFromMidiAndPolicy(nextMidi, prefer)
                      : undefined;

                  if (semitones !== lastSemitones && !offStaff && nextMidi !== undefined) {
                    callbacksRef.current.onAuditionNote(nextMidi);
                  }
                  lastSemitones = semitones;
                  lastDx = dx;
                  deleteIntent = offStaff;
                  lastReorder = reorder;
                  const label = isMultiSelectionDrag
                    ? `Transpose ${capturedSelectionIds.length} (${semitones > 0 ? "+" : ""}${semitones} st)`
                    : reorder
                      ? `Swap → #${reorder.targetIndex + 1}`
                      : nextPitch && nextMidi !== undefined
                        ? formatWrittenPitch(nextPitch, nextMidi)
                        : `${semitones > 0 ? "+" : ""}${semitones}`;
                  setDragPreview({
                    eventId: evId,
                    deltaSteps: Math.round(semitones * 0.6),
                    deltaX: !isMultiSelectionDrag && Math.abs(dx) > 10 ? dx : 0,
                    deleteIntent: offStaff,
                    previewLabel: label,
                    reorderTarget: reorder,
                  });
                }
              },
              end: () => {
                setDragPreview(null);
                if (isMultiSelectionDrag) {
                  if (lastSemitones !== 0) {
                    callbacksRef.current.onExecuteCommand({
                      type: "transpose-selection",
                      eventIds: capturedSelectionIds,
                      semitones: lastSemitones,
                    });
                  }
                } else if (deleteIntent) {
                  callbacksRef.current.onExecuteCommand({
                    type: "delete-event",
                    eventId: evId,
                    policy: "close-gap",
                  });
                } else if (lastReorder) {
                  const nextMidi =
                    ev.kind === "note" && ev.midi !== undefined && lastSemitones !== 0
                      ? Math.max(24, Math.min(108, ev.midi + lastSemitones))
                      : undefined;
                  callbacksRef.current.onExecuteCommand({
                    type: "reorder-event",
                    eventId: evId,
                    targetIndex: lastReorder.targetIndex,
                    midi: nextMidi,
                  });
                } else if (ev.kind === "note" && ev.midi !== undefined && lastSemitones !== 0) {
                  const nextMidi = Math.max(24, Math.min(108, ev.midi + lastSemitones));
                  const prefer: "sharps" | "flats" = lastSemitones >= 0 ? "sharps" : "flats";
                  const nextPitch = writtenPitchFromMidiAndPolicy(nextMidi, prefer);
                  callbacksRef.current.onExecuteCommand({
                    type: "set-pitch",
                    eventId: evId,
                    midi: nextMidi,
                    writtenPitch: nextPitch,
                  });
                }
              },
            };
          }

          // 2c. Piano Roll: drag velocity stem in Velocity Lane to adjust note volume + auto dynamics
          const prVelId = reversedPath.find((id) => id.startsWith("pr-vel:") && !id.includes("/"));
          if (prVelId) {
            const evId = prVelId.slice("pr-vel:".length);
            const pr = callbacksRef.current.pianoRollLayout;
            const bar = pr.barByEventId.get(evId);
            if (!bar || pr.velocityLaneH <= 0) return null;
            const activeSel = callbacksRef.current.selectedEventIds;
            const targetIds =
              activeSel.length > 1 && activeSel.includes(evId) ? [...activeSel] : [evId];
            if (!activeSel.includes(evId)) {
              callbacksRef.current.onSelectEvent(evId, false);
            }
            const laneTop = pr.velocityLaneY + 5;
            const laneBottom = pr.velocityLaneY + pr.velocityLaneH - 4;
            const computeVel = (wy: number) =>
              Math.max(
                0.1,
                Math.min(
                  1,
                  Math.round(((laneBottom - wy) / Math.max(1, laneBottom - laneTop)) * 50) / 50,
                ),
              );
            let committedFirst = false;
            const initialVel = computeVel(e.point.y);
            setPrVelocityDrag({ eventId: evId, velocity: initialVel });
            callbacksRef.current.onExecuteCommand({
              type: "set-note-expression",
              eventIds: targetIds,
              velocity: initialVel,
              coalesce: false,
            });
            committedFirst = true;
            let lastVel = initialVel;
            return {
              drag: (world) => {
                const vel = computeVel(world.y);
                if (vel !== lastVel) {
                  lastVel = vel;
                  setPrVelocityDrag({ eventId: evId, velocity: vel });
                  callbacksRef.current.onExecuteCommand({
                    type: "set-note-expression",
                    eventIds: targetIds,
                    velocity: vel,
                    coalesce: committedFirst,
                  });
                }
              },
              end: () => {
                setPrVelocityDrag(null);
              },
            };
          }

          // 2d. Piano Roll: drag left-edge handle to adjust exact MIDI start offset without changing written beat
          const prStartId = reversedPath.find(
            (id) => id.startsWith("pr-start:") && !id.includes("/"),
          );
          if (prStartId) {
            const evId = prStartId.slice("pr-start:".length);
            const pr = callbacksRef.current.pianoRollLayout;
            const bar = pr.barByEventId.get(evId);
            if (!bar) return null;
            callbacksRef.current.onSelectEvent(evId, false);
            const startX = e.point.x;
            const baseOffset = bar.midiStartOffsetTick;
            let nextOffset = baseOffset;
            return {
              drag: (world) => {
                const deltaTicks = Math.round((world.x - startX) / pr.pxPerTick / 15) * 15;
                const clamped = Math.max(-240, Math.min(240, baseOffset + deltaTicks));
                if (clamped !== nextOffset) {
                  nextOffset = clamped;
                  setPrStartDrag({
                    eventId: evId,
                    offsetTick: clamped,
                    previewOffsetX: (clamped - baseOffset) * pr.pxPerTick,
                  });
                }
              },
              end: () => {
                setPrStartDrag(null);
                if (nextOffset !== baseOffset) {
                  callbacksRef.current.onExecuteCommand({
                    type: "set-note-expression",
                    eventIds: [evId],
                    midiStartOffsetTick: nextOffset,
                  });
                }
              },
            };
          }

          // 3. Piano Roll: drag right-edge resize handle to change duration (or Alt-drag for exact MIDI gate ratio!)
          const resizeId = reversedPath.find(
            (id) => id.startsWith("pr-resize:") && !id.includes("/"),
          );
          if (resizeId) {
            const evId = resizeId.slice("pr-resize:".length);
            const bar = callbacksRef.current.pianoRollLayout.barByEventId.get(evId);
            if (!bar) return null;
            callbacksRef.current.onSelectEvent(evId, false);
            const isGateMode = altKeyHeldRef.current;
            let nextTicks = bar.durationTick;
            let nextGate = bar.midiGateRatio;
            return {
              drag: (world) => {
                const rawTicks = (world.x - bar.x) / callbacksRef.current.pianoRollLayout.pxPerTick;
                if (isGateMode) {
                  const ratio = Math.max(
                    0.15,
                    Math.min(1.15, Math.round((rawTicks / bar.durationTick) * 20) / 20),
                  );
                  if (ratio !== nextGate) {
                    nextGate = ratio;
                    setPianoRollResize({
                      eventId: evId,
                      durationTick: Math.round(bar.durationTick * ratio),
                      gateRatio: ratio,
                    });
                  }
                } else {
                  const snapped = snapDurationTick(Math.max(240, rawTicks));
                  if (snapped !== nextTicks) {
                    nextTicks = snapped;
                    setPianoRollResize({ eventId: evId, durationTick: snapped });
                  }
                }
              },
              end: () => {
                setPianoRollResize(null);
                if (isGateMode) {
                  if (nextGate !== bar.midiGateRatio) {
                    callbacksRef.current.onExecuteCommand({
                      type: "set-note-expression",
                      eventIds: [evId],
                      midiGateRatio: nextGate,
                    });
                  }
                } else if (nextTicks !== bar.durationTick) {
                  callbacksRef.current.onExecuteCommand({
                    type: "set-duration",
                    eventId: evId,
                    durationTick: nextTicks,
                  });
                }
              },
            };
          }

          // 4. Piano Roll: drag MIDI note bar vertically (chromatic pitch or multi-note transpose), horizontally (swap/reorder), or OFF roll (delete)
          const prNoteId = reversedPath.find(
            (id) => id.startsWith("pr-note:") && !id.includes("/"),
          );
          if (prNoteId) {
            const evId = prNoteId.slice("pr-note:".length);
            const ev = callbacksRef.current.arrangement.events.find((item) => item.id === evId);
            if (!ev || ev.kind !== "note" || ev.midi === undefined) return null;
            const activeSelectionIds = callbacksRef.current.selectedEventIds;
            const isMultiSelectionDrag =
              !shiftKeyHeldRef.current &&
              activeSelectionIds.length > 1 &&
              activeSelectionIds.includes(evId);
            if (!isMultiSelectionDrag) {
              callbacksRef.current.onSelectEvent(evId, shiftKeyHeldRef.current);
            }
            callbacksRef.current.onAuditionNote(ev.midi);

            const startX = e.point.x;
            const startY = e.point.y;
            let lastSemitones = 0;
            let lastDx = 0;
            let deleteIntent = false;
            let lastReorder: ReorderTarget | null = null;
            const capturedSelectionIds = isMultiSelectionDrag ? [...activeSelectionIds] : [evId];
            return {
              drag: (world) => {
                const pr = callbacksRef.current.pianoRollLayout;
                const offRoll =
                  !isMultiSelectionDrag &&
                  (world.y < pr.y - 16 ||
                    world.y > pr.y + pr.height + 16 ||
                    world.x < pr.x - 18 ||
                    world.x > pr.x + pr.width + 18);
                const dx = world.x - startX;
                const semitones = Math.round((startY - world.y) / pr.rowHeight);
                const reorder =
                  !isMultiSelectionDrag && !offRoll && Math.abs(dx) > 14
                    ? resolvePianoRollReorderTarget(
                        pr,
                        callbacksRef.current.arrangement.events,
                        evId,
                        world.x,
                      )
                    : null;

                if (
                  semitones !== lastSemitones ||
                  Math.abs(dx - lastDx) >= 2 ||
                  offRoll !== deleteIntent ||
                  reorder?.targetIndex !== lastReorder?.targetIndex
                ) {
                  if (semitones !== lastSemitones && !offRoll) {
                    const nextMidi = Math.max(24, Math.min(108, ev.midi! + semitones));
                    callbacksRef.current.onAuditionNote(nextMidi);
                  }
                  lastSemitones = semitones;
                  lastDx = dx;
                  deleteIntent = offRoll;
                  lastReorder = reorder;
                  setPianoRollDrag({
                    eventId: evId,
                    deltaSemitones: semitones,
                    deltaX: !isMultiSelectionDrag && Math.abs(dx) > 10 ? dx : 0,
                    deleteIntent: offRoll,
                    reorderTarget: reorder,
                  });
                }
              },
              end: () => {
                setPianoRollDrag(null);
                if (isMultiSelectionDrag) {
                  if (lastSemitones !== 0) {
                    callbacksRef.current.onExecuteCommand({
                      type: "transpose-selection",
                      eventIds: capturedSelectionIds,
                      semitones: lastSemitones,
                    });
                  }
                } else if (deleteIntent) {
                  callbacksRef.current.onExecuteCommand({
                    type: "delete-event",
                    eventId: evId,
                    policy: "close-gap",
                  });
                } else if (lastReorder) {
                  const nextMidi =
                    lastSemitones !== 0
                      ? Math.max(24, Math.min(108, ev.midi! + lastSemitones))
                      : undefined;
                  callbacksRef.current.onExecuteCommand({
                    type: "reorder-event",
                    eventId: evId,
                    targetIndex: lastReorder.targetIndex,
                    midi: nextMidi,
                  });
                } else if (lastSemitones !== 0) {
                  const nextMidi = Math.max(24, Math.min(108, ev.midi! + lastSemitones));
                  callbacksRef.current.onExecuteCommand({
                    type: "set-pitch",
                    eventId: evId,
                    midi: nextMidi,
                  });
                }
              },
            };
          }

          // 5. Piano Roll: click/tap empty grid cell to add a note, OR drag to marquee-select multiple MIDI bars!
          const prGridBg = reversedPath.find((id) => id === "pr-grid-bg");
          if (prGridBg) {
            const startX = e.point.x;
            const startY = e.point.y;
            let dragged = false;
            let lastX = startX;
            let lastY = startY;
            return {
              drag: (world) => {
                if (Math.hypot(world.x - startX, world.y - startY) > 8) {
                  dragged = true;
                  lastX = world.x;
                  lastY = world.y;
                  setMarqueeBox({
                    surface: "piano-roll",
                    startX,
                    startY,
                    curX: world.x,
                    curY: world.y,
                  });
                }
              },
              end: () => {
                setMarqueeBox(null);
                if (dragged) {
                  const minX = Math.min(startX, lastX);
                  const maxX = Math.max(startX, lastX);
                  const minY = Math.min(startY, lastY);
                  const maxY = Math.max(startY, lastY);
                  const hits = callbacksRef.current.pianoRollLayout.bars
                    .filter(
                      (b) =>
                        b.x + b.width >= minX &&
                        b.x <= maxX &&
                        b.y + b.height >= minY &&
                        b.y <= maxY,
                    )
                    .map((b) => b.eventId);
                  if (hits.length > 0) {
                    callbacksRef.current.onSelectEvents?.(hits);
                  }
                } else {
                  const target = pianoRollPointToMidiAndTick(
                    callbacksRef.current.pianoRollLayout,
                    startX,
                    startY,
                  );
                  if (target) {
                    callbacksRef.current.onExecuteCommand({
                      type: "insert-event",
                      placement: "at-tick",
                      atTick: target.tick,
                      kind: "note",
                      durationTick: 960,
                      midi: target.midi,
                    });
                    callbacksRef.current.onAuditionNote(target.midi);
                  }
                }
              },
            };
          }

          // 6. Pressing an interactive hole / key / tine / string is handled on pointerdown via instHitZonesRef
          const instGroup = reversedPath.find(
            (id) =>
              !id.includes("/") &&
              (id.startsWith("inst-input:") ||
                id.startsWith("hole-") ||
                id.startsWith("key-") ||
                id.startsWith("tine-") ||
                id.startsWith("lyra-")),
          );
          if (instGroup) {
            return null;
          }

          // 7. Freely move any standalone Instrument object independently anywhere on the canvas
          const instMoveHandle = reversedPath.find(
            (id) =>
              !id.includes("/") &&
              (id.startsWith("inst-drag-handle:") ||
                id.startsWith("inst-body:") ||
                id.startsWith("card-instrument:")),
          );
          if (instMoveHandle) {
            const instKey = instMoveHandle.slice(instMoveHandle.indexOf(":") + 1);
            const startX = e.point.x;
            const startY = e.point.y;
            const base = { ...(callbacksRef.current.instOffsets[instKey] ?? { x: 0, y: 0 }) };
            return {
              drag: (world) => {
                setInstOffsets((prev) => ({
                  ...prev,
                  [instKey]: {
                    x: Math.round(base.x + (world.x - startX)),
                    y: Math.round(base.y + (world.y - startY)),
                  },
                }));
              },
              end: () => {},
            };
          }

          // 8. Freely move the Score Card (and all its notes/playhead) by dragging its header
          if (reversedPath.includes("score-drag-handle")) {
            const startX = e.point.x;
            const startY = e.point.y;
            const base = { ...callbacksRef.current.scoreOffset };
            return {
              drag: (world) => {
                setScoreOffset({
                  x: Math.round(base.x + (world.x - startX)),
                  y: Math.round(base.y + (world.y - startY)),
                });
              },
              end: () => {},
            };
          }

          // 9. Freely move the Visual Note Tray anywhere on the canvas
          if (reversedPath.includes("note-tray-handle")) {
            const startX = e.point.x;
            const startY = e.point.y;
            const base = { ...callbacksRef.current.trayOffset };
            return {
              drag: (world) => {
                setTrayOffset({
                  x: Math.round(base.x + (world.x - startX)),
                  y: Math.round(base.y + (world.y - startY)),
                });
              },
              end: () => {},
            };
          }

          // 10. Staff marquee (rubber-band) drag selection inside empty Score Card body
          if (
            callbacksRef.current.viewMode !== "piano-roll" &&
            e.point.x >= callbacksRef.current.scoreCardX + 8 &&
            e.point.x <= callbacksRef.current.scoreCardX + CARD_WIDTH - 8 &&
            e.point.y >= callbacksRef.current.scoreCardY + TITLE_BAR_H + 2 &&
            e.point.y <= callbacksRef.current.scoreCardY + callbacksRef.current.scoreCardH - 4
          ) {
            const startX = e.point.x;
            const startY = e.point.y;
            let dragged = false;
            let lastX = startX;
            let lastY = startY;
            return {
              drag: (world) => {
                if (Math.hypot(world.x - startX, world.y - startY) > 8) {
                  dragged = true;
                  lastX = world.x;
                  lastY = world.y;
                  setMarqueeBox({
                    surface: "staff",
                    startX,
                    startY,
                    curX: world.x,
                    curY: world.y,
                  });
                }
              },
              end: () => {
                setMarqueeBox(null);
                if (!dragged) return;
                const minX = Math.min(startX, lastX);
                const maxX = Math.max(startX, lastX);
                const minY = Math.min(startY, lastY);
                const maxY = Math.max(startY, lastY);
                const hitSet = new Set<string>();
                for (const lane of callbacksRef.current.partLanes) {
                  if (lane.part.id !== callbacksRef.current.activePartId || !lane.engraved)
                    continue;
                  for (const g of lane.engraved.eventGroups) {
                    const gx1 = lane.staffX + g.x;
                    const gy1 = lane.staffY + g.y;
                    const gx2 = gx1 + g.width;
                    const gy2 = gy1 + g.height;
                    if (gx2 >= minX && gx1 <= maxX && gy2 >= minY && gy1 <= maxY) {
                      hitSet.add(g.eventId);
                    }
                  }
                }
                if (hitSet.size > 0) {
                  const orderedHits = callbacksRef.current.arrangement.events
                    .filter((ev) => hitSet.has(ev.id))
                    .map((ev) => ev.id);
                  callbacksRef.current.onSelectEvents?.(orderedHits);
                }
              },
            };
          }

          return null;
        },
      },
    },
    setup: (b) => {
      b.viewport.setOptions({ minZoom: 0.45, maxZoom: 2.5 });
      b.viewport.set({ zoom: 1, x: 24, y: 8 });
    },
  });

  // Expose fit/zoom actions via custom DOM events so the minimal floating toolbar stays decoupled
  useEffect(() => {
    if (!board) return;
    const onCanvasAction = (event: Event) => {
      const detail = (event as CustomEvent<{ action: string }>).detail;
      if (!detail) return;
      if (detail.action === "fit") {
        setTrayOffset({ x: 0, y: 0 });
        setScoreOffset({ x: 0, y: 0 });
        setInstOffsets({});
        board.viewport.set({ zoom: 1, x: 24, y: 8 });
      } else if (detail.action === "zoom-in") {
        board.viewport.zoomAt(1.18, { x: 520, y: 260 });
      } else if (detail.action === "zoom-out") {
        board.viewport.zoomAt(1 / 1.18, { x: 520, y: 260 });
      }
    };
    window.addEventListener("canvas-studio-viewport", onCanvasAction);
    return () => window.removeEventListener("canvas-studio-viewport", onCanvasAction);
  }, [board]);

  // Draw the unified 2-card Canvas Studio (Staff / Piano Roll / Overlay + Live Animated Instrument)
  useEffect(() => {
    if (!board) return;

    const instCardY = SCORE_CARD_Y + scoreCardH + CARD_GAP;

    const cardBg = dark ? "#202321" : "#ffffff";
    const headerBg = dark ? "#272b28" : "#f7f5f0";
    const borderCol = dark ? "#3f4540" : "#d5d2c8";
    const subtleGrid = dark ? "#2c302d" : "#e2dfd6";
    const textCol = dark ? "#f4f2ec" : "#1f2421";
    const mutedCol = dark ? "#a6aaa3" : "#5e6560";
    const accentCol = dark ? "#8ec0ff" : "#1b5293";
    const playingCol = dark ? "#4ade80" : "#15803d";
    const warnCol = dark ? "#fb923c" : "#c2410c";

    // 1. Subtle architectural dot grid
    board.drawGroup(
      "studio-grid",
      (rec) => {
        rec.fillStyle = subtleGrid;
        for (let gx = -160; gx <= 1400; gx += 32) {
          for (let gy = -80; gy <= 960; gy += 32) {
            rec.fillRect(gx, gy, 1.8, 1.8);
          }
        }
      },
      { hit: false, snap: false },
    );

    const selectedSet = new Set(selectedEventIds);
    const prTheme = {
      dark,
      textCol,
      mutedCol,
      borderCol,
      accentCol,
      playingCol,
      warnCol,
    };

    const modeHint =
      viewMode === "piano-roll"
        ? "Drag notes up/down (MIDI), left/right (swap), edge (resize), or off roll (delete)"
        : viewMode === "overlay"
          ? "Staff + MIDI overlay · Drag notes up/down (pitch), left/right (swap), or off staff (delete)"
          : "Drag notes up/down (pitch), left/right (swap), or off staff (delete)";

    const trayX = CARD_X + trayOffset.x;
    const trayY = NOTE_TRAY_Y + trayOffset.y;

    // 2. Visual Note Tray directly above the score (Compose mode only — hidden in trainer modes for a clean view)
    board.drawGroup(
      "note-tray-chrome",
      (rec) => {
        if (!isComposeMode) return;
        rec.beginPath();
        rec.roundRect(trayX, trayY, CARD_WIDTH, NOTE_TRAY_H, 12);
        rec.fillStyle = headerBg;
        rec.fill();
        rec.strokeStyle = borderCol;
        rec.lineWidth = 1.1;
        rec.stroke();

        rec.font = `700 12px ${FONT}`;
        rec.fillStyle = textCol;
        rec.fillText("⠿  Drag onto score", trayX + 16, trayY + 24);
        rec.font = `500 11px ${FONT}`;
        rec.fillStyle = mutedCol;
        rec.fillText(
          "Grab any note or rest and drop it onto the staff or piano roll",
          trayX + 16,
          trayY + 41,
        );
      },
      { hit: false, snap: false, role: "presentation", label: "Visual Note Tray" },
    );

    const earHidden = Boolean(practiceVisualState?.earHidden);

    // 3. Score Card Chrome (non-hitting background + stacked staves OR piano roll grid OR hidden Ear card)
    board.drawGroup(
      "card-score-chrome",
      (rec) => {
        const headerTitle = earHidden
          ? `⠿  Play by Ear · Hidden Motif (${practiceVisualState?.earMatchedCount ?? 0}/${practiceVisualState?.earNoteCount ?? 0} matched)`
          : isMultiPart
            ? `⠿  ${parts[0]?.arrangement.title ?? arrangement.title} · ${parts.length} Parts · ${arrangement.meter.numerator}/${arrangement.meter.denominator} · ${arrangement.tempoQpm} BPM`
            : `⠿  ${arrangement.title} · ${arrangement.meter.numerator}/${arrangement.meter.denominator} · ${arrangement.tempoQpm} BPM`;
        drawCardShell(rec, {
          x: scoreCardX,
          y: scoreCardY,
          w: CARD_WIDTH,
          h: scoreCardH,
          title: headerTitle,
          subtitle: earHidden
            ? "Listen and echo back on your instrument — pitches stay hidden until Reveal"
            : modeHint,
          cardBg,
          headerBg,
          borderCol,
          textCol,
          mutedCol,
        });

        if (earHidden) {
          const count = Math.max(1, practiceVisualState?.earNoteCount ?? 3);
          const matched = practiceVisualState?.earMatchedCount ?? 0;
          const gap = 56;
          const totalW = (count - 1) * gap;
          const startCx = scoreCardX + CARD_WIDTH / 2 - totalW / 2;
          const cy = scoreCardY + TITLE_BAR_H + (scoreCardH - TITLE_BAR_H) / 2;
          for (let i = 0; i < count; i++) {
            const cx = startCx + i * gap;
            const isDone = i < matched;
            const isCurr = i === matched;
            rec.beginPath();
            rec.arc(cx, cy, 20, 0, Math.PI * 2);
            rec.fillStyle = isDone
              ? playingCol
              : isCurr
                ? dark
                  ? "rgba(142, 192, 255, 0.2)"
                  : "rgba(27, 82, 147, 0.12)"
                : dark
                  ? "#232724"
                  : "#f3f1ea";
            rec.fill();
            rec.strokeStyle = isDone ? playingCol : isCurr ? accentCol : borderCol;
            rec.lineWidth = isCurr ? 2.2 : 1.4;
            rec.stroke();
            rec.font = `700 15px ${FONT}`;
            rec.fillStyle = isDone ? "#ffffff" : isCurr ? accentCol : mutedCol;
            rec.textAlign = "center";
            rec.fillText(isDone ? "✓" : "?", cx, cy + 5);
            rec.textAlign = "start";
          }
          return;
        }

        if (viewMode === "piano-roll") {
          drawPianoRollGridToCanvasIr(rec, pianoRollLayout, prTheme);
          if (parts.length > 1) {
            drawPianoRollGhostPartsToCanvasIr(
              rec,
              pianoRollLayout,
              parts.filter((p) => p.id !== activePartId),
            );
          }
        } else if (isMultiPart && partLanes.length > 1) {
          // Draw each stacked part lane across all systems (active tint, left part/instrument label, overlay, engraved staff)
          partLanes.forEach((lane, idx) => {
            const prevLane = idx > 0 ? partLanes[idx - 1] : undefined;
            const isNewSystem = Boolean(prevLane && prevLane.systemIndex !== lane.systemIndex);
            const isLaneActive = lane.part.id === activePartId;
            const laneProfile = getPortableInstrumentProfile(lane.part.instrumentId);

            // Crisp system separator + measure number label (e.g. "m. 5") when wrapping to a new system
            if (isNewSystem) {
              const sepY = lane.laneTop - SYSTEM_GAP / 2 - 2;
              rec.beginPath();
              rec.moveTo(scoreCardX + 14, sepY);
              rec.lineTo(scoreCardX + CARD_WIDTH - 14, sepY);
              rec.strokeStyle = dark ? "rgba(255,255,255,0.16)" : "rgba(0,0,0,0.14)";
              rec.lineWidth = 1.2;
              rec.stroke();

              rec.font = `700 10px ${FONT}`;
              rec.fillStyle = mutedCol;
              rec.fillText(`m. ${lane.startMeasure + 1}`, lane.staffX, sepY + 12);
            } else if (idx > 0) {
              // Subtle divider line between stacked staves inside the same system
              rec.beginPath();
              rec.moveTo(scoreCardX + 14, lane.laneTop - PART_LANE_GAP / 2);
              rec.lineTo(scoreCardX + CARD_WIDTH - 14, lane.laneTop - PART_LANE_GAP / 2);
              rec.strokeStyle = dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.07)";
              rec.lineWidth = 1;
              rec.stroke();
            }

            // Subtle tinted band for the currently active part
            if (isLaneActive) {
              rec.beginPath();
              rec.roundRect(
                scoreCardX + 6,
                lane.laneTop - 2,
                CARD_WIDTH - 12,
                lane.laneHeight + 4,
                8,
              );
              rec.fillStyle = dark ? "rgba(142, 192, 255, 0.08)" : "rgba(27, 82, 147, 0.055)";
              rec.fill();

              // Crisp colored vertical bar on the left edge of the active part
              rec.beginPath();
              rec.roundRect(scoreCardX + 6, lane.laneTop + 4, 3.5, lane.laneHeight - 8, 2);
              rec.fillStyle = lane.part.color;
              rec.fill();
            }

            // Left-gutter Part & Instrument Label (repeated on each system like a real orchestral score)
            const labelMidY = lane.laneTop + lane.laneHeight * 0.5;
            const prevAlpha = rec.globalAlpha;
            if (lane.part.muted) rec.globalAlpha = 0.45;

            rec.beginPath();
            rec.arc(scoreCardX + 20, labelMidY - 7, 4, 0, Math.PI * 2);
            rec.fillStyle = lane.part.color;
            rec.fill();

            rec.font = `${isLaneActive ? "700" : "600"} 12px ${FONT}`;
            rec.fillStyle = isLaneActive ? textCol : mutedCol;
            rec.fillText(lane.part.label, scoreCardX + 29, labelMidY - 3);

            rec.font = `500 10.5px ${FONT}`;
            rec.fillStyle = mutedCol;
            const shortLabel =
              laneProfile.shortName.length > 15
                ? `${laneProfile.shortName.slice(0, 14)}…`
                : laneProfile.shortName;
            rec.fillText(
              lane.part.muted ? `${shortLabel} (muted)` : shortLabel,
              scoreCardX + 16,
              labelMidY + 13,
            );
            rec.globalAlpha = prevAlpha;

            // Engraved staff chrome (+ optional MIDI overlay) for this part's system slice
            if (lane.engraved) {
              const lanePlayingEv =
                isPlaying && !lane.part.muted
                  ? findActiveEventAtBeat(lane.part.arrangement, playheadBeat)
                  : undefined;
              if (viewMode === "overlay") {
                drawStaffMidiOverlayToCanvasIr(rec, lane.engraved, {
                  x: lane.staffX,
                  y: lane.staffY,
                  dark,
                  accentCol: lane.part.color,
                  playingCol,
                  warnCol,
                  selectedEventIds: isLaneActive ? selectedSet : new Set(),
                  outOfRangeEventIds: isLaneActive ? outOfRangeEventIds : new Set(),
                  playingEventId: lanePlayingEv?.id,
                });
              }
              const prevStaffAlpha = rec.globalAlpha;
              if (lane.part.muted) rec.globalAlpha = 0.42;
              drawEngravedChromeToCanvasIr(
                rec,
                lane.engraved,
                lane.staffX,
                lane.staffY,
                isLaneActive ? textCol : mutedCol,
              );
              rec.globalAlpha = prevStaffAlpha;
            }
          });

          // Draw one classic orchestral system bracket per wrapped system!
          const systemsMap = new Map<number, EngravedPartLane[]>();
          for (const lane of partLanes) {
            const bucket = systemsMap.get(lane.systemIndex) ?? [];
            bucket.push(lane);
            systemsMap.set(lane.systemIndex, bucket);
          }
          for (const sysLanes of systemsMap.values()) {
            const firstEng = sysLanes[0];
            const lastEng = sysLanes[sysLanes.length - 1];
            if (!firstEng || !lastEng) continue;
            const firstGroup = firstEng.engraved?.eventGroups[0];
            const lastGroup = lastEng.engraved?.eventGroups[0];
            const bracketX = firstEng.staffX - 6;
            const bracketTop = firstGroup
              ? firstEng.staffY + firstGroup.staffTop - 2
              : firstEng.laneTop + 20;
            const bracketBottom = lastGroup
              ? lastEng.staffY + lastGroup.staffBottom + 2
              : lastEng.laneTop + lastEng.laneHeight - 20;

            rec.beginPath();
            rec.moveTo(bracketX + 6, bracketTop - 3);
            rec.lineTo(bracketX, bracketTop);
            rec.lineTo(bracketX, bracketBottom);
            rec.lineTo(bracketX + 6, bracketBottom + 3);
            rec.strokeStyle = textCol;
            rec.lineWidth = 2.2;
            rec.stroke();
          }
        } else if (engraved) {
          if (viewMode === "overlay") {
            drawStaffMidiOverlayToCanvasIr(rec, engraved, {
              x: scoreX,
              y: scoreY,
              dark,
              accentCol,
              playingCol,
              warnCol,
              selectedEventIds: selectedSet,
              outOfRangeEventIds,
              playingEventId: playingEvent?.id,
            });
          }
          drawEngravedChromeToCanvasIr(rec, engraved, scoreX, scoreY, textCol);
        } else {
          rec.font = `500 13px ${FONT}`;
          rec.fillStyle = mutedCol;
          rec.fillText("Engraving score with abcjs…", scoreX + 12, scoreY + 42);
        }
      },
      { hit: false, snap: false, role: "presentation", label: "Score Staff Chrome" },
    );

    // 4. Movable drag handles for Note Tray & Score Card header + Accidental toggles + Draggable note tokens
    const nextDynamicIds = new Set<string>();
    const tokenW = 58;
    const tokenH = 44;
    const tokenGap = 8;
    const accBtnW = 30;
    const accBtnH = 34;
    const accGap = 4;
    const trayRight = trayX + CARD_WIDTH - 14;
    const trayStartX =
      trayRight - (TRAY_NOTES.length * tokenW + (TRAY_NOTES.length - 1) * tokenGap);
    const accGroupW = TRAY_ACCIDENTALS.length * accBtnW + (TRAY_ACCIDENTALS.length - 1) * accGap;
    const accStartX = trayStartX - accGroupW - 14;
    const tokenY = trayY + (NOTE_TRAY_H - tokenH) / 2;
    const accY = trayY + (NOTE_TRAY_H - accBtnH) / 2;

    nextDynamicIds.add("score-drag-handle");
    board.drawGroup(
      "score-drag-handle",
      (rec) => {
        rec.fillStyle = "rgba(0, 0, 0, 0.001)";
        rec.fillRect(scoreCardX, scoreCardY, CARD_WIDTH, TITLE_BAR_H);
      },
      { role: "button", label: "Move Score Card on canvas", snap: false },
    );

    if (isComposeMode) {
      nextDynamicIds.add("note-tray-handle");
      board.drawGroup(
        "note-tray-handle",
        (rec) => {
          rec.fillStyle = "rgba(0, 0, 0, 0.001)";
          rec.fillRect(trayX, trayY, Math.max(100, accStartX - trayX - 8), NOTE_TRAY_H);
        },
        { role: "button", label: "Move Visual Note Tray on canvas", snap: false },
      );

      TRAY_ACCIDENTALS.forEach((acc, idx) => {
        nextDynamicIds.add(acc.id);
        const ax = accStartX + idx * (accBtnW + accGap);
        const isSelectedAcc = trayAccidental === acc.value;
        board.drawGroup(
          acc.id,
          (rec) => {
            rec.beginPath();
            rec.roundRect(ax, accY, accBtnW, accBtnH, 8);
            rec.fillStyle = isSelectedAcc
              ? dark
                ? "rgba(142, 192, 255, 0.24)"
                : "rgba(27, 82, 147, 0.14)"
              : dark
                ? "#252926"
                : "#ffffff";
            rec.fill();
            rec.strokeStyle = isSelectedAcc ? accentCol : borderCol;
            rec.lineWidth = isSelectedAcc ? 1.6 : 1;
            rec.stroke();

            rec.font = `700 15px ${FONT}`;
            rec.fillStyle = isSelectedAcc ? accentCol : textCol;
            rec.textAlign = "center";
            rec.fillText(acc.glyph, ax + accBtnW / 2, accY + 23);
            rec.textAlign = "start";
          },
          {
            role: "button",
            label: `Set note tray accidental to ${acc.name}`,
            snap: false,
          },
        );
      });

      TRAY_NOTES.forEach((token, idx) => {
        nextDynamicIds.add(token.id);
        const tx = trayStartX + idx * (tokenW + tokenGap);
        const isDraggingToken = paletteGhost?.tokenId === token.id;
        board.drawGroup(
          token.id,
          (rec) => {
            drawDraggableNoteTokenToCanvasIr(rec, {
              x: tx,
              y: tokenY,
              width: tokenW,
              height: tokenH,
              ticks: token.ticks,
              kind: token.kind,
              label: token.label,
              accidental: token.kind === "note" ? trayAccidental : undefined,
              dark,
              inkCol: textCol,
              mutedCol,
              borderCol,
              accentCol,
              active: isDraggingToken,
            });
          },
          {
            role: "button",
            label: `Drag ${token.name} onto score`,
            snap: false,
          },
        );
      });
    }

    // 4. Interactive Score Content — Piano Roll OR Engraved Staff (with optional MIDI Overlay)
    if (viewMode === "piano-roll") {
      // Clickable empty grid background (mounted BEFORE note bars so notes sit on top!)
      nextDynamicIds.add("pr-grid-bg");
      board.drawGroup(
        "pr-grid-bg",
        (rec) => {
          rec.fillStyle = "rgba(0, 0, 0, 0.001)";
          rec.fillRect(
            pianoRollLayout.gridX,
            pianoRollLayout.gridY,
            pianoRollLayout.gridW,
            pianoRollLayout.gridH,
          );
        },
        { role: "button", label: "Piano roll grid (click to add MIDI note)", snap: false },
      );

      // Clickable left-gutter piano keys to audition any MIDI pitch
      for (let m = pianoRollLayout.maxMidi; m >= pianoRollLayout.minMidi; m--) {
        const kid = `pr-key:${m}`;
        nextDynamicIds.add(kid);
        board.drawGroup(
          kid,
          (rec) => {
            drawPianoRollKeyToCanvasIr(rec, pianoRollLayout, m, {
              dark,
              highlighted: visualizedMidi === m,
              accentCol,
              borderCol,
            });
          },
          { role: "button", label: `Piano key ${noteName(m)}`, pitchMidi: m, snap: false },
        );
      }

      // Interactive MIDI note bars + left MIDI start handles + right-edge duration/gate resize handles
      const isMultiPrDrag =
        Boolean(pianoRollDrag) && selectedSet.size > 1 && selectedSet.has(pianoRollDrag!.eventId);
      for (const bar of pianoRollLayout.bars) {
        const nid = `pr-note:${bar.eventId}`;
        nextDynamicIds.add(nid);
        const isSel = selectedSet.has(bar.eventId);
        const dragForThis = pianoRollDrag?.eventId === bar.eventId ? pianoRollDrag : null;
        const resizeForThis = pianoRollResize?.eventId === bar.eventId ? pianoRollResize : null;
        const startForThis = prStartDrag?.eventId === bar.eventId ? prStartDrag : null;
        const groupMidiDelta =
          dragForThis?.deltaSemitones ??
          (isMultiPrDrag && isSel ? pianoRollDrag?.deltaSemitones : undefined);

        board.drawGroup(
          nid,
          (rec) => {
            drawPianoRollBarToCanvasIr(rec, pianoRollLayout, bar, {
              theme: prTheme,
              isSelected: isSel,
              isPlaying: playingEvent?.id === bar.eventId,
              isOutOfRange: outOfRangeEventIds.has(bar.eventId),
              dragMidiDelta: groupMidiDelta,
              dragDeltaX: dragForThis?.deltaX ?? startForThis?.previewOffsetX,
              dragDelete: dragForThis?.deleteIntent,
              resizeDurationTick: resizeForThis?.durationTick,
            });
          },
          {
            role: "button",
            label: `MIDI Note ${noteName(bar.midi)}`,
            eventId: bar.eventId,
            pitchMidi: bar.midi,
            snap: false,
          },
        );

        if (isSel || startForThis) {
          const sid = `pr-start:${bar.eventId}`;
          nextDynamicIds.add(sid);
          board.drawGroup(
            sid,
            (rec) => {
              drawPianoRollLeftStartHandleToCanvasIr(rec, bar, {
                active: Boolean(startForThis),
                previewOffsetX: startForThis?.previewOffsetX,
              });
            },
            {
              role: "button",
              label: `Adjust ${noteName(bar.midi)} MIDI start offset`,
              eventId: bar.eventId,
              snap: false,
            },
          );
        }

        const rid = `pr-resize:${bar.eventId}`;
        nextDynamicIds.add(rid);
        board.drawGroup(
          rid,
          (rec) => {
            drawPianoRollResizeHandleToCanvasIr(rec, bar, {
              active: Boolean(resizeForThis),
              previewWidth: resizeForThis
                ? Math.max(14, resizeForThis.durationTick * pianoRollLayout.pxPerTick - 2)
                : undefined,
            });
          },
          {
            role: "button",
            label: `Resize ${noteName(bar.midi)} duration (Alt-drag for MIDI gate)`,
            eventId: bar.eventId,
            snap: false,
          },
        );
      }

      // Interactive Velocity Lane below Piano Roll grid
      if (pianoRollLayout.velocityLaneH > 0) {
        nextDynamicIds.add("pr-velocity-lane-bg");
        board.drawGroup(
          "pr-velocity-lane-bg",
          (rec) => {
            drawPianoRollVelocityLaneToCanvasIr(rec, pianoRollLayout, prTheme);
          },
          { role: "presentation", label: "Velocity lane", snap: false },
        );

        for (const bar of pianoRollLayout.bars) {
          const vid = `pr-vel:${bar.eventId}`;
          nextDynamicIds.add(vid);
          const isVelActive = prVelocityDrag?.eventId === bar.eventId;
          board.drawGroup(
            vid,
            (rec) => {
              drawPianoRollVelocityStemToCanvasIr(rec, pianoRollLayout, bar, {
                isSelected: selectedSet.has(bar.eventId),
                isActive: isVelActive,
                previewVelocity: isVelActive ? prVelocityDrag?.velocity : undefined,
                accentCol,
                dark,
              });
            },
            {
              role: "button",
              label: `Velocity ${Math.round(bar.velocity * 100)}% (${dynamicMarkingForVelocity(bar.velocity)})`,
              eventId: bar.eventId,
              snap: false,
            },
          );
        }
      }

      // Multi-note phrase time-stretch handle on the Piano Roll (drag left/right to scale all selected durations!)
      if (selectedEventIds.length > 1) {
        const orderedSelBars = pianoRollLayout.bars.filter((b) => selectedSet.has(b.eventId));
        const firstSelBar = orderedSelBars[0];
        const lastSelBar = orderedSelBars[orderedSelBars.length - 1];
        if (firstSelBar && lastSelBar) {
          nextDynamicIds.add("pr-selection-stretch");
          const sx = lastSelBar.x + lastSelBar.width;
          const sy = pianoRollLayout.gridY + 4;
          const sh = Math.max(24, pianoRollLayout.gridH - 8);
          board.drawGroup(
            "pr-selection-stretch",
            (rec) => {
              rec.beginPath();
              rec.moveTo(sx, sy);
              rec.lineTo(sx, sy + sh);
              rec.strokeStyle = "#7c3aed";
              rec.lineWidth = 2.2;
              rec.stroke();

              rec.beginPath();
              rec.roundRect(sx - 8, sy + sh / 2 - 12, 16, 24, 6);
              rec.fillStyle = "#7c3aed";
              rec.fill();
              rec.strokeStyle = "#ffffff";
              rec.lineWidth = 1.4;
              rec.stroke();

              rec.font = `700 10px ${FONT}`;
              rec.fillStyle = "#ffffff";
              rec.textAlign = "center";
              rec.fillText("⇔", sx, sy + sh / 2 + 3.5);
              rec.textAlign = "start";
            },
            {
              role: "button",
              label: "Stretch selected phrase duration",
              snap: false,
            },
          );
        }
      }
    } else if (partLanes.some((l) => l.engraved !== null)) {
      // Inactive stacked part lanes across all systems: clickable lane hit-targets + clickable notes on the same score page
      if (isMultiPart) {
        for (const lane of partLanes) {
          if (lane.part.id === activePartId || !lane.engraved) continue;
          const sysSuffix = lane.systemIndex > 0 ? `@s${lane.systemIndex}` : "";
          const laneHitId = `part-lane:${lane.part.id}${sysSuffix}`;
          nextDynamicIds.add(laneHitId);
          board.drawGroup(
            laneHitId,
            (rec) => {
              rec.fillStyle = "rgba(0, 0, 0, 0.001)";
              rec.fillRect(scoreCardX + 6, lane.laneTop, CARD_WIDTH - 12, lane.laneHeight);
            },
            {
              role: "button",
              label:
                lane.systemIndex === 0
                  ? `Select ${lane.part.label} (${getPortableInstrumentProfile(lane.part.instrumentId).shortName})`
                  : `Select ${lane.part.label} system ${lane.systemIndex + 1}`,
              snap: false,
            },
          );

          const lanePlayingEv =
            isPlaying && !lane.part.muted
              ? findActiveEventAtBeat(lane.part.arrangement, playheadBeat)
              : undefined;
          const laneOpts = {
            x: lane.staffX,
            y: lane.staffY,
            inkColor: lane.part.muted ? mutedCol : textCol,
            accentColor: lane.part.color,
            playingColor: playingCol,
            warnColor: warnCol,
            dark,
            selectedEventIds: new Set<string>(),
            outOfRangeEventIds: new Set<string>(),
            playingEventId: lanePlayingEv?.id,
            dragPreview: null,
          };

          for (const group of lane.engraved.eventGroups) {
            const pgid = `part-note:${lane.part.id}:${group.eventId}${sysSuffix}`;
            nextDynamicIds.add(pgid);
            board.drawGroup(
              pgid,
              (rec) => {
                const prevAlpha = rec.globalAlpha;
                if (lane.part.muted) rec.globalAlpha = 0.42;
                drawEngravedEventGroupToCanvasIr(rec, lane.engraved!, group, laneOpts);
                rec.globalAlpha = prevAlpha;
              },
              {
                role: "button",
                label:
                  group.kind === "note" && group.midi !== undefined
                    ? `${lane.part.label} Note ${noteName(group.midi)}`
                    : `${lane.part.label} Rest`,
                eventId: group.eventId,
                pitchMidi: group.midi ?? null,
                snap: false,
              },
            );
          }
        }
      }

      // Active part lanes across ALL systems (so notes in System 1, System 2, ... are all fully interactive!)
      const activePartMuted = activeLane?.part.muted ?? false;
      const seenActiveNoteIds = new Set<string>();
      const seenResizeIds = new Set<string>();

      if (!earHidden) {
        for (const lane of activePartLanes) {
          const laneEng = lane.engraved;
          if (!laneEng) continue;
          const scoreOpts = {
            x: lane.staffX,
            y: lane.staffY,
            inkColor: activePartMuted ? mutedCol : textCol,
            accentColor: isMultiPart ? lane.part.color : accentCol,
            playingColor: playingCol,
            warnColor: warnCol,
            dark,
            selectedEventIds: selectedSet,
            outOfRangeEventIds,
            playingEventId: !activePartMuted ? playingEvent?.id : undefined,
            completedEventIds: practiceVisualState?.completedEventIds,
            wrongEventId: practiceVisualState?.wrongEventId,
            showStaffLabels,
            namingSystem,
            dragPreview,
          };

          for (const group of laneEng.eventGroups) {
            const isContinuation = seenActiveNoteIds.has(group.eventId);
            seenActiveNoteIds.add(group.eventId);
            const gid = isContinuation
              ? `canvas-note:${group.eventId}@s${lane.systemIndex}`
              : `canvas-note:${group.eventId}`;
            nextDynamicIds.add(gid);
            board.drawGroup(
              gid,
              (rec) => {
                drawEngravedEventGroupToCanvasIr(rec, laneEng, group, scoreOpts);
              },
              {
                role: "button",
                label:
                  group.kind === "note" && group.midi !== undefined
                    ? `Note ${noteName(group.midi)}`
                    : "Rest",
                eventId: group.eventId,
                pitchMidi: group.midi ?? null,
                snap: false,
              },
            );

            // Horizontal duration-span bar + right-edge resize anchor aligned to the note's true musical space on the staff
            const isSelectedNote = selectedSet.has(group.eventId);
            const isResizingThis = staffResize?.eventId === group.eventId;
            if ((isSelectedNote || isResizingThis) && !seenResizeIds.has(group.eventId)) {
              const span = computeEngravedEventDurationSpan(
                laneEng,
                group.eventId,
                lane.staffX,
                lane.staffY,
              );
              if (span) {
                seenResizeIds.add(group.eventId);
                const rid = `canvas-note-resize:${group.eventId}`;
                nextDynamicIds.add(rid);
                const handleW = 10;
                const handleH = 18;
                const hx = span.endX - handleW / 2;
                const hy = span.y + span.height - handleH + 2;
                board.drawGroup(
                  rid,
                  (rec) => {
                    // Subtle translucent horizontal duration-span bracket showing the exact space this note takes
                    rec.beginPath();
                    rec.roundRect(span.startX, span.y + span.height - 6, span.width, 6, 3);
                    rec.fillStyle = dark ? "rgba(142, 192, 255, 0.22)" : "rgba(27, 82, 147, 0.14)";
                    rec.fill();

                    // Crisp right-edge duration anchor pill at span.endX
                    rec.beginPath();
                    rec.roundRect(hx, hy, handleW, handleH, 4);
                    rec.fillStyle = accentCol;
                    rec.fill();
                    rec.strokeStyle = "#ffffff";
                    rec.lineWidth = 1.3;
                    rec.stroke();

                    // Subtle vertical grip lines inside anchor
                    rec.beginPath();
                    rec.moveTo(hx + 3.6, hy + 4.5);
                    rec.lineTo(hx + 3.6, hy + handleH - 4.5);
                    rec.moveTo(hx + 6.4, hy + 4.5);
                    rec.lineTo(hx + 6.4, hy + handleH - 4.5);
                    rec.strokeStyle = "#ffffff";
                    rec.lineWidth = 1.1;
                    rec.stroke();
                  },
                  {
                    role: "button",
                    label: `Resize ${group.kind === "note" && group.midi !== undefined ? noteName(group.midi) : "Rest"} duration`,
                    eventId: group.eventId,
                    snap: false,
                  },
                );
              }
            }
          }
        }
      }

      // Multi-note phrase time-stretch handle on the Staff (Compose mode only)
      if (isComposeMode && !earHidden && selectedEventIds.length > 1) {
        const orderedSel = arrangement.events.filter((ev) => selectedSet.has(ev.id));
        const lastSelEv = orderedSel[orderedSel.length - 1];
        if (lastSelEv) {
          const lastLane = activePartLanes.find((l) =>
            l.engraved?.primaryGroupByEventId.has(lastSelEv.id),
          );
          const lastSpan = lastLane?.engraved
            ? computeEngravedEventDurationSpan(
                lastLane.engraved,
                lastSelEv.id,
                lastLane.staffX,
                lastLane.staffY,
              )
            : null;
          if (lastSpan) {
            nextDynamicIds.add("canvas-selection-stretch");
            const handleW = 16;
            const handleH = 24;
            const hx = lastSpan.endX - handleW / 2;
            const hy = lastSpan.y + lastSpan.height / 2 - handleH / 2;
            board.drawGroup(
              "canvas-selection-stretch",
              (rec) => {
                rec.beginPath();
                rec.moveTo(lastSpan.endX, lastSpan.y);
                rec.lineTo(lastSpan.endX, lastSpan.y + lastSpan.height);
                rec.strokeStyle = "#7c3aed";
                rec.lineWidth = 2.2;
                rec.stroke();

                rec.beginPath();
                rec.roundRect(hx, hy, handleW, handleH, 6);
                rec.fillStyle = "#7c3aed";
                rec.fill();
                rec.strokeStyle = "#ffffff";
                rec.lineWidth = 1.4;
                rec.stroke();

                rec.font = `700 10px ${FONT}`;
                rec.fillStyle = "#ffffff";
                rec.textAlign = "center";
                rec.fillText("⇔", lastSpan.endX, hy + handleH / 2 + 3.5);
                rec.textAlign = "start";
              },
              {
                role: "button",
                label: "Stretch selected phrase duration",
                snap: false,
              },
            );
          }
        }
      }
    }

    // 5. Live Playhead + Multi-Note Drag Ghosts + Marquee Box + Staff/Piano Roll Resize & Expression Badges
    board.drawGroup(
      "score-playhead",
      (rec) => {
        if (playheadBeat !== undefined) {
          if (viewMode === "piano-roll") {
            drawPianoRollPlayheadToCanvasIr(rec, pianoRollLayout, playheadBeat, playingCol);
          } else {
            const tick = playheadBeat * CANONICAL_PPQ;
            const measureTicks = Math.max(1, measureTicksForMeter(arrangement.meter));
            const currentMeasure = Math.floor(tick / measureTicks);
            for (const lane of partLanes) {
              if (!lane.engraved || lane.part.muted) continue;
              if (
                isMultiPart &&
                (currentMeasure < lane.startMeasure || currentMeasure >= lane.endMeasure)
              ) {
                continue;
              }
              const lanePlaying = findActiveEventAtBeat(lane.part.arrangement, playheadBeat);
              if (!lanePlaying) continue;
              const activeGroup: EngravedEventVectorGroup | undefined =
                lane.engraved.primaryGroupByEventId.get(lanePlaying.id);
              if (!activeGroup) continue;
              const ratio = Math.max(
                0,
                Math.min(1, (tick - lanePlaying.startTick) / Math.max(1, lanePlaying.durationTick)),
              );
              const px = lane.staffX + activeGroup.x + activeGroup.width * ratio;
              const pyTop = lane.staffY + activeGroup.staffTop - 10;
              const pyBottom = lane.staffY + activeGroup.staffBottom + 10;

              rec.beginPath();
              rec.moveTo(px, pyTop);
              rec.lineTo(px, pyBottom);
              rec.strokeStyle = playingCol;
              rec.lineWidth = 2.5;
              rec.stroke();

              rec.beginPath();
              rec.arc(px, pyTop, 4, 0, Math.PI * 2);
              rec.fillStyle = playingCol;
              rec.fill();
            }
          }
        }

        // Live horizontal duration-stretch/shrink ghost when dragging a staff note's duration anchor
        if (staffResize) {
          const resizeLane =
            activePartLanes.find((l) =>
              l.engraved?.primaryGroupByEventId.has(staffResize.eventId),
            ) ?? activeLane;
          const span = resizeLane?.engraved
            ? computeEngravedEventDurationSpan(
                resizeLane.engraved,
                staffResize.eventId,
                resizeLane.staffX,
                resizeLane.staffY,
              )
            : null;
          if (span) {
            const gx = span.startX;
            const gy = span.y;
            const gw = Math.max(10, span.width + staffResize.previewDeltaX);
            const gh = span.height;
            rec.beginPath();
            rec.roundRect(gx, gy, gw, gh, 5);
            rec.fillStyle = "rgba(27, 82, 147, 0.22)";
            rec.fill();
            rec.strokeStyle = accentCol;
            rec.lineWidth = 2;
            rec.stroke();

            const preset = DURATION_PRESETS.find((p) => p.ticks === staffResize.durationTick);
            const badge =
              preset?.id ?? `${Math.round((staffResize.durationTick / 960) * 100) / 100}b`;
            rec.beginPath();
            rec.roundRect(gx + gw - 18, gy - 22, 36, 18, 9);
            rec.fillStyle = accentCol;
            rec.fill();
            rec.font = `700 10px ${FONT}`;
            rec.fillStyle = "#ffffff";
            rec.textAlign = "center";
            rec.fillText(badge, gx + gw, gy - 9.5);
            rec.textAlign = "start";
          }
        }

        // Live phrase time-stretch ghost box when dragging a multi-note selection's right edge
        if (selectionStretch) {
          const gx = selectionStretch.anchorStartX;
          const gy = selectionStretch.y;
          const gw = Math.max(16, selectionStretch.baseWidth + selectionStretch.previewDeltaX);
          const gh = selectionStretch.height;
          rec.beginPath();
          rec.roundRect(gx, gy, gw, gh, 6);
          rec.fillStyle = "rgba(124, 58, 237, 0.18)";
          rec.fill();
          rec.strokeStyle = "#7c3aed";
          rec.lineWidth = 2;
          rec.stroke();

          const badge = `${selectionStretch.scaleFactor}×`;
          rec.beginPath();
          rec.roundRect(gx + gw - 20, gy - 22, 40, 18, 9);
          rec.fillStyle = "#7c3aed";
          rec.fill();
          rec.font = `700 10px ${FONT}`;
          rec.fillStyle = "#ffffff";
          rec.textAlign = "center";
          rec.fillText(badge, gx + gw, gy - 9.5);
          rec.textAlign = "start";
        }

        // Live multi-note staff vertical drag ghost preview for all other selected notes
        if (
          dragPreview &&
          dragPreview.deltaSteps !== 0 &&
          viewMode !== "piano-roll" &&
          selectedSet.size > 1 &&
          selectedSet.has(dragPreview.eventId)
        ) {
          const dy = -dragPreview.deltaSteps * 5.2;
          rec.save();
          for (const lane of activePartLanes) {
            if (!lane.engraved) continue;
            for (const g of lane.engraved.eventGroups) {
              if (
                !selectedSet.has(g.eventId) ||
                g.eventId === dragPreview.eventId ||
                g.kind !== "note"
              ) {
                continue;
              }
              const cx = lane.staffX + g.x + g.width * 0.5;
              const cy = lane.staffY + g.noteheadY + dy;
              rec.beginPath();
              rec.ellipse(cx, cy, 6.2, 4.4, -0.32, 0, Math.PI * 2);
              rec.fillStyle = "rgba(37, 99, 235, 0.42)";
              rec.fill();
              rec.strokeStyle = "#2563eb";
              rec.lineWidth = 1.4;
              rec.stroke();
            }
          }
          rec.restore();
        }

        // Live marquee rubber-band selection box (Staff & Piano Roll)
        if (marqueeBox) {
          const mx = Math.min(marqueeBox.startX, marqueeBox.curX);
          const my = Math.min(marqueeBox.startY, marqueeBox.curY);
          const mw = Math.abs(marqueeBox.curX - marqueeBox.startX);
          const mh = Math.abs(marqueeBox.curY - marqueeBox.startY);
          rec.save();
          rec.beginPath();
          rec.roundRect(mx, my, mw, mh, 4);
          rec.fillStyle = "rgba(37, 99, 235, 0.14)";
          rec.fill();
          rec.setLineDash([5, 3]);
          rec.strokeStyle = "#2563eb";
          rec.lineWidth = 1.6;
          rec.stroke();
          rec.restore();
        }

        // Live badge for Piano Roll direct MIDI Start offset, MIDI Gate (Alt-drag), or Velocity Lane drag
        if (viewMode === "piano-roll") {
          const badgeTarget = prStartDrag
            ? {
                bar: pianoRollLayout.barByEventId.get(prStartDrag.eventId),
                text: `Start ${prStartDrag.offsetTick >= 0 ? "+" : ""}${prStartDrag.offsetTick}t`,
                color: "#d97706",
              }
            : pianoRollResize?.gateRatio !== undefined
              ? {
                  bar: pianoRollLayout.barByEventId.get(pianoRollResize.eventId),
                  text: `Gate ${Math.round(pianoRollResize.gateRatio * 100)}%`,
                  color: "#7c3aed",
                }
              : prVelocityDrag
                ? {
                    bar: pianoRollLayout.barByEventId.get(prVelocityDrag.eventId),
                    text: `${Math.round(prVelocityDrag.velocity * 100)}% ${dynamicMarkingForVelocity(prVelocityDrag.velocity)}`,
                    color: "#7c3aed",
                  }
                : null;
          if (badgeTarget?.bar) {
            const bx = badgeTarget.bar.x + badgeTarget.bar.width / 2;
            const by = prVelocityDrag ? pianoRollLayout.velocityLaneY - 6 : badgeTarget.bar.y - 8;
            rec.beginPath();
            rec.roundRect(bx - 34, by - 16, 68, 17, 5);
            rec.fillStyle = badgeTarget.color;
            rec.fill();
            rec.font = `700 10px ${FONT}`;
            rec.fillStyle = "#ffffff";
            rec.textAlign = "center";
            rec.fillText(badgeTarget.text, bx, by - 4);
            rec.textAlign = "start";
          }
        }

        // Live vertical swap/reorder insertion indicator when dragging a note horizontally
        const activeReorder = dragPreview?.reorderTarget ?? pianoRollDrag?.reorderTarget;
        if (activeReorder) {
          rec.beginPath();
          rec.moveTo(activeReorder.cursorX, activeReorder.topY);
          rec.lineTo(activeReorder.cursorX, activeReorder.bottomY);
          rec.strokeStyle = accentCol;
          rec.lineWidth = 2.6;
          rec.stroke();

          rec.beginPath();
          rec.arc(activeReorder.cursorX, activeReorder.topY, 4, 0, Math.PI * 2);
          rec.fillStyle = accentCol;
          rec.fill();
        }

        // Live ghost preview when dragging a note or rest from the visual Note Tray onto the score
        if (paletteGhost) {
          if (paletteGhost.staffSlot) {
            const s = paletteGhost.staffSlot;
            rec.beginPath();
            rec.moveTo(s.cursorX, s.staffTop);
            rec.lineTo(s.cursorX, s.staffBottom);
            rec.strokeStyle = accentCol;
            rec.lineWidth = 2;
            rec.stroke();

            rec.beginPath();
            rec.ellipse(s.cursorX, s.noteY, 6.5, 4.5, -0.35, 0, Math.PI * 2);
            rec.fillStyle = accentCol;
            rec.fill();

            rec.font = `700 11px ${FONT}`;
            rec.fillStyle = accentCol;
            rec.textAlign = "center";
            rec.fillText(
              paletteGhost.kind === "rest"
                ? "+ Rest"
                : `+ ${formatWrittenPitch(s.writtenPitch, s.midi)}`,
              s.cursorX,
              s.staffTop - 6,
            );
            rec.textAlign = "start";
          } else if (paletteGhost.prTarget) {
            const t = paletteGhost.prTarget;
            const rowIdx = pianoRollLayout.maxMidi - t.midi;
            const gx = pianoRollLayout.gridX + t.tick * pianoRollLayout.pxPerTick;
            const gy = pianoRollLayout.gridY + rowIdx * pianoRollLayout.rowHeight + 1.5;
            const gw = Math.max(16, paletteGhost.durationTick * pianoRollLayout.pxPerTick - 2);
            const gh = Math.max(8, pianoRollLayout.rowHeight - 3);
            rec.beginPath();
            rec.roundRect(gx, gy, gw, gh, 4);
            rec.fillStyle = "rgba(27, 82, 147, 0.45)";
            rec.fill();
            rec.strokeStyle = accentCol;
            rec.lineWidth = 1.6;
            rec.stroke();
            rec.font = `700 10px ${FONT}`;
            rec.fillStyle = "#ffffff";
            rec.fillText(`+ ${noteName(t.midi)}`, gx + 4, gy + gh - 3);
          } else {
            rec.beginPath();
            rec.arc(paletteGhost.worldX, paletteGhost.worldY, 8, 0, Math.PI * 2);
            rec.fillStyle = "rgba(27, 82, 147, 0.35)";
            rec.fill();
          }
        }
      },
      { hit: false, snap: false, role: "presentation" },
    );

    // 6. Multiple Standalone Movable Physical Instruments (each animates its own tied score part simultaneously!)
    const allHitZones: TaggedInstrumentHitZone[] = [];
    const allPillActions: InstrumentPillActionHit[] = [];
    const canRemoveAny = activeProfiles.length > 1;
    let autoCursorY = layoutMode === "side" ? scoreCardY : instCardY;
    const selectedBeat =
      selectedEvent !== undefined ? selectedEvent.startTick / CANONICAL_PPQ : undefined;

    activeProfiles.forEach((profile, idx) => {
      const skeuoSpec = getSkeuomorphicAssetSpec(profile.id);
      const skeuoImage = skeuoSpec ? skeuoImagesRef.current.get(skeuoSpec.assetKey) : undefined;
      const offset = instOffsets[profile.id] ?? { x: 0, y: 0 };
      const isPlaybackVoice = profile.id === playbackInstrumentId;
      const tiedPart = parts.find((p) => p.instrumentId === profile.id);
      const partLabel = tiedPart?.label;

      let instTargetMidi: number | undefined;
      if (tiedPart) {
        if (isPlaying) {
          if (!tiedPart.muted && playheadBeat !== undefined) {
            const ev = findActiveEventAtBeat(tiedPart.arrangement, playheadBeat);
            instTargetMidi = ev?.kind === "note" ? ev.midi : undefined;
          }
        } else if (tiedPart.id === activePartId) {
          instTargetMidi = selectedEvent?.kind === "note" ? selectedEvent.midi : undefined;
        } else if (selectedBeat !== undefined) {
          const ev = findActiveEventAtBeat(tiedPart.arrangement, selectedBeat);
          instTargetMidi = ev?.kind === "note" ? ev.midi : undefined;
        }
      } else {
        instTargetMidi = visualizedMidi;
      }

      const detectedForThisInstrument = isPlaying
        ? instTargetMidi !== undefined
          ? [instTargetMidi]
          : []
        : [...webMidi.activeMidis];

      const placement =
        instTargetMidi !== undefined
          ? getPrimaryInstrumentPlacement(profile, instTargetMidi)
          : null;
      const prefix = partLabel ? `${partLabel} · ${profile.shortName}` : profile.shortName;
      const statusText =
        instTargetMidi !== undefined
          ? `${prefix} · ${isPlaying ? "Playing" : "Selected"} ${noteName(instTargetMidi)}${placement ? ` · ${placement.label}` : " · Out of range"}`
          : `${prefix} · Press keys to input · Drag to move`;

      const baseX = (layoutMode === "side" ? scoreCardX + CARD_WIDTH + 32 : CARD_X) + offset.x;
      const baseY = autoCursorY + offset.y;
      const drawX =
        skeuoSpec && layoutMode === "stack" ? baseX + (CARD_WIDTH - skeuoSpec.width) / 2 : baseX;
      const drawY = baseY + 30;
      const instGroupId = `card-instrument:${profile.id}`;
      nextDynamicIds.add(instGroupId);

      board.drawGroup(
        instGroupId,
        (rec) => {
          if (skeuoSpec && skeuoImage) {
            drawSkeuomorphicInstrumentToCanvasIr(rec, {
              profile,
              spec: skeuoSpec,
              image: skeuoImage,
              x: drawX,
              y: drawY,
              targetMidi: practiceVisualState?.targetMidi ?? instTargetMidi,
              detectedMidis: detectedForThisInstrument,
              highlightMidis: practiceVisualState?.highlightMidis,
              showHoleNumbers,
              showNoteNames,
              namingSystem,
              isPlaying,
              isPlaybackVoice,
              canRemove: canRemoveAny,
              partLabel,
              dark,
            });
          } else {
            drawCardShell(rec, {
              x: baseX,
              y: baseY,
              w: CARD_WIDTH,
              h: INST_CARD_H,
              title: `⠿  ${isPlaybackVoice ? "🔊 " : ""}${partLabel ? `${partLabel} · ` : ""}${profile.name}`,
              subtitle: statusText,
              cardBg,
              headerBg,
              borderCol: isPlaybackVoice ? accentCol : borderCol,
              textCol,
              mutedCol,
            });

            drawPortableInstrumentToCanvasIr(rec, {
              profile,
              x: baseX + 12,
              y: baseY + TITLE_BAR_H + 8,
              width: CARD_WIDTH - 24,
              height: INST_CARD_H - TITLE_BAR_H - 14,
              targetMidi: instTargetMidi,
              detectedMidis: detectedForThisInstrument,
              dark,
            });
          }
        },
        {
          role: "region",
          label: `${profile.name} Visualization`,
          cardId: instGroupId,
          snap: false,
        },
      );

      if (skeuoSpec && skeuoImage) {
        const ctrl = computeInstrumentPillControls(
          skeuoSpec,
          drawX,
          drawY,
          statusText,
          canRemoveAny,
        );
        allPillActions.push({
          instrumentId: profile.id,
          action: "sound",
          ...ctrl.soundBtn,
        });
        if (ctrl.removeBtn) {
          allPillActions.push({
            instrumentId: profile.id,
            action: "remove",
            ...ctrl.removeBtn,
          });
        }

        const zones = computeSkeuomorphicHitZones(profile, skeuoSpec, drawX, drawY);
        for (const zone of zones) {
          allHitZones.push({
            ...zone,
            instrumentId: profile.id,
            voiceFamily: profile.family,
          });
          const zid = `inst-input:${profile.id}:${zone.id}`;
          nextDynamicIds.add(zid);
          board.drawGroup(
            zid,
            (rec) => {
              rec.fillStyle = "rgba(0, 0, 0, 0.001)";
              rec.fillRect(zone.x, zone.y, zone.w, zone.h);
            },
            {
              role: "button",
              label: `Input ${zone.label}`,
              pitchMidi: zone.pitchMidi,
              snap: false,
            },
          );
        }
        autoCursorY += skeuoSpec.height + 54;
      } else {
        autoCursorY += INST_CARD_H + 22;
      }
      if (idx === 0 && activeProfiles.length === 1) {
        // Keep clean single-instrument spacing
      }
    });

    instHitZonesRef.current = allHitZones;
    instPillActionsRef.current = allPillActions;

    for (const prevId of mountedDynamicIdsRef.current) {
      if (!nextDynamicIds.has(prevId)) {
        board.scene.remove(prevId);
      }
    }
    mountedDynamicIdsRef.current = nextDynamicIds;

    if (board.selected.length > 0) {
      syncingBoardSelectionRef.current = true;
      board.select([]);
      syncingBoardSelectionRef.current = false;
    }

    board.render();
  }, [
    board,
    arrangement,
    parts,
    partLanes,
    activePartLanes,
    activeLane,
    isMultiPart,
    activePartId,
    viewMode,
    layoutMode,
    engraved,
    pianoRollLayout,
    scoreCardX,
    scoreCardY,
    scoreCardH,
    scoreX,
    scoreY,
    trayOffset,
    trayAccidental,
    instOffsets,
    imageLoadTick,
    selectedEvent,
    selectedEventIds,
    outOfRangeEventIds,
    playheadBeat,
    playingEvent,
    isPlaying,
    activeProfiles,
    playbackInstrumentId,
    visualizedMidi,
    webMidi.activeMidis,
    dragPreview,
    staffResize,
    selectionStretch,
    marqueeBox,
    prStartDrag,
    prVelocityDrag,
    pianoRollDrag,
    pianoRollResize,
    paletteGhost,
    isComposeMode,
    namingSystem,
    showHoleNumbers,
    showNoteNames,
    showStaffLabels,
    practiceVisualState,
    dark,
  ]);

  const canTie = useMemo(() => {
    if (!selectedEvent || selectedEvent.kind !== "note") return false;
    const idx = arrangement.events.findIndex((e) => e.id === selectedEvent.id);
    const next = arrangement.events[idx + 1];
    return Boolean(next && next.kind === "note" && next.midi === selectedEvent.midi);
  }, [arrangement.events, selectedEvent]);

  const canMerge = selectedEventIds.length >= 2;
  const canSplit = Boolean(selectedEvent && selectedEvent.durationTick >= 240);

  const applyAccidentalToSelected = (targetAccidental: "flat" | "natural" | "sharp") => {
    if (!selectedEvent || selectedEvent.kind !== "note") return;
    const basePitch =
      selectedEvent.writtenPitch ??
      writtenPitchFromMidiAndPolicy(
        selectedEvent.midi ?? 60,
        targetAccidental === "flat" ? "flats" : "sharps",
      );
    const nextWrittenPitch: WrittenPitch = {
      step: basePitch.step,
      octave: basePitch.octave,
      accidental: targetAccidental === "natural" ? undefined : targetAccidental,
    };
    const nextMidi = midiFromWrittenPitch(nextWrittenPitch);
    onExecuteCommand({
      type: "set-pitch",
      eventId: selectedEvent.id,
      midi: nextMidi,
      writtenPitch: nextWrittenPitch,
    });
    onAuditionNote(nextMidi);
  };

  const selectedAccidental =
    selectedEvent?.kind === "note"
      ? (selectedEvent.writtenPitch?.accidental ?? "natural")
      : "natural";

  const handleStagePointerDownCapture = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (ev.button !== 0 || !board) return;
    const target = ev.target as HTMLElement | null;
    if (
      !target ||
      target.closest(".canvas-floating-edit-pill") ||
      target.closest(".canvas-expression-popover") ||
      target.closest(".canvas-instrument-dock")
    ) {
      return;
    }
    const canvas = ev.currentTarget.querySelector("canvas");
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const world = board.viewport.toWorld({
      x: ev.clientX - rect.left,
      y: ev.clientY - rect.top,
    });

    // 1. Check floating instrument pill action buttons (🔊 playback voice / × remove instrument)
    for (let i = instPillActionsRef.current.length - 1; i >= 0; i--) {
      const act = instPillActionsRef.current[i]!;
      if (
        world.x >= act.x &&
        world.x <= act.x + act.w &&
        world.y >= act.y &&
        world.y <= act.y + act.h
      ) {
        ev.stopPropagation();
        if (act.action === "sound") {
          onSelectPlaybackInstrument(act.instrumentId);
        } else {
          onToggleInstrument(act.instrumentId);
        }
        return;
      }
    }

    // 2. Check interactive instrument keys/tines/holes/strings (reverse z-order so black keys & upper tines win)
    const zones = instHitZonesRef.current;
    for (let i = zones.length - 1; i >= 0; i--) {
      const z = zones[i]!;
      if (world.x >= z.x && world.x <= z.x + z.w && world.y >= z.y && world.y <= z.y + z.h) {
        ev.stopPropagation();
        const isHarmonicaHole = z.id.startsWith("hole-");
        const midi = isHarmonicaHole && trayAccidental === "sharp" ? z.pitchMidi + 1 : z.pitchMidi;
        const writtenPitch = writtenPitchFromMidiAndPolicy(
          midi,
          trayAccidental === "flat" ? "flats" : "sharps",
        );
        onInputFromInstrument(z.instrumentId, midi, writtenPitch, z.voiceFamily);
        return;
      }
    }

    // 3. Check inactive stacked part lanes on the same score page (click any part's staff/label/note to activate it!)
    if (isMultiPart && viewMode !== "piano-roll") {
      for (const lane of partLanes) {
        if (lane.part.id === activePartId) continue;
        if (
          world.x >= scoreCardX + 6 &&
          world.x <= scoreCardX + CARD_WIDTH - 6 &&
          world.y >= lane.laneTop &&
          world.y <= lane.laneTop + lane.laneHeight
        ) {
          ev.stopPropagation();
          const hitGroup = lane.engraved?.eventGroups.find((g) => {
            const gx = lane.staffX + g.x - 4;
            const gy = lane.staffY + g.y - 4;
            return (
              world.x >= gx &&
              world.x <= gx + g.width + 8 &&
              world.y >= gy &&
              world.y <= gy + g.height + 8
            );
          });
          onSelectPart(lane.part.id, hitGroup?.eventId);
          if (hitGroup?.kind === "note" && hitGroup.midi !== undefined) {
            onAuditionNote(
              hitGroup.midi,
              getPortableInstrumentProfile(lane.part.instrumentId).family,
            );
          }
          return;
        }
      }
    }
  };

  return (
    <div
      className="canvas-studio-stage-shell"
      data-testid="canvas-studio-shell"
      onPointerDownCapture={handleStagePointerDownCapture}
    >
      <BoardStage refs={refs} className="canvas-studio-board-stage" />

      {/* Visual Instrument Dock on the Canvas: click icons to add/toggle multiple instruments simultaneously */}
      <aside
        className="canvas-instrument-dock"
        aria-label="Instruments on canvas"
        data-testid="canvas-instrument-dock"
      >
        <span className="instrument-dock-heading">Instruments</span>
        {PORTABLE_INSTRUMENTS.map((inst) => {
          const isActive = activeInstrumentIds.includes(inst.id);
          const isVoice = playbackInstrumentId === inst.id;
          const spec = getSkeuomorphicAssetSpec(inst.id);
          return (
            <div key={inst.id} className="instrument-dock-item">
              <button
                type="button"
                data-testid={`dock-inst-${inst.id}`}
                aria-pressed={isActive}
                title={
                  isActive
                    ? `${inst.shortName} is on canvas (click to toggle)`
                    : `Add ${inst.shortName} to canvas`
                }
                className={`instrument-dock-btn ${isActive ? "active" : ""} ${isVoice ? "voice" : ""}`}
                onClick={() => onToggleInstrument(inst.id)}
              >
                {spec ? (
                  <img
                    src={resolveInstrumentAssetUrl(spec.relativePath)}
                    alt=""
                    className="instrument-dock-thumb"
                  />
                ) : (
                  <span className="instrument-dock-emoji" aria-hidden="true">
                    🎹
                  </span>
                )}
                <span className="instrument-dock-label">
                  {inst.shortName
                    .replace("Harmonica ", "")
                    .replace("Kalimba ", "")
                    .replace("Melodica ", "")}
                </span>
              </button>
              {isActive && (
                <button
                  type="button"
                  data-testid={`dock-voice-${inst.id}`}
                  aria-label={`Use ${inst.shortName} sound for playback`}
                  title={
                    isVoice
                      ? `${inst.shortName} is the active playback sound`
                      : `Switch playback sound to ${inst.shortName}`
                  }
                  className={`instrument-dock-voice-btn ${isVoice ? "active" : ""}`}
                  onClick={() => onSelectPlaybackInstrument(inst.id)}
                >
                  {isVoice ? "🔊" : "🔇"}
                </button>
              )}
            </div>
          );
        })}
      </aside>

      {/* Contextual Floating Edit Pill (Compose mode only — hidden in trainer modes so the canvas stays clean) */}
      {isComposeMode && selectedEvent && (
        <div
          className={`canvas-floating-edit-pill ${editPillCollapsed ? "collapsed" : ""}`}
          role="toolbar"
          aria-label="Selected note editor"
          data-testid="canvas-floating-edit-pill"
        >
          <button
            type="button"
            className="edit-pill-collapse-btn"
            data-testid="canvas-edit-pill-toggle"
            aria-label={editPillCollapsed ? "Expand note editor" : "Collapse note editor"}
            title={editPillCollapsed ? "Expand note editor" : "Collapse note editor"}
            onClick={() => setEditPillCollapsed((c) => !c)}
          >
            {editPillCollapsed ? "▴" : "▾"}
          </button>

          <span className="edit-pill-readout" data-testid="canvas-selected-readout">
            <strong>
              {selectedEvent.kind === "note"
                ? namingSystem === "solfege" && selectedEvent.midi !== undefined
                  ? teachingNoteName(selectedEvent.midi, "solfege")
                  : formatWrittenPitch(selectedEvent.writtenPitch, selectedEvent.midi)
                : "Rest"}
            </strong>
            {selectedEventIds.length > 1 ? ` (${selectedEventIds.length} selected)` : ""}
            {selectedPlacement && selectedEvent.kind === "note" && (
              <span className="edit-pill-fingering"> · {selectedPlacement.label}</span>
            )}
          </span>

          {!editPillCollapsed && (
            <>
              <div className="edit-pill-group" role="group" aria-label="Pitch">
                <button
                  type="button"
                  title="Step pitch up (↑)"
                  disabled={selectedEvent.kind !== "note"}
                  onClick={() =>
                    onExecuteCommand({
                      type: "move-pitch-diatonically",
                      eventId: selectedEvent.id,
                      deltaSteps: 1,
                    })
                  }
                >
                  ↑
                </button>
                <button
                  type="button"
                  title="Step pitch down (↓)"
                  disabled={selectedEvent.kind !== "note"}
                  onClick={() =>
                    onExecuteCommand({
                      type: "move-pitch-diatonically",
                      eventId: selectedEvent.id,
                      deltaSteps: -1,
                    })
                  }
                >
                  ↓
                </button>
                <button
                  type="button"
                  title="Flat (b)"
                  aria-label="Flat"
                  disabled={selectedEvent.kind !== "note"}
                  className={selectedAccidental === "flat" ? "active" : ""}
                  onClick={() => applyAccidentalToSelected("flat")}
                >
                  ♭
                </button>
                <button
                  type="button"
                  title="Natural (n)"
                  aria-label="Natural"
                  disabled={selectedEvent.kind !== "note"}
                  className={selectedAccidental === "natural" ? "active" : ""}
                  onClick={() => applyAccidentalToSelected("natural")}
                >
                  ♮
                </button>
                <button
                  type="button"
                  title="Sharp (#)"
                  aria-label="Sharp"
                  disabled={selectedEvent.kind !== "note"}
                  className={selectedAccidental === "sharp" ? "active" : ""}
                  onClick={() => applyAccidentalToSelected("sharp")}
                >
                  ♯
                </button>
                <button
                  type="button"
                  title="Shift octave down"
                  onClick={() =>
                    onExecuteCommand({
                      type: "shift-octave",
                      eventIds: [...selectedEventIds],
                      octaves: -1,
                    })
                  }
                >
                  −8va
                </button>
                <button
                  type="button"
                  title="Shift octave up"
                  onClick={() =>
                    onExecuteCommand({
                      type: "shift-octave",
                      eventIds: [...selectedEventIds],
                      octaves: 1,
                    })
                  }
                >
                  +8va
                </button>
              </div>

              <div className="edit-pill-group" role="group" aria-label="Duration">
                {DURATION_PRESETS.filter((p) =>
                  ["1/1", "1/2", "1/4", "1/8", "1/16"].includes(p.id),
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={selectedEvent.durationTick === preset.ticks ? "active" : ""}
                    title={preset.label}
                    onClick={() =>
                      onExecuteCommand({
                        type: "set-duration",
                        eventId: selectedEvent.id,
                        durationTick: preset.ticks,
                      })
                    }
                  >
                    {preset.shortLabel}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={!canTie}
                  className={selectedEvent.tieOut ? "active" : ""}
                  title="Toggle tie to next note"
                  onClick={() =>
                    onExecuteCommand({
                      type: "toggle-tie",
                      eventId: selectedEvent.id,
                    })
                  }
                >
                  Tie
                </button>
              </div>

              <div className="edit-pill-group" role="group" aria-label="Structure">
                <button
                  type="button"
                  title="Convert between Note and Rest (R)"
                  onClick={() =>
                    onExecuteCommand({
                      type: "convert-note-rest",
                      eventId: selectedEvent.id,
                      targetKind: selectedEvent.kind === "note" ? "rest" : "note",
                    })
                  }
                >
                  {selectedEvent.kind === "note" ? "→ Rest" : "→ Note"}
                </button>
                <button
                  type="button"
                  title="Insert note after"
                  onClick={() =>
                    onExecuteCommand({
                      type: "insert-event",
                      targetEventId: selectedEvent.id,
                      placement: "after",
                      kind: "note",
                      durationTick: selectedEvent.durationTick,
                      midi: selectedEvent.midi ?? 60,
                    })
                  }
                >
                  + Note
                </button>
                <button
                  type="button"
                  disabled={!canSplit}
                  title="Split selected event in half"
                  onClick={() =>
                    onExecuteCommand({
                      type: "split-event",
                      eventId: selectedEvent.id,
                    })
                  }
                >
                  Split
                </button>
                <button
                  type="button"
                  disabled={!canMerge}
                  title="Merge selected events"
                  onClick={() =>
                    onExecuteCommand({
                      type: "merge-events",
                      eventIds: [...selectedEventIds],
                    })
                  }
                >
                  Merge
                </button>
                <button
                  type="button"
                  data-testid="canvas-duplicate-btn"
                  title="Duplicate selection (Ctrl/Cmd+D)"
                  onClick={() => onDuplicateSelection?.()}
                >
                  Dup
                </button>
                <button
                  type="button"
                  data-testid="canvas-expression-btn"
                  className={showExpressionPanel ? "active" : ""}
                  disabled={selectedEvent.kind !== "note"}
                  title="Edit Volume (auto dynamics pp–ff) & exact MIDI start/gate duration"
                  onClick={() => setShowExpressionPanel((v) => !v)}
                >
                  {dynamicMarkingForVelocity(selectedEvent.velocity)} ▾
                </button>
                <button
                  type="button"
                  title="Delete selected event (Delete)"
                  onClick={() =>
                    onExecuteCommand({
                      type: "delete-event",
                      eventId: selectedEvent.id,
                      policy: "close-gap",
                    })
                  }
                >
                  Delete
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {isComposeMode &&
        selectedEvent &&
        showExpressionPanel &&
        !editPillCollapsed &&
        selectedEvent.kind === "note" && (
          <div
            className="canvas-expression-popover"
            data-testid="canvas-expression-popover"
            role="region"
            aria-label="MIDI timing and dynamics"
          >
            <div className="expr-row">
              <span className="expr-label">Volume</span>
              <div className="expr-dynamics-group" role="group" aria-label="Dynamic markings">
                {(["pp", "p", "mp", "mf", "f", "ff"] as const).map((dyn: DynamicMarking) => {
                  const activeDyn = dynamicMarkingForVelocity(selectedEvent.velocity) === dyn;
                  return (
                    <button
                      key={dyn}
                      type="button"
                      data-testid={`expr-dyn-${dyn}`}
                      className={activeDyn ? "active" : ""}
                      onClick={() =>
                        onExecuteCommand({
                          type: "set-note-expression",
                          eventIds:
                            selectedEventIds.length > 0
                              ? [...selectedEventIds]
                              : [selectedEvent.id],
                          velocity: VELOCITY_FOR_DYNAMIC[dyn],
                        })
                      }
                    >
                      {dyn}
                    </button>
                  );
                })}
              </div>
              <input
                type="range"
                aria-label="Note volume velocity"
                data-testid="expr-volume-slider"
                min={10}
                max={100}
                step={2}
                value={Math.round((selectedEvent.velocity ?? 0.68) * 100)}
                onPointerDown={() => {
                  exprSliderDraggingRef.current = false;
                }}
                onChange={(e) => {
                  const shouldCoalesce = exprSliderDraggingRef.current;
                  exprSliderDraggingRef.current = true;
                  onExecuteCommand({
                    type: "set-note-expression",
                    eventIds:
                      selectedEventIds.length > 0 ? [...selectedEventIds] : [selectedEvent.id],
                    velocity: Number(e.target.value) / 100,
                    coalesce: shouldCoalesce,
                  });
                }}
              />
              <span className="expr-val">
                {Math.round((selectedEvent.velocity ?? 0.68) * 100)}% (
                <em>{dynamicMarkingForVelocity(selectedEvent.velocity)}</em>)
              </span>
            </div>

            <div className="expr-row">
              <span className="expr-label">MIDI Gate</span>
              <input
                type="range"
                aria-label="Exact MIDI gate duration"
                data-testid="expr-gate-slider"
                min={15}
                max={115}
                step={5}
                value={Math.round((selectedEvent.midiGateRatio ?? 1) * 100)}
                onPointerDown={() => {
                  exprSliderDraggingRef.current = false;
                }}
                onChange={(e) => {
                  const shouldCoalesce = exprSliderDraggingRef.current;
                  exprSliderDraggingRef.current = true;
                  onExecuteCommand({
                    type: "set-note-expression",
                    eventIds:
                      selectedEventIds.length > 0 ? [...selectedEventIds] : [selectedEvent.id],
                    midiGateRatio: Number(e.target.value) / 100,
                    coalesce: shouldCoalesce,
                  });
                }}
              />
              <span className="expr-val">
                {Math.round(selectedEvent.durationTick * (selectedEvent.midiGateRatio ?? 1))}/
                {selectedEvent.durationTick}t (
                {Math.round((selectedEvent.midiGateRatio ?? 1) * 100)}
                %)
              </span>
            </div>

            <div className="expr-row">
              <span className="expr-label">MIDI Start</span>
              <input
                type="range"
                aria-label="Exact MIDI start offset"
                data-testid="expr-start-slider"
                min={-240}
                max={240}
                step={15}
                value={selectedEvent.midiStartOffsetTick ?? 0}
                onPointerDown={() => {
                  exprSliderDraggingRef.current = false;
                }}
                onChange={(e) => {
                  const shouldCoalesce = exprSliderDraggingRef.current;
                  exprSliderDraggingRef.current = true;
                  onExecuteCommand({
                    type: "set-note-expression",
                    eventIds:
                      selectedEventIds.length > 0 ? [...selectedEventIds] : [selectedEvent.id],
                    midiStartOffsetTick: Number(e.target.value),
                    coalesce: shouldCoalesce,
                  });
                }}
              />
              <span className="expr-val">
                {(selectedEvent.midiStartOffsetTick ?? 0) > 0 ? "+" : ""}
                {selectedEvent.midiStartOffsetTick ?? 0}t
              </span>
              <button
                type="button"
                className="expr-reset-btn"
                data-testid="expr-reset-btn"
                onClick={() =>
                  onExecuteCommand({
                    type: "set-note-expression",
                    eventIds:
                      selectedEventIds.length > 0 ? [...selectedEventIds] : [selectedEvent.id],
                    midiGateRatio: 1,
                    midiStartOffsetTick: 0,
                  })
                }
              >
                Reset
              </button>
            </div>
          </div>
        )}
    </div>
  );
}

function drawCardShell(
  rec: RecordingContext,
  opts: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly title: string;
    readonly subtitle: string;
    readonly cardBg: string;
    readonly headerBg: string;
    readonly borderCol: string;
    readonly textCol: string;
    readonly mutedCol: string;
    readonly rightInset?: number;
  },
): void {
  const {
    x,
    y,
    w,
    h,
    title,
    subtitle,
    cardBg,
    headerBg,
    borderCol,
    textCol,
    mutedCol,
    rightInset = 16,
  } = opts;

  rec.beginPath();
  rec.roundRect(x, y, w, h, 14);
  rec.fillStyle = cardBg;
  rec.fill();
  rec.strokeStyle = borderCol;
  rec.lineWidth = 1.25;
  rec.stroke();

  rec.beginPath();
  rec.roundRect(x + 1, y + 1, w - 2, TITLE_BAR_H, [13, 13, 0, 0]);
  rec.fillStyle = headerBg;
  rec.fill();

  rec.fillStyle = borderCol;
  rec.fillRect(x + 1, y + TITLE_BAR_H, w - 2, 1);

  const usableW = Math.max(200, w - rightInset - 16);
  const titleW = Math.round(usableW * 0.42);
  rec.fillStyle = textCol;
  fillFitted(
    rec,
    title,
    { x: x + 16, y: y + 10, width: titleW, height: 18 },
    { font: FONT, weight: "700", min: 11, max: 13.5, align: "start", wrap: false },
  );

  rec.fillStyle = mutedCol;
  fillFitted(
    rec,
    subtitle,
    { x: x + 16 + titleW + 10, y: y + 11, width: Math.max(80, usableW - titleW - 10), height: 16 },
    { font: FONT, weight: "500", min: 9.5, max: 11.5, align: "start", wrap: false },
  );
}

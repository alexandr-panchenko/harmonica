import { useEffect, useMemo, useRef, useState } from "react";
import type { RecordingContext } from "canvas-ir";
import { fillFitted, fixedTheme, snapControls, snapSettings } from "@canvas-ir/toolkit";
import { BoardStage, useBoard } from "@canvas-ir/toolkit/react";
import { useWebMidi } from "../audio/useWebMidi";
import { drawPortableInstrumentToCanvasIr } from "../instruments/instrumentCanvasRenderer";
import {
  getPortableInstrumentProfile,
  getPrimaryInstrumentPlacement,
  type PortableInstrumentId,
} from "../instruments/instrumentProfiles";
import { noteName } from "../music/pitch";
import { formatWrittenPitch } from "../score-editor/EditableArrangement";
import {
  CANONICAL_PPQ,
  DURATION_PRESETS,
  type EditCommand,
  type EditableArrangement,
  type EditableEvent,
} from "../score-editor/editorTypes";
import {
  drawEngravedChromeToCanvasIr,
  drawEngravedEventGroupToCanvasIr,
  engraveArrangementToCanvasIrVectors,
  findActiveEventAtBeat,
  type EngravedEventVectorGroup,
  type EngravedVectorScore,
} from "./abcCanvasEngraver";
import {
  computePianoRollLayout,
  drawPianoRollBarToCanvasIr,
  drawPianoRollGridToCanvasIr,
  drawPianoRollKeyToCanvasIr,
  drawPianoRollPlayheadToCanvasIr,
  drawPianoRollResizeHandleToCanvasIr,
  drawStaffMidiOverlayToCanvasIr,
  pianoRollPointToMidiAndTick,
  snapDurationTick,
  staffPointToMidiAndSlot,
  type PianoRollLayout,
  type ScoreViewMode,
  type StaffInsertSlot,
} from "./pianoRollCanvas";

export interface CanvasStudioBoardProps {
  readonly arrangement: EditableArrangement;
  readonly instrumentId: PortableInstrumentId;
  readonly viewMode: ScoreViewMode;
  readonly selectedEventIds: readonly string[];
  readonly outOfRangeEventIds: ReadonlySet<string>;
  readonly playheadBeat: number | undefined;
  readonly isPlaying: boolean;
  readonly dark: boolean;
  readonly onSelectEvent: (eventId: string, shiftKey: boolean) => void;
  readonly onExecuteCommand: (command: EditCommand) => void;
  readonly onAuditionNote: (midi: number) => void;
  readonly onWebMidiStatusChange?: (info: {
    status: string;
    deviceCount: number;
    activeNotes: readonly number[];
  }) => void;
}

const FONT = "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif";
const CARD_WIDTH = 920;
const CARD_X = 60;
const SCORE_CARD_Y = 18;
const TITLE_BAR_H = 36;
const PIANO_ROLL_CONTENT_H = 264;
const INST_CARD_H = 212;
const CARD_GAP = 16;

const PALETTE_NOTES = [
  { ticks: 1920, label: "1/2", glyph: "𝅗𝅥" },
  { ticks: 960, label: "1/4", glyph: "♩" },
  { ticks: 480, label: "1/8", glyph: "♪" },
  { ticks: 240, label: "1/16", glyph: "♬" },
] as const;

export function CanvasStudioBoard({
  arrangement,
  instrumentId,
  viewMode,
  selectedEventIds,
  outOfRangeEventIds,
  playheadBeat,
  isPlaying,
  dark,
  onSelectEvent,
  onExecuteCommand,
  onAuditionNote,
}: CanvasStudioBoardProps) {
  const [dragPreview, setDragPreview] = useState<{
    eventId: string;
    deltaSteps: number;
    deleteIntent?: boolean;
    previewLabel?: string;
  } | null>(null);
  const [pianoRollDrag, setPianoRollDrag] = useState<{
    eventId: string;
    deltaSemitones: number;
    deleteIntent?: boolean;
  } | null>(null);
  const [pianoRollResize, setPianoRollResize] = useState<{
    eventId: string;
    durationTick: number;
  } | null>(null);
  const [paletteGhost, setPaletteGhost] = useState<{
    durationTick: number;
    worldX: number;
    worldY: number;
    staffSlot: StaffInsertSlot | null;
    prTarget: { readonly midi: number; readonly tick: number } | null;
  } | null>(null);

  const mountedDynamicIdsRef = useRef<Set<string>>(new Set());
  const shiftKeyHeldRef = useRef(false);
  const syncingBoardSelectionRef = useRef(false);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      shiftKeyHeldRef.current = ev.shiftKey;
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, []);

  const activeInstrument = useMemo(
    () => getPortableInstrumentProfile(instrumentId),
    [instrumentId],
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
  const primaryPlacement = useMemo(
    () =>
      visualizedMidi !== undefined
        ? getPrimaryInstrumentPlacement(activeInstrument, visualizedMidi)
        : null,
    [activeInstrument, visualizedMidi],
  );
  const selectedPlacement = useMemo(
    () =>
      selectedEvent?.kind === "note" && selectedEvent.midi !== undefined
        ? getPrimaryInstrumentPlacement(activeInstrument, selectedEvent.midi)
        : null,
    [activeInstrument, selectedEvent],
  );

  // Compile real abcjs SVG directly into native CanvasIR vector commands grouped by event ID
  const engraved: EngravedVectorScore | null = useMemo(() => {
    try {
      return engraveArrangementToCanvasIrVectors(arrangement, {
        width: CARD_WIDTH - 28,
      });
    } catch {
      return null;
    }
  }, [arrangement]);

  const scoreX = CARD_X + 14;
  const scoreY = SCORE_CARD_Y + TITLE_BAR_H + 10;
  const scoreContentH =
    viewMode === "piano-roll"
      ? PIANO_ROLL_CONTENT_H
      : engraved
        ? Math.max(168, engraved.height + 24)
        : 210;
  const scoreCardH = TITLE_BAR_H + scoreContentH;

  const pianoRollLayout: PianoRollLayout = useMemo(
    () =>
      computePianoRollLayout(arrangement, {
        x: CARD_X + 12,
        y: SCORE_CARD_Y + TITLE_BAR_H + 10,
        width: CARD_WIDTH - 24,
        height: PIANO_ROLL_CONTENT_H - 20,
      }),
    [arrangement],
  );

  const callbacksRef = useRef({
    arrangement,
    viewMode,
    engraved,
    pianoRollLayout,
    selectedEvent,
    scoreCardH,
    onSelectEvent,
    onExecuteCommand,
    onAuditionNote,
  });
  callbacksRef.current = {
    arrangement,
    viewMode,
    engraved,
    pianoRollLayout,
    selectedEvent,
    scoreCardH,
    onSelectEvent,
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
      renderer: () => ({ background: dark ? "#161817" : "#f3f1ec" }),
      snap: () => snapSettings(snapRef.current),
      hooks: {
        selected: (ids) => {
          if (syncingBoardSelectionRef.current) return;
          const reversed = [...ids].reverse();
          const noteGroupId = reversed.find(
            (id) =>
              (id.startsWith("canvas-note:") || id.startsWith("pr-note:")) && !id.includes("/"),
          );
          if (noteGroupId) {
            const evId = noteGroupId.startsWith("canvas-note:")
              ? noteGroupId.slice("canvas-note:".length)
              : noteGroupId.slice("pr-note:".length);
            callbacksRef.current.onSelectEvent(evId, shiftKeyHeldRef.current);
            const ev = callbacksRef.current.arrangement.events.find((item) => item.id === evId);
            if (ev?.kind === "note" && ev.midi !== undefined) {
              callbacksRef.current.onAuditionNote(ev.midi);
            }
            return;
          }

          // Click on a palette note chip (without dragging) appends that note after the selected note
          const paletteId = reversed.find(
            (id) => id.startsWith("palette-note:") && !id.includes("/"),
          );
          if (paletteId) {
            const ticks = Number(paletteId.slice("palette-note:".length)) || 960;
            const refEv = callbacksRef.current.selectedEvent;
            const midi = refEv?.kind === "note" && refEv.midi !== undefined ? refEv.midi : 64;
            callbacksRef.current.onExecuteCommand({
              type: "insert-event",
              targetEventId: refEv?.id,
              placement: "after",
              kind: "note",
              durationTick: ticks,
              midi,
            });
            callbacksRef.current.onAuditionNote(midi);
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

          // Click on an instrument hole/key/tine auditions that pitch
          const instId = reversed.find(
            (id) =>
              !id.includes("/") &&
              (id.startsWith("hole-") ||
                id.startsWith("key-") ||
                id.startsWith("tine-") ||
                id.startsWith("lyra-")),
          );
          if (instId && board) {
            const meta = board.scene.getGroup(instId)?.meta as Record<string, unknown> | undefined;
            const midi = typeof meta?.pitchMidi === "number" ? meta.pitchMidi : undefined;
            if (midi !== undefined) {
              callbacksRef.current.onAuditionNote(midi);
            }
          }
        },
        grab: (e) => {
          // NOTE: e.target is a child op ID (e.g. "canvas-note:ev_3/0"); the outermost group is at the end of e.path
          const reversedPath = [...e.path].reverse();

          // 1. Drag a Note Palette chip onto the Staff or Piano Roll to add a note at that exact pitch & position
          const paletteId = reversedPath.find(
            (id) => id.startsWith("palette-note:") && !id.includes("/"),
          );
          if (paletteId) {
            const durationTick = Number(paletteId.slice("palette-note:".length)) || 960;
            let lastStaffSlot: StaffInsertSlot | null = null;
            let lastPrTarget: { readonly midi: number; readonly tick: number } | null = null;
            let lastAuditionedMidi: number | null = null;

            const updateGhost = (world: { x: number; y: number }) => {
              const { viewMode: vm, engraved: eng, pianoRollLayout: pr } = callbacksRef.current;
              if (vm === "piano-roll") {
                lastStaffSlot = null;
                lastPrTarget = pianoRollPointToMidiAndTick(pr, world.x, world.y);
                if (lastPrTarget && lastPrTarget.midi !== lastAuditionedMidi) {
                  lastAuditionedMidi = lastPrTarget.midi;
                  callbacksRef.current.onAuditionNote(lastPrTarget.midi);
                }
              } else {
                lastPrTarget = null;
                lastStaffSlot = eng
                  ? staffPointToMidiAndSlot(eng, scoreX, scoreY, world.x, world.y)
                  : null;
                if (lastStaffSlot && lastStaffSlot.midi !== lastAuditionedMidi) {
                  lastAuditionedMidi = lastStaffSlot.midi;
                  callbacksRef.current.onAuditionNote(lastStaffSlot.midi);
                }
              }
              setPaletteGhost({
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
                    kind: "note",
                    durationTick,
                    midi: lastPrTarget.midi,
                  });
                } else if (lastStaffSlot) {
                  callbacksRef.current.onExecuteCommand({
                    type: "insert-event",
                    targetEventId: lastStaffSlot.targetEventId,
                    placement: lastStaffSlot.placement,
                    kind: "note",
                    durationTick,
                    midi: lastStaffSlot.midi,
                  });
                }
              },
            };
          }

          // 2. Drag an engraved Staff note vertically (change pitch) OR off the staff (delete!)
          const noteGroup = reversedPath.find(
            (id) => id.startsWith("canvas-note:") && !id.includes("/"),
          );
          if (noteGroup) {
            const evId = noteGroup.slice("canvas-note:".length);
            const ev = callbacksRef.current.arrangement.events.find((item) => item.id === evId);
            if (!ev) return null;
            callbacksRef.current.onSelectEvent(evId, shiftKeyHeldRef.current);
            if (ev.kind === "note" && ev.midi !== undefined) {
              callbacksRef.current.onAuditionNote(ev.midi);
            }
            if (ev.kind !== "note") {
              return { drag: () => {}, end: () => {} };
            }

            const startY = e.point.y;
            let lastSteps = 0;
            let deleteIntent = false;
            return {
              drag: (world) => {
                const cardBottom = SCORE_CARD_Y + callbacksRef.current.scoreCardH;
                const offStaff =
                  world.y < SCORE_CARD_Y + TITLE_BAR_H - 12 ||
                  world.y > cardBottom + 8 ||
                  world.x < CARD_X - 18 ||
                  world.x > CARD_X + CARD_WIDTH + 18;
                const steps = Math.round((startY - world.y) / 6);
                if (steps !== lastSteps || offStaff !== deleteIntent) {
                  lastSteps = steps;
                  deleteIntent = offStaff;
                  if (!offStaff && ev.midi !== undefined) {
                    const approxMidi = Math.max(
                      24,
                      Math.min(108, ev.midi + Math.round(steps * 1.7)),
                    );
                    callbacksRef.current.onAuditionNote(approxMidi);
                  }
                  setDragPreview({
                    eventId: evId,
                    deltaSteps: steps,
                    deleteIntent: offStaff,
                    previewLabel: `${steps > 0 ? "+" : ""}${steps} step`,
                  });
                }
              },
              end: () => {
                setDragPreview(null);
                if (deleteIntent) {
                  callbacksRef.current.onExecuteCommand({
                    type: "delete-event",
                    eventId: evId,
                    policy: "close-gap",
                  });
                } else if (lastSteps !== 0) {
                  callbacksRef.current.onExecuteCommand({
                    type: "move-pitch-diatonically",
                    eventId: evId,
                    deltaSteps: lastSteps,
                  });
                }
              },
            };
          }

          // 3. Piano Roll: drag right-edge resize handle to change duration
          const resizeId = reversedPath.find(
            (id) => id.startsWith("pr-resize:") && !id.includes("/"),
          );
          if (resizeId) {
            const evId = resizeId.slice("pr-resize:".length);
            const bar = callbacksRef.current.pianoRollLayout.barByEventId.get(evId);
            if (!bar) return null;
            callbacksRef.current.onSelectEvent(evId, false);
            let nextTicks = bar.durationTick;
            return {
              drag: (world) => {
                const rawTicks = (world.x - bar.x) / callbacksRef.current.pianoRollLayout.pxPerTick;
                const snapped = snapDurationTick(Math.max(240, rawTicks));
                if (snapped !== nextTicks) {
                  nextTicks = snapped;
                  setPianoRollResize({ eventId: evId, durationTick: snapped });
                }
              },
              end: () => {
                setPianoRollResize(null);
                if (nextTicks !== bar.durationTick) {
                  callbacksRef.current.onExecuteCommand({
                    type: "set-duration",
                    eventId: evId,
                    durationTick: nextTicks,
                  });
                }
              },
            };
          }

          // 4. Piano Roll: drag MIDI note bar vertically for exact chromatic pitch, or OFF the roll to delete
          const prNoteId = reversedPath.find(
            (id) => id.startsWith("pr-note:") && !id.includes("/"),
          );
          if (prNoteId) {
            const evId = prNoteId.slice("pr-note:".length);
            const ev = callbacksRef.current.arrangement.events.find((item) => item.id === evId);
            if (!ev || ev.kind !== "note" || ev.midi === undefined) return null;
            callbacksRef.current.onSelectEvent(evId, shiftKeyHeldRef.current);
            callbacksRef.current.onAuditionNote(ev.midi);

            const startY = e.point.y;
            let lastSemitones = 0;
            let deleteIntent = false;
            return {
              drag: (world) => {
                const pr = callbacksRef.current.pianoRollLayout;
                const offRoll =
                  world.y < pr.y - 16 ||
                  world.y > pr.y + pr.height + 16 ||
                  world.x < pr.x - 18 ||
                  world.x > pr.x + pr.width + 18;
                const semitones = Math.round((startY - world.y) / pr.rowHeight);
                if (semitones !== lastSemitones || offRoll !== deleteIntent) {
                  lastSemitones = semitones;
                  deleteIntent = offRoll;
                  if (!offRoll) {
                    const nextMidi = Math.max(24, Math.min(108, ev.midi! + semitones));
                    callbacksRef.current.onAuditionNote(nextMidi);
                  }
                  setPianoRollDrag({
                    eventId: evId,
                    deltaSemitones: semitones,
                    deleteIntent: offRoll,
                  });
                }
              },
              end: () => {
                setPianoRollDrag(null);
                if (deleteIntent) {
                  callbacksRef.current.onExecuteCommand({
                    type: "delete-event",
                    eventId: evId,
                    policy: "close-gap",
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

          // 5. Piano Roll: click/tap empty grid cell to add a chromatic MIDI note right there
          const prGridBg = reversedPath.find((id) => id === "pr-grid-bg");
          if (prGridBg) {
            const target = pianoRollPointToMidiAndTick(
              callbacksRef.current.pianoRollLayout,
              e.point.x,
              e.point.y,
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
            return { drag: () => {}, end: () => {} };
          }

          // 6. Click on an interactive hole / key / tine on the Instrument card to audition it
          const instGroup = reversedPath.find(
            (id) =>
              !id.includes("/") &&
              (id.startsWith("hole-") ||
                id.startsWith("key-") ||
                id.startsWith("tine-") ||
                id.startsWith("lyra-")),
          );
          if (instGroup && board) {
            const meta = board.scene.getGroup(instGroup)?.meta as
              Record<string, unknown> | undefined;
            const midi = typeof meta?.pitchMidi === "number" ? meta.pitchMidi : undefined;
            if (midi !== undefined) {
              callbacksRef.current.onAuditionNote(midi);
            }
            return { drag: () => {}, end: () => {} };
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
        ? "Click grid to add · Drag pitch/edge · Drag off delete"
        : viewMode === "overlay"
          ? "Staff + MIDI overlay · Drag notes on/off · Palette to add"
          : "Drag notes on/off staff · Drag palette chips to add";

    // 2. Score Card Chrome (non-hitting background + staves OR piano roll grid)
    board.drawGroup(
      "card-score-chrome",
      (rec) => {
        drawCardShell(rec, {
          x: CARD_X,
          y: SCORE_CARD_Y,
          w: CARD_WIDTH,
          h: scoreCardH,
          title: `${arrangement.title} · ${arrangement.meter.numerator}/${arrangement.meter.denominator} · ${arrangement.tempoQpm} BPM`,
          subtitle: modeHint,
          cardBg,
          headerBg,
          borderCol,
          textCol,
          mutedCol,
          rightInset: 256,
        });

        if (viewMode === "piano-roll") {
          drawPianoRollGridToCanvasIr(rec, pianoRollLayout, prTheme);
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

    // 3. Draggable Note Palette chips right inside the Score Card header (drag onto staff/roll or click to append!)
    const nextDynamicIds = new Set<string>();
    const chipW = 54;
    const chipH = 22;
    const chipGap = 6;
    const paletteRight = CARD_X + CARD_WIDTH - 12;
    const paletteStartX =
      paletteRight - (PALETTE_NOTES.length * chipW + (PALETTE_NOTES.length - 1) * chipGap);
    const chipY = SCORE_CARD_Y + (TITLE_BAR_H - chipH) / 2;

    PALETTE_NOTES.forEach((chip, idx) => {
      const gid = `palette-note:${chip.ticks}`;
      nextDynamicIds.add(gid);
      const cx = paletteStartX + idx * (chipW + chipGap);
      board.drawGroup(
        gid,
        (rec) => {
          rec.beginPath();
          rec.roundRect(cx, chipY, chipW, chipH, 6);
          rec.fillStyle = dark ? "#2f3531" : "#ffffff";
          rec.fill();
          rec.strokeStyle = accentCol;
          rec.lineWidth = 1.1;
          rec.stroke();

          rec.font = `700 11px ${FONT}`;
          rec.fillStyle = accentCol;
          rec.textAlign = "center";
          rec.fillText(`+ ${chip.label}`, cx + chipW / 2, chipY + 15);
          rec.textAlign = "start";
        },
        {
          role: "button",
          label: `Add ${chip.label} note (drag onto staff or click)`,
          snap: false,
        },
      );
    });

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

      // Interactive MIDI note bars + right-edge duration resize handles
      for (const bar of pianoRollLayout.bars) {
        const nid = `pr-note:${bar.eventId}`;
        nextDynamicIds.add(nid);
        const dragForThis = pianoRollDrag?.eventId === bar.eventId ? pianoRollDrag : null;
        const resizeForThis = pianoRollResize?.eventId === bar.eventId ? pianoRollResize : null;

        board.drawGroup(
          nid,
          (rec) => {
            drawPianoRollBarToCanvasIr(rec, pianoRollLayout, bar, {
              theme: prTheme,
              isSelected: selectedSet.has(bar.eventId),
              isPlaying: playingEvent?.id === bar.eventId,
              isOutOfRange: outOfRangeEventIds.has(bar.eventId),
              dragMidiDelta: dragForThis?.deltaSemitones,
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
            label: `Resize ${noteName(bar.midi)} duration`,
            eventId: bar.eventId,
            snap: false,
          },
        );
      }
    } else if (engraved) {
      const scoreOpts = {
        x: scoreX,
        y: scoreY,
        inkColor: textCol,
        accentColor: accentCol,
        playingColor: playingCol,
        warnColor: warnCol,
        dark,
        selectedEventIds: selectedSet,
        outOfRangeEventIds,
        playingEventId: playingEvent?.id,
        dragPreview,
      };

      for (const group of engraved.eventGroups) {
        const gid = `canvas-note:${group.eventId}`;
        nextDynamicIds.add(gid);
        board.drawGroup(
          gid,
          (rec) => {
            drawEngravedEventGroupToCanvasIr(rec, engraved, group, scoreOpts);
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
      }
    }

    for (const prevId of mountedDynamicIdsRef.current) {
      if (!nextDynamicIds.has(prevId)) {
        board.scene.remove(prevId);
      }
    }
    mountedDynamicIdsRef.current = nextDynamicIds;

    // 5. Live Playhead + Palette Drag Insertion Ghost (non-hitting, drawn above notes)
    board.drawGroup(
      "score-playhead",
      (rec) => {
        if (playheadBeat !== undefined) {
          if (viewMode === "piano-roll") {
            drawPianoRollPlayheadToCanvasIr(rec, pianoRollLayout, playheadBeat, playingCol);
          } else if (engraved && playingEvent) {
            const activeGroup: EngravedEventVectorGroup | undefined =
              engraved.primaryGroupByEventId.get(playingEvent.id);
            if (activeGroup) {
              const tick = playheadBeat * CANONICAL_PPQ;
              const ratio = Math.max(
                0,
                Math.min(
                  1,
                  (tick - playingEvent.startTick) / Math.max(1, playingEvent.durationTick),
                ),
              );
              const px = scoreX + activeGroup.x + activeGroup.width * ratio;
              const pyTop = scoreY + activeGroup.staffTop - 10;
              const pyBottom = scoreY + activeGroup.staffBottom + 10;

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

        // Live ghost preview when dragging a note from the palette onto the staff or piano roll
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
            rec.fillText(`+ ${noteName(s.midi)}`, s.cursorX, s.staffTop - 6);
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

    // 6. Instrument Card — Live animated physical instrument directly under the Score
    const liveStatusText =
      visualizedMidi !== undefined
        ? `${isPlaying ? "Playing" : "Selected"} ${noteName(visualizedMidi)}${primaryPlacement ? ` · ${primaryPlacement.label}` : " · Out of range"}`
        : "Click any note on the score or play to visualize";

    const detectedForInstrument = isPlaying
      ? visualizedMidi !== undefined
        ? [visualizedMidi]
        : []
      : [...webMidi.activeMidis];

    board.drawGroup(
      "card-instrument",
      (rec) => {
        drawCardShell(rec, {
          x: CARD_X,
          y: instCardY,
          w: CARD_WIDTH,
          h: INST_CARD_H,
          title: activeInstrument.name,
          subtitle: liveStatusText,
          cardBg,
          headerBg,
          borderCol,
          textCol,
          mutedCol,
        });

        drawPortableInstrumentToCanvasIr(rec, {
          profile: activeInstrument,
          x: CARD_X + 12,
          y: instCardY + TITLE_BAR_H + 8,
          width: CARD_WIDTH - 24,
          height: INST_CARD_H - TITLE_BAR_H - 14,
          targetMidi: visualizedMidi,
          detectedMidis: detectedForInstrument,
          dark,
        });
      },
      {
        role: "region",
        label: `${activeInstrument.name} Visualization`,
        cardId: "card-instrument",
        snap: false,
      },
    );

    if (board.selected.length > 0) {
      syncingBoardSelectionRef.current = true;
      board.select([]);
      syncingBoardSelectionRef.current = false;
    }

    board.render();
  }, [
    board,
    arrangement,
    viewMode,
    engraved,
    pianoRollLayout,
    scoreCardH,
    scoreX,
    scoreY,
    selectedEventIds,
    outOfRangeEventIds,
    playheadBeat,
    playingEvent,
    isPlaying,
    activeInstrument,
    visualizedMidi,
    primaryPlacement,
    webMidi.activeMidis,
    dragPreview,
    pianoRollDrag,
    pianoRollResize,
    paletteGhost,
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

  return (
    <div className="canvas-studio-stage-shell" data-testid="canvas-studio-shell">
      <BoardStage refs={refs} className="canvas-studio-board-stage" />

      {/* Contextual Floating Edit Pill (bottom-center) — only what you need to edit the selected note/part */}
      {selectedEvent && (
        <div
          className="canvas-floating-edit-pill"
          role="toolbar"
          aria-label="Selected note editor"
          data-testid="canvas-floating-edit-pill"
        >
          <span className="edit-pill-readout" data-testid="canvas-selected-readout">
            <strong>
              {selectedEvent.kind === "note"
                ? formatWrittenPitch(selectedEvent.writtenPitch, selectedEvent.midi)
                : "Rest"}
            </strong>
            {selectedEventIds.length > 1 ? ` (${selectedEventIds.length} selected)` : ""}
            {selectedPlacement && selectedEvent.kind === "note" && (
              <span className="edit-pill-fingering"> · {selectedPlacement.label}</span>
            )}
          </span>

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

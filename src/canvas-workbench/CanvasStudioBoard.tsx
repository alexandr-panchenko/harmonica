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
  engraveArrangementToCanvasImage,
  findActiveEventAtBeat,
  type EngravedNoteBox,
  type EngravedScoreSurface,
} from "./abcCanvasEngraver";

export interface CanvasStudioBoardProps {
  readonly arrangement: EditableArrangement;
  readonly instrumentId: PortableInstrumentId;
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
const TITLE_BAR_H = 34;
const INST_CARD_H = 212;
const CARD_GAP = 16;

export function CanvasStudioBoard({
  arrangement,
  instrumentId,
  selectedEventIds,
  outOfRangeEventIds,
  playheadBeat,
  isPlaying,
  dark,
  onSelectEvent,
  onExecuteCommand,
  onAuditionNote,
}: CanvasStudioBoardProps) {
  const [engraved, setEngraved] = useState<EngravedScoreSurface | null>(null);
  const [dragPreview, setDragPreview] = useState<{
    eventId: string;
    deltaSteps: number;
  } | null>(null);
  const scoreImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());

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

  // Engrave real abcjs score to crisp vector image whenever arrangement or theme changes
  useEffect(() => {
    let cancelled = false;
    void engraveArrangementToCanvasImage(arrangement, {
      width: CARD_WIDTH - 28,
      dark,
    })
      .then((surface) => {
        if (!cancelled) {
          scoreImagesRef.current.clear();
          scoreImagesRef.current.set(surface.image.src, surface.image);
          setEngraved(surface);
        }
      })
      .catch(() => {
        // Keep previous surface on transient engraving error
      });
    return () => {
      cancelled = true;
    };
  }, [arrangement, dark]);

  const callbacksRef = useRef({
    arrangement,
    onSelectEvent,
    onExecuteCommand,
    onAuditionNote,
  });
  callbacksRef.current = {
    arrangement,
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
      renderer: () => ({
        background: dark ? "#161817" : "#f3f1ec",
        images: (src: string) => scoreImagesRef.current.get(src) ?? null,
      }),
      snap: () => snapSettings(snapRef.current),
      hooks: {
        grab: (e) => {
          const allIds = e.target ? [e.target, ...e.path] : [...e.path];

          // 1. Click / vertical drag on an engraved note or rest on the Score card
          const noteGroup = allIds.find((id) => id.startsWith("canvas-note:"));
          if (noteGroup) {
            const evId = noteGroup.slice("canvas-note:".length);
            const ev = callbacksRef.current.arrangement.events.find((item) => item.id === evId);
            const shiftPressed = Boolean((e as { shiftKey?: boolean }).shiftKey);
            callbacksRef.current.onSelectEvent(evId, shiftPressed);
            if (ev?.kind === "note" && ev.midi !== undefined) {
              callbacksRef.current.onAuditionNote(ev.midi);
            }
            if (!ev || ev.kind !== "note") return null;

            const startY = e.point.y;
            let lastSteps = 0;
            return {
              drag: (world) => {
                const steps = Math.round((startY - world.y) / 6);
                if (steps !== lastSteps) {
                  lastSteps = steps;
                  setDragPreview({ eventId: evId, deltaSteps: steps });
                }
              },
              end: () => {
                setDragPreview(null);
                if (lastSteps !== 0) {
                  callbacksRef.current.onExecuteCommand({
                    type: "move-pitch-diatonically",
                    eventId: evId,
                    deltaSteps: lastSteps,
                  });
                }
              },
            };
          }

          // 2. Click on an interactive hole / key / tine on the Instrument card to audition it
          const instGroup = allIds.find(
            (id) =>
              id.startsWith("hole-") ||
              id.startsWith("key-") ||
              id.startsWith("tine-") ||
              id.startsWith("lyra-"),
          );
          if (instGroup && board) {
            const meta = board.scene.getGroup(instGroup)?.meta as
              Record<string, unknown> | undefined;
            const midi = typeof meta?.pitchMidi === "number" ? meta.pitchMidi : undefined;
            if (midi !== undefined) {
              callbacksRef.current.onAuditionNote(midi);
              return null;
            }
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

  // Draw the unified 2-card Canvas Studio (Engraved ABC Score + Live Animated Instrument)
  useEffect(() => {
    if (!board) return;

    const scoreContentH = engraved ? Math.max(168, engraved.height + 24) : 210;
    const scoreCardH = TITLE_BAR_H + scoreContentH;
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

    // 2. Score Card — Real abcjs engraved notation + interactive note hitboxes + live playhead
    board.drawGroup(
      "card-score",
      (rec) => {
        drawCardShell(rec, {
          x: CARD_X,
          y: SCORE_CARD_Y,
          w: CARD_WIDTH,
          h: scoreCardH,
          title: `${arrangement.title} · ${arrangement.meter.numerator}/${arrangement.meter.denominator} · ${arrangement.tempoQpm} BPM`,
          subtitle: `${arrangement.key.tonic} ${arrangement.key.mode} · Click note to select, drag vertically to change pitch`,
          cardBg,
          headerBg,
          borderCol,
          textCol,
          mutedCol,
        });

        const imgX = CARD_X + 14;
        const imgY = SCORE_CARD_Y + TITLE_BAR_H + 10;

        if (engraved) {
          // Real publication-quality abcjs SVG rendered onto canvas
          rec.drawImage(engraved.image, imgX, imgY, engraved.width, engraved.height);

          const selectedSet = new Set(selectedEventIds);

          // Interactive note/rest hitboxes mapped 1:1 to canonical EditableEvent IDs
          for (const box of engraved.noteBoxes) {
            const isSelected = selectedSet.has(box.eventId);
            const isActivePlaying = playingEvent?.id === box.eventId;
            const isOutOfRange = outOfRangeEventIds.has(box.eventId);
            const bx = imgX + box.x - 4;
            const by = imgY + box.y - 4;
            const bw = box.width + 8;
            const bh = box.height + 8;

            rec.beginGroup({
              id: `canvas-note:${box.eventId}`,
              meta: {
                role: "button",
                label:
                  box.kind === "note" && box.midi !== undefined
                    ? `Note ${noteName(box.midi)}`
                    : "Rest",
                eventId: box.eventId,
              },
            });

            // Hit area + subtle visual state
            rec.beginPath();
            rec.roundRect(bx, by, bw, bh, 6);
            if (isActivePlaying) {
              rec.fillStyle = dark ? "rgba(74, 222, 128, 0.24)" : "rgba(21, 128, 61, 0.16)";
              rec.fill();
              rec.strokeStyle = playingCol;
              rec.lineWidth = 2;
              rec.stroke();
            } else if (isSelected) {
              rec.fillStyle = dark ? "rgba(142, 192, 255, 0.22)" : "rgba(27, 82, 147, 0.13)";
              rec.fill();
              rec.strokeStyle = accentCol;
              rec.lineWidth = 2;
              rec.stroke();
            } else if (isOutOfRange) {
              rec.fillStyle = dark ? "rgba(251, 146, 60, 0.16)" : "rgba(194, 65, 12, 0.1)";
              rec.fill();
              rec.strokeStyle = warnCol;
              rec.lineWidth = 1.4;
              rec.stroke();
            } else {
              // Transparent hit target so every engraved note is effortlessly clickable/draggable
              rec.fillStyle = "rgba(0, 0, 0, 0.001)";
              rec.fill();
            }

            // Live drag-pitch preview indicator
            if (
              dragPreview &&
              dragPreview.eventId === box.eventId &&
              dragPreview.deltaSteps !== 0
            ) {
              const ghostY = imgY + box.noteheadY - dragPreview.deltaSteps * 5;
              rec.beginPath();
              rec.ellipse(imgX + box.x + box.width / 2, ghostY, 7, 5, -0.2, 0, Math.PI * 2);
              rec.fillStyle = accentCol;
              rec.fill();
              rec.font = `700 11px ${FONT}`;
              rec.fillStyle = accentCol;
              rec.textAlign = "center";
              rec.fillText(
                `${dragPreview.deltaSteps > 0 ? "+" : ""}${dragPreview.deltaSteps} step`,
                imgX + box.x + box.width / 2,
                ghostY - 11,
              );
              rec.textAlign = "start";
            }

            rec.endGroup();
          }

          // Smooth live playhead sweeping across the exact engraved system
          if (playheadBeat !== undefined && playingEvent) {
            const activeBox: EngravedNoteBox | undefined = engraved.primaryBoxByEventId.get(
              playingEvent.id,
            );
            if (activeBox) {
              const tick = playheadBeat * CANONICAL_PPQ;
              const ratio = Math.max(
                0,
                Math.min(
                  1,
                  (tick - playingEvent.startTick) / Math.max(1, playingEvent.durationTick),
                ),
              );
              const px = imgX + activeBox.x + activeBox.width * ratio;
              const pyTop = imgY + activeBox.staffTop - 10;
              const pyBottom = imgY + activeBox.staffBottom + 10;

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
        } else {
          rec.font = `500 13px ${FONT}`;
          rec.fillStyle = mutedCol;
          rec.fillText("Engraving score with abcjs…", imgX + 12, imgY + 42);
        }
      },
      { role: "region", label: "Engraved Score Canvas", cardId: "card-score" },
    );

    // 3. Instrument Card — Live animated physical instrument directly under the Score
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
      },
    );

    board.render();
  }, [
    board,
    arrangement,
    engraved,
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
            {primaryPlacement && selectedEvent.kind === "note" && (
              <span className="edit-pill-fingering"> · {primaryPlacement.label}</span>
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
  },
): void {
  const { x, y, w, h, title, subtitle, cardBg, headerBg, borderCol, textCol, mutedCol } = opts;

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

  rec.fillStyle = textCol;
  fillFitted(
    rec,
    title,
    { x: x + 16, y: y + 10, width: Math.round(w * 0.48), height: 18 },
    { font: FONT, weight: "700", min: 11, max: 13.5, align: "start", wrap: false },
  );

  rec.fillStyle = mutedCol;
  fillFitted(
    rec,
    subtitle,
    { x: x + Math.round(w * 0.5), y: y + 11, width: Math.round(w * 0.48) - 16, height: 16 },
    { font: FONT, weight: "500", min: 10, max: 11.5, align: "start", wrap: false },
  );
}

import { Midi } from "@tonejs/midi";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { trainerUrl } from "../app/url";
import { PlaybackEngine, type PlaybackVoiceFamily } from "../audio/PlaybackEngine";
import { CanvasStudioBoard } from "../canvas-workbench/CanvasStudioBoard";
import type { ScoreViewMode } from "../canvas-workbench/pianoRollCanvas";
import { applyTheme, THEME_STORAGE_KEY } from "../design/theme";
import {
  PORTABLE_INSTRUMENTS,
  getPortableInstrumentProfile,
  type PortableInstrumentId,
} from "../instruments/instrumentProfiles";
import {
  EditorCommandHistory,
  createEditableArrangementFromCandidate,
  midiFromWrittenPitch,
  writtenPitchFromMidiAndPolicy,
} from "../score-editor/EditableArrangement";
import {
  selectAdjacentEvent,
  selectContiguousRange,
  selectSingleEvent,
  type EditorSelectionState,
} from "../score-editor/editorSelection";
import {
  CANONICAL_PPQ,
  type EditCommand,
  type EditableArrangementProject,
  type EditableEvent,
} from "../score-editor/editorTypes";
import {
  editableArrangementToMelody,
  parseEditorProjectJson,
  serializeArrangementToAbc,
  serializeArrangementToMidi,
  serializeArrangementToMusicXml,
  serializeEditorProjectJson,
} from "../score-editor/serialization";
import { importMidi, importScore, type Project } from "./core";

interface StarterMelodySpec {
  readonly id: string;
  readonly label: string;
  readonly tempoQpm: number;
  readonly notes: readonly { readonly midi: number; readonly beats: number }[];
}

const STARTER_MELODIES: readonly StarterMelodySpec[] = [
  {
    id: "ode-to-joy",
    label: "Ode to Joy",
    tempoQpm: 108,
    notes: [
      { midi: 64, beats: 1 },
      { midi: 64, beats: 1 },
      { midi: 65, beats: 1 },
      { midi: 67, beats: 1 },
      { midi: 67, beats: 1 },
      { midi: 65, beats: 1 },
      { midi: 64, beats: 1 },
      { midi: 62, beats: 1 },
      { midi: 60, beats: 1 },
      { midi: 60, beats: 1 },
      { midi: 62, beats: 1 },
      { midi: 64, beats: 1 },
      { midi: 64, beats: 1.5 },
      { midi: 62, beats: 0.5 },
      { midi: 62, beats: 2 },
    ],
  },
  {
    id: "twinkle",
    label: "Twinkle Twinkle",
    tempoQpm: 100,
    notes: [
      { midi: 60, beats: 1 },
      { midi: 60, beats: 1 },
      { midi: 67, beats: 1 },
      { midi: 67, beats: 1 },
      { midi: 69, beats: 1 },
      { midi: 69, beats: 1 },
      { midi: 67, beats: 2 },
      { midi: 65, beats: 1 },
      { midi: 65, beats: 1 },
      { midi: 64, beats: 1 },
      { midi: 64, beats: 1 },
      { midi: 62, beats: 1 },
      { midi: 62, beats: 1 },
      { midi: 60, beats: 2 },
    ],
  },
  {
    id: "scarborough",
    label: "Scarborough Fair",
    tempoQpm: 92,
    notes: [
      { midi: 62, beats: 2 },
      { midi: 62, beats: 1 },
      { midi: 69, beats: 2 },
      { midi: 69, beats: 1 },
      { midi: 64, beats: 1 },
      { midi: 65, beats: 1 },
      { midi: 64, beats: 1 },
      { midi: 62, beats: 3 },
    ],
  },
];

async function buildStarterProject(spec: StarterMelodySpec): Promise<Project> {
  const midi = new Midi();
  midi.header.fromJSON({ ...midi.header.toJSON(), ppq: 480 });
  midi.header.setTempo(spec.tempoQpm);
  const track = midi.addTrack();
  track.name = spec.label;
  let tick = 0;
  for (const n of spec.notes) {
    const dur = Math.round(n.beats * 480);
    track.addNote({ midi: n.midi, ticks: tick, durationTicks: dur, velocity: 0.85 });
    tick += dur;
  }
  const imported = await importMidi(new Uint8Array(midi.toArray()), `${spec.id}.mid`);
  return {
    ...imported,
    candidates: imported.candidates.map((c) => ({ ...c, label: spec.label })),
  };
}

function syncSelectionAfterEdit(
  prev: EditorSelectionState,
  events: readonly EditableEvent[],
): EditorSelectionState {
  const valid = new Set(events.map((e) => e.id));
  const kept = prev.selectedIds.filter((id) => valid.has(id));
  if (kept.length > 0) {
    return {
      anchorId: prev.anchorId && valid.has(prev.anchorId) ? prev.anchorId : kept[0],
      selectedIds: kept,
    };
  }
  const first = events[0];
  return first ? selectSingleEvent(first.id) : { selectedIds: [] };
}

const player = new PlaybackEngine();

export function ScoreImportWorkbench() {
  const [project, setProject] = useState<Project>();
  const [selectedCandidateId, setSelectedCandidateId] = useState("");
  const [editorProject, setEditorProject] = useState<EditableArrangementProject>();
  const historyRef = useRef<EditorCommandHistory | null>(null);
  const [, setRevisionTick] = useState(0);

  const [activeInstrumentIds, setActiveInstrumentIds] = useState<PortableInstrumentId[]>([
    "harmonica-c12",
  ]);
  const [playbackInstrumentId, setPlaybackInstrumentId] =
    useState<PortableInstrumentId>("harmonica-c12");
  const [viewMode, setViewMode] = useState<ScoreViewMode>("staff");
  const [selection, setSelection] = useState<EditorSelectionState>({ selectedIds: [] });

  // Playback state (drives live playhead on engraved abcjs canvas + live instrument animation)
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [playheadBeat, setPlayheadBeat] = useState<number | undefined>(undefined);
  const playStartOffsetBeat = useRef(0);
  const playModeRef = useRef<"all" | "selection">("all");
  const playbackPendingRef = useRef(false);

  // Clean popovers & drag-drop state
  const [openMenu, setOpenMenu] = useState<"import" | "export" | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isDark, setIsDark] = useState(
    () => typeof document !== "undefined" && document.documentElement.dataset.theme === "dark",
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Track theme attribute changes so canvas engraving stays in sync with light/dark theme
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setIsDark(root.dataset.theme === "dark");
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);

  const stopPlayback = useCallback(() => {
    playbackPendingRef.current = false;
    player.stopReferencePlayback();
    setIsPlaying(false);
    setPlayheadBeat(undefined);
  }, []);

  useEffect(() => () => player.stop(), []);

  const loadEditableProject = useCallback(
    (imported: Project, candidateId?: string) => {
      stopPlayback();
      const cand =
        imported.candidates.find((c) => c.id === (candidateId || imported.selectedCandidateId)) ??
        imported.candidates[0];
      setProject(imported);
      setSelectedCandidateId(cand?.id ?? "");
      if (!cand) return;
      const editable = createEditableArrangementFromCandidate(imported, cand.id);
      historyRef.current = new EditorCommandHistory(editable);
      setEditorProject(editable);
      const firstEv = editable.arrangement.events[0];
      setSelection(firstEv ? selectSingleEvent(firstEv.id) : { selectedIds: [] });
      setRevisionTick((t) => t + 1);
    },
    [stopPlayback],
  );

  // Immediately load a clean starter melody on first open so canvas is live and ready
  useEffect(() => {
    let cancelled = false;
    void buildStarterProject(STARTER_MELODIES[0]!).then((starter) => {
      if (!cancelled) {
        loadEditableProject(starter);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadEditableProject]);

  const arrangement = editorProject?.arrangement;
  const activeInstrument = useMemo(
    () => getPortableInstrumentProfile(playbackInstrumentId),
    [playbackInstrumentId],
  );

  // Sync the PlaybackEngine timbre whenever the user selects a different playback instrument
  useEffect(() => {
    player.setVoiceFamily(activeInstrument.family);
  }, [activeInstrument.family]);

  const handleToggleInstrument = useCallback((id: PortableInstrumentId) => {
    setActiveInstrumentIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        const next = prev.filter((item) => item !== id);
        setPlaybackInstrumentId((curr) => (curr === id ? (next[0] ?? "harmonica-c12") : curr));
        return next;
      }
      setPlaybackInstrumentId(id);
      return [...prev, id];
    });
  }, []);

  const handleSelectPlaybackInstrument = useCallback((id: PortableInstrumentId) => {
    setActiveInstrumentIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setPlaybackInstrumentId(id);
  }, []);

  // Out-of-range events for the currently selected playback instrument
  const outOfRangeEventIds = useMemo(() => {
    const out = new Set<string>();
    if (!arrangement) return out;
    for (const ev of arrangement.events) {
      if (ev.kind === "note" && ev.midi !== undefined) {
        if (ev.midi < activeInstrument.minMidi || ev.midi > activeInstrument.maxMidi) {
          out.add(ev.id);
        }
      }
    }
    return out;
  }, [arrangement, activeInstrument]);

  const executeCommand = useCallback(
    (command: EditCommand) => {
      if (!historyRef.current) return;
      stopPlayback();
      const prevIds = new Set(historyRef.current.project.arrangement.events.map((ev) => ev.id));
      const result = historyRef.current.execute(command);
      setEditorProject(result.project);
      if (command.type === "insert-event") {
        const inserted = result.project.arrangement.events.find((ev) => !prevIds.has(ev.id));
        if (inserted) {
          setSelection(selectSingleEvent(inserted.id));
          setRevisionTick((t) => t + 1);
          return;
        }
      }
      setSelection((prev) => syncSelectionAfterEdit(prev, result.project.arrangement.events));
      setRevisionTick((t) => t + 1);
    },
    [stopPlayback],
  );

  const handleUndo = useCallback(() => {
    if (!historyRef.current?.canUndo) return;
    stopPlayback();
    const next = historyRef.current.undo();
    setEditorProject(next);
    setSelection((prev) => syncSelectionAfterEdit(prev, next.arrangement.events));
    setRevisionTick((t) => t + 1);
  }, [stopPlayback]);

  const handleRedo = useCallback(() => {
    if (!historyRef.current?.canRedo) return;
    stopPlayback();
    const next = historyRef.current.redo();
    setEditorProject(next);
    setSelection((prev) => syncSelectionAfterEdit(prev, next.arrangement.events));
    setRevisionTick((t) => t + 1);
  }, [stopPlayback]);

  const startPlayback = useCallback(
    (mode: "all" | "selection") => {
      if (!arrangement || arrangement.events.length === 0) return;
      player.stopReferencePlayback();
      playModeRef.current = mode;

      const selectedFirst = arrangement.events.find((e) => e.id === selection.selectedIds[0]);
      const fromEvent =
        mode === "selection" && selectedFirst ? selectedFirst : arrangement.events[0];
      const startOffsetBeat = fromEvent ? fromEvent.startTick / CANONICAL_PPQ : 0;
      playStartOffsetBeat.current = startOffsetBeat;

      const melody =
        mode === "selection"
          ? editableArrangementToMelody(
              arrangement,
              selectedFirst?.id,
              selection.selectedIds.length > 1 ? selection.selectedIds : undefined,
            )
          : editableArrangementToMelody(arrangement);

      playbackPendingRef.current = true;
      setIsPlaying(true);
      setPlayheadBeat(startOffsetBeat);

      void player.startReferencePlayback(melody, 0).then((session) => {
        playbackPendingRef.current = false;
        if (!session) {
          setIsPlaying(false);
          setPlayheadBeat(undefined);
        }
      });
    },
    [arrangement, selection.selectedIds],
  );

  // 60fps audio-clock playhead loop driving both engraved score and live instrument visualization
  useEffect(() => {
    if (!isPlaying) return;
    let raf = 0;
    const tick = () => {
      const snap = player.referenceSnapshot();
      if (snap.status === "playing") {
        setPlayheadBeat(playStartOffsetBeat.current + snap.positionBeat);
        raf = requestAnimationFrame(tick);
      } else if (playbackPendingRef.current) {
        raf = requestAnimationFrame(tick);
      } else if (snap.status === "complete") {
        if (loopEnabled) {
          startPlayback(playModeRef.current);
        } else {
          setIsPlaying(false);
          setPlayheadBeat(undefined);
        }
      } else {
        setIsPlaying(false);
        setPlayheadBeat(undefined);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, loopEnabled, startPlayback]);

  const auditionNote = useCallback((midi: number, voiceFamily?: PlaybackVoiceFamily) => {
    const id = `canvas-preview-${midi}`;
    void player.noteOn(id, midi, undefined, voiceFamily);
    window.setTimeout(() => player.noteOff(id), 260);
  }, []);

  // Keyboard shortcuts directly on the canvas
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!arrangement) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (e.key === " ") {
        e.preventDefault();
        if (isPlaying) stopPlayback();
        else startPlayback("all");
        return;
      }
      if (e.key === "Escape") {
        setOpenMenu(null);
        if (isPlaying) stopPlayback();
        return;
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const nextSel = selectAdjacentEvent(
          arrangement.events,
          selection,
          e.key === "ArrowRight" ? 1 : -1,
          e.shiftKey,
        );
        setSelection(nextSel);
        const ev = arrangement.events.find((item) => item.id === nextSel.selectedIds[0]);
        if (ev?.kind === "note" && ev.midi !== undefined) auditionNote(ev.midi);
        return;
      }

      const primary = arrangement.events.find((item) => item.id === selection.selectedIds[0]);
      if (!primary) return;

      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        if (e.shiftKey) {
          executeCommand({
            type: "shift-octave",
            eventIds: [...selection.selectedIds],
            octaves: e.key === "ArrowUp" ? 1 : -1,
          });
        } else if (primary.kind === "note") {
          executeCommand({
            type: "move-pitch-diatonically",
            eventId: primary.id,
            deltaSteps: e.key === "ArrowUp" ? 1 : -1,
          });
        }
      } else if (
        primary.kind === "note" &&
        (e.key === "#" ||
          e.key === "=" ||
          e.key === "+" ||
          e.key === "b" ||
          e.key === "-" ||
          e.key === "n" ||
          e.key === "0")
      ) {
        e.preventDefault();
        const targetAcc =
          e.key === "#" || e.key === "=" || e.key === "+"
            ? "sharp"
            : e.key === "b" || e.key === "-"
              ? "flat"
              : "natural";
        const basePitch =
          primary.writtenPitch ??
          writtenPitchFromMidiAndPolicy(
            primary.midi ?? 60,
            targetAcc === "flat" ? "flats" : "sharps",
          );
        const nextWrittenPitch = {
          step: basePitch.step,
          octave: basePitch.octave,
          accidental: targetAcc === "natural" ? undefined : targetAcc,
        } as const;
        const nextMidi = midiFromWrittenPitch(nextWrittenPitch);
        executeCommand({
          type: "set-pitch",
          eventId: primary.id,
          midi: nextMidi,
          writtenPitch: nextWrittenPitch,
        });
        auditionNote(nextMidi);
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        executeCommand({
          type: "convert-note-rest",
          eventId: primary.id,
          targetKind: primary.kind === "note" ? "rest" : "note",
        });
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        executeCommand({
          type: "delete-event",
          eventId: primary.id,
          policy: "close-gap",
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    arrangement,
    selection,
    isPlaying,
    handleUndo,
    handleRedo,
    stopPlayback,
    startPlayback,
    executeCommand,
    auditionNote,
  ]);

  const handleFileImport = useCallback(
    async (file: File) => {
      setErrorMessage("");
      setStatusMessage(`Importing ${file.name}…`);
      setOpenMenu(null);
      try {
        if (file.name.toLowerCase().endsWith(".json")) {
          const text = await file.text();
          const parsed = parseEditorProjectJson(text);
          stopPlayback();
          setProject(parsed.sourceProject);
          setSelectedCandidateId(parsed.sourceCandidateId);
          historyRef.current = new EditorCommandHistory(parsed);
          setEditorProject(parsed);
          const firstEv = parsed.arrangement.events[0];
          setSelection(firstEv ? selectSingleEvent(firstEv.id) : { selectedIds: [] });
          setRevisionTick((t) => t + 1);
          setStatusMessage(`Loaded ${parsed.arrangement.title}`);
          return;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        const imported = await importScore(bytes, file.name);
        loadEditableProject(imported);
        setStatusMessage(`Imported ${file.name}`);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Could not import file.");
        setStatusMessage("");
      }
    },
    [loadEditableProject, stopPlayback],
  );

  const downloadBlob = (name: string, data: string | Uint8Array, type: string) => {
    const payload = typeof data === "string" ? data : new Uint8Array(data);
    const url = URL.createObjectURL(new Blob([payload], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
    setOpenMenu(null);
  };

  const openInSongPractice = () => {
    if (!arrangement) return;
    stopPlayback();
    const abc = serializeArrangementToAbc(arrangement);
    sessionStorage.setItem("score-import-abc", abc);
    window.location.href = trainerUrl("?import=workbench");
  };

  const dispatchViewport = (action: "fit" | "zoom-in" | "zoom-out") => {
    window.dispatchEvent(new CustomEvent("canvas-studio-viewport", { detail: { action } }));
  };

  return (
    <div
      className="canvas-studio-app"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void handleFileImport(file);
      }}
    >
      {/* Hidden native file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".mid,.midi,.musicxml,.xml,.mxl,.wav,.json"
        className="sr-only-file-input"
        aria-label="Import score file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleFileImport(file);
          e.target.value = "";
        }}
      />

      {/* Single sleek floating Top Bar */}
      <header className="canvas-studio-topbar" aria-label="Canvas Studio controls">
        <div className="studio-bar-group">
          <a className="studio-link-btn" href={trainerUrl()}>
            ← Trainer
          </a>

          <div className="studio-menu-anchor">
            <button
              type="button"
              data-testid="studio-import-menu-btn"
              className={openMenu === "import" ? "active" : ""}
              onClick={() => setOpenMenu((m) => (m === "import" ? null : "import"))}
            >
              Import ▾
            </button>
            {openMenu === "import" && (
              <div className="studio-popover" data-testid="studio-import-popover">
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    setOpenMenu(null);
                    fileInputRef.current?.click();
                  }}
                >
                  Open MIDI / MusicXML / WAV / JSON…
                </button>
                <div className="studio-popover-divider">Starter Melodies</div>
                {STARTER_MELODIES.map((starter) => (
                  <button
                    key={starter.id}
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      void buildStarterProject(starter).then((proj) => {
                        loadEditableProject(proj);
                        setStatusMessage(`Loaded ${starter.label}`);
                      });
                    }}
                  >
                    ♫ {starter.label}
                  </button>
                ))}
                <p className="studio-popover-hint">
                  Tip: You can also drop any .mid, .musicxml, .mxl, or .wav file anywhere on the
                  canvas.
                </p>
              </div>
            )}
          </div>

          {project && project.candidates.length > 1 && (
            <select
              aria-label="Select track or candidate"
              data-testid="studio-candidate-select"
              className="studio-select"
              value={selectedCandidateId}
              onChange={(e) => loadEditableProject(project, e.target.value)}
            >
              {project.candidates.map((cand) => (
                <option key={cand.id} value={cand.id}>
                  {cand.label} ({cand.metrics.noteCount} notes)
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Center Playback Controls */}
        <div className="studio-bar-group" role="group" aria-label="Playback controls">
          <button
            type="button"
            className={isPlaying ? "active" : "primary"}
            data-testid="studio-play-btn"
            disabled={!arrangement}
            onClick={() => (isPlaying ? stopPlayback() : startPlayback("all"))}
          >
            {isPlaying ? "■ Stop" : "▶ Play"}
          </button>
          <button
            type="button"
            data-testid="studio-play-selection-btn"
            disabled={!arrangement || selection.selectedIds.length === 0}
            onClick={() => startPlayback("selection")}
          >
            ▶ Part
          </button>
          <button
            type="button"
            aria-pressed={loopEnabled}
            className={loopEnabled ? "active" : ""}
            onClick={() => setLoopEnabled((v) => !v)}
          >
            ↻ Loop
          </button>
          {arrangement && (
            <label className="studio-bpm-field" aria-label="Tempo BPM">
              <input
                type="number"
                min={40}
                max={220}
                value={arrangement.tempoQpm}
                onChange={(e) => {
                  const nextTempo = Math.max(40, Math.min(220, Number(e.target.value) || 100));
                  executeCommand({ type: "set-metadata", tempoQpm: nextTempo });
                }}
              />
              <span>BPM</span>
            </label>
          )}

          <div
            className="studio-view-segmented"
            role="group"
            aria-label="Score view mode"
            data-testid="studio-view-mode-group"
          >
            <button
              type="button"
              data-testid="view-mode-staff"
              className={viewMode === "staff" ? "active" : ""}
              aria-pressed={viewMode === "staff"}
              title="Engraved music staff"
              onClick={() => setViewMode("staff")}
            >
              Staff
            </button>
            <button
              type="button"
              data-testid="view-mode-piano-roll"
              className={viewMode === "piano-roll" ? "active" : ""}
              aria-pressed={viewMode === "piano-roll"}
              title="Interactive MIDI Piano Roll"
              onClick={() => setViewMode("piano-roll")}
            >
              Roll
            </button>
            <button
              type="button"
              data-testid="view-mode-overlay"
              className={viewMode === "overlay" ? "active" : ""}
              aria-pressed={viewMode === "overlay"}
              title="Overlay Staff + MIDI Piano Roll"
              onClick={() => setViewMode("overlay")}
            >
              Overlay
            </button>
          </div>
        </div>

        {/* Right: Playback Voice Picker, Undo/Redo, Zoom, Export */}
        <div className="studio-bar-group">
          <select
            aria-label="Active instrument"
            title="Select playback instrument sound"
            data-testid="studio-instrument-select"
            className="studio-select studio-instrument-select"
            value={playbackInstrumentId}
            onChange={(e) => handleSelectPlaybackInstrument(e.target.value)}
          >
            {PORTABLE_INSTRUMENTS.map((inst) => (
              <option key={inst.id} value={inst.id}>
                🔊 {inst.shortName}
              </option>
            ))}
          </select>

          <button
            type="button"
            title="Undo (Ctrl/Cmd+Z)"
            disabled={!historyRef.current?.canUndo}
            onClick={handleUndo}
          >
            ↶
          </button>
          <button
            type="button"
            title="Redo (Ctrl/Cmd+Shift+Z)"
            disabled={!historyRef.current?.canRedo}
            onClick={handleRedo}
          >
            ↷
          </button>

          <button type="button" title="Fit view" onClick={() => dispatchViewport("fit")}>
            Fit
          </button>
          <button type="button" aria-label="Zoom out" onClick={() => dispatchViewport("zoom-out")}>
            −
          </button>
          <button type="button" aria-label="Zoom in" onClick={() => dispatchViewport("zoom-in")}>
            +
          </button>

          <div className="studio-menu-anchor">
            <button
              type="button"
              data-testid="studio-export-menu-btn"
              className={openMenu === "export" ? "active" : ""}
              disabled={!arrangement}
              onClick={() => setOpenMenu((m) => (m === "export" ? null : "export"))}
            >
              Export ▾
            </button>
            {openMenu === "export" && editorProject && arrangement && (
              <div
                className="studio-popover studio-popover-right"
                data-testid="studio-export-popover"
              >
                <button type="button" className="primary" onClick={openInSongPractice}>
                  Open in Song Practice →
                </button>
                <div className="studio-popover-divider">Download</div>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      `${arrangement.title}.abc`,
                      serializeArrangementToAbc(arrangement),
                      "text/plain",
                    )
                  }
                >
                  ABC Notation (.abc)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      `${arrangement.title}.mid`,
                      serializeArrangementToMidi(arrangement),
                      "audio/midi",
                    )
                  }
                >
                  Standard MIDI (.mid)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      `${arrangement.title}.musicxml`,
                      serializeArrangementToMusicXml(arrangement),
                      "application/vnd.recordare.musicxml+xml",
                    )
                  }
                >
                  MusicXML 4.0 (.musicxml)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      `${arrangement.title}.harmonica-project.json`,
                      serializeEditorProjectJson(editorProject),
                      "application/json",
                    )
                  }
                >
                  Project File (.json)
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            title={isDark ? "Switch to light theme" : "Switch to dark theme"}
            aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
            onClick={() => {
              const next = isDark ? "light" : "dark";
              localStorage.setItem(THEME_STORAGE_KEY, next);
              applyTheme(next);
              document.documentElement.dataset.theme = next;
              setIsDark(next === "dark");
            }}
          >
            {isDark ? "☀" : "☾"}
          </button>
        </div>
      </header>

      {/* Lightweight toast for import errors or status */}
      {(errorMessage || statusMessage) && (
        <div
          className={`studio-toast ${errorMessage ? "error" : ""}`}
          role="status"
          aria-live="polite"
        >
          <span>{errorMessage || statusMessage}</span>
          <button
            type="button"
            aria-label="Dismiss message"
            onClick={() => {
              setErrorMessage("");
              setStatusMessage("");
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Full-viewport Interactive Canvas (Real abcjs Score + Live Animated Instrument) */}
      <main className="canvas-studio-main">
        {arrangement ? (
          <CanvasStudioBoard
            arrangement={arrangement}
            activeInstrumentIds={activeInstrumentIds}
            playbackInstrumentId={playbackInstrumentId}
            viewMode={viewMode}
            selectedEventIds={selection.selectedIds}
            outOfRangeEventIds={outOfRangeEventIds}
            playheadBeat={playheadBeat}
            isPlaying={isPlaying}
            dark={isDark}
            onToggleInstrument={handleToggleInstrument}
            onSelectPlaybackInstrument={handleSelectPlaybackInstrument}
            onSelectEvent={(evId, shiftKey) => {
              setOpenMenu(null);
              setSelection((prev) =>
                shiftKey
                  ? selectContiguousRange(arrangement.events, prev, evId)
                  : selectSingleEvent(evId),
              );
            }}
            onExecuteCommand={executeCommand}
            onAuditionNote={auditionNote}
          />
        ) : (
          <div className="canvas-studio-loading">Loading Canvas Studio…</div>
        )}

        {isDraggingFile && (
          <div className="studio-drop-overlay" aria-hidden="true">
            <div className="studio-drop-card">
              Drop MIDI, MusicXML, MXL, WAV, or Project JSON to open on canvas
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

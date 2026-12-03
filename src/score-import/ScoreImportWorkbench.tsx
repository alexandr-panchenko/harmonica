import { Midi } from "@tonejs/midi";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { trainerUrl } from "../app/url";
import { PlaybackEngine, type PlaybackVoiceFamily } from "../audio/PlaybackEngine";
import { CanvasStudioBoard, type StudioScorePartView } from "../canvas-workbench/CanvasStudioBoard";
import type { ScoreViewMode } from "../canvas-workbench/pianoRollCanvas";
import { ThemeControl } from "../components/ThemeControl";
import { applyTheme, THEME_STORAGE_KEY } from "../design/theme";
import {
  PORTABLE_INSTRUMENTS,
  getPortableInstrumentProfile,
  type PortableInstrumentId,
} from "../instruments/instrumentProfiles";
import { SONGS, parseAbc, type Melody, type WrittenPitch } from "../music/melody";
import type { NamingSystem } from "../music/naming";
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
  type ClipboardEventData,
  type EditCommand,
  type EditableArrangementProject,
  type EditableEvent,
} from "../score-editor/editorTypes";
import {
  editableArrangementToMelody,
  parseStudioProjectJson,
  serializeArrangementToAbc,
  serializeMultiPartProjectJson,
  serializeMultiPartToAbc,
  serializeMultiPartToMidi,
  serializeMultiPartToMusicXml,
} from "../score-editor/serialization";
import { importMidi, importScore, type Project } from "./core";
import { melodyToStudioProject } from "./melodyToStudioProject";
import { StudioPracticeDock, type StudioMode } from "./StudioPracticeDock";

interface StarterMelodySpec {
  readonly id: string;
  readonly label: string;
  readonly tempoQpm: number;
  readonly notes: readonly { readonly midi: number; readonly beats: number }[];
}

interface StudioPart {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly instrumentId: PortableInstrumentId;
  readonly muted: boolean;
  readonly solo?: boolean;
  readonly project: EditableArrangementProject;
}

const PART_COLORS = ["#1b5293", "#15803d", "#b45309", "#7c3aed", "#be123c"] as const;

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
    track.addNote({ midi: n.midi, ticks: tick, durationTicks: dur, velocity: 0.68 });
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
  const [parts, setParts] = useState<StudioPart[]>([]);
  const [activePartId, setActivePartId] = useState<string>("part-1");
  const historiesRef = useRef<Map<string, EditorCommandHistory>>(new Map());
  const nextPartSeqRef = useRef(2);
  const [, setRevisionTick] = useState(0);

  const [activeInstrumentIds, setActiveInstrumentIds] = useState<PortableInstrumentId[]>([
    "harmonica-c12",
  ]);
  const [playbackInstrumentId, setPlaybackInstrumentId] =
    useState<PortableInstrumentId>("harmonica-c12");
  const [viewMode, setViewMode] = useState<ScoreViewMode>("staff");
  const [layoutMode, setLayoutMode] = useState<"stack" | "side">("stack");
  const [editingPartId, setEditingPartId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState("");
  const [selection, setSelection] = useState<EditorSelectionState>({ selectedIds: [] });

  // Playback state (drives live playhead on engraved abcjs canvas + live instrument animation)
  const [isPlaying, setIsPlaying] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [playheadBeat, setPlayheadBeat] = useState<number | undefined>(undefined);
  const playStartOffsetBeat = useRef(0);
  const playModeRef = useRef<"all" | "selection">("all");
  const playbackPendingRef = useRef(false);

  // Studio mode (Compose | Practice | Find | Ear | Rhythm | Scales) & persisted learning aids
  const [studioMode, setStudioMode] = useState<StudioMode>("compose");
  const [namingSystem, setNamingSystem] = useState<NamingSystem>(() =>
    localStorage.getItem("harmonica-note-naming") === "solfege" ? "solfege" : "letters",
  );
  const [showHoleNumbers, setShowHoleNumbers] = useState<boolean>(
    () => localStorage.getItem("harmonica-show-hole-numbers") !== "false",
  );
  const [showNoteNames, setShowNoteNames] = useState<boolean>(
    () => localStorage.getItem("harmonica-show-note-names") !== "false",
  );
  const [showStaffLabels, setShowStaffLabels] = useState<boolean>(
    () => localStorage.getItem("harmonica-staff-labels") === "true",
  );
  const [externalTouchNote, setExternalTouchNote] = useState<{
    readonly midi: number;
    readonly seq: number;
  } | null>(null);
  const touchSeqRef = useRef(0);

  // Clean popovers & drag-drop state
  const [openMenu, setOpenMenu] = useState<"import" | "export" | "aids" | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isDark, setIsDark] = useState(
    () => typeof document !== "undefined" && document.documentElement.dataset.theme === "dark",
  );

  useEffect(() => {
    localStorage.setItem("harmonica-note-naming", namingSystem);
  }, [namingSystem]);
  useEffect(() => {
    localStorage.setItem("harmonica-show-hole-numbers", String(showHoleNumbers));
  }, [showHoleNumbers]);
  useEffect(() => {
    localStorage.setItem("harmonica-show-note-names", String(showNoteNames));
  }, [showNoteNames]);
  useEffect(() => {
    localStorage.setItem("harmonica-staff-labels", String(showStaffLabels));
  }, [showStaffLabels]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const playbackInstrumentIdRef = useRef<PortableInstrumentId>(playbackInstrumentId);
  playbackInstrumentIdRef.current = playbackInstrumentId;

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
      const partId = "part-1";
      const nextMap = new Map<string, EditorCommandHistory>();
      nextMap.set(partId, new EditorCommandHistory(editable));
      historiesRef.current = nextMap;
      nextPartSeqRef.current = 2;
      setParts([
        {
          id: partId,
          label: "Part 1",
          color: PART_COLORS[0],
          instrumentId: playbackInstrumentIdRef.current,
          muted: false,
          project: editable,
        },
      ]);
      setActivePartId(partId);
      const firstEv = editable.arrangement.events[0];
      setSelection(firstEv ? selectSingleEvent(firstEv.id) : { selectedIds: [] });
      setRevisionTick((t) => t + 1);
    },
    [stopPlayback],
  );

  const loadAllCandidatesAsParts = useCallback(
    (imported: Project) => {
      stopPlayback();
      const nonEmpty = imported.candidates
        .filter((c) => (c.metrics.noteCount ?? 0) > 0)
        .slice(0, 6);
      if (nonEmpty.length === 0) return;
      const defaultOrder: PortableInstrumentId[] = [
        "harmonica-c12",
        "melodica-37",
        "kalimba-41c",
        "pontic-lyra",
        "harmonica-c10",
        "midi-keyboard",
      ];
      const nextMap = new Map<string, EditorCommandHistory>();
      const nextParts: StudioPart[] = [];
      const nextInstIds: PortableInstrumentId[] = [];
      nonEmpty.forEach((cand, idx) => {
        const editable = createEditableArrangementFromCandidate(imported, cand.id);
        const partId = `part-${idx + 1}`;
        const instId = defaultOrder[idx % defaultOrder.length]!;
        nextMap.set(partId, new EditorCommandHistory(editable));
        if (!nextInstIds.includes(instId)) nextInstIds.push(instId);
        nextParts.push({
          id: partId,
          label: cand.label ? cand.label.slice(0, 22) : `Part ${idx + 1}`,
          color: PART_COLORS[idx % PART_COLORS.length]!,
          instrumentId: instId,
          muted: false,
          project: editable,
        });
      });
      historiesRef.current = nextMap;
      nextPartSeqRef.current = nextParts.length + 1;
      setProject(imported);
      setSelectedCandidateId(nonEmpty[0]!.id);
      setParts(nextParts);
      setActivePartId(nextParts[0]!.id);
      setActiveInstrumentIds(nextInstIds);
      setPlaybackInstrumentId(nextParts[0]!.instrumentId);
      const firstEv = nextParts[0]!.project.arrangement.events[0];
      setSelection(firstEv ? selectSingleEvent(firstEv.id) : { selectedIds: [] });
      setRevisionTick((t) => t + 1);
      setStatusMessage(`Loaded ${nextParts.length} tracks as stacked Parts`);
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

  const activePart = useMemo(
    () => parts.find((p) => p.id === activePartId) ?? parts[0],
    [parts, activePartId],
  );
  const editorProject = activePart?.project;
  const arrangement = editorProject?.arrangement;
  const activeHistory = activePart ? historiesRef.current.get(activePart.id) : undefined;

  const anySolo = useMemo(() => parts.some((p) => p.solo), [parts]);

  const partViews = useMemo<StudioScorePartView[]>(
    () =>
      parts.map((p) => ({
        id: p.id,
        label: p.label,
        color: p.color,
        instrumentId: p.instrumentId,
        muted: anySolo ? !p.solo : p.muted,
        arrangement: p.project.arrangement,
      })),
    [anySolo, parts],
  );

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

  const handleSelectPlaybackInstrument = useCallback(
    (id: PortableInstrumentId) => {
      setActiveInstrumentIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      setPlaybackInstrumentId(id);
      setParts((prev) => prev.map((p) => (p.id === activePartId ? { ...p, instrumentId: id } : p)));
    },
    [activePartId],
  );

  const handleSelectPart = useCallback(
    (partId: string, eventId?: string) => {
      const target = parts.find((p) => p.id === partId);
      if (!target) return;
      setActivePartId(target.id);
      setPlaybackInstrumentId(target.instrumentId);
      setActiveInstrumentIds((prev) =>
        prev.includes(target.instrumentId) ? prev : [...prev, target.instrumentId],
      );
      const targetEv =
        (eventId ? target.project.arrangement.events.find((e) => e.id === eventId) : undefined) ??
        target.project.arrangement.events[0];
      setSelection(targetEv ? selectSingleEvent(targetEv.id) : { selectedIds: [] });
    },
    [parts],
  );

  const handleBindInstrumentToPart = useCallback(
    (partId: string, instrumentId: PortableInstrumentId) => {
      setParts((prev) => prev.map((p) => (p.id === partId ? { ...p, instrumentId } : p)));
      setActiveInstrumentIds((prev) =>
        prev.includes(instrumentId) ? prev : [...prev, instrumentId],
      );
      if (partId === activePartId) {
        setPlaybackInstrumentId(instrumentId);
      }
    },
    [activePartId],
  );

  const handleTogglePartMute = useCallback((partId: string) => {
    setParts((prev) =>
      prev.map((p) => (p.id === partId ? { ...p, muted: !p.muted, solo: false } : p)),
    );
  }, []);

  const handleTogglePartSolo = useCallback((partId: string) => {
    setParts((prev) =>
      prev.map((p) =>
        p.id === partId ? { ...p, solo: !p.solo, muted: !p.solo ? false : p.muted } : p,
      ),
    );
  }, []);

  const handleRenamePart = useCallback((partId: string, nextLabel: string) => {
    const trimmed = nextLabel.trim();
    if (!trimmed) return;
    setParts((prev) =>
      prev.map((p) => (p.id === partId ? { ...p, label: trimmed.slice(0, 24) } : p)),
    );
  }, []);

  const handleAddPart = useCallback(async () => {
    stopPlayback();
    const seq = nextPartSeqRef.current++;
    const usedInstruments = new Set(parts.map((p) => p.instrumentId));
    const preferredOrder: PortableInstrumentId[] = [
      "melodica-37",
      "kalimba-41c",
      "kalimba-34c",
      "pontic-lyra",
      "harmonica-c10",
      "kalimba-17c",
      "midi-keyboard",
      "harmonica-c12",
    ];
    const nextInstrument = preferredOrder.find((id) => !usedInstruments.has(id)) ?? "melodica-37";
    const tempoQpm = arrangement?.tempoQpm ?? 108;

    const companionSpec: StarterMelodySpec = {
      id: `part-${seq}`,
      label: `Part ${seq}`,
      tempoQpm,
      notes: [
        { midi: 60, beats: 2 },
        { midi: 55, beats: 2 },
        { midi: 57, beats: 2 },
        { midi: 52, beats: 2 },
        { midi: 53, beats: 2 },
        { midi: 60, beats: 2 },
        { midi: 55, beats: 4 },
      ],
    };
    const starter = await buildStarterProject(companionSpec);
    const cand = starter.candidates[0];
    if (!cand) return;
    const editable = createEditableArrangementFromCandidate(starter, cand.id);
    const newId = `part-${seq}`;
    historiesRef.current.set(newId, new EditorCommandHistory(editable));
    const color = PART_COLORS[(seq - 1) % PART_COLORS.length]!;
    const newPart: StudioPart = {
      id: newId,
      label: `Part ${seq}`,
      color,
      instrumentId: nextInstrument,
      muted: false,
      project: editable,
    };
    setParts((prev) => [...prev, newPart]);
    setActiveInstrumentIds((prev) =>
      prev.includes(nextInstrument) ? prev : [...prev, nextInstrument],
    );
    setActivePartId(newId);
    setPlaybackInstrumentId(nextInstrument);
    const firstEv = editable.arrangement.events[0];
    setSelection(firstEv ? selectSingleEvent(firstEv.id) : { selectedIds: [] });
    setRevisionTick((t) => t + 1);
    setStatusMessage(
      `Added ${newPart.label} (${getPortableInstrumentProfile(nextInstrument).shortName})`,
    );
  }, [arrangement?.tempoQpm, parts, stopPlayback]);

  const handleRemovePart = useCallback(
    (partId: string) => {
      if (parts.length <= 1) return;
      stopPlayback();
      historiesRef.current.delete(partId);
      const remaining = parts.filter((p) => p.id !== partId);
      setParts(remaining);
      if (partId === activePartId && remaining[0]) {
        setActivePartId(remaining[0].id);
        setPlaybackInstrumentId(remaining[0].instrumentId);
        const firstEv = remaining[0].project.arrangement.events[0];
        setSelection(firstEv ? selectSingleEvent(firstEv.id) : { selectedIds: [] });
      }
      setRevisionTick((t) => t + 1);
    },
    [activePartId, parts, stopPlayback],
  );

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
    (command: EditCommand, targetPartId?: string) => {
      const pid = targetPartId ?? activePartId;
      const hist = historiesRef.current.get(pid);
      if (!hist) return;
      stopPlayback();
      const prevIds = new Set(hist.project.arrangement.events.map((ev) => ev.id));
      const result = hist.execute(command);

      // Keep tempo synchronized across all parts when user adjusts BPM
      const syncTempo =
        command.type === "set-metadata" && command.tempoQpm !== undefined
          ? command.tempoQpm
          : undefined;

      setParts((prev) =>
        prev.map((part) => {
          if (part.id === pid) {
            return { ...part, project: result.project };
          }
          if (syncTempo !== undefined) {
            const otherHist = historiesRef.current.get(part.id);
            if (otherHist) {
              const synced = otherHist.execute({ type: "set-metadata", tempoQpm: syncTempo });
              return { ...part, project: synced.project };
            }
          }
          return part;
        }),
      );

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
    [activePartId, stopPlayback],
  );

  const handleUndo = useCallback(() => {
    const hist = historiesRef.current.get(activePartId);
    if (!hist?.canUndo) return;
    stopPlayback();
    const next = hist.undo();
    setParts((prev) => prev.map((p) => (p.id === activePartId ? { ...p, project: next } : p)));
    setSelection((prev) => syncSelectionAfterEdit(prev, next.arrangement.events));
    setRevisionTick((t) => t + 1);
  }, [activePartId, stopPlayback]);

  const handleRedo = useCallback(() => {
    const hist = historiesRef.current.get(activePartId);
    if (!hist?.canRedo) return;
    stopPlayback();
    const next = hist.redo();
    setParts((prev) => prev.map((p) => (p.id === activePartId ? { ...p, project: next } : p)));
    setSelection((prev) => syncSelectionAfterEdit(prev, next.arrangement.events));
    setRevisionTick((t) => t + 1);
  }, [activePartId, stopPlayback]);

  const startPlayback = useCallback(
    (mode: "all" | "selection") => {
      if (!arrangement || arrangement.events.length === 0) return;
      player.stopReferencePlayback();
      playModeRef.current = mode;

      if (mode === "selection") {
        const selectedFirst = arrangement.events.find((e) => e.id === selection.selectedIds[0]);
        const fromEvent = selectedFirst ?? arrangement.events[0];
        const startOffsetBeat = fromEvent ? fromEvent.startTick / CANONICAL_PPQ : 0;
        playStartOffsetBeat.current = startOffsetBeat;

        const melody = editableArrangementToMelody(
          arrangement,
          selectedFirst?.id,
          selection.selectedIds.length > 1 ? selection.selectedIds : undefined,
        );
        player.setVoiceFamily(activeInstrument.family);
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
        return;
      }

      // Multi-instrument synchronized playback across all soloed (or unmuted) parts
      const hasSolo = parts.some((p) => p.solo);
      const unmutedParts = parts.filter(
        (p) => (hasSolo ? Boolean(p.solo) : !p.muted) && p.project.arrangement.events.length > 0,
      );
      const playableParts = unmutedParts.length > 0 ? unmutedParts : activePart ? [activePart] : [];
      if (playableParts.length === 0) return;

      playStartOffsetBeat.current = 0;
      playbackPendingRef.current = true;
      setIsPlaying(true);
      setPlayheadBeat(0);

      const multiPayload = playableParts.map((p) => ({
        id: p.id,
        melody: editableArrangementToMelody(p.project.arrangement),
        voiceFamily: getPortableInstrumentProfile(p.instrumentId).family,
      }));

      void player.startMultiPartPlayback(multiPayload, 0).then((session) => {
        playbackPendingRef.current = false;
        if (!session) {
          setIsPlaying(false);
          setPlayheadBeat(undefined);
        }
      });
    },
    [activeInstrument.family, activePart, arrangement, parts, selection.selectedIds],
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

  const handleLoadMelody = useCallback(
    (melody: Melody) => {
      const { project: nextProj } = melodyToStudioProject(melody);
      loadEditableProject(nextProj);
      setStatusMessage(`Loaded ${melody.title}`);
    },
    [loadEditableProject],
  );

  const handleMidiStepInsert = useCallback(
    (midi: number) => {
      if (!activePart) return;
      const targetEventId = selection.selectedIds[0];
      executeCommand(
        {
          type: "insert-event",
          placement: "after",
          targetEventId,
          kind: "note",
          midi,
          writtenPitch: writtenPitchFromMidiAndPolicy(midi, "sharps"),
          durationTick: CANONICAL_PPQ,
        },
        activePart.id,
      );
    },
    [activePart, executeCommand, selection.selectedIds],
  );

  const handleInputFromInstrument = useCallback(
    (
      instId: PortableInstrumentId,
      midi: number,
      writtenPitch: WrittenPitch,
      voiceFamily: PlaybackVoiceFamily,
    ) => {
      auditionNote(midi, voiceFamily);
      if (studioMode !== "compose") {
        touchSeqRef.current += 1;
        setExternalTouchNote({ midi, seq: touchSeqRef.current });
        return;
      }
      const tiedPart = parts.find((p) => p.instrumentId === instId) ?? activePart;
      if (!tiedPart) return;
      if (tiedPart.id !== activePartId) {
        setActivePartId(tiedPart.id);
        setPlaybackInstrumentId(tiedPart.instrumentId);
      }
      const events = tiedPart.project.arrangement.events;
      const targetEventId =
        tiedPart.id === activePartId ? selection.selectedIds[0] : events[events.length - 1]?.id;
      executeCommand(
        {
          type: "insert-event",
          placement: "after",
          targetEventId,
          kind: "note",
          midi,
          writtenPitch,
          durationTick: CANONICAL_PPQ,
        },
        tiedPart.id,
      );
    },
    [
      activePart,
      activePartId,
      auditionNote,
      executeCommand,
      parts,
      selection.selectedIds,
      studioMode,
    ],
  );

  const [clipboardEvents, setClipboardEvents] = useState<ClipboardEventData[]>([]);

  const serializeEventsToClipboard = useCallback(
    (eventsToCopy: readonly EditableEvent[]): ClipboardEventData[] =>
      eventsToCopy.map((ev) => ({
        kind: ev.kind,
        durationTick: ev.durationTick,
        midi: ev.midi,
        writtenPitch: ev.writtenPitch ? { ...ev.writtenPitch } : undefined,
        tieIn: ev.tieIn,
        tieOut: ev.tieOut,
        velocity: ev.velocity,
        midiStartOffsetTick: ev.midiStartOffsetTick,
        midiGateRatio: ev.midiGateRatio,
      })),
    [],
  );

  const handleCopySelection = useCallback(() => {
    if (!arrangement || selection.selectedIds.length === 0) return;
    const idSet = new Set(selection.selectedIds);
    const ordered = arrangement.events.filter((ev) => idSet.has(ev.id));
    if (ordered.length === 0) return;
    setClipboardEvents(serializeEventsToClipboard(ordered));
  }, [arrangement, selection.selectedIds, serializeEventsToClipboard]);

  const handlePasteSelection = useCallback(() => {
    if (!arrangement || clipboardEvents.length === 0) return;
    const idSet = new Set(selection.selectedIds);
    const orderedSelected = arrangement.events.filter((ev) => idSet.has(ev.id));
    const afterEventId = orderedSelected.at(-1)?.id ?? arrangement.events.at(-1)?.id;
    executeCommand({
      type: "paste-events",
      afterEventId,
      events: clipboardEvents,
    });
  }, [arrangement, clipboardEvents, executeCommand, selection.selectedIds]);

  const handleDuplicateSelection = useCallback(() => {
    if (!arrangement || selection.selectedIds.length === 0) return;
    const idSet = new Set(selection.selectedIds);
    const ordered = arrangement.events.filter((ev) => idSet.has(ev.id));
    if (ordered.length === 0) return;
    const clipped = serializeEventsToClipboard(ordered);
    setClipboardEvents(clipped);
    executeCommand({
      type: "paste-events",
      afterEventId: ordered.at(-1)?.id,
      events: clipped,
    });
  }, [arrangement, executeCommand, selection.selectedIds, serializeEventsToClipboard]);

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
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        const allIds = arrangement.events.map((ev) => ev.id);
        if (allIds.length > 0) {
          setSelection({ anchorId: allIds[0], selectedIds: allIds });
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c") {
        if (selection.selectedIds.length > 0) {
          e.preventDefault();
          handleCopySelection();
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v") {
        if (clipboardEvents.length > 0) {
          e.preventDefault();
          handlePasteSelection();
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") {
        if (selection.selectedIds.length > 0) {
          e.preventDefault();
          handleDuplicateSelection();
        }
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
          const parsedResult = parseStudioProjectJson(text);
          stopPlayback();
          if (parsedResult.version === 2) {
            const loaded = parsedResult.file;
            const firstProj = loaded.parts[0]!.project;
            setProject(firstProj.sourceProject);
            setSelectedCandidateId(firstProj.sourceCandidateId);
            const nextMap = new Map<string, EditorCommandHistory>();
            const nextInsts: PortableInstrumentId[] = [];
            const nextParts: StudioPart[] = loaded.parts.map((entry) => {
              nextMap.set(entry.id, new EditorCommandHistory(entry.project));
              if (!nextInsts.includes(entry.instrumentId)) {
                nextInsts.push(entry.instrumentId);
              }
              return {
                id: entry.id,
                label: entry.label,
                color: entry.color,
                instrumentId: entry.instrumentId,
                muted: entry.muted,
                project: entry.project,
              };
            });
            historiesRef.current = nextMap;
            nextPartSeqRef.current = nextParts.length + 1;
            setParts(nextParts);
            setActivePartId(loaded.activePartId);
            const activeLoaded =
              nextParts.find((p) => p.id === loaded.activePartId) ?? nextParts[0]!;
            setActiveInstrumentIds(nextInsts.length > 0 ? nextInsts : ["harmonica-c12"]);
            setPlaybackInstrumentId(activeLoaded.instrumentId);
            const firstEv = activeLoaded.project.arrangement.events[0];
            setSelection(firstEv ? selectSingleEvent(firstEv.id) : { selectedIds: [] });
            setRevisionTick((t) => t + 1);
            setStatusMessage(
              `Loaded ${activeLoaded.project.arrangement.title} (${nextParts.length} parts)`,
            );
            return;
          }
          const parsed = parsedResult.project;
          setProject(parsed.sourceProject);
          setSelectedCandidateId(parsed.sourceCandidateId);
          const partId = "part-1";
          const nextMap = new Map<string, EditorCommandHistory>();
          nextMap.set(partId, new EditorCommandHistory(parsed));
          historiesRef.current = nextMap;
          nextPartSeqRef.current = 2;
          setParts([
            {
              id: partId,
              label: "Part 1",
              color: PART_COLORS[0],
              instrumentId: playbackInstrumentIdRef.current,
              muted: false,
              project: parsed,
            },
          ]);
          setActivePartId(partId);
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
                <div className="studio-popover-divider">
                  Song Library ({Object.keys(SONGS).length})
                </div>
                <div className="studio-song-library-list" data-testid="studio-song-library-list">
                  {Object.entries(SONGS).map(([key, song]) => (
                    <button
                      key={key}
                      type="button"
                      data-testid={`studio-song-${key}`}
                      onClick={() => {
                        setOpenMenu(null);
                        handleLoadMelody(parseAbc(song.abc, key));
                      }}
                    >
                      ♫ {song.title}
                    </button>
                  ))}
                </div>
                <p className="studio-popover-hint">
                  Tip: You can also drop any .mid, .musicxml, .mxl, or .wav file anywhere on the
                  canvas.
                </p>
              </div>
            )}
          </div>

          {project && project.candidates.length > 1 && (
            <>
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
              <button
                type="button"
                data-testid="studio-load-all-parts-btn"
                title="Load all tracks from this file as stacked ensemble Parts"
                onClick={() => loadAllCandidatesAsParts(project)}
              >
                + All Tracks
              </button>
            </>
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
            disabled={!activeHistory?.canUndo}
            onClick={handleUndo}
          >
            ↶
          </button>
          <button
            type="button"
            title="Redo (Ctrl/Cmd+Shift+Z)"
            disabled={!activeHistory?.canRedo}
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
                <div className="studio-popover-divider">
                  {parts.length > 1 ? `Download (${parts.length} Parts)` : "Download"}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      `${arrangement.title}.abc`,
                      serializeMultiPartToAbc(partViews),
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
                      serializeMultiPartToMidi(partViews),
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
                      serializeMultiPartToMusicXml(partViews),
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
                      serializeMultiPartProjectJson(parts, activePart?.id ?? activePartId),
                      "application/json",
                    )
                  }
                >
                  Project File (.json)
                </button>
              </div>
            )}
          </div>

          <div className="studio-menu-wrap">
            <button
              type="button"
              data-testid="studio-aids-btn"
              className={openMenu === "aids" ? "active" : ""}
              aria-expanded={openMenu === "aids"}
              title="Note naming (Letters / Solfège), label toggles, and 3-state theme"
              onClick={() => setOpenMenu((m) => (m === "aids" ? null : "aids"))}
            >
              Aids ▾
            </button>
            {openMenu === "aids" && (
              <div
                className="studio-popover studio-popover-right studio-aids-popover"
                data-testid="studio-aids-popover"
                role="menu"
              >
                <div className="studio-popover-divider">Note Naming</div>
                <div
                  className="studio-aids-choice-row"
                  role="group"
                  aria-label="Note naming system"
                >
                  <button
                    type="button"
                    data-testid="aids-naming-letters"
                    className={namingSystem === "letters" ? "active" : ""}
                    onClick={() => setNamingSystem("letters")}
                  >
                    Letters (C D E)
                  </button>
                  <button
                    type="button"
                    data-testid="aids-naming-solfege"
                    className={namingSystem === "solfege" ? "active" : ""}
                    onClick={() => setNamingSystem("solfege")}
                  >
                    Solfège (Do Re Mi)
                  </button>
                </div>

                <div className="studio-popover-divider">Labels</div>
                <label className="studio-aids-check">
                  <input
                    type="checkbox"
                    data-testid="aids-toggle-holes"
                    checked={showHoleNumbers}
                    onChange={(e) => setShowHoleNumbers(e.target.checked)}
                  />
                  Show Hole / Key Numbers
                </label>
                <label className="studio-aids-check">
                  <input
                    type="checkbox"
                    data-testid="aids-toggle-notes"
                    checked={showNoteNames}
                    onChange={(e) => setShowNoteNames(e.target.checked)}
                  />
                  Show Instrument Note Names
                </label>
                <label className="studio-aids-check">
                  <input
                    type="checkbox"
                    data-testid="aids-toggle-staff"
                    checked={showStaffLabels}
                    onChange={(e) => setShowStaffLabels(e.target.checked)}
                  />
                  Show Staff Labels
                </label>

                <div className="studio-popover-divider">Theme</div>
                <div className="studio-aids-theme-wrap">
                  <ThemeControl />
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="studio-layout-toggle-btn"
            className={layoutMode === "side" ? "active" : ""}
            title={
              layoutMode === "side"
                ? "Switch to stacked layout (instruments below score)"
                : "Switch to side-by-side layout (instruments beside score)"
            }
            onClick={() => setLayoutMode((m) => (m === "stack" ? "side" : "stack"))}
          >
            {layoutMode === "side" ? "⊟ Stack" : "◫ Side"}
          </button>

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

      {/* Compact Multi-Instrument Score Parts & Unified Mode Bar */}
      {parts.length > 0 && (
        <div
          className="studio-parts-bar"
          role="region"
          aria-label="Score parts and instrument bindings"
          data-testid="studio-parts-bar"
        >
          <div
            className="studio-mode-switcher"
            role="tablist"
            aria-label="Studio workspace mode"
            data-testid="studio-mode-bar"
          >
            {(
              [
                ["compose", "Compose"],
                ["practice", "Practice"],
                ["find", "Find"],
                ["ear", "Ear"],
                ["rhythm", "Rhythm"],
                ["scales", "Scales"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                data-testid={`studio-mode-tab-${id}`}
                aria-selected={studioMode === id}
                className={studioMode === id ? "active" : ""}
                onClick={() => {
                  stopPlayback();
                  setStudioMode(id);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="studio-parts-divider" aria-hidden="true" />
          <span className="studio-parts-bar-label">Parts</span>
          <div className="studio-parts-list">
            {parts.map((part) => {
              const isSelected = part.id === (activePart?.id ?? activePartId);
              const isEffectivelyMuted = anySolo ? !part.solo : part.muted;
              const isEditingThis = editingPartId === part.id;
              return (
                <div
                  key={part.id}
                  className={`studio-part-chip ${isSelected ? "active" : ""} ${
                    isEffectivelyMuted ? "muted" : ""
                  }`}
                  data-testid={`studio-part-chip-${part.id}`}
                >
                  {isEditingThis ? (
                    <input
                      type="text"
                      className="studio-part-rename-input"
                      data-testid={`studio-part-rename-input-${part.id}`}
                      aria-label={`Rename ${part.label}`}
                      value={editingLabel}
                      autoFocus
                      maxLength={24}
                      onChange={(e) => setEditingLabel(e.target.value)}
                      onBlur={() => {
                        handleRenamePart(part.id, editingLabel);
                        setEditingPartId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          handleRenamePart(part.id, editingLabel);
                          setEditingPartId(null);
                        } else if (e.key === "Escape") {
                          setEditingPartId(null);
                        }
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="studio-part-select-btn"
                      data-testid={`studio-part-tab-${part.id}`}
                      aria-pressed={isSelected}
                      title="Click to select part · Double-click to rename"
                      onClick={() => handleSelectPart(part.id)}
                      onDoubleClick={() => {
                        setEditingPartId(part.id);
                        setEditingLabel(part.label);
                      }}
                    >
                      <span
                        className="studio-part-dot"
                        style={{ backgroundColor: part.color }}
                        aria-hidden="true"
                      />
                      <span className="studio-part-name">{part.label}</span>
                    </button>
                  )}
                  <select
                    aria-label={`${part.label} instrument`}
                    data-testid={`studio-part-instrument-${part.id}`}
                    className="studio-part-inst-select"
                    value={part.instrumentId}
                    onChange={(e) => handleBindInstrumentToPart(part.id, e.target.value)}
                  >
                    {PORTABLE_INSTRUMENTS.map((inst) => (
                      <option key={inst.id} value={inst.id}>
                        {inst.shortName}
                      </option>
                    ))}
                  </select>
                  {parts.length > 1 && (
                    <button
                      type="button"
                      className={`studio-part-icon-btn studio-part-solo-btn ${part.solo ? "active" : ""}`}
                      data-testid={`studio-part-solo-${part.id}`}
                      aria-label={part.solo ? `Unsolo ${part.label}` : `Solo ${part.label}`}
                      title={part.solo ? `Unsolo ${part.label}` : `Solo ${part.label}`}
                      aria-pressed={Boolean(part.solo)}
                      onClick={() => handleTogglePartSolo(part.id)}
                    >
                      S
                    </button>
                  )}
                  <button
                    type="button"
                    className={`studio-part-icon-btn ${part.muted ? "muted" : ""}`}
                    data-testid={`studio-part-mute-${part.id}`}
                    aria-label={part.muted ? `Unmute ${part.label}` : `Mute ${part.label}`}
                    title={part.muted ? `Unmute ${part.label}` : `Mute ${part.label}`}
                    aria-pressed={part.muted}
                    onClick={() => handleTogglePartMute(part.id)}
                  >
                    {part.muted ? "🔇" : "🔊"}
                  </button>
                  {parts.length > 1 && (
                    <button
                      type="button"
                      className="studio-part-icon-btn studio-part-remove-btn"
                      data-testid={`studio-part-remove-${part.id}`}
                      aria-label={`Remove ${part.label}`}
                      title={`Remove ${part.label}`}
                      onClick={() => handleRemovePart(part.id)}
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              className="studio-add-part-btn"
              data-testid="studio-add-part-btn"
              onClick={() => void handleAddPart()}
            >
              + Add Part
            </button>
          </div>
        </div>
      )}

      {/* Unified Practice, Find, Ear, Rhythm, Scales & Live Mic/Tuner/WebMIDI Dock */}
      {arrangement && (
        <StudioPracticeDock
          mode={studioMode}
          arrangement={arrangement}
          instrumentId={playbackInstrumentId}
          voiceFamily={getPortableInstrumentProfile(playbackInstrumentId).family}
          namingSystem={namingSystem}
          isAudioPlaying={isPlaying}
          externalTouchNote={externalTouchNote}
          onAuditionNote={auditionNote}
          onLoadMelody={handleLoadMelody}
          onSelectEventId={(evId) => setSelection(selectSingleEvent(evId))}
          onSetPracticePlayheadBeat={setPlayheadBeat}
          onMidiStepInsert={handleMidiStepInsert}
        />
      )}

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
            parts={partViews}
            activePartId={activePart?.id ?? activePartId}
            activeInstrumentIds={activeInstrumentIds}
            playbackInstrumentId={playbackInstrumentId}
            viewMode={viewMode}
            layoutMode={layoutMode}
            selectedEventIds={selection.selectedIds}
            outOfRangeEventIds={outOfRangeEventIds}
            playheadBeat={playheadBeat}
            isPlaying={isPlaying}
            dark={isDark}
            onToggleInstrument={handleToggleInstrument}
            onSelectPlaybackInstrument={handleSelectPlaybackInstrument}
            onSelectPart={handleSelectPart}
            onSelectEvent={(evId, shiftKey) => {
              setOpenMenu(null);
              setSelection((prev) =>
                shiftKey
                  ? selectContiguousRange(arrangement.events, prev, evId)
                  : selectSingleEvent(evId),
              );
            }}
            onSelectEvents={(eventIds) => {
              setOpenMenu(null);
              if (eventIds.length > 0) {
                setSelection({ anchorId: eventIds[0]!, selectedIds: eventIds });
              }
            }}
            onCopySelection={handleCopySelection}
            onPasteSelection={handlePasteSelection}
            onDuplicateSelection={handleDuplicateSelection}
            canPaste={clipboardEvents.length > 0}
            onExecuteCommand={executeCommand}
            onAuditionNote={auditionNote}
            onInputFromInstrument={handleInputFromInstrument}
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

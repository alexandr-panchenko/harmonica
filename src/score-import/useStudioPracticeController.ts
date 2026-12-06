import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MicrophoneInput, type MicrophoneObservation } from "../audio/MicrophoneInput";
import { OutputContaminationGuard } from "../audio/OutputContaminationGuard";
import type { PlaybackVoiceFamily } from "../audio/PlaybackEngine";
import { NoteSegmenter, type MicrophoneSensitivity, type TrackerFrame } from "../audio/tracking";
import { useWebMidi } from "../audio/useWebMidi";
import { saveLastPracticeTake, summarizePracticeTake } from "../collab/practiceDiagnostics";
import {
  StreamingEarSession,
  generateScaleMotif,
  type EarMotifScaleId,
} from "../exercises/ear/streamingEarSession";
import {
  createRandomSequence,
  type AccidentalMode,
  type FindRange,
} from "../exercises/findGenerator";
import {
  RHYTHM_PRESETS,
  generateRhythm,
  type RhythmDifficulty,
  type RhythmMeter,
  type RhythmSettings,
} from "../exercises/rhythm/rhythmGenerator";
import { HARMONICA_PROFILES } from "../harmonica/profile";
import {
  CALL_AND_RESPONSE_PROMPTS,
  IMPROVISATION_CONSTRAINT_CARDS,
  SCALE_FORMULAS,
  buildCallPromptMidis,
  buildScaleMidisInRange,
  getScaleFormula,
  type ScaleFormulaId,
} from "../improvisation/scaleCatalog";
import {
  getPortableInstrumentProfile,
  type PortableInstrumentId,
} from "../instruments/instrumentProfiles";
import type { Melody, MelodyEvent } from "../music/melody";
import { teachingNoteName, type NamingSystem } from "../music/naming";
import { centsFromMidi } from "../music/pitch";
import { writtenPitchFromMidi } from "../notation/layout";
import { PracticeTransport } from "../practice/PracticeTransport";
import { RealtimePerformanceEngine } from "../practice/RealtimePerformanceEngine";
import { StepPracticeEngine } from "../practice/StepPracticeEngine";
import type { MistakePolicy, PracticeMode, PracticeSignal } from "../practice/practiceTypes";
import type { EditableArrangement } from "../score-editor/editorTypes";
import { editableArrangementToMelody } from "../score-editor/serialization";
export type StudioMode = "compose" | "practice" | "find" | "ear" | "rhythm" | "scales";
export type StudioInputSource = "touch" | "mic" | "midi";

export interface StudioPracticeVisualState {
  readonly completedEventIds: ReadonlySet<string>;
  readonly wrongEventId?: string;
  readonly highlightMidis: ReadonlySet<number>;
  readonly targetMidi?: number;
  readonly earHidden: boolean;
  readonly earNoteCount: number;
  readonly earMatchedCount: number;
}

type EarMode = "relative" | "absolute";

const ROOT_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"] as const;
const NATURAL_PCS = new Set([0, 2, 4, 5, 7, 9, 11]);
const MISTAKE_POLICY_KEY = "harmonica-song-mistake-policy";
const EAR_SCALES: readonly EarMotifScaleId[] = ["major-pentatonic", "blues", "major"];
const FIND_RANGES: readonly FindRange[] = ["beginner", "medium", "full"];
const FIND_ACCIDENTALS: readonly AccidentalMode[] = ["naturals", "accidentals", "chromatic"];
const MISTAKE_POLICIES: readonly MistakePolicy[] = ["pause", "restart-note", "restart-measure"];
const RHYTHM_DIFFS: readonly RhythmDifficulty[] = ["easy", "medium", "hard"];
const RHYTHM_METERS: readonly RhythmMeter[] = ["4/4", "3/4", "6/8"];
const MIC_SENSITIVITIES: readonly MicrophoneSensitivity[] = ["low", "normal", "high"];

function buildInstrumentPitchPool(
  instrumentId: PortableInstrumentId,
  range: FindRange,
  accidentals: AccidentalMode,
): number[] {
  const profile = getPortableInstrumentProfile(instrumentId);
  const available = [...new Set(profile.allPlacements().map((p) => p.pitchMidi))].sort(
    (a, b) => a - b,
  );
  if (available.length === 0) return [60, 62, 64, 65, 67, 69, 71, 72];
  const [low, high] =
    range === "beginner"
      ? [60, 72]
      : range === "medium"
        ? [60, Math.min(84, available.at(-1)!)]
        : [available[0]!, available.at(-1)!];
  const ranged = available.filter((m) => m >= low && m <= high);
  const base = ranged.length > 0 ? ranged : available;
  if (accidentals === "chromatic") return base;
  if (accidentals === "naturals") {
    const nats = base.filter((m) => NATURAL_PCS.has(m % 12));
    return nats.length > 0 ? nats : base;
  }
  const nats = base.filter((m) => NATURAL_PCS.has(m % 12));
  const chroms = base.filter((m) => !NATURAL_PCS.has(m % 12));
  return [...nats, ...chroms.filter((_, i) => i % 2 === 0)].sort((a, b) => a - b);
}

export interface StudioPracticeControllerState {
  readonly inputSource: StudioInputSource;
  readonly micEnabled: boolean;
  readonly micError: string;
  readonly micSensitivity: MicrophoneSensitivity;
  readonly tunerNoteLabel: string;
  readonly tunerCents: number;
  readonly tunerRms: number;
  readonly tunerActive: boolean;
  readonly tunerStatusText: string;
  readonly midiDeviceCount: number;
  readonly midiStatus: string;
  readonly midiStepRecord: boolean;
  // Practice
  readonly practiceStyle: PracticeMode;
  readonly mistakePolicy: MistakePolicy;
  readonly practiceRunning: boolean;
  readonly practiceStatus: string;
  readonly practiceStepIdx: number;
  readonly practiceTotalEvents: number;
  readonly practiceHoldPct: number;
  readonly takeSummary: string;
  // Find
  readonly findRange: FindRange;
  readonly findAccidentals: AccidentalMode;
  readonly findTargetMidi: number;
  readonly findTargetLabel: string;
  readonly findHits: number;
  readonly findAttempts: number;
  readonly findFeedback: string;
  // Ear
  readonly earStreaming: boolean;
  readonly earMode: EarMode;
  readonly earScale: EarMotifScaleId;
  readonly earRevealed: boolean;
  readonly earTargetCount: number;
  readonly earMatchedCount: number;
  readonly earStreak: number;
  readonly earCompleted: number;
  readonly earRevealedText: string;
  readonly earFeedback: string;
  // Rhythm
  readonly rhythmDifficulty: RhythmDifficulty;
  readonly rhythmMeter: RhythmMeter;
  readonly rhythmPitchPolicy: "fixed" | "any";
  // Scales
  readonly scaleRootName: string;
  readonly scaleFormulaLabel: string;
  readonly scaleNotesText: string;
  readonly constraintTitle: string;
  readonly promptTitle: string;
  // Visual state for CanvasStudioBoard
  readonly visualState: StudioPracticeVisualState;
}

export interface StudioPracticeControllerActions {
  readonly setInputSource: (src: StudioInputSource) => void;
  readonly toggleMic: () => void;
  readonly cycleMicSensitivity: () => void;
  readonly toggleMidiStepRecord: () => void;
  readonly setPracticeStyle: (style: PracticeMode) => void;
  readonly cycleMistakePolicy: () => void;
  readonly togglePracticeRunning: () => void;
  readonly listenFindTarget: () => void;
  readonly cycleFindRange: () => void;
  readonly cycleFindAccidentals: () => void;
  readonly listenEar: () => void;
  readonly nextEarMotif: () => void;
  readonly revealEar: () => void;
  readonly toggleEarMode: () => void;
  readonly cycleEarScale: () => void;
  readonly toggleEarStreaming: () => void;
  readonly cycleRhythmDifficulty: () => void;
  readonly cycleRhythmMeter: () => void;
  readonly toggleRhythmPitchPolicy: () => void;
  readonly generateNewRhythm: () => void;
  readonly cycleRhythmPreset: () => void;
  readonly cycleScaleRoot: () => void;
  readonly cycleScaleFormula: () => void;
  readonly playActiveScale: () => void;
  readonly loadScaleToScore: () => void;
  readonly nextConstraint: () => void;
  readonly playCallPrompt: () => void;
}

export interface StudioPracticeController {
  readonly state: StudioPracticeControllerState;
  readonly actions: StudioPracticeControllerActions;
}

export function useStudioPracticeController(params: {
  readonly mode: StudioMode;
  readonly arrangement: EditableArrangement | null;
  readonly instrumentId: PortableInstrumentId;
  readonly voiceFamily: PlaybackVoiceFamily;
  readonly namingSystem: NamingSystem;
  readonly isAudioPlaying: boolean;
  readonly externalTouchNote: { readonly midi: number; readonly seq: number } | null;
  readonly onAuditionNote: (midi: number, voiceFamily?: PlaybackVoiceFamily) => void;
  readonly onLoadMelody: (melody: Melody) => void;
  readonly onSelectEventId: (eventId: string) => void;
  readonly onSetPracticePlayheadBeat: (beat: number | undefined) => void;
  readonly onMidiStepInsert: (midi: number) => void;
}): StudioPracticeController {
  const {
    mode,
    arrangement,
    instrumentId,
    voiceFamily,
    namingSystem,
    isAudioPlaying,
    externalTouchNote,
    onAuditionNote,
    onLoadMelody,
    onSelectEventId,
    onSetPracticePlayheadBeat,
    onMidiStepInsert,
  } = params;

  const [inputSource, setInputSourceState] = useState<StudioInputSource>("touch");
  const [micEnabled, setMicEnabled] = useState(false);
  const [micError, setMicError] = useState("");
  const [micSensitivity, setMicSensitivity] = useState<MicrophoneSensitivity>("normal");
  const [liveFrame, setLiveFrame] = useState<TrackerFrame | null>(null);
  const [micObservation, setMicObservation] = useState<MicrophoneObservation | undefined>();
  const [midiStepRecord, setMidiStepRecord] = useState(true);

  const micRef = useRef<MicrophoneInput | null>(null);
  const segmenterRef = useRef<NoteSegmenter>(new NoteSegmenter(320));
  const outputGuardRef = useRef<OutputContaminationGuard>(new OutputContaminationGuard());
  const signalRef = useRef<PracticeSignal>({ sounding: false, articulation: 0 });
  const articulationRef = useRef(0);

  // Practice
  const [practiceStyle, setPracticeStyleState] = useState<PracticeMode>("step");
  const [mistakePolicy, setMistakePolicy] = useState<MistakePolicy>(() => {
    const saved = localStorage.getItem(MISTAKE_POLICY_KEY);
    return saved === "restart-note" || saved === "restart-measure" ? saved : "pause";
  });
  const [practiceRunning, setPracticeRunning] = useState(false);
  const [practiceStatus, setPracticeStatus] = useState("Ready — press Start or play");
  const [practiceStepIdx, setPracticeStepIdx] = useState(0);
  const [practiceHoldPct, setPracticeHoldPct] = useState(0);
  const [practiceCompletedIds, setPracticeCompletedIds] = useState<string[]>([]);
  const [practiceWrongId, setPracticeWrongId] = useState<string | undefined>(undefined);
  const [takeSummary, setTakeSummary] = useState("");

  const stepEngineRef = useRef<StepPracticeEngine | null>(null);
  const realtimeEngineRef = useRef<RealtimePerformanceEngine | null>(null);
  const transportRef = useRef<PracticeTransport | null>(null);
  const takeStartedAtRef = useRef(0);

  // Find
  const [findRange, setFindRange] = useState<FindRange>("beginner");
  const [findAccidentals, setFindAccidentals] = useState<AccidentalMode>("naturals");
  const findPool = useMemo(
    () => buildInstrumentPitchPool(instrumentId, findRange, findAccidentals),
    [instrumentId, findRange, findAccidentals],
  );
  const [findSeq, setFindSeq] = useState<number[]>(() => createRandomSequence(findPool, 48));
  const [findIdx, setFindIdx] = useState(0);
  const [findHits, setFindHits] = useState(0);
  const [findAttempts, setFindAttempts] = useState(0);
  const [findFeedback, setFindFeedback] = useState("Play the highlighted note");

  useEffect(() => {
    setFindSeq(createRandomSequence(findPool, 48));
    setFindIdx(0);
  }, [findPool]);

  const currentFindMidi = findSeq[findIdx] ?? findPool[0] ?? 60;

  // Ear
  const [earStreaming, setEarStreaming] = useState(true);
  const [earMode, setEarMode] = useState<EarMode>("relative");
  const [earScale, setEarScale] = useState<EarMotifScaleId>("major-pentatonic");
  const [earRevealed, setEarRevealed] = useState(false);
  const [earTargets, setEarTargets] = useState<number[]>([60, 62, 64]);
  const [earFeedback, setEarFeedback] = useState("Click Listen, then echo back");
  const [earStreak, setEarStreak] = useState(0);
  const [earCompleted, setEarCompleted] = useState(0);
  const [earFound, setEarFound] = useState<number[]>([]);
  const earSessionRef = useRef<StreamingEarSession>(
    new StreamingEarSession([60, 62, 64], "relative"),
  );

  // Rhythm
  const [rhythmDifficulty, setRhythmDifficulty] = useState<RhythmDifficulty>("easy");
  const [rhythmMeter, setRhythmMeter] = useState<RhythmMeter>("4/4");
  const [rhythmPitchPolicy, setRhythmPitchPolicy] = useState<"fixed" | "any">("fixed");
  const [rhythmPresetIdx, setRhythmPresetIdx] = useState(0);

  // Scales
  const [scaleRoot, setScaleRoot] = useState(0);
  const [scaleFormulaId, setScaleFormulaId] = useState<ScaleFormulaId>("major-pentatonic");
  const [constraintIdx, setConstraintIdx] = useState(0);
  const [promptIdx, setPromptIdx] = useState(0);

  const activeScaleFormula = useMemo(() => getScaleFormula(scaleFormulaId), [scaleFormulaId]);
  const activeScaleMidis = useMemo(() => {
    const profile = getPortableInstrumentProfile(instrumentId);
    return buildScaleMidisInRange(
      scaleRoot,
      activeScaleFormula,
      profile.minMidi,
      Math.min(profile.maxMidi, profile.minMidi + 14),
    );
  }, [instrumentId, scaleRoot, activeScaleFormula]);

  const melody = useMemo(
    () => (arrangement ? editableArrangementToMelody(arrangement) : null),
    [arrangement],
  );
  const melodyEvents = melody?.events ?? [];
  const tempoQpm = arrangement?.tempoQpm ?? 100;

  useEffect(() => {
    localStorage.setItem(MISTAKE_POLICY_KEY, mistakePolicy);
    if (stepEngineRef.current) stepEngineRef.current.policy = mistakePolicy;
  }, [mistakePolicy]);

  useEffect(() => {
    if (isAudioPlaying) outputGuardRef.current.blockFor(120_000, performance.now());
    else outputGuardRef.current.releaseAfterTail(performance.now());
  }, [isAudioPlaying]);

  const playMidiSequence = useCallback(
    (midis: readonly number[], stepMs = 360) => {
      outputGuardRef.current.blockFor(midis.length * stepMs + 240, performance.now());
      midis.forEach((m, idx) => {
        window.setTimeout(() => onAuditionNote(m, voiceFamily), idx * stepMs);
      });
    },
    [onAuditionNote, voiceFamily],
  );

  const nextEarMotif = useCallback(
    (autoPlay = true) => {
      const st = earSessionRef.current.getState();
      const motifMelody = generateScaleMotif(HARMONICA_PROFILES[1], {
        scaleId: earScale,
        rootPitchClass: 0,
        length: st.phraseLength,
        maxInterval: st.maxInterval,
        tempoQpm: 100,
      });
      const motif = motifMelody.events
        .filter((e) => e.kind === "note" && e.midi !== undefined)
        .map((e) => e.midi!);
      const targets = motif.length > 0 ? motif : [60, 62, 64];
      earSessionRef.current.setPhraseTargets(targets);
      setEarTargets(targets);
      setEarFound([]);
      setEarRevealed(false);
      setEarFeedback(earSessionRef.current.nextIntervalHint());
      if (autoPlay) playMidiSequence(targets, 380);
    },
    [earScale, playMidiSequence],
  );

  const evaluatePlayedMidi = useCallback(
    (midi: number, durationMs = 260) => {
      if (mode === "compose") return;
      if (mode === "find") {
        setFindAttempts((n) => n + 1);
        if (midi === currentFindMidi) {
          setFindHits((n) => n + 1);
          setFindFeedback(`Hit! ${teachingNoteName(midi, namingSystem)} ✓`);
          setFindIdx((prev) => {
            const next = prev + 1;
            if (next >= findSeq.length - 4) {
              setFindSeq((seq) => [...seq, ...createRandomSequence(findPool, 24)]);
            }
            return next;
          });
        } else {
          setFindFeedback(
            `Played ${teachingNoteName(midi, namingSystem)} — ${midi < currentFindMidi ? "higher ↑" : "lower ↓"}`,
          );
        }
        return;
      }

      if (mode === "ear") {
        const res = earSessionRef.current.answer(midi);
        const st = earSessionRef.current.getState();
        setEarStreak(st.streak);
        setEarCompleted(st.completedCount);
        setEarFound([...st.found]);
        setEarMode(st.mode);
        if (res.phraseCompleted) {
          setEarFeedback(
            st.graduatedJustNow
              ? `Matched! Graduated to Absolute Ear (streak ${st.streak})`
              : `Matched! Streak ${st.streak} — next motif…`,
          );
          if (earStreaming) window.setTimeout(() => nextEarMotif(true), 650);
        } else if (res.accepted) {
          setEarFeedback(
            `Good (${st.found.length}/${earTargets.length}) · ${earSessionRef.current.nextIntervalHint()}`,
          );
        } else {
          setEarFeedback(
            `Played ${teachingNoteName(midi, namingSystem)} — ${midi < res.expected ? "higher ↑" : "lower ↓"}`,
          );
        }
        return;
      }

      if ((mode === "practice" || mode === "rhythm") && practiceRunning) {
        const now = performance.now();
        articulationRef.current += 1;
        if (practiceStyle === "realtime" && realtimeEngineRef.current) {
          const startedAt = now - takeStartedAtRef.current;
          realtimeEngineRef.current.record({
            id: `seg-${articulationRef.current}`,
            source: inputSource === "mic" ? "microphone" : "virtual-harmonica",
            startedAt,
            stableStartedAt: startedAt,
            endedAt: startedAt + durationMs,
            durationMs,
            medianFrequencyHz: 440 * 2 ** ((midi - 69) / 12),
            medianMidiFloat: midi,
            classifiedMidi: midi,
            medianCentsFromEt: 0,
            centsVariability: 0,
            medianClarity: 1,
            medianRms: 0.2,
            pitchTrace: [],
          });
        } else if (stepEngineRef.current) {
          const activeEv = melodyEvents[stepEngineRef.current.state.activeEventIndex];
          const effectiveMidi =
            mode === "rhythm" && rhythmPitchPolicy === "any" && activeEv?.midi !== undefined
              ? activeEv.midi
              : midi;
          signalRef.current = {
            sounding: true,
            midi: effectiveMidi,
            articulation: articulationRef.current,
          };
          const beatMs = (60_000 / Math.max(40, tempoQpm)) * (activeEv?.durationBeats ?? 1);
          stepEngineRef.current.update(signalRef.current, now, tempoQpm);
          const nextState = stepEngineRef.current.update(
            signalRef.current,
            now + beatMs + 20,
            tempoQpm,
          );
          signalRef.current = { sounding: false, articulation: articulationRef.current };
          setPracticeStepIdx(nextState.activeEventIndex);
          setPracticeHoldPct(0);
          setPracticeCompletedIds([...nextState.completedEventIds]);
          setPracticeWrongId(nextState.feedback === "wrong" ? activeEv?.id : undefined);
          const nextEv = melodyEvents[nextState.activeEventIndex];
          if (nextEv) onSelectEventId(nextEv.id);
          if (nextState.feedback === "complete") {
            setPracticeRunning(false);
            setPracticeStatus("Song complete! ✓");
          } else if (nextState.feedback === "wrong") {
            setPracticeStatus(
              `Played ${teachingNoteName(midi, namingSystem)} — expected ${
                activeEv?.midi !== undefined
                  ? teachingNoteName(activeEv.midi, namingSystem)
                  : "rest"
              }`,
            );
          } else {
            setPracticeStatus(
              `Next: ${
                nextEv?.midi !== undefined ? teachingNoteName(nextEv.midi, namingSystem) : "Rest"
              } (${nextState.activeEventIndex + 1}/${melodyEvents.length})`,
            );
          }
        }
      }
    },
    [
      currentFindMidi,
      earStreaming,
      earTargets.length,
      findPool,
      findSeq.length,
      inputSource,
      melodyEvents,
      mode,
      namingSystem,
      nextEarMotif,
      onSelectEventId,
      practiceRunning,
      practiceStyle,
      rhythmPitchPolicy,
      tempoQpm,
    ],
  );

  const lastTouchSeqRef = useRef(0);
  useEffect(() => {
    if (!externalTouchNote || externalTouchNote.seq === lastTouchSeqRef.current) return;
    lastTouchSeqRef.current = externalTouchNote.seq;
    evaluatePlayedMidi(externalTouchNote.midi, 260);
  }, [externalTouchNote, evaluatePlayedMidi]);

  const webMidi = useWebMidi({
    onNoteOn: (note) => {
      onAuditionNote(note.midi, voiceFamily);
      if (mode === "compose") {
        if (inputSource === "midi" && midiStepRecord) onMidiStepInsert(note.midi);
      } else {
        evaluatePlayedMidi(note.midi, 240);
      }
    },
  });

  const stopMic = useCallback(() => {
    micRef.current?.stop();
    micRef.current = null;
    setMicEnabled(false);
    setLiveFrame(null);
    setMicObservation(undefined);
    signalRef.current = { sounding: false, articulation: articulationRef.current };
  }, []);

  const startMic = useCallback(async () => {
    setMicError("");
    try {
      const mic = new MicrophoneInput(micSensitivity);
      micRef.current = mic;
      segmenterRef.current = new NoteSegmenter(320);
      await mic.start((bundle, observation) => {
        setMicObservation(observation);
        if (outputGuardRef.current.isBlocked(performance.now())) {
          setLiveFrame(null);
          return;
        }
        const frame = bundle.accepted ?? bundle.display ?? null;
        setLiveFrame(frame);
        const segment = segmenterRef.current.update(
          bundle.accepted ?? null,
          performance.now(),
          "microphone",
        );
        if (bundle.accepted) {
          signalRef.current = {
            sounding: true,
            midi: bundle.accepted.classifiedMidi,
            articulation: articulationRef.current,
          };
        } else {
          signalRef.current = { sounding: false, articulation: articulationRef.current };
        }
        if (segment) {
          articulationRef.current += 1;
          evaluatePlayedMidi(
            segment.classifiedMidi,
            Math.max(120, segment.endedAt - segment.startedAt),
          );
        }
      });
      setMicEnabled(true);
    } catch (err) {
      setMicError(err instanceof Error ? err.message : "Mic unavailable");
      setMicEnabled(false);
    }
  }, [evaluatePlayedMidi, micSensitivity]);

  useEffect(() => () => stopMic(), [stopMic]);

  const startPracticeSession = useCallback(() => {
    if (!arrangement) return;
    setTakeSummary("");
    stepEngineRef.current = new StepPracticeEngine(melodyEvents, mistakePolicy);
    realtimeEngineRef.current = new RealtimePerformanceEngine(melodyEvents, tempoQpm);
    transportRef.current = new PracticeTransport(melodyEvents, tempoQpm);
    setPracticeStepIdx(0);
    setPracticeHoldPct(0);
    setPracticeCompletedIds([]);
    setPracticeWrongId(undefined);
    setPracticeRunning(true);
    const first = melodyEvents[0];
    if (first) onSelectEventId(first.id);
    if (practiceStyle === "realtime") {
      const countIn = 4;
      takeStartedAtRef.current = performance.now() + (countIn * 60_000) / Math.max(40, tempoQpm);
      transportRef.current.play(countIn);
      setPracticeStatus(`Count-in · ${countIn} beats`);
    } else {
      setPracticeStatus(
        `Wait for me · Play ${
          first?.midi !== undefined ? teachingNoteName(first.midi, namingSystem) : "note 1"
        }`,
      );
    }
  }, [
    arrangement,
    melodyEvents,
    mistakePolicy,
    namingSystem,
    onSelectEventId,
    practiceStyle,
    tempoQpm,
  ]);

  const stopPracticeSession = useCallback(() => {
    setPracticeRunning(false);
    onSetPracticePlayheadBeat(undefined);
    if (arrangement && practiceStyle === "realtime" && realtimeEngineRef.current) {
      const alignments = realtimeEngineRef.current.review();
      const summary = summarizePracticeTake(alignments, {
        songTitle: arrangement.title,
        tempoQpm,
        meter: arrangement.meter,
      });
      saveLastPracticeTake(summary);
      const missedTotal = summary.measures.reduce((acc, m) => acc + m.missedCount, 0);
      setTakeSummary(
        `${Math.round(summary.overallPitchScore)}% pitch · ${Math.round(summary.overallTimingScore)}% timing · ${missedTotal} missed`,
      );
      setPracticeStatus("Take saved");
    } else {
      setPracticeStatus("Paused");
    }
  }, [arrangement, onSetPracticePlayheadBeat, practiceStyle, tempoQpm]);

  useEffect(() => {
    if (!practiceRunning) return;
    let raf = 0;
    const tick = () => {
      const now = performance.now();
      if (practiceStyle === "realtime" && transportRef.current) {
        const st = transportRef.current.tick(now);
        onSetPracticePlayheadBeat(st.positionBeat >= 0 ? st.positionBeat : 0);
        if (st.status === "complete") {
          stopPracticeSession();
          return;
        }
      } else if (practiceStyle === "step" && stepEngineRef.current && micEnabled) {
        const st = stepEngineRef.current.update(signalRef.current, now, tempoQpm);
        const ev = melodyEvents[st.activeEventIndex];
        setPracticeStepIdx(st.activeEventIndex);
        setPracticeCompletedIds([...st.completedEventIds]);
        setPracticeHoldPct(
          ev && ev.durationBeats > 0
            ? Math.min(100, Math.round((st.heldBeats / ev.durationBeats) * 100))
            : 0,
        );
        if (ev) onSelectEventId(ev.id);
        if (st.feedback === "complete") {
          setPracticeRunning(false);
          setPracticeStatus("Song complete! ✓");
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [
    melodyEvents,
    micEnabled,
    onSelectEventId,
    onSetPracticePlayheadBeat,
    practiceRunning,
    practiceStyle,
    stopPracticeSession,
    tempoQpm,
  ]);

  const visualState: StudioPracticeVisualState = useMemo(() => {
    const highlightMidis = new Set<number>();
    let targetMidi: number | undefined;
    if (mode === "find") {
      targetMidi = currentFindMidi;
      highlightMidis.add(currentFindMidi);
    } else if (mode === "scales") {
      for (const m of activeScaleMidis) highlightMidis.add(m);
    }
    return {
      completedEventIds: new Set(
        mode === "practice" || mode === "rhythm" ? practiceCompletedIds : [],
      ),
      wrongEventId: mode === "practice" || mode === "rhythm" ? practiceWrongId : undefined,
      highlightMidis,
      targetMidi,
      earHidden: mode === "ear" && !earRevealed,
      earNoteCount: earTargets.length,
      earMatchedCount: earFound.length,
    };
  }, [
    activeScaleMidis,
    currentFindMidi,
    earFound.length,
    earRevealed,
    earTargets.length,
    mode,
    practiceCompletedIds,
    practiceWrongId,
  ]);

  const activeConstraint =
    IMPROVISATION_CONSTRAINT_CARDS[constraintIdx % IMPROVISATION_CONSTRAINT_CARDS.length];
  const activePrompt = CALL_AND_RESPONSE_PROMPTS[promptIdx % CALL_AND_RESPONSE_PROMPTS.length];

  const state: StudioPracticeControllerState = {
    inputSource,
    micEnabled,
    micError,
    micSensitivity,
    tunerNoteLabel: liveFrame ? teachingNoteName(liveFrame.classifiedMidi, namingSystem) : "—",
    tunerCents: liveFrame ? centsFromMidi(liveFrame.midiFloat) : 0,
    tunerRms: micObservation?.rms ?? liveFrame?.rms ?? 0,
    tunerActive: Boolean(liveFrame),
    tunerStatusText: micError
      ? micError
      : !micEnabled
        ? "Mic off"
        : liveFrame
          ? `${Math.round(centsFromMidi(liveFrame.midiFloat))}¢`
          : (micObservation?.status ?? "Listening…"),
    midiDeviceCount: webMidi.devices.length,
    midiStatus: webMidi.status,
    midiStepRecord,
    practiceStyle,
    mistakePolicy,
    practiceRunning,
    practiceStatus,
    practiceStepIdx,
    practiceTotalEvents: melodyEvents.length,
    practiceHoldPct,
    takeSummary,
    findRange,
    findAccidentals,
    findTargetMidi: currentFindMidi,
    findTargetLabel: teachingNoteName(currentFindMidi, namingSystem),
    findHits,
    findAttempts,
    findFeedback,
    earStreaming,
    earMode,
    earScale,
    earRevealed,
    earTargetCount: earTargets.length,
    earMatchedCount: earFound.length,
    earStreak,
    earCompleted,
    earRevealedText: earTargets.map((m) => teachingNoteName(m, namingSystem)).join(" → "),
    earFeedback,
    rhythmDifficulty,
    rhythmMeter,
    rhythmPitchPolicy,
    scaleRootName: ROOT_NAMES[scaleRoot] ?? "C",
    scaleFormulaLabel: activeScaleFormula.label,
    scaleNotesText: activeScaleMidis.map((m) => teachingNoteName(m, namingSystem)).join(" · "),
    constraintTitle: activeConstraint?.title ?? "",
    promptTitle: activePrompt?.title ?? "",
    visualState,
  };

  const actions: StudioPracticeControllerActions = {
    setInputSource: (src) => {
      if (src !== "mic") stopMic();
      setInputSourceState(src);
    },
    toggleMic: () => {
      if (micEnabled) stopMic();
      else {
        setInputSourceState("mic");
        void startMic();
      }
    },
    cycleMicSensitivity: () =>
      setMicSensitivity(
        (s) => MIC_SENSITIVITIES[(MIC_SENSITIVITIES.indexOf(s) + 1) % MIC_SENSITIVITIES.length]!,
      ),
    toggleMidiStepRecord: () => setMidiStepRecord((v) => !v),
    setPracticeStyle: (style) => {
      setPracticeRunning(false);
      setPracticeStyleState(style);
    },
    cycleMistakePolicy: () =>
      setMistakePolicy(
        (p) => MISTAKE_POLICIES[(MISTAKE_POLICIES.indexOf(p) + 1) % MISTAKE_POLICIES.length]!,
      ),
    togglePracticeRunning: () => {
      if (practiceRunning) stopPracticeSession();
      else startPracticeSession();
    },
    listenFindTarget: () => onAuditionNote(currentFindMidi, voiceFamily),
    cycleFindRange: () =>
      setFindRange((r) => FIND_RANGES[(FIND_RANGES.indexOf(r) + 1) % FIND_RANGES.length]!),
    cycleFindAccidentals: () =>
      setFindAccidentals(
        (a) => FIND_ACCIDENTALS[(FIND_ACCIDENTALS.indexOf(a) + 1) % FIND_ACCIDENTALS.length]!,
      ),
    listenEar: () => playMidiSequence(earTargets, 380),
    nextEarMotif: () => nextEarMotif(true),
    revealEar: () => {
      earSessionRef.current.recordSkipOrReveal();
      setEarRevealed(true);
      setEarStreak(0);
    },
    toggleEarMode: () => {
      const next: EarMode = earMode === "relative" ? "absolute" : "relative";
      earSessionRef.current.setMode(next);
      setEarMode(next);
    },
    cycleEarScale: () =>
      setEarScale((s) => EAR_SCALES[(EAR_SCALES.indexOf(s) + 1) % EAR_SCALES.length]!),
    toggleEarStreaming: () => setEarStreaming((v) => !v),
    cycleRhythmDifficulty: () =>
      setRhythmDifficulty(
        (d) => RHYTHM_DIFFS[(RHYTHM_DIFFS.indexOf(d) + 1) % RHYTHM_DIFFS.length]!,
      ),
    cycleRhythmMeter: () =>
      setRhythmMeter((m) => RHYTHM_METERS[(RHYTHM_METERS.indexOf(m) + 1) % RHYTHM_METERS.length]!),
    toggleRhythmPitchPolicy: () => setRhythmPitchPolicy((p) => (p === "fixed" ? "any" : "fixed")),
    generateNewRhythm: () => {
      const allowedValues =
        rhythmDifficulty === "easy"
          ? [1, 2]
          : rhythmDifficulty === "medium"
            ? [0.5, 1, 2]
            : [0.5, 1, 1.5, 2];
      const settings: RhythmSettings = {
        meter: rhythmMeter,
        measures: 4,
        difficulty: rhythmDifficulty,
        tempoQpm,
        allowedValues,
        allowRests: rhythmDifficulty !== "easy",
        pitchPolicy: rhythmPitchPolicy,
        fixedMidi: 60,
      };
      onLoadMelody(generateRhythm(settings));
    },
    cycleRhythmPreset: () => {
      const presets = Object.values(RHYTHM_PRESETS);
      const preset = presets[rhythmPresetIdx % presets.length];
      setRhythmPresetIdx((i) => i + 1);
      if (preset) onLoadMelody(preset);
    },
    cycleScaleRoot: () => setScaleRoot((r) => (r + 1) % 12),
    cycleScaleFormula: () => {
      const idx = SCALE_FORMULAS.findIndex((f) => f.id === scaleFormulaId);
      setScaleFormulaId(SCALE_FORMULAS[(idx + 1) % SCALE_FORMULAS.length]!.id);
    },
    playActiveScale: () => playMidiSequence(activeScaleMidis, 260),
    loadScaleToScore: () => {
      const events: MelodyEvent[] = activeScaleMidis.map((midi, i) => ({
        id: `scale-${scaleFormulaId}-${i}`,
        kind: "note",
        midi,
        writtenPitch: writtenPitchFromMidi(midi),
        startBeat: i,
        durationBeats: 1,
        measureIndex: Math.floor(i / 4),
      }));
      onLoadMelody({
        id: `scale-${ROOT_NAMES[scaleRoot]}-${scaleFormulaId}`,
        title: `${ROOT_NAMES[scaleRoot]} ${activeScaleFormula.label}`,
        tempoQpm: 100,
        meter: { numerator: 4, denominator: 4 },
        events,
        source: { type: "legacy" },
      });
    },
    nextConstraint: () => setConstraintIdx((i) => i + 1),
    playCallPrompt: () => {
      if (activePrompt) {
        playMidiSequence(buildCallPromptMidis(activePrompt), 320);
        setPromptIdx((i) => i + 1);
      }
    },
  };

  return { state, actions };
}

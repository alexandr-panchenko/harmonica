import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MicrophoneInput,
  type MicrophoneDiagnostics,
  type MicrophoneObservation,
} from "../audio/MicrophoneInput";
import { OutputContaminationGuard } from "../audio/OutputContaminationGuard";
import type { PlaybackVoiceFamily } from "../audio/PlaybackEngine";
import { NoteSegmenter, type MicrophoneSensitivity, type TrackerFrame } from "../audio/tracking";
import { useWebMidi } from "../audio/useWebMidi";
import { saveLastPracticeTake, summarizePracticeTake } from "../collab/practiceDiagnostics";
import { Tuner } from "../components/Tuner";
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
import { writtenPitchFromMidi } from "../notation/layout";
import { PracticeTransport } from "../practice/PracticeTransport";
import { RealtimePerformanceEngine } from "../practice/RealtimePerformanceEngine";
import { StepPracticeEngine } from "../practice/StepPracticeEngine";
import type { MistakePolicy, PracticeMode, PracticeSignal } from "../practice/practiceTypes";
import type { EditableArrangement } from "../score-editor/editorTypes";
import { editableArrangementToMelody } from "../score-editor/serialization";

export type StudioMode = "compose" | "practice" | "find" | "ear" | "rhythm" | "scales";
export type StudioInputSource = "touch" | "mic" | "midi";
type EarMode = "relative" | "absolute";

export interface StudioPracticeVisualState {
  readonly completedEventIds: ReadonlySet<string>;
  readonly wrongEventId?: string;
  readonly highlightMidis: ReadonlySet<number>;
  readonly targetMidi?: number;
  readonly earHidden: boolean;
  readonly earNoteCount: number;
  readonly earMatchedCount: number;
}

export interface StudioPracticeDockProps {
  readonly mode: StudioMode;
  readonly arrangement: EditableArrangement;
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
  readonly onPracticeVisualStateChange?: (state: StudioPracticeVisualState) => void;
}

const ROOT_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"] as const;
const NATURAL_PCS = new Set([0, 2, 4, 5, 7, 9, 11]);
const MISTAKE_POLICY_KEY = "harmonica-song-mistake-policy";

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

export function StudioPracticeDock({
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
  onPracticeVisualStateChange,
}: StudioPracticeDockProps) {
  // Shared live input state (Touch | Microphone | WebMIDI)
  const [inputSource, setInputSource] = useState<StudioInputSource>("touch");
  const [micEnabled, setMicEnabled] = useState(false);
  const [micError, setMicError] = useState("");
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);
  const [micDeviceId, setMicDeviceId] = useState("");
  const [micSensitivity, setMicSensitivity] = useState<MicrophoneSensitivity>("normal");
  const [liveFrame, setLiveFrame] = useState<TrackerFrame | null>(null);
  const [micObservation, setMicObservation] = useState<MicrophoneObservation | undefined>();
  const [_micDiagnostics, setMicDiagnostics] = useState<MicrophoneDiagnostics | undefined>();
  const [midiStepRecord, setMidiStepRecord] = useState(true);

  const micRef = useRef<MicrophoneInput | null>(null);
  const segmenterRef = useRef<NoteSegmenter>(new NoteSegmenter(320));
  const outputGuardRef = useRef<OutputContaminationGuard>(new OutputContaminationGuard());
  const signalRef = useRef<PracticeSignal>({ sounding: false, articulation: 0 });
  const articulationRef = useRef(0);

  // Practice mode state (Wait for me / Step vs In time / Realtime)
  const [practiceStyle, setPracticeStyle] = useState<PracticeMode>("step");
  const [mistakePolicy, setMistakePolicy] = useState<MistakePolicy>(() => {
    const saved = localStorage.getItem(MISTAKE_POLICY_KEY);
    return saved === "restart-note" || saved === "restart-measure" ? saved : "pause";
  });
  const [practiceRunning, setPracticeRunning] = useState(false);
  const [practiceStatus, setPracticeStatus] = useState("Ready — press Start or play a note");
  const [practiceStepIdx, setPracticeStepIdx] = useState(0);
  const [practiceHoldPct, setPracticeHoldPct] = useState(0);
  const [practiceCompletedIds, setPracticeCompletedIds] = useState<string[]>([]);
  const [practiceWrongId, setPracticeWrongId] = useState<string | undefined>(undefined);
  const [takeSummary, setTakeSummary] = useState<string>("");

  const stepEngineRef = useRef<StepPracticeEngine | null>(null);
  const realtimeEngineRef = useRef<RealtimePerformanceEngine | null>(null);
  const transportRef = useRef<PracticeTransport | null>(null);
  const takeStartedAtRef = useRef<number>(0);

  // Find a Note state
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
  const [findFeedback, setFindFeedback] = useState("Play the highlighted note on your instrument");

  useEffect(() => {
    setFindSeq(createRandomSequence(findPool, 48));
    setFindIdx(0);
  }, [findPool]);

  const currentFindMidi = findSeq[findIdx] ?? findPool[0] ?? 60;

  // Play by Ear + Streaming Echo Ear state
  const [earStreaming, setEarStreaming] = useState(true);
  const [earMode, setEarMode] = useState<EarMode>("relative");
  const [earScale, setEarScale] = useState<EarMotifScaleId>("major-pentatonic");
  const [earRevealed, setEarRevealed] = useState(false);
  const [earTargets, setEarTargets] = useState<number[]>(() => [60, 62, 64]);
  const [earFeedback, setEarFeedback] = useState("Click Listen, then echo the phrase back");
  const [earStreak, setEarStreak] = useState(0);
  const [earCompleted, setEarCompleted] = useState(0);
  const [earFound, setEarFound] = useState<number[]>([]);
  const earSessionRef = useRef<StreamingEarSession>(
    new StreamingEarSession([60, 62, 64], "relative"),
  );

  // Rhythm Practice state
  const [rhythmDifficulty, setRhythmDifficulty] = useState<RhythmDifficulty>("easy");
  const [rhythmMeter, setRhythmMeter] = useState<RhythmMeter>("4/4");
  const [rhythmPitchPolicy, setRhythmPitchPolicy] = useState<"fixed" | "any">("fixed");

  // Scales & Improvisation state
  const [scaleRoot, setScaleRoot] = useState(0); // C
  const [scaleFormulaId, setScaleFormulaId] = useState<ScaleFormulaId>("major-pentatonic");
  const [constraintIdx, setConstraintIdx] = useState(0);
  const [promptIdx, setPromptIdx] = useState(0);

  const activeScaleFormula = useMemo(() => getScaleFormula(scaleFormulaId), [scaleFormulaId]);
  const activeScaleMidis = useMemo(() => {
    const profile = getPortableInstrumentProfile(instrumentId);
    const min = profile.minMidi;
    const max = profile.maxMidi;
    return buildScaleMidisInRange(scaleRoot, activeScaleFormula, min, Math.min(max, min + 14));
  }, [instrumentId, scaleRoot, activeScaleFormula]);

  const melody = useMemo(() => editableArrangementToMelody(arrangement), [arrangement]);
  const melodyEvents = melody.events;

  useEffect(() => {
    localStorage.setItem(MISTAKE_POLICY_KEY, mistakePolicy);
    if (stepEngineRef.current) {
      stepEngineRef.current.policy = mistakePolicy;
    }
  }, [mistakePolicy]);

  // Keep OutputContaminationGuard synced with audio playback so speaker playback doesn't false-trigger mic
  useEffect(() => {
    if (isAudioPlaying) {
      outputGuardRef.current.blockFor(120_000, performance.now());
    } else {
      outputGuardRef.current.releaseAfterTail(performance.now());
    }
  }, [isAudioPlaying]);

  // Play a sequence of MIDI notes audibly (for Ear Listen, Scale audition, Call & Response)
  const playMidiSequence = useCallback(
    (midis: readonly number[], stepMs = 360) => {
      outputGuardRef.current.blockFor(midis.length * stepMs + 240, performance.now());
      midis.forEach((m, idx) => {
        window.setTimeout(() => {
          onAuditionNote(m, voiceFamily);
        }, idx * stepMs);
      });
    },
    [onAuditionNote, voiceFamily],
  );

  // Generate a fresh Ear phrase/motif
  const nextEarPhrase = useCallback(
    (autoPlay = true) => {
      const state = earSessionRef.current.getState();
      const motifMelody = generateScaleMotif(HARMONICA_PROFILES[1], {
        scaleId: earScale,
        rootPitchClass: 0,
        length: state.phraseLength,
        maxInterval: state.maxInterval,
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

  // Evaluate a discrete note played by Touch, Mic, or WebMIDI
  const evaluatePlayedMidi = useCallback(
    (midi: number, durationMs = 260) => {
      if (mode === "compose") {
        return;
      }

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
          const dir = midi < currentFindMidi ? "play higher ↑" : "play lower ↓";
          setFindFeedback(`Played ${teachingNoteName(midi, namingSystem)} — ${dir}`);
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
              ? `Phrase matched! Graduated to Absolute Ear (streak ${st.streak})`
              : `Phrase matched! Streak ${st.streak} — next motif…`,
          );
          if (earStreaming) {
            window.setTimeout(() => nextEarPhrase(true), 650);
          }
        } else if (res.accepted) {
          setEarFeedback(
            `Good (${st.found.length}/${earTargets.length}) · ${earSessionRef.current.nextIntervalHint()}`,
          );
        } else {
          const dir = midi < res.expected ? "try higher ↑" : "try lower ↓";
          setEarFeedback(`Played ${teachingNoteName(midi, namingSystem)} — ${dir}`);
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
          const beatMs =
            (60_000 / Math.max(40, arrangement.tempoQpm)) * (activeEv?.durationBeats ?? 1);
          stepEngineRef.current.update(signalRef.current, now, arrangement.tempoQpm);
          const nextState = stepEngineRef.current.update(
            signalRef.current,
            now + beatMs + 20,
            arrangement.tempoQpm,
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
            setPracticeStatus("Song complete! Great job ✓");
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
              `Good! Next: ${
                nextEv?.midi !== undefined ? teachingNoteName(nextEv.midi, namingSystem) : "Rest"
              } (${nextState.activeEventIndex + 1}/${melodyEvents.length})`,
            );
          }
        }
      }
    },
    [
      arrangement.tempoQpm,
      currentFindMidi,
      earStreaming,
      earTargets.length,
      findPool,
      findSeq.length,
      inputSource,
      melodyEvents,
      mode,
      namingSystem,
      nextEarPhrase,
      onSelectEventId,
      practiceRunning,
      practiceStyle,
      rhythmPitchPolicy,
    ],
  );

  // Feed external on-canvas instrument presses into active practice mode
  const lastTouchSeqRef = useRef<number>(0);
  useEffect(() => {
    if (!externalTouchNote || externalTouchNote.seq === lastTouchSeqRef.current) return;
    lastTouchSeqRef.current = externalTouchNote.seq;
    evaluatePlayedMidi(externalTouchNote.midi, 260);
  }, [externalTouchNote, evaluatePlayedMidi]);

  // WebMIDI hook: live audition + MIDI Step Record in Compose + live evaluation in Practice/Find/Ear/Rhythm
  const webMidi = useWebMidi({
    onNoteOn: (note) => {
      onAuditionNote(note.midi, voiceFamily);
      if (mode === "compose") {
        if (inputSource === "midi" && midiStepRecord) {
          onMidiStepInsert(note.midi);
        }
      } else {
        evaluatePlayedMidi(note.midi, 240);
      }
    },
  });

  // Start / Stop Microphone pitch tracking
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
      const diag = await mic.start((bundle, observation) => {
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
      }, micDeviceId || undefined);
      setMicDiagnostics(diag);
      setMicEnabled(true);
      const devices = await MicrophoneInput.devices();
      setMicDevices(devices);
    } catch (err) {
      setMicError(err instanceof Error ? err.message : "Microphone unavailable");
      setMicEnabled(false);
    }
  }, [evaluatePlayedMidi, micDeviceId, micSensitivity]);

  useEffect(() => () => stopMic(), [stopMic]);

  // Start / Stop Song or Rhythm Practice
  const startPracticeSession = useCallback(() => {
    setTakeSummary("");
    stepEngineRef.current = new StepPracticeEngine(melodyEvents, mistakePolicy);
    realtimeEngineRef.current = new RealtimePerformanceEngine(melodyEvents, arrangement.tempoQpm);
    transportRef.current = new PracticeTransport(melodyEvents, arrangement.tempoQpm);
    setPracticeStepIdx(0);
    setPracticeHoldPct(0);
    setPracticeCompletedIds([]);
    setPracticeWrongId(undefined);
    setPracticeRunning(true);

    const first = melodyEvents[0];
    if (first) onSelectEventId(first.id);

    if (practiceStyle === "realtime") {
      const countIn = 4;
      takeStartedAtRef.current =
        performance.now() + (countIn * 60_000) / Math.max(40, arrangement.tempoQpm);
      transportRef.current.play(countIn);
      setPracticeStatus(`Count-in · ${countIn} beats (${arrangement.tempoQpm} BPM)`);
    } else {
      setPracticeStatus(
        `Wait for me · Play ${
          first?.midi !== undefined ? teachingNoteName(first.midi, namingSystem) : "note 1"
        }`,
      );
    }
  }, [
    arrangement.tempoQpm,
    melodyEvents,
    mistakePolicy,
    namingSystem,
    onSelectEventId,
    practiceStyle,
  ]);

  const stopPracticeSession = useCallback(() => {
    setPracticeRunning(false);
    onSetPracticePlayheadBeat(undefined);
    if (practiceStyle === "realtime" && realtimeEngineRef.current) {
      const alignments = realtimeEngineRef.current.review();
      const summary = summarizePracticeTake(alignments, {
        songTitle: arrangement.title,
        tempoQpm: arrangement.tempoQpm,
        meter: arrangement.meter,
      });
      saveLastPracticeTake(summary);
      const missedTotal = summary.measures.reduce((acc, m) => acc + m.missedCount, 0);
      setTakeSummary(
        `Take saved: ${Math.round(summary.overallPitchScore)}% pitch · ${Math.round(summary.overallTimingScore)}% timing · ${missedTotal} missed`,
      );
      setPracticeStatus("Take finished");
    } else {
      setPracticeStatus("Practice paused");
    }
  }, [
    arrangement.meter,
    arrangement.tempoQpm,
    arrangement.title,
    onSetPracticePlayheadBeat,
    practiceStyle,
  ]);

  // 60fps loop for Realtime transport & Microphone continuous hold tracking in Step mode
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
        const st = stepEngineRef.current.update(signalRef.current, now, arrangement.tempoQpm);
        const ev = melodyEvents[st.activeEventIndex];
        setPracticeStepIdx(st.activeEventIndex);
        setPracticeHoldPct(
          ev && ev.durationBeats > 0
            ? Math.min(100, Math.round((st.heldBeats / ev.durationBeats) * 100))
            : 0,
        );
        if (ev) onSelectEventId(ev.id);
        if (st.feedback === "complete") {
          setPracticeRunning(false);
          setPracticeStatus("Song complete! Great job ✓");
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [
    arrangement.tempoQpm,
    melodyEvents,
    micEnabled,
    onSelectEventId,
    onSetPracticePlayheadBeat,
    practiceRunning,
    practiceStyle,
    stopPracticeSession,
  ]);

  const handleGenerateRhythm = useCallback(() => {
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
      tempoQpm: arrangement.tempoQpm,
      allowedValues,
      allowRests: rhythmDifficulty !== "easy",
      pitchPolicy: rhythmPitchPolicy,
      fixedMidi: 60,
    };
    onLoadMelody(generateRhythm(settings));
  }, [arrangement.tempoQpm, onLoadMelody, rhythmDifficulty, rhythmMeter, rhythmPitchPolicy]);

  const handleLoadScaleToScore = useCallback(() => {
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
  }, [activeScaleFormula.label, activeScaleMidis, onLoadMelody, scaleFormulaId, scaleRoot]);

  const activeConstraint =
    IMPROVISATION_CONSTRAINT_CARDS[constraintIdx % IMPROVISATION_CONSTRAINT_CARDS.length];
  const activePrompt = CALL_AND_RESPONSE_PROMPTS[promptIdx % CALL_AND_RESPONSE_PROMPTS.length];

  // Push live visual feedback (green completed notes, red wrong note, Find target glow, Scale glow, hidden Ear card) up to the Canvas
  useEffect(() => {
    if (!onPracticeVisualStateChange) return;
    const highlightMidis = new Set<number>();
    let targetMidi: number | undefined;
    if (mode === "find") {
      targetMidi = currentFindMidi;
      highlightMidis.add(currentFindMidi);
    } else if (mode === "scales") {
      for (const m of activeScaleMidis) highlightMidis.add(m);
    }
    onPracticeVisualStateChange({
      completedEventIds: new Set(
        mode === "practice" || mode === "rhythm" ? practiceCompletedIds : [],
      ),
      wrongEventId: mode === "practice" || mode === "rhythm" ? practiceWrongId : undefined,
      highlightMidis,
      targetMidi,
      earHidden: mode === "ear" && !earRevealed,
      earNoteCount: earTargets.length,
      earMatchedCount: earFound.length,
    });
  }, [
    activeScaleMidis,
    currentFindMidi,
    earFound.length,
    earRevealed,
    earTargets.length,
    mode,
    onPracticeVisualStateChange,
    practiceCompletedIds,
    practiceWrongId,
  ]);

  // In Compose mode, only show compact bar if Mic or WebMIDI is actively chosen
  if (mode === "compose" && inputSource === "touch") {
    return null;
  }

  return (
    <section
      className="studio-practice-dock"
      data-testid="studio-practice-dock"
      aria-label="Practice and live input dock"
    >
      {/* Left/Top: Shared Input Source (Touch / Mic + Tuner / WebMIDI) */}
      <div className="practice-dock-row practice-input-strip">
        <span className="practice-dock-label">Input</span>
        <div className="studio-segmented" role="group" aria-label="Practice input source">
          <button
            type="button"
            className={inputSource === "touch" ? "active" : ""}
            onClick={() => {
              stopMic();
              setInputSource("touch");
            }}
          >
            Instrument
          </button>
          <button
            type="button"
            data-testid="practice-input-mic-btn"
            className={inputSource === "mic" ? "active" : ""}
            onClick={() => setInputSource("mic")}
          >
            Mic &amp; Tuner
          </button>
          <button
            type="button"
            data-testid="practice-input-midi-btn"
            className={inputSource === "midi" ? "active" : ""}
            onClick={() => {
              stopMic();
              setInputSource("midi");
            }}
          >
            WebMIDI ({webMidi.devices.length})
          </button>
        </div>

        {inputSource === "mic" && (
          <div className="practice-mic-controls">
            <button
              type="button"
              data-testid="practice-mic-toggle-btn"
              className={micEnabled ? "primary" : ""}
              onClick={() => (micEnabled ? stopMic() : void startMic())}
            >
              {micEnabled ? "■ Stop Mic" : "🎙 Enable Mic"}
            </button>
            {micDevices.length > 0 && (
              <select
                aria-label="Microphone device"
                value={micDeviceId}
                onChange={(e) => setMicDeviceId(e.target.value)}
              >
                <option value="">Default Mic</option>
                {micDevices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Mic ${d.deviceId.slice(0, 6)}`}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="Microphone sensitivity"
              value={micSensitivity}
              onChange={(e) => setMicSensitivity(e.target.value as MicrophoneSensitivity)}
            >
              <option value="low">Low sens.</option>
              <option value="normal">Normal sens.</option>
              <option value="high">High sens.</option>
            </select>
            {micError && <span className="practice-error">{micError}</span>}
          </div>
        )}

        {inputSource === "midi" && (
          <div className="practice-midi-controls">
            <span className="practice-badge">
              MIDI: {webMidi.status}
              {webMidi.activeMidis.length > 0
                ? ` · ${webMidi.activeMidis.map((m) => teachingNoteName(m, namingSystem)).join(", ")}`
                : ""}
            </span>
            {mode === "compose" && (
              <label className="practice-check">
                <input
                  type="checkbox"
                  checked={midiStepRecord}
                  onChange={(e) => setMidiStepRecord(e.target.checked)}
                />
                Step Record to Score
              </label>
            )}
          </div>
        )}
      </div>

      {inputSource === "mic" && (
        <div className="practice-tuner-wrap" data-testid="studio-tuner-wrap">
          <Tuner
            frame={liveFrame}
            observation={micObservation}
            message={micEnabled ? undefined : "Click Enable Mic to start live chromatic tuner"}
          />
        </div>
      )}

      {/* Mode-specific trainer controls */}
      {mode === "practice" && (
        <div className="practice-dock-row" data-testid="studio-mode-practice">
          <div className="studio-segmented" role="group" aria-label="Practice timing mode">
            <button
              type="button"
              className={practiceStyle === "step" ? "active" : ""}
              onClick={() => {
                setPracticeRunning(false);
                setPracticeStyle("step");
              }}
            >
              Wait for me
            </button>
            <button
              type="button"
              className={practiceStyle === "realtime" ? "active" : ""}
              onClick={() => {
                setPracticeRunning(false);
                setPracticeStyle("realtime");
              }}
            >
              In time
            </button>
          </div>

          {practiceStyle === "step" && (
            <select
              aria-label="Mistake policy"
              data-testid="practice-mistake-policy"
              value={mistakePolicy}
              onChange={(e) => setMistakePolicy(e.target.value as MistakePolicy)}
            >
              <option value="pause">Mistake: Pause</option>
              <option value="restart-note">Mistake: Restart note</option>
              <option value="restart-measure">Mistake: Restart bar</option>
            </select>
          )}

          <button
            type="button"
            data-testid="practice-start-btn"
            className={practiceRunning ? "active" : "primary"}
            onClick={() => (practiceRunning ? stopPracticeSession() : startPracticeSession())}
          >
            {practiceRunning ? "■ Stop Practice" : "▶ Start Practice"}
          </button>

          <span className="practice-status" data-testid="practice-status-readout">
            {practiceStatus}
            {practiceRunning && practiceStyle === "step" && practiceHoldPct > 0
              ? ` · Hold ${practiceHoldPct}%`
              : ""}
            {practiceRunning && practiceStyle === "step"
              ? ` (${practiceStepIdx + 1}/${melodyEvents.length})`
              : ""}
          </span>
          {takeSummary && <span className="practice-badge">{takeSummary}</span>}
        </div>
      )}

      {mode === "find" && (
        <div className="practice-dock-row" data-testid="studio-mode-find">
          <span className="practice-target-pill" data-testid="find-target-note">
            Target: <strong>{teachingNoteName(currentFindMidi, namingSystem)}</strong>
          </span>
          <button type="button" onClick={() => onAuditionNote(currentFindMidi, voiceFamily)}>
            🔊 Listen
          </button>
          <select
            aria-label="Find range"
            value={findRange}
            onChange={(e) => setFindRange(e.target.value as FindRange)}
          >
            <option value="beginner">Beginner (C4–C5)</option>
            <option value="medium">Medium</option>
            <option value="full">Full instrument</option>
          </select>
          <select
            aria-label="Find accidentals"
            value={findAccidentals}
            onChange={(e) => setFindAccidentals(e.target.value as AccidentalMode)}
          >
            <option value="naturals">Naturals</option>
            <option value="accidentals">Mixed</option>
            <option value="chromatic">Chromatic</option>
          </select>
          <span className="practice-badge" data-testid="find-score-badge">
            Hits: {findHits}/{findAttempts}
          </span>
          <span className="practice-status">{findFeedback}</span>
        </div>
      )}

      {mode === "ear" && (
        <div className="practice-dock-row" data-testid="studio-mode-ear">
          <button
            type="button"
            data-testid="ear-listen-btn"
            className="primary"
            onClick={() => playMidiSequence(earTargets, 380)}
          >
            🔊 Listen ({earTargets.length} notes)
          </button>
          <button type="button" data-testid="ear-new-btn" onClick={() => nextEarPhrase(true)}>
            New Motif
          </button>
          <button
            type="button"
            data-testid="ear-reveal-btn"
            onClick={() => {
              earSessionRef.current.recordSkipOrReveal();
              setEarRevealed(true);
              setEarStreak(0);
            }}
          >
            Reveal
          </button>
          <select
            aria-label="Ear mode"
            value={earMode}
            onChange={(e) => {
              const next = e.target.value as EarMode;
              earSessionRef.current.setMode(next);
              setEarMode(next);
            }}
          >
            <option value="relative">Relative Ear</option>
            <option value="absolute">Absolute Ear</option>
          </select>
          <select
            aria-label="Ear scale"
            value={earScale}
            onChange={(e) => setEarScale(e.target.value as EarMotifScaleId)}
          >
            <option value="major-pentatonic">Major Pentatonic</option>
            <option value="blues">Blues</option>
            <option value="major">Major</option>
            <option value="minor-pentatonic">Minor Pentatonic</option>
          </select>
          <label className="practice-check">
            <input
              type="checkbox"
              checked={earStreaming}
              onChange={(e) => setEarStreaming(e.target.checked)}
            />
            Stream Echo
          </label>
          <span className="practice-badge" data-testid="ear-streak-badge">
            Streak: {earStreak} · Done: {earCompleted} · Matched: {earFound.length}/
            {earTargets.length}
          </span>
          {earRevealed && (
            <span className="practice-badge" data-testid="ear-revealed-notes">
              Answer: {earTargets.map((m) => teachingNoteName(m, namingSystem)).join(" → ")}
            </span>
          )}
          <span className="practice-status">{earFeedback}</span>
        </div>
      )}

      {mode === "rhythm" && (
        <div className="practice-dock-row" data-testid="studio-mode-rhythm">
          <select
            aria-label="Rhythm difficulty"
            value={rhythmDifficulty}
            onChange={(e) => setRhythmDifficulty(e.target.value as RhythmDifficulty)}
          >
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </select>
          <select
            aria-label="Rhythm meter"
            value={rhythmMeter}
            onChange={(e) => setRhythmMeter(e.target.value as RhythmMeter)}
          >
            <option value="4/4">4/4</option>
            <option value="3/4">3/4</option>
            <option value="6/8">6/8</option>
          </select>
          <select
            aria-label="Rhythm pitch policy"
            value={rhythmPitchPolicy}
            onChange={(e) => setRhythmPitchPolicy(e.target.value as "fixed" | "any")}
          >
            <option value="fixed">Fixed Pitch (C4)</option>
            <option value="any">Any Pitch</option>
          </select>
          <button
            type="button"
            data-testid="rhythm-generate-btn"
            className="primary"
            onClick={handleGenerateRhythm}
          >
            Generate Rhythm
          </button>
          <select
            aria-label="Rhythm preset"
            defaultValue=""
            onChange={(e) => {
              const preset = RHYTHM_PRESETS[e.target.value];
              if (preset) onLoadMelody(preset);
              e.target.value = "";
            }}
          >
            <option value="">Presets…</option>
            {Object.entries(RHYTHM_PRESETS).map(([key, mel]) => (
              <option key={key} value={key}>
                {mel.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={practiceRunning ? "active" : ""}
            onClick={() => (practiceRunning ? stopPracticeSession() : startPracticeSession())}
          >
            {practiceRunning ? "■ Stop" : "▶ Practice Rhythm"}
          </button>
          <span className="practice-status">{practiceStatus}</span>
        </div>
      )}

      {mode === "scales" && (
        <div className="practice-dock-row" data-testid="studio-mode-scales">
          <select
            aria-label="Scale root"
            value={scaleRoot}
            onChange={(e) => setScaleRoot(Number(e.target.value))}
          >
            {ROOT_NAMES.map((name, idx) => (
              <option key={name} value={idx}>
                Root {name}
              </option>
            ))}
          </select>
          <select
            aria-label="Scale formula"
            value={scaleFormulaId}
            onChange={(e) => setScaleFormulaId(e.target.value as ScaleFormulaId)}
          >
            {SCALE_FORMULAS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            data-testid="scale-play-btn"
            onClick={() => playMidiSequence(activeScaleMidis, 260)}
          >
            🔊 Play Scale
          </button>
          <button
            type="button"
            data-testid="scale-load-score-btn"
            className="primary"
            onClick={handleLoadScaleToScore}
          >
            Load onto Score
          </button>
          <span className="practice-badge">
            {activeScaleMidis.map((m) => teachingNoteName(m, namingSystem)).join(" · ")}
          </span>
          {activeConstraint && (
            <button
              type="button"
              title={activeConstraint.prompt}
              onClick={() => setConstraintIdx((i) => i + 1)}
            >
              🎯 {activeConstraint.title}
            </button>
          )}
          {activePrompt && (
            <button
              type="button"
              onClick={() => {
                playMidiSequence(buildCallPromptMidis(activePrompt), 320);
                setPromptIdx((i) => i + 1);
              }}
            >
              🎺 Call: {activePrompt.title}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

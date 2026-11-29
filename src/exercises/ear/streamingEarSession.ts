import type { HarmonicaProfile } from "../../harmonica/profile";
import type { Melody, MelodyEvent } from "../../music/melody";
import { writtenPitchFromMidi } from "../../notation/layout";
import { relativeTargets } from "../evaluation";
import type { EarMode } from "./earSession";

export type EarMotifScaleId = "major-pentatonic" | "major" | "blues" | "dorian";

const MOTIF_SCALE_INTERVALS: Record<EarMotifScaleId, readonly number[]> = {
  "major-pentatonic": [0, 2, 4, 7, 9],
  major: [0, 2, 4, 5, 7, 9, 11],
  blues: [0, 3, 5, 6, 7, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
};

const INTERVAL_NAMES: readonly string[] = [
  "unison",
  "minor 2nd",
  "major 2nd",
  "minor 3rd",
  "major 3rd",
  "perfect 4th",
  "tritone",
  "perfect 5th",
  "minor 6th",
  "major 6th",
  "minor 7th",
  "major 7th",
  "octave",
];

/**
 * Formats a human-readable musical interval hint between two MIDI pitches.
 */
export function describeIntervalHint(fromMidi: number, toMidi: number): string {
  const delta = toMidi - fromMidi;
  if (delta === 0) return "same note (unison)";
  const direction = delta > 0 ? "up" : "down";
  const abs = Math.abs(delta);
  const name = abs < INTERVAL_NAMES.length ? INTERVAL_NAMES[abs]! : `${abs} semitones`;
  const sign = delta > 0 ? "+" : "−";
  return `${direction} ${name} (${sign}${abs} st)`;
}

export interface ScaleMotifOptions {
  readonly scaleId?: EarMotifScaleId;
  readonly rootPitchClass?: number;
  readonly length: number;
  readonly maxInterval: number;
  readonly tempoQpm: number;
}

/**
 * Generates a playable ear-training motif constrained to a musical scale and harmonica profile.
 */
export function generateScaleMotif(
  profile: HarmonicaProfile,
  options: ScaleMotifOptions,
  random: () => number = Math.random,
): Melody {
  const scaleId = options.scaleId ?? "major-pentatonic";
  const rootPc = (((options.rootPitchClass ?? 0) % 12) + 12) % 12;
  const allowedPcs = new Set(MOTIF_SCALE_INTERVALS[scaleId].map((iv) => (rootPc + iv) % 12));

  const allPitches = [
    ...new Set(profile.physicalActions.map((action) => action.canonicalMidi)),
  ].sort((a, b) => a - b);
  const scalePitches = allPitches.filter((midi) => allowedPcs.has(((midi % 12) + 12) % 12));
  const pool = scalePitches.length >= 3 ? scalePitches : allPitches;

  // Prefer comfortable middle register for the starting note
  const midStart = pool.filter((m) => m >= 60 && m <= 76);
  const startPool = midStart.length > 0 ? midStart : pool;
  let current = startPool[Math.floor(random() * startPool.length)] ?? pool[0]!;

  const events: MelodyEvent[] = [];
  for (let index = 0; index < Math.max(2, options.length); index++) {
    if (index > 0) {
      const candidates = pool.filter(
        (m) => m !== current && Math.abs(m - current) <= options.maxInterval,
      );
      if (candidates.length > 0) {
        current = candidates[Math.floor(random() * candidates.length)]!;
      }
    }
    events.push({
      id: `stream-ear-${index}`,
      kind: "note",
      midi: current,
      writtenPitch: writtenPitchFromMidi(current),
      startBeat: index,
      durationBeats: 1,
      measureIndex: Math.floor(index / 4),
    });
  }

  return {
    id: `stream-${scaleId}-${events.map((e) => e.midi).join("-")}`,
    title: `Echo motif (${scaleId})`,
    tempoQpm: options.tempoQpm,
    meter: { numerator: 4, denominator: 4 },
    events,
    source: { type: "legacy" },
  };
}

export interface StreamingEarConfig {
  readonly graduateAfterStreak?: number;
  readonly baseLength?: number;
  readonly maxLength?: number;
  readonly baseMaxInterval?: number;
  readonly maxIntervalCap?: number;
}

export interface StreamingEarState {
  readonly mode: EarMode;
  readonly streak: number;
  readonly completedCount: number;
  readonly graduateAfterStreak: number;
  readonly phraseLength: number;
  readonly maxInterval: number;
  readonly found: readonly number[];
  readonly graduatedJustNow: boolean;
}

export interface StreamingAnswerResult {
  readonly accepted: boolean;
  readonly expected: number;
  readonly phraseCompleted: boolean;
  readonly graduatedToAbsolute: boolean;
  readonly hint: string;
}

/**
 * Stateful streaming Play-by-Ear controller ("Catch melody on the fly").
 * Supports continuous echo-play, interval hints, streak tracking, and
 * automatic Relative -> Absolute progression once the player builds a clean streak.
 */
export class StreamingEarSession {
  private readonly graduateAfterStreak: number;
  private readonly baseLength: number;
  private readonly maxLength: number;
  private readonly baseMaxInterval: number;
  private readonly maxIntervalCap: number;

  private mode: EarMode;
  private streak = 0;
  private completedCount = 0;
  private found: number[] = [];
  private graduatedJustNow = false;
  private targets: number[];

  constructor(
    initialTargets: readonly number[],
    initialMode: EarMode = "relative",
    config: StreamingEarConfig = {},
  ) {
    this.targets = [...initialTargets];
    this.mode = initialMode;
    this.graduateAfterStreak = Math.max(1, config.graduateAfterStreak ?? 3);
    this.baseLength = Math.max(2, config.baseLength ?? 3);
    this.maxLength = Math.max(this.baseLength, config.maxLength ?? 6);
    this.baseMaxInterval = Math.max(2, config.baseMaxInterval ?? 4);
    this.maxIntervalCap = Math.max(this.baseMaxInterval, config.maxIntervalCap ?? 7);
  }

  getState(): StreamingEarState {
    const phraseLength = Math.min(this.maxLength, this.baseLength + Math.floor(this.streak / 2));
    const maxInterval = Math.min(
      this.maxIntervalCap,
      this.baseMaxInterval + Math.floor(this.streak / 2),
    );
    return {
      mode: this.mode,
      streak: this.streak,
      completedCount: this.completedCount,
      graduateAfterStreak: this.graduateAfterStreak,
      phraseLength,
      maxInterval,
      found: [...this.found],
      graduatedJustNow: this.graduatedJustNow,
    };
  }

  setPhraseTargets(targets: readonly number[]): void {
    this.targets = [...targets];
    this.found = [];
    this.graduatedJustNow = false;
  }

  setMode(mode: EarMode): void {
    this.mode = mode;
    this.found = [];
    this.graduatedJustNow = false;
  }

  recordSkipOrReveal(): void {
    this.streak = 0;
    this.found = [];
    this.graduatedJustNow = false;
  }

  nextIntervalHint(): string {
    if (this.targets.length === 0) return "Listen to the phrase first";
    if (this.found.length === 0) {
      return this.mode === "relative"
        ? "Play any comfortable starting note to anchor the phrase"
        : "Match the exact first pitch by ear";
    }
    const idx = Math.min(this.found.length, this.targets.length - 1);
    const prevTarget = this.targets[Math.max(0, idx - 1)]!;
    const nextTarget = this.targets[idx]!;
    return `Next interval: ${describeIntervalHint(prevTarget, nextTarget)}`;
  }

  answer(midi: number): StreamingAnswerResult {
    const expectedTargets =
      this.mode === "relative" && this.found.length > 0
        ? relativeTargets(this.targets, this.found[0]!)
        : this.targets;

    const expected =
      this.mode === "relative" && this.found.length === 0
        ? midi
        : (expectedTargets[this.found.length] ?? expectedTargets.at(-1) ?? midi);

    if (midi !== expected) {
      return {
        accepted: false,
        expected,
        phraseCompleted: false,
        graduatedToAbsolute: false,
        hint:
          this.found.length > 0
            ? `Try ${describeIntervalHint(this.found[this.found.length - 1]!, expected)}`
            : midi < expected
              ? "Play higher"
              : "Play lower",
      };
    }

    this.found = [...this.found, midi];
    const phraseCompleted = this.found.length >= this.targets.length;
    let graduatedToAbsolute = false;

    if (phraseCompleted) {
      this.streak += 1;
      this.completedCount += 1;
      if (this.mode === "relative" && this.streak >= this.graduateAfterStreak) {
        this.mode = "absolute";
        graduatedToAbsolute = true;
      }
      this.graduatedJustNow = graduatedToAbsolute;
    }

    return {
      accepted: true,
      expected,
      phraseCompleted,
      graduatedToAbsolute,
      hint: phraseCompleted
        ? graduatedToAbsolute
          ? "Graduated to Absolute pitch!"
          : `Phrase caught! Streak ${this.streak}`
        : this.nextIntervalHint(),
    };
  }
}

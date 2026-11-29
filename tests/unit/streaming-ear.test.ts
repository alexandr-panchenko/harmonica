import { describe, expect, test } from "bun:test";
import { STANDARD_C12 } from "../../src/harmonica/profile";
import {
  describeIntervalHint,
  generateScaleMotif,
  StreamingEarSession,
} from "../../src/exercises/ear/streamingEarSession";

describe("Streaming Play by Ear (Phase 6.1)", () => {
  test("describes musical intervals with direction, name, and semitone delta", () => {
    expect(describeIntervalHint(60, 60)).toBe("same note (unison)");
    expect(describeIntervalHint(60, 64)).toBe("up major 3rd (+4 st)");
    expect(describeIntervalHint(67, 60)).toBe("down perfect 5th (−7 st)");
    expect(describeIntervalHint(60, 72)).toBe("up octave (+12 st)");
    expect(describeIntervalHint(60, 74)).toBe("up 14 semitones (+14 st)");
  });

  test("generates playable scale-constrained motifs obeying length and maxInterval", () => {
    let seed = 0.17;
    const rng = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };

    const motif = generateScaleMotif(
      STANDARD_C12,
      {
        scaleId: "major-pentatonic",
        rootPitchClass: 0,
        length: 5,
        maxInterval: 5,
        tempoQpm: 92,
      },
      rng,
    );

    const allowedPcs = new Set([0, 2, 4, 7, 9]);
    expect(motif.events.length).toBe(5);
    const midis = motif.events.map((e) => e.midi!);
    for (const midi of midis) {
      expect(allowedPcs.has(midi % 12)).toBe(true);
    }
    for (let i = 1; i < midis.length; i++) {
      expect(Math.abs(midis[i]! - midis[i - 1]!)).toBeLessThanOrEqual(5);
      expect(midis[i]).not.toBe(midis[i - 1]);
    }
  });

  test("StreamingEarSession tracks relative anchoring, interval hints, streak, and graduates to Absolute", () => {
    const session = new StreamingEarSession([60, 64, 67], "relative", {
      graduateAfterStreak: 2,
      baseLength: 3,
      maxLength: 6,
      baseMaxInterval: 4,
      maxIntervalCap: 7,
    });

    expect(session.getState().mode).toBe("relative");
    expect(session.nextIntervalHint()).toContain("anchor");

    // Phrase 1 (transposed +2 semitones via relative anchor D4 = 62 -> F#4 = 66 -> A4 = 69)
    expect(session.answer(62).accepted).toBe(true);
    expect(session.nextIntervalHint()).toContain("up major 3rd (+4 st)");
    const wrong = session.answer(65);
    expect(wrong.accepted).toBe(false);
    expect(wrong.hint).toContain("up major 3rd (+4 st)");
    expect(session.answer(66).accepted).toBe(true);
    const done1 = session.answer(69);
    expect(done1.accepted).toBe(true);
    expect(done1.phraseCompleted).toBe(true);
    expect(done1.graduatedToAbsolute).toBe(false);
    expect(session.getState().streak).toBe(1);

    // Phrase 2 -> graduates from Relative to Absolute at streak 2
    session.setPhraseTargets([60, 62, 64]);
    expect(session.answer(60).accepted).toBe(true);
    expect(session.answer(62).accepted).toBe(true);
    const done2 = session.answer(64);
    expect(done2.phraseCompleted).toBe(true);
    expect(done2.graduatedToAbsolute).toBe(true);
    expect(session.getState().mode).toBe("absolute");
    expect(session.getState().phraseLength).toBe(4);
    expect(session.getState().maxInterval).toBe(5);

    // In absolute mode, wrong starting pitch is rejected (not anchored)
    session.setPhraseTargets([60, 64, 67]);
    const wrongAbs = session.answer(62);
    expect(wrongAbs.accepted).toBe(false);
    expect(wrongAbs.expected).toBe(60);

    // Skip resets streak
    session.recordSkipOrReveal();
    expect(session.getState().streak).toBe(0);
  });
});

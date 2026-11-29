import { expect, test } from "bun:test";
import { generatedExerciseToAbc } from "../../src/notation/abc/generatedExerciseToAbc";
import { adaptAbc } from "../../src/notation/abc/AbcAdapter";
test("generated exercise serializer preserves spelling, rests, durations, meter, tempo, and ties", () => {
  const source = generatedExerciseToAbc(
    [
      {
        id: "a",
        kind: "note",
        writtenPitch: { step: "B", accidental: "flat", octave: 4 },
        midi: 70,
        startBeat: 0,
        durationBeats: 1.5,
        measureIndex: 0,
        tie: "start",
      },
      {
        id: "b",
        kind: "note",
        writtenPitch: { step: "B", accidental: "flat", octave: 4 },
        midi: 70,
        startBeat: 1.5,
        durationBeats: 0.5,
        measureIndex: 0,
        tie: "end",
      },
      { id: "r", kind: "rest", startBeat: 2, durationBeats: 2, measureIndex: 0 },
    ],
    { meter: { numerator: 6, denominator: 8 }, tempoQpm: 72 },
  );
  const doc = adaptAbc(source);
  expect(doc.meter).toEqual({ numerator: 6, denominator: 8 });
  expect(doc.tempoQpm).toBe(72);
  expect(doc.writtenEvents.map((e) => e.durationBeats)).toEqual([1.5, 0.5, 2]);
  expect(doc.writtenEvents[0]!.writtenPitch?.accidental).toBe("flat");
  expect(doc.soundingEvents).toHaveLength(1);
  expect(doc.soundingEvents[0]!.durationBeats).toBe(2);
});

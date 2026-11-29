import { describe, expect, test } from "bun:test";
import { Midi } from "@tonejs/midi";
import type { Alignment } from "../../src/exercises/evaluation";
import {
  diagnoseArrangementAndTake,
  summarizePracticeTake,
} from "../../src/collab/practiceDiagnostics";
import { CollabProjectDocument } from "../../src/collab/portableInstrumentsSchema";
import {
  createEditableArrangementFromCandidate,
  writtenPitchFromMidiAndPolicy,
} from "../../src/score-editor/EditableArrangement";
import { CANONICAL_PPQ, type EditableArrangement } from "../../src/score-editor/editorTypes";
import { importMidi } from "../../src/score-import/core";

function makeArrangement(midis: number[], tempoQpm = 100): EditableArrangement {
  return {
    id: "arr-diag-test",
    title: "Diagnostic Etude",
    tempoQpm,
    meter: { numerator: 4, denominator: 4 },
    key: { tonic: "C", mode: "major", prefer: "sharps" },
    canonicalPpq: CANONICAL_PPQ,
    events: midis.map((midi, i) => ({
      id: `n-${i + 1}`,
      kind: "note" as const,
      startTick: i * CANONICAL_PPQ,
      durationTick: CANONICAL_PPQ,
      midi,
      writtenPitch: writtenPitchFromMidiAndPolicy(midi, "sharps"),
      sourceEventIds: [`raw-${i + 1}`],
      warnings: [],
      origin: "imported" as const,
    })),
  };
}

describe("Practice Take diagnostics and Agent drill proposals", () => {
  test("summarizes alignment rows into per-measure missed, wrong-pitch, and timing metrics", () => {
    const rows: Alignment[] = [
      {
        target: {
          id: "e1",
          kind: "note",
          startBeat: 0,
          durationBeats: 1,
          midi: 60,
          measureIndex: 0,
        },
        kind: "match",
        pitch: 100,
        timing: 95,
        length: 90,
        stability: 95,
        intonation: 98,
      },
      {
        target: {
          id: "e2",
          kind: "note",
          startBeat: 1,
          durationBeats: 1,
          midi: 62,
          measureIndex: 0,
        },
        kind: "match",
        pitch: 100,
        timing: 92,
        length: 90,
        stability: 95,
        intonation: 98,
      },
      {
        target: {
          id: "e5",
          kind: "note",
          startBeat: 4,
          durationBeats: 1,
          midi: 64,
          measureIndex: 1,
        },
        kind: "missing",
        pitch: 0,
        timing: 0,
        length: 0,
        stability: 0,
        intonation: 0,
      },
      {
        target: {
          id: "e6",
          kind: "note",
          startBeat: 5,
          durationBeats: 1,
          midi: 65,
          measureIndex: 1,
        },
        kind: "match",
        pitch: 40,
        timing: 60,
        length: 70,
        stability: 80,
        intonation: 50,
      },
    ];

    const summary = summarizePracticeTake(rows, {
      songTitle: "Diagnostic Etude",
      tempoQpm: 100,
      meter: { numerator: 4, denominator: 4 },
    });

    expect(summary.measures.length).toBe(2);
    expect(summary.measures[0]).toMatchObject({
      measureNumber: 1,
      totalNotes: 2,
      missedCount: 0,
      wrongPitchCount: 0,
      avgPitchScore: 100,
    });
    expect(summary.measures[1]).toMatchObject({
      measureNumber: 2,
      totalNotes: 2,
      missedCount: 1,
      wrongPitchCount: 1,
      avgPitchScore: 20,
      avgTimingScore: 30,
    });
  });

  test("prioritizes recorded practice take hotspots and recommends slower drill tempo", () => {
    const arr = makeArrangement([60, 62, 64, 65, 67, 69, 71, 72], 100);
    const take = summarizePracticeTake(
      [
        {
          target: {
            id: "e1",
            kind: "note",
            startBeat: 0,
            durationBeats: 1,
            midi: 60,
            measureIndex: 0,
          },
          kind: "match",
          pitch: 100,
          timing: 95,
          length: 95,
          stability: 95,
          intonation: 95,
        },
        {
          target: {
            id: "e5",
            kind: "note",
            startBeat: 4,
            durationBeats: 1,
            midi: 67,
            measureIndex: 1,
          },
          kind: "missing",
          pitch: 0,
          timing: 0,
          length: 0,
          stability: 0,
          intonation: 0,
        },
      ],
      { songTitle: arr.title, tempoQpm: 100, meter: arr.meter },
    );

    const report = diagnoseArrangementAndTake(arr, { minMidi: 60, maxMidi: 92 }, take);
    expect(report.source).toBe("practice-take");
    expect(report.primaryMeasureNumber).toBe(2);
    expect(report.recommendedTempoQpm).toBe(72);
    expect(report.summary).toContain("Repeat Measure 2 at 72 BPM");
    expect(report.hotspots[0]?.reasons.some((r) => r.includes("missed note"))).toBe(true);
  });

  test("detects out-of-range notes and wide leaps when no practice take exists", () => {
    const arr = makeArrangement([60, 62, 64, 65, 50, 76, 60, 62], 100);
    const report = diagnoseArrangementAndTake(arr, { minMidi: 60, maxMidi: 84 }, null);
    expect(report.source).toBe("score-analysis");
    expect(report.primaryMeasureNumber).toBe(2);
    expect(report.hotspots[0]?.severity).toBe("high");
    expect(report.hotspots[0]?.reasons.some((r) => r.includes("outside playable range"))).toBe(
      true,
    );
    expect(report.hotspots[0]?.reasons.some((r) => r.includes("wide leap"))).toBe(true);
  });

  test("CollabProjectDocument practice-drill-tempo skill creates previewable proposal and applies via rebaseProposal", async () => {
    const midi = new Midi();
    midi.header.fromJSON({ ...midi.header.toJSON(), ppq: 480 });
    midi.header.setTempo(104);
    const track = midi.addTrack();
    [60, 62, 64, 65, 79, 60, 64, 67].forEach((m, idx) => {
      track.addNote({ midi: m, ticks: idx * 480, durationTicks: 480, velocity: 0.85 });
    });

    const project = await importMidi(new Uint8Array(midi.toArray()), "diag-fixture.mid");
    const editable = createEditableArrangementFromCandidate(project, project.candidates[0]!.id);
    const collab = new CollabProjectDocument(editable);

    const beforeTempo = collab.getDecodedState().arrangement.tempoQpm;
    const proposal = collab.proposeAgentSkill(
      "practice-drill-tempo",
      [],
      { minMidi: 60, maxMidi: 92 },
      null,
    );

    expect(proposal.previewArrangement.tempoQpm).toBeLessThan(beforeTempo);
    expect(proposal.title).toContain("BPM");
    expect(collab.pendingAgentProposal).toBeDefined();

    // Arrangement in authority is unchanged until applied
    expect(collab.getDecodedState().arrangement.tempoQpm).toBe(beforeTempo);

    const result = collab.applyPendingProposal();
    expect(result.status).toBe("applied");
    expect(collab.getDecodedState().arrangement.tempoQpm).toBe(
      proposal.previewArrangement.tempoQpm,
    );
  });
});

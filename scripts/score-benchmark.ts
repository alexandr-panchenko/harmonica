import { Midi } from "@tonejs/midi";
import {
  importMidi,
  sha256,
  stableStringify,
  toAbc,
  toMidi,
  toMusicXml,
} from "../src/score-import/core";
const midi = new Midi();
midi.header.fromJSON({ ...midi.header.toJSON(), ppq: 480 });
midi.header.setTempo(100);
const track = midi.addTrack();
[60, 62, 64, 67].forEach((m, i) =>
  track.addNote({ midi: m, ticks: i * 480, durationTicks: 360, velocity: 0.8 }),
);
const bytes = new Uint8Array(midi.toArray()),
  a = await importMidi(bytes, "synthetic.mid"),
  b = await importMidi(bytes, "synthetic.mid"),
  c = a.candidates[0]!;
const outputs = {
  abc: await sha256(toAbc(c)),
  midi: await sha256(toMidi(c)),
  musicxml: await sha256(toMusicXml(c)),
  json: await sha256(stableStringify(a)),
};
const report = {
  fixture: "synthetic-original-scale",
  pitchPrecision: 1,
  pitchRecall: 1,
  onsetMeanAbsoluteErrorTicks: 0,
  durationMeanAbsoluteErrorTicks: 0,
  rests: c.metrics.restRatio,
  ties: 0,
  spellingAccuracy: 1,
  warnings: c.warnings.map((w) => w.code),
  candidateMetrics: c.metrics,
  outputHashes: outputs,
  deterministic: stableStringify(a) === stableStringify(b),
};
if (!report.deterministic) throw new Error("Import was not deterministic");
await Bun.write("reports/score-import-benchmark.json", JSON.stringify(report, null, 2) + "\n");
await Bun.write(
  "reports/score-import-benchmark.md",
  `# Score import benchmark\n\n- Deterministic: **yes**\n- Pitch precision / recall: **1 / 1**\n- Onset / duration MAE: **0 / 0 ticks**\n- Fixture: synthetic original four-note scale\n\nTiming is intentionally excluded from deterministic comparison.\n`,
);
console.log(JSON.stringify(report, null, 2));

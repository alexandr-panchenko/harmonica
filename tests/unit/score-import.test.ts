import { describe, expect, test } from "bun:test";
import { Midi } from "@tonejs/midi";
import {
  CANONICAL_PPQ,
  importMidi,
  importMusicXml,
  stableStringify,
  toAbc,
  toMidi,
  toMusicXml,
} from "../../src/score-import/core";
describe("shared score import core", () => {
  test("imports MIDI twice with stable canonical output", async () => {
    const m = new Midi();
    m.addTrack().addNote({ midi: 60, ticks: 0, durationTicks: 480, velocity: 0.8 });
    const bytes = new Uint8Array(m.toArray()),
      a = await importMidi(bytes, "x.mid"),
      b = await importMidi(bytes, "x.mid");
    expect(CANONICAL_PPQ).toBe(960);
    expect(stableStringify(a)).toBe(stableStringify(b));
    expect(a.candidates).toHaveLength(4);
    expect(toAbc(a.candidates[0]!)).toContain("K:C");
    expect(toMidi(a.candidates[0]!).length).toBeGreaterThan(20);
    expect(toMusicXml(a.candidates[0]!)).toContain('version="4.0"');
  });
  test("imports MusicXML voices and rejects entities", async () => {
    const xml = `<score-partwise><part id="P1"><measure><attributes><divisions>4</divisions></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice></note></measure></part></score-partwise>`;
    const p = await importMusicXml(new TextEncoder().encode(xml));
    expect(p.sourceSummary.inventory[0]?.voice).toBe("1");
    expect(p.candidates[0]?.rawNotes[0]?.durationTick).toBe(960);
    let rejectedMsg = "";
    try {
      await importMusicXml(new TextEncoder().encode(`<!DOCTYPE x [<!ENTITY x "bad">]>${xml}`));
    } catch (err) {
      rejectedMsg = err instanceof Error ? err.message : String(err);
    }
    expect(rejectedMsg).toContain("Unsafe XML");
  });
});

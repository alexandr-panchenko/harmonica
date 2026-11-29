import { describe, expect, it } from "bun:test";
import { RecordingContext } from "canvas-ir";
import {
  computePianoRollLayout,
  drawPianoRollBarToCanvasIr,
  drawPianoRollGridToCanvasIr,
  pianoRollPointToMidiAndTick,
  snapDurationTick,
} from "../../src/canvas-workbench/pianoRollCanvas";
import type { EditableArrangement } from "../../src/score-editor/editorTypes";

function makeArrangement(): EditableArrangement {
  return {
    id: "arr-test",
    title: "Test Melody",
    meter: { numerator: 4, denominator: 4 },
    tempoQpm: 120,
    key: { tonic: "C", mode: "major", prefer: "sharps" },
    canonicalPpq: 960,
    events: [
      {
        id: "e1",
        kind: "note",
        startTick: 0,
        durationTick: 960,
        midi: 60,
        sourceEventIds: [],
        warnings: [],
        origin: "imported",
      },
      {
        id: "e2",
        kind: "note",
        startTick: 960,
        durationTick: 960,
        midi: 64,
        sourceEventIds: [],
        warnings: [],
        origin: "imported",
      },
      {
        id: "e3",
        kind: "note",
        startTick: 1920,
        durationTick: 1920,
        midi: 67,
        sourceEventIds: [],
        warnings: [],
        origin: "imported",
      },
    ],
  };
}

describe("pianoRollCanvas layout and coordinate mapping", () => {
  it("computes deterministic MIDI bars with monotonic pitch rows and right-edge handles", () => {
    const arr = makeArrangement();
    const layout = computePianoRollLayout(arr, { x: 72, y: 64, width: 896, height: 244 });

    expect(layout.bars.length).toBe(3);
    expect(layout.maxMidi - layout.minMidi + 1).toBeGreaterThanOrEqual(16);

    const c4 = layout.barByEventId.get("e1")!;
    const e4 = layout.barByEventId.get("e2")!;
    const g4 = layout.barByEventId.get("e3")!;

    // Higher MIDI pitch sits higher on the canvas (smaller Y)
    expect(g4.y).toBeLessThan(e4.y);
    expect(e4.y).toBeLessThan(c4.y);
    // Half note (1920 ticks) is wider than quarter note (960 ticks)
    expect(g4.width).toBeGreaterThan(e4.width * 1.8);
    expect(g4.handleX).toBeGreaterThan(g4.x);
  });

  it("maps grid points back to exact chromatic MIDI pitches and quantized ticks", () => {
    const arr = makeArrangement();
    const layout = computePianoRollLayout(arr, { x: 72, y: 64, width: 896, height: 244 });
    const e4 = layout.barByEventId.get("e2")!;

    const mapped = pianoRollPointToMidiAndTick(layout, e4.x + 2, e4.y + e4.height / 2);
    expect(mapped).not.toBeNull();
    expect(mapped!.midi).toBe(64);
    expect(mapped!.tick).toBe(960);

    // Points outside grid return null
    expect(pianoRollPointToMidiAndTick(layout, layout.x + 5, e4.y)).toBeNull();
  });

  it("snaps raw tick durations to clean musical presets", () => {
    expect(snapDurationTick(260)).toBe(240);
    expect(snapDurationTick(500)).toBe(480);
    expect(snapDurationTick(910)).toBe(960);
    expect(snapDurationTick(1850)).toBe(1920);
  });

  it("records CanvasIR grid and MIDI bar primitives without errors", () => {
    const arr = makeArrangement();
    const layout = computePianoRollLayout(arr, { x: 72, y: 64, width: 896, height: 244 });
    const rec = new RecordingContext({
      measureText: (text) => ({
        width: text.length * 6,
        actualBoundingBoxLeft: 0,
        actualBoundingBoxRight: text.length * 6,
        actualBoundingBoxAscent: 9,
        actualBoundingBoxDescent: 3,
        fontBoundingBoxAscent: 10,
        fontBoundingBoxDescent: 3,
      }),
    });
    const theme = {
      dark: false,
      textCol: "#1f2421",
      mutedCol: "#5e6560",
      borderCol: "#d5d2c8",
      accentCol: "#1b5293",
      playingCol: "#15803d",
      warnCol: "#c2410c",
    };

    drawPianoRollGridToCanvasIr(rec, layout, theme);
    for (const bar of layout.bars) {
      drawPianoRollBarToCanvasIr(rec, layout, bar, {
        theme,
        isSelected: bar.eventId === "e1",
        isPlaying: false,
        isOutOfRange: false,
      });
    }

    expect(rec.getDocument().ops.length).toBeGreaterThan(20);
  });
});

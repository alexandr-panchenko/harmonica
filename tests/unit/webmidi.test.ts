import { describe, expect, test } from "bun:test";
import {
  type ActiveMidiNote,
  type CompletedMidiNote,
  type MidiAccessLike,
  type MidiInputPortLike,
  parseMidiMessage,
  WebMidiInput,
} from "../../src/audio/WebMidiInput";

function createFakePort(id: string, name: string, manufacturer = "TestCo"): MidiInputPortLike {
  return {
    id,
    name,
    manufacturer,
    state: "connected",
    onmidimessage: null,
  };
}

describe("WebMIDI message parser", () => {
  test("parses Note On, Note On velocity=0 as Note Off, Note Off, and All Notes Off", () => {
    const on = parseMidiMessage(new Uint8Array([0x92, 60, 100]), 1200);
    expect(on).toEqual({
      type: "noteon",
      channel: 2,
      midi: 60,
      velocity: 100,
      velocityNormalized: Number((100 / 127).toFixed(3)),
      timestampMs: 1200,
    });

    const velZeroOff = parseMidiMessage(new Uint8Array([0x92, 60, 0]), 1500);
    expect(velZeroOff).toEqual({
      type: "noteoff",
      channel: 2,
      midi: 60,
      velocity: 0,
      velocityNormalized: 0,
      timestampMs: 1500,
    });

    const explicitOff = parseMidiMessage(new Uint8Array([0x80, 64, 64]), 1800);
    expect(explicitOff).toEqual({
      type: "noteoff",
      channel: 0,
      midi: 64,
      velocity: 64,
      velocityNormalized: Number((64 / 127).toFixed(3)),
      timestampMs: 1800,
    });

    const allNotesOff = parseMidiMessage(new Uint8Array([0xb1, 123, 0]), 2000);
    expect(allNotesOff).toEqual({
      type: "allnotesoff",
      channel: 1,
      timestampMs: 2000,
    });

    const allSoundOff = parseMidiMessage(new Uint8Array([0xb0, 120, 0]), 2100);
    expect(allSoundOff).toEqual({
      type: "allnotesoff",
      channel: 0,
      timestampMs: 2100,
    });
  });

  test("ignores realtime clock, active sensing, unrelated CC, and malformed packets", () => {
    expect(parseMidiMessage(null, 100)).toBeNull();
    expect(parseMidiMessage(new Uint8Array([]), 100)).toBeNull();
    expect(parseMidiMessage(new Uint8Array([0xf8]), 100)).toBeNull(); // MIDI Clock
    expect(parseMidiMessage(new Uint8Array([0xfe]), 100)).toBeNull(); // Active Sensing
    expect(parseMidiMessage(new Uint8Array([0x3c, 0x40, 0x64]), 100)).toBeNull(); // Data byte first
    expect(parseMidiMessage(new Uint8Array([0xb0, 64, 127]), 100)).toBeNull(); // Sustain pedal CC
  });
});

describe("WebMidiInput controller", () => {
  test("reports unsupported cleanly when requestMIDIAccess is unavailable", async () => {
    const midi = new WebMidiInput({ requestMIDIAccess: null });
    expect(midi.getSnapshot().status).toBe("unsupported");
    const snap = await midi.connect();
    expect(snap.status).toBe("unsupported");
    expect(snap.errorMessage).toContain("not supported");
  });

  test("handles permission denial cleanly", async () => {
    const midi = new WebMidiInput({
      requestMIDIAccess: () => {
        const err = new Error("MIDI permission denied by user");
        err.name = "SecurityError";
        return Promise.reject(err);
      },
    });
    const snap = await midi.connect();
    expect(snap.status).toBe("denied");
    expect(snap.errorMessage).toContain("denied");
  });

  test("connects ports, tracks held notes, calculates exact duration, and supports device filtering", async () => {
    const portA = createFakePort("dev-a", "Keystation 49", "M-Audio");
    const portB = createFakePort("dev-b", "Melodica MIDI", "Suzuki");
    const inputs = new Map<string, MidiInputPortLike>([
      [portA.id, portA],
      [portB.id, portB],
    ]);
    const access: MidiAccessLike = { inputs, onstatechange: null };

    const noteOns: ActiveMidiNote[] = [];
    const noteOffs: CompletedMidiNote[] = [];
    let clock = 1000;

    const midi = new WebMidiInput({
      requestMIDIAccess: () => Promise.resolve(access),
      now: () => clock,
      callbacks: {
        onNoteOn: (n) => noteOns.push(n),
        onNoteOff: (n) => noteOffs.push(n),
      },
    });

    const connected = await midi.connect();
    expect(connected.status).toBe("connected");
    expect(connected.devices.length).toBe(2);
    expect(portA.onmidimessage).not.toBeNull();
    expect(portB.onmidimessage).not.toBeNull();

    // Play C4 on portA and E4 on portB simultaneously
    portA.onmidimessage?.({ data: new Uint8Array([0x90, 60, 96]), timeStamp: 1000 });
    portB.onmidimessage?.({ data: new Uint8Array([0x90, 64, 110]), timeStamp: 1050 });
    expect(midi.getSnapshot().activeNotes.map((n) => n.midi)).toEqual([60, 64]);

    // Release C4 after 240ms
    portA.onmidimessage?.({ data: new Uint8Array([0x80, 60, 0]), timeStamp: 1240 });
    expect(midi.getSnapshot().activeNotes.map((n) => n.midi)).toEqual([64]);
    expect(noteOffs.length).toBe(1);
    expect(noteOffs[0]!.midi).toBe(60);
    expect(noteOffs[0]!.durationMs).toBe(240);

    // Selecting only portA releases held notes from portB and unbinds portB
    clock = 1300;
    midi.selectDevice("dev-a");
    expect(midi.getSnapshot().selectedDeviceId).toBe("dev-a");
    expect(midi.getSnapshot().activeNotes.length).toBe(0);
    expect(portB.onmidimessage).toBeNull();
    expect(portA.onmidimessage).not.toBeNull();

    // Hot-plug a third device via onstatechange
    const portC = createFakePort("dev-c", "Launchkey Mini");
    inputs.set(portC.id, portC);
    access.onstatechange?.({});
    expect(midi.getSnapshot().devices.length).toBe(3);

    // All Notes Off clears held notes cleanly
    portA.onmidimessage?.({ data: new Uint8Array([0x90, 67, 88]), timeStamp: 1400 });
    expect(midi.getSnapshot().activeNotes.length).toBe(1);
    portA.onmidimessage?.({ data: new Uint8Array([0xb0, 123, 0]), timeStamp: 1650 });
    expect(midi.getSnapshot().activeNotes.length).toBe(0);
    expect(noteOffs.at(-1)?.midi).toBe(67);
    expect(noteOffs.at(-1)?.durationMs).toBe(250);

    // Disconnect cleans up port listeners
    midi.disconnect();
    expect(midi.getSnapshot().status).toBe("idle");
    expect(portA.onmidimessage).toBeNull();
    expect(access.onstatechange).toBeNull();
  });

  test("supports direct message injection for deterministic virtual MIDI bridges", () => {
    const noteOns: ActiveMidiNote[] = [];
    const noteOffs: CompletedMidiNote[] = [];
    const midi = new WebMidiInput({
      requestMIDIAccess: null,
      callbacks: {
        onNoteOn: (n) => noteOns.push(n),
        onNoteOff: (n) => noteOffs.push(n),
      },
    });
    midi.injectMessage(new Uint8Array([0x90, 72, 120]), "sim", 500);
    midi.injectMessage(new Uint8Array([0x90, 72, 0]), "sim", 850);
    expect(noteOns.length).toBe(1);
    expect(noteOns[0]!.midi).toBe(72);
    expect(noteOffs.length).toBe(1);
    expect(noteOffs[0]!.durationMs).toBe(350);
  });
});

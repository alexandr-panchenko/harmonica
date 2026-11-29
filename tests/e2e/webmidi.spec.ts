import { expect, test, type Page } from "@playwright/test";

async function installMockWebMidi(page: Page) {
  await page.addInitScript(() => {
    type MidiEvent = { data: Uint8Array; timeStamp: number };
    type MockPort = {
      id: string;
      name: string;
      manufacturer: string;
      state: string;
      onmidimessage: ((event: MidiEvent) => void) | null;
    };

    const port1: MockPort = {
      id: "mock-midi-1",
      name: "Keystation 49 MK3",
      manufacturer: "M-Audio",
      state: "connected",
      onmidimessage: null,
    };
    const port2: MockPort = {
      id: "mock-midi-2",
      name: "Melodica MIDI Pro",
      manufacturer: "Suzuki",
      state: "connected",
      onmidimessage: null,
    };
    const inputs = new Map<string, MockPort>([
      [port1.id, port1],
      [port2.id, port2],
    ]);

    const access = {
      inputs,
      onstatechange: null as ((event: unknown) => void) | null,
    };

    Object.defineProperty(navigator, "requestMIDIAccess", {
      configurable: true,
      value: () => Promise.resolve(access),
    });

    (
      window as unknown as {
        __emitTestMidi: (bytes: number[], deviceId?: string) => void;
      }
    ).__emitTestMidi = (bytes: number[], deviceId = "mock-midi-1") => {
      const port = inputs.get(deviceId);
      port?.onmidimessage?.({
        data: new Uint8Array(bytes),
        timeStamp: performance.now(),
      });
    };
  });
}

test("WebMIDI connects in Trainer (Find a Note) and evaluates live MIDI keyboard note-on/off", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop WebMIDI journey");
  await installMockWebMidi(page);
  await page.goto("./");

  await page.getByRole("button", { name: /Find a note/i }).click();
  await page.getByTestId("input-source-midi").click();
  await expect(page.getByTestId("trainer-webmidi-deck")).toBeVisible();

  await page.getByTestId("trainer-connect-midi-btn").click();
  await expect(page.getByTestId("trainer-midi-device-select")).toBeVisible();
  await expect(page.getByTestId("trainer-midi-status")).toContainText("2 inputs connected");

  // Hold C4 (MIDI 60) with velocity 104 and verify live MIDI status updates
  await page.evaluate(() => {
    const emit = (window as unknown as { __emitTestMidi: (b: number[]) => void }).__emitTestMidi;
    emit([0x90, 60, 104]);
  });
  await expect(page.getByTestId("trainer-midi-status")).toContainText("Playing C4 (vel 104)");

  // Release C4 and verify trainer feedback updated (hit or directional feedback)
  await page.evaluate(() => {
    const emit = (window as unknown as { __emitTestMidi: (b: number[]) => void }).__emitTestMidi;
    emit([0x80, 60, 0]);
  });
  await expect(page.getByTestId("trainer-midi-status")).toContainText("MIDI ready");
  await expect(page.locator(".practice-feedback")).not.toContainText("Read the staff, then play");

  // Disconnect MIDI cleanly
  await page.getByTestId("trainer-disconnect-midi-btn").click();
  await expect(page.getByTestId("trainer-connect-midi-btn")).toBeVisible();
});

test("WebMIDI feeds Improvisation Studio (MIDI Keyboard) and CanvasIR 2D Board instrument card", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop WebMIDI studio journey");
  await installMockWebMidi(page);
  await page.goto("tools/score-import/");

  // Open Improvisation Studio and select MIDI Keyboard
  await page.getByTestId("workbench-stage-improvise-btn").click();
  await expect(page.getByTestId("improvisation-workspace")).toBeVisible();
  await page.getByTestId("improv-instrument-select").selectOption("midi-keyboard-49");

  // Connect WebMIDI and play a C-major pentatonic phrase (C4, D4, E4, C4)
  await page.getByTestId("improv-connect-midi-btn").click();
  await expect(page.getByTestId("improv-midi-status")).toContainText("MIDI live (2)");

  await page.evaluate(() => {
    const emit = (window as unknown as { __emitTestMidi: (b: number[]) => void }).__emitTestMidi;
    emit([0x90, 60, 100]);
  });
  await expect(page.getByTestId("improv-midi-status")).toContainText("MIDI: C4 (v100)");

  await page.evaluate(() => {
    const emit = (window as unknown as { __emitTestMidi: (b: number[]) => void }).__emitTestMidi;
    emit([0x80, 60, 0]);
    emit([0x90, 62, 95]);
    emit([0x80, 62, 0]);
    emit([0x90, 64, 110]);
    emit([0x80, 64, 0]);
    emit([0x90, 60, 105]);
    emit([0x80, 60, 0]);
  });
  await expect(page.getByTestId("improv-midi-status")).toContainText("MIDI live (2)");

  // Send the MIDI-played phrase into Score Editor, then open CanvasIR 2D Board and verify live HUD MIDI
  await page.getByTestId("improv-send-phrase-to-editor-btn").click();
  await page.getByTestId("workbench-stage-canvas-btn").click();
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible();

  await page.getByTestId("canvas-webmidi-btn").click();
  await expect(page.getByTestId("canvas-webmidi-btn")).toContainText("MIDI On (2)");

  await page.evaluate(() => {
    const emit = (window as unknown as { __emitTestMidi: (b: number[]) => void }).__emitTestMidi;
    emit([0x90, 67, 112]);
  });
  await expect(page.getByTestId("canvas-webmidi-btn")).toContainText("MIDI: G4");

  await page.evaluate(() => {
    const emit = (window as unknown as { __emitTestMidi: (b: number[]) => void }).__emitTestMidi;
    emit([0x80, 67, 0]);
  });
  await expect(page.getByTestId("canvas-webmidi-btn")).toContainText("MIDI On (2)");
});

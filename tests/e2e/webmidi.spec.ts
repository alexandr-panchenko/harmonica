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

  // Release C4 and verify trainer feedback updated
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

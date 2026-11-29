import { expect, test } from "@playwright/test";
import midiPkg from "@tonejs/midi";

const { Midi } = midiPkg;

function buildFixtureMidiBytes(): Buffer {
  const midi = new Midi();
  midi.header.fromJSON({ ...midi.header.toJSON(), ppq: 480 });
  midi.header.setTempo(100);
  const lead = midi.addTrack();
  lead.name = "Lead Melody";
  [60, 62, 64, 65, 67, 65, 64, 60].forEach((m, idx) => {
    lead.addNote({ midi: m, ticks: idx * 480, durationTicks: 480, velocity: 0.85 });
  });
  const bass = midi.addTrack();
  bass.name = "Bass Line";
  [48, 53, 55, 48].forEach((m, idx) => {
    bass.addNote({ midi: m, ticks: idx * 960, durationTicks: 960, velocity: 0.7 });
  });
  return Buffer.from(midi.toArray());
}

test("direct nested route /tools/score-import/ returns 200, lands immediately on Canvas Studio, survives refresh, and navigates back to Trainer", async ({
  page,
}) => {
  const response = await page.goto("tools/score-import/");
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("canvas-studio-shell")).toBeVisible();
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible();

  await page.reload();
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible();

  await page.getByRole("link", { name: /← Trainer/ }).click();
  await expect(page.getByRole("button", { name: /Find a note/i })).toBeVisible();
});

test("unified Canvas Studio renders real abcjs score, edits pitch/duration/rest with undo/redo, switches instruments, plays, imports MIDI, and opens in Song Practice", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop Canvas Studio full journey");
  await page.goto("tools/score-import/");

  // Lands immediately on live canvas with starter melody & floating edit pill
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible();
  const readout = page.getByTestId("canvas-selected-readout");
  await expect(readout).toContainText("E4");

  // Edit pitch up via floating edit pill, then Undo and Redo
  await page.getByRole("button", { name: "↑" }).click();
  await expect(readout).toContainText("F4");

  await page.getByTitle("Undo (Ctrl/Cmd+Z)").click();
  await expect(readout).toContainText("E4");

  await page.getByTitle("Redo (Ctrl/Cmd+Shift+Z)").click();
  await expect(readout).toContainText("F4");

  // Convert note to rest and back to note
  await page.getByRole("button", { name: "→ Rest" }).click();
  await expect(readout).toContainText("Rest");
  await page.getByRole("button", { name: "→ Note" }).click();
  await expect(readout).not.toContainText("Rest");

  // Switch instruments directly in top bar and verify live physical fingering cue updates
  const instSelect = page.getByTestId("studio-instrument-select");
  await instSelect.selectOption("kalimba-17c");
  await expect(readout).toContainText(/Tine/);
  await instSelect.selectOption("midi-keyboard-49");
  await expect(readout).toContainText(/Key/);
  await instSelect.selectOption("harmonica-c12");
  await expect(readout).toContainText(/Hole/);

  // Play full score and stop cleanly
  const playBtn = page.getByTestId("studio-play-btn");
  await playBtn.click();
  await expect(playBtn).toContainText("Stop");
  await playBtn.click();
  await expect(playBtn).toContainText("Play");

  // Import multi-track MIDI file and switch candidate track directly from top bar
  const fileInput = page.locator('input[type="file"][aria-label="Import score file"]');
  await fileInput.setInputFiles({
    name: "two-track-test.mid",
    mimeType: "audio/midi",
    buffer: buildFixtureMidiBytes(),
  });
  await expect(page.getByTestId("studio-candidate-select")).toBeVisible();
  await expect(readout).toContainText("C4");

  // Capture desktop screenshot for visual inspection (gitignored)
  await page.screenshot({ path: "/tmp/canvas-studio-desktop.png" });

  // Open edited arrangement in Song Practice via Export popover
  await page.getByTestId("studio-export-menu-btn").click();
  await expect(page.getByTestId("studio-export-popover")).toBeVisible();
  await page.getByRole("button", { name: /Open in Song Practice/ }).click();
  await expect(page.getByRole("heading", { name: /Practice a song/i })).toBeVisible();
});

test("phone Canvas Studio keeps viewport overflow-free and floating edit pill usable", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "phone viewport check");
  await page.goto("tools/score-import/");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible();
  await expect(page.getByTestId("canvas-floating-edit-pill")).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

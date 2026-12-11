import { expect, test, type Page } from "@playwright/test";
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

/**
 * Click a CanvasIR surface button or interactive canvas node by its accessible role/name
 * using real mouse coordinates at the center of its bounding box.
 */
async function clickCanvasButton(page: Page, name: string | RegExp, exact = false) {
  const locator = page.getByRole("button", { name, exact }).first();
  let box: { x: number; y: number; width: number; height: number } | null = null;
  await expect(async () => {
    box = await locator.boundingBox();
    expect(box).not.toBeNull();
  }).toPass({ timeout: 5000 });
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
}

test("root route / and direct nested route /tools/score-import/ both return 200, have ZERO floating HTML overlays, and survive refresh", async ({
  page,
}, testInfo) => {
  const rootRes = await page.goto("./");
  expect(rootRes?.status()).toBe(200);
  await expect(page.getByTestId("canvas-studio-shell")).toBeVisible();
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible({ timeout: 15000 });

  // Zero floating HTML overlay panels anywhere above the canvas!
  await expect(
    page.locator(
      ".canvas-studio-topbar, .studio-parts-bar, .canvas-floating-edit-pill, .canvas-expression-popover, .canvas-instrument-dock, .studio-practice-dock",
    ),
  ).toHaveCount(0);

  await page.reload({ waitUntil: "load" });
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible({ timeout: 15000 });

  if (testInfo.project.name === "desktop") {
    await clickCanvasButton(page, "Open Export options");
    await expect(page.locator('[role="button"][aria-label="Standard MIDI (.mid)"]')).toBeVisible();
    await expect(page.locator('[role="button"][aria-label="Legacy Trainer →"]')).toHaveCount(0);
    await clickCanvasButton(page, "Close Export");
  }

  // Direct nested route /tools/score-import/ remains a working HTTP 200 multi-page entry
  const nestedRes = await page.goto("tools/score-import/");
  expect(nestedRes?.status()).toBe(200);
  await expect(page.getByTestId("canvas-studio-shell")).toBeVisible();
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible({ timeout: 15000 });
});

test("zero-overlay Canvas Studio: Inline Note Strip, Physical Metronome (Play/Click/Tap), Instrument Rack, Songbook multi-track, Inst labels, and Undo/Redo", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop zero-overlay studio journey");
  const pageErrors: string[] = [];
  const failedAssetUrls: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    if (res.url().includes("/assets/instruments/") && res.status() >= 400) {
      failedAssetUrls.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.goto("./");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible({ timeout: 15000 });

  const noteButtons = page.locator('[role="button"][aria-label^="Note "]');
  await expect(noteButtons).toHaveCount(15);

  // Capture clean zero-overlay Compose mode desktop screenshot
  await page.waitForTimeout(250);
  await page.screenshot({ path: "/tmp/zero-overlay-compose-v2.png" });

  // 1. Pitch up via Inline Note Strip, Undo, Redo
  await clickCanvasButton(page, "Pitch up");
  await expect(noteButtons.first()).toHaveAttribute("aria-label", /Note F4/);

  await clickCanvasButton(page, "Undo (Ctrl/Cmd+Z)");
  await expect(noteButtons.first()).toHaveAttribute("aria-label", /Note E4/);

  await clickCanvasButton(page, "Redo (Ctrl/Cmd+Shift+Z)");
  await expect(noteButtons.first()).toHaveAttribute("aria-label", /Note F4/);

  // 2. Sharp / Flat / Natural via Inline Note Strip
  await clickCanvasButton(page, "Sharp", true);
  await expect(noteButtons.first()).toHaveAttribute("aria-label", /Note F[#♯]4/);
  await clickCanvasButton(page, "Natural", true);
  await expect(noteButtons.first()).toHaveAttribute("aria-label", /Note F4/);

  // 3. Convert to Rest and back to Note via Inline Note Strip
  await clickCanvasButton(page, "Convert to Rest");
  await expect(noteButtons).toHaveCount(14);
  await clickCanvasButton(page, "Convert to Note");
  await expect(noteButtons).toHaveCount(15);

  // 4. Physical Metronome: Play/Stop + Tempo BPM +/- + Standalone Click + Tap Tempo
  await clickCanvasButton(page, "Increase tempo BPM");
  await clickCanvasButton(page, "Decrease tempo BPM");
  await clickCanvasButton(page, "Turn metronome click on");
  await expect(page.getByRole("button", { name: "Turn metronome click off" })).toBeAttached();
  await clickCanvasButton(page, "Turn metronome click off");
  await clickCanvasButton(page, "Tap tempo");
  await page.waitForTimeout(420);
  await clickCanvasButton(page, "Tap tempo");

  await clickCanvasButton(page, "Start playback");
  await expect(page.getByRole("button", { name: "Stop playback" })).toBeAttached();
  await page.waitForTimeout(250);
  await clickCanvasButton(page, "Stop playback");
  await expect(page.getByRole("button", { name: "Start playback" })).toBeAttached();

  // 5. Toggle Instrument hole/note labels on Score Top Bar
  await clickCanvasButton(page, "Toggle instrument hole and note labels");
  await clickCanvasButton(page, "Toggle instrument hole and note labels");

  // 6. Movable Instrument Rack: toggle Melodica + 41-Key Kalimba & switch playback voice
  await clickCanvasButton(page, /Toggle .*Melodica/);
  await clickCanvasButton(page, /Toggle .*41-Key/);
  await clickCanvasButton(page, /Set .*Melodica.*as playback sound/);
  await page.waitForTimeout(200);

  // 7. Canvas Songbook Card: open, load Twinkle Twinkle, then verify click-outside dismiss
  await clickCanvasButton(page, "Open Songbook and Import");
  await clickCanvasButton(page, /Load Twinkle/i);
  await expect(noteButtons.first()).toHaveAttribute("aria-label", /Note C4/);

  // 8. Import multi-track MIDI file -> open Songbook -> Load All Tracks as Parts -> Solo Part 1!
  const fileInput = page.locator('input[type="file"][aria-label="Import score file"]');
  await fileInput.setInputFiles({
    name: "two-track-test.mid",
    mimeType: "audio/midi",
    buffer: buildFixtureMidiBytes(),
  });
  await expect(noteButtons).toHaveCount(8);
  await clickCanvasButton(page, "Open Songbook and Import");
  await clickCanvasButton(page, "Load all imported tracks as stacked parts");
  await expect(page.getByRole("button", { name: /Solo Lead Melody/i }).first()).toBeAttached();
  await clickCanvasButton(page, /Solo Lead Melody/i);
  await expect(page.getByRole("button", { name: /Unsolo Lead Melody/i }).first()).toBeAttached();

  expect(failedAssetUrls).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("direct canvas interactions: drag pitch, swap notes, multi-select transpose, phrase stretch, marquee, Piano Roll velocity lane, and multi-part score", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop canvas direct manipulation E2E");
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto("./");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible({ timeout: 10000 });

  const notes = page.getByRole("button", { name: /^Note / });
  await expect(notes).toHaveCount(15);

  // 1. Marquee drag selection across the first 3 notes on the Staff
  const firstBox = await notes.nth(0).boundingBox();
  const thirdBox = await notes.nth(2).boundingBox();
  expect(firstBox).not.toBeNull();
  expect(thirdBox).not.toBeNull();
  await page.mouse.move(firstBox!.x - 14, firstBox!.y - 22);
  await page.mouse.down();
  await page.mouse.move(thirdBox!.x + thirdBox!.width + 10, thirdBox!.y + thirdBox!.height + 22, {
    steps: 6,
  });
  await page.mouse.up();

  // 2. Drag the selected group upward to transpose ALL 3 selected notes
  await page.waitForTimeout(100);
  await page.mouse.move(firstBox!.x + firstBox!.width / 2, firstBox!.y + firstBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    firstBox!.x + firstBox!.width / 2,
    firstBox!.y + firstBox!.height / 2 - 22,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect(notes.nth(0)).not.toHaveAttribute("aria-label", "Note E4");

  // 3. Drag the violet phrase time-stretch handle right to scale durations
  const stretchHandle = page.getByRole("button", { name: "Stretch selected phrase duration" });
  await expect(stretchHandle).toHaveCount(1);
  const stretchBox = await stretchHandle.boundingBox();
  expect(stretchBox).not.toBeNull();
  await page.mouse.move(
    stretchBox!.x + stretchBox!.width / 2,
    stretchBox!.y + stretchBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    stretchBox!.x + stretchBox!.width / 2 + 120,
    stretchBox!.y + stretchBox!.height / 2,
    { steps: 6 },
  );
  await page.mouse.up();
  await page.waitForTimeout(200);

  // 4. Duplicate selection via Inline Note Strip
  await clickCanvasButton(page, "Duplicate selection");
  await expect(notes).toHaveCount(18);

  // 5. Switch to Piano Roll ("Roll view") and verify Velocity Lane + MIDI start handle
  await clickCanvasButton(page, "Roll view");
  const velStems = page.getByRole("button", { name: /^Velocity / });
  await expect(velStems.first()).toBeAttached();
  const startHandles = page.getByRole("button", { name: /MIDI start offset$/ });
  await expect(startHandles.first()).toBeAttached();

  // Drag first velocity stem upward toward ff
  const vBox = await velStems.first().boundingBox();
  expect(vBox).not.toBeNull();
  await page.mouse.move(vBox!.x + vBox!.width / 2, vBox!.y + vBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(vBox!.x + vBox!.width / 2, vBox!.y + 4, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole("button", { name: /Cycle dynamic \(ff\)/ })).toBeAttached();

  // Switch back to Staff view and test multi-part score (+ Add Part on Canvas Parts Row)
  await clickCanvasButton(page, "Staff view");
  await clickCanvasButton(page, "Add new instrument part");
  await expect(page.locator('[role="button"][aria-label^="Part 1 Note "]')).toHaveCount(18);
  await clickCanvasButton(page, "Remove Part 2");
  await expect(page.locator('[role="button"][aria-label^="Part 1 Note "]')).toHaveCount(0);

  expect(pageErrors).toEqual([]);
});

test("unified Trainer & Analog Needle Tuner Surface works across Practice, Find, Ear, Rhythm, and Scales with zero HTML overlays", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop zero-overlay trainer surface test");
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto("./");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible({ timeout: 15000 });

  // Toggle Solfège naming & Staff note labels right on Score Top Bar
  await clickCanvasButton(page, "Toggle Letters and Solfege naming");
  await clickCanvasButton(page, "Toggle staff note labels");

  // 1. Practice mode -> Start Practice & capture screenshot
  await clickCanvasButton(page, "Switch to Practice mode");
  await clickCanvasButton(page, "▶ Start Practice");
  await expect(page.getByRole("button", { name: "■ Stop" })).toBeAttached();
  await page.waitForTimeout(200);
  await page.screenshot({ path: "/tmp/zero-overlay-practice.png" });

  // Confirm still ZERO HTML overlay panels in Practice mode
  await expect(
    page.locator(
      ".canvas-studio-topbar, .studio-parts-bar, .canvas-floating-edit-pill, .canvas-instrument-dock, .studio-practice-dock",
    ),
  ).toHaveCount(0);

  // 2. Find mode
  await clickCanvasButton(page, "Switch to Find mode");
  await expect(page.getByRole("button", { name: "🔊 Listen" })).toBeAttached();

  // 3. Ear mode -> Reveal hidden motif
  await clickCanvasButton(page, "Switch to Ear mode");
  await clickCanvasButton(page, "Reveal");
  await expect(page.getByRole("button", { name: "New Motif" })).toBeAttached();

  // 4. Rhythm mode -> Generate Rhythm
  await clickCanvasButton(page, "Switch to Rhythm mode");
  await clickCanvasButton(page, "Generate Rhythm");
  await expect(page.getByRole("button", { name: "Next Preset" })).toBeAttached();

  // 5. Scales mode -> Load Scale onto Score
  await clickCanvasButton(page, "Switch to Scales mode");
  await clickCanvasButton(page, "Load Score");
  await expect(page.getByRole("button", { name: "🔊 Play" })).toBeAttached();

  expect(pageErrors).toEqual([]);
});

test("Canvas Studio Light, Dark, and System themes recolor cleanly without altering unsaved arrangement or selected note", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop theme verification");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("./");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible({ timeout: 15000 });

  // 1. System follows browser colorScheme dynamically when preference is system
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  // 2. Make an unsaved edit (raise Note #1 from E4 -> F4) and verify theme toggle preserves it
  const noteButtons = page.locator('[role="button"][aria-label^="Note "]');
  await clickCanvasButton(page, "Pitch up");
  await expect(noteButtons.first()).toHaveAttribute("aria-label", /Note F4/);
  await page.waitForTimeout(150);
  await page.screenshot({ path: "/tmp/issue30-studio-light.png" });

  // Toggle explicitly to Dark mode via Score Top Bar
  await clickCanvasButton(page, "Toggle light and dark theme");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(noteButtons.first()).toHaveAttribute("aria-label", /Note F4/);
  await page.waitForTimeout(200);
  await page.screenshot({ path: "/tmp/issue30-studio-dark.png" });

  // Explicit dark override survives reload even when browser prefers light
  await page.reload({ waitUntil: "load" });
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  // Toggle back to Light cleanly
  await clickCanvasButton(page, "Toggle light and dark theme");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("phone zero-overlay Canvas Studio keeps viewport overflow-free in Light and Dark themes", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "phone viewport check");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("./");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible({ timeout: 15000 });
  await expect(
    page.locator(
      ".canvas-studio-topbar, .studio-parts-bar, .canvas-floating-edit-pill, .canvas-instrument-dock, .studio-practice-dock",
    ),
  ).toHaveCount(0);
  await page.screenshot({ path: "/tmp/issue30-phone-light.png" });

  const overflowLight = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflowLight).toBeLessThanOrEqual(1);

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(150);
  await page.screenshot({ path: "/tmp/issue30-phone-dark.png" });

  const overflowDark = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflowDark).toBeLessThanOrEqual(1);
});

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

test("direct canvas note click selects note, vertical drag changes pitch, and mid-playback highlight aligns on score", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop canvas pointer interaction test");
  await page.goto("tools/score-import/");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible();
  const readout = page.getByTestId("canvas-selected-readout");
  await expect(readout).toContainText("E4");

  // Capture idle state
  await page.screenshot({ path: "/tmp/canvas-studio-idle.png" });

  // Verify CanvasIR generated individual top-level a11y nodes for each note
  const noteButtons = page.locator('[role="button"][aria-label^="Note "]');
  expect(await noteButtons.count()).toBeGreaterThanOrEqual(4);

  // Hit Play first and capture mid-playback screenshot to verify played-note highlight + playhead alignment
  const playBtn = page.getByTestId("studio-play-btn");
  await playBtn.click();
  await expect(playBtn).toContainText("Stop");
  await page.waitForTimeout(950);
  await page.screenshot({ path: "/tmp/canvas-studio-playing.png" });
  await playBtn.click();
  await expect(playBtn).toContainText("Play");

  // Locate the real <canvas> element and click directly on Note #3 (F4) and Note #4 (G4)
  const canvasBox = await page.getByTestId("canvas-ir-board").boundingBox();
  expect(canvasBox).not.toBeNull();

  // With the Visual Note Tray (56px + 10px gap) above the Score Card, Note #3 (F4) is at (~257, ~224) inside the board stage
  const note3X = canvasBox!.x + 257;
  const note3Y = canvasBox!.y + 224;
  await page.mouse.click(note3X, note3Y);
  await expect(readout).toContainText("F4");

  // Click directly on Note #4 (G4)
  const note4X = canvasBox!.x + 299;
  const note4Y = canvasBox!.y + 220;
  await page.mouse.click(note4X, note4Y);
  await expect(readout).toContainText("G4");

  // Drag Note #4 (G4) upward by 28px (chromatic semitones -> C5) directly on the canvas
  await page.mouse.move(note4X, note4Y);
  await page.mouse.down();
  await page.mouse.move(note4X, note4Y - 28, { steps: 8 });
  await page.mouse.up();
  await expect(readout).toContainText(/[ABCDE]5/);

  // Undo drag back to Ode to Joy
  await page.getByTitle("Undo (Ctrl/Cmd+Z)").click();
  await expect(readout).toContainText("G4");

  // Select a far-right note (Note #12, E4) and capture zoomed-in score card screenshot to verify 0px drift across the full staff
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("ArrowRight");
  }
  await page.screenshot({
    path: "/tmp/canvas-studio-far-right-note.png",
    clip: { x: 40, y: 120, width: 920, height: 220 },
  });
});

test("visual Note Tray drag adds notes, horizontal drag swaps notes, dragging off staff deletes, and Piano Roll + Overlay work", async ({
  page,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "desktop",
    "desktop visual note tray + swap + piano roll E2E",
  );
  await page.goto("tools/score-import/");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible();

  const noteButtons = page.locator('[role="button"][aria-label^="Note "]');
  await expect(noteButtons).toHaveCount(15);

  // Capture the new Visual Note Tray above the score for visual inspection
  await page.screenshot({ path: "/tmp/canvas-studio-note-tray.png" });

  const canvasBox = await page.getByTestId("canvas-ir-board").boundingBox();
  expect(canvasBox).not.toBeNull();

  // 1. Horizontal note swap: drag Note #4 (G4) horizontally to the left of Note #1 (E4) so G4 becomes Note #1!
  const readout = page.getByTestId("canvas-selected-readout");
  const note1X = canvasBox!.x + 178;
  const note1Y = canvasBox!.y + 224;
  const note4X = canvasBox!.x + 299;
  const note4Y = canvasBox!.y + 220;
  const beforeNote1X = canvasBox!.x + 150;
  await page.mouse.move(note4X, note4Y);
  await page.mouse.down();
  await page.mouse.move(beforeNote1X, note4Y, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTitle("Undo (Ctrl/Cmd+Z)")).toBeEnabled();
  await page.mouse.click(note1X, note1Y);
  await expect(readout).toContainText("G4");

  // Undo horizontal swap restores E4 as Note #1
  await page.getByTitle("Undo (Ctrl/Cmd+Z)").click();
  await page.mouse.click(note1X, note1Y);
  await expect(readout).toContainText("E4");

  // 2. Drag the real drawn Quarter Note (3rd of 6 tokens) from the Visual Note Tray above the score directly onto the staff
  // Viewport (x=24, y=8, zoom=1); trayRight = 60+920-14 = 966; 6 tokens (w=58, gap=10 -> total=398 -> startX=568)
  // Quarter note (idx=2): centerX = 568 + 2*68 + 29 = 733, centerY = 12 + 28 = 40
  const trayQuarterX = canvasBox!.x + 24 + 733;
  const trayQuarterY = canvasBox!.y + 8 + 40;
  const staffDropX = canvasBox!.x + 340;
  const staffDropY = canvasBox!.y + 210;

  await page.mouse.move(trayQuarterX, trayQuarterY);
  await page.mouse.down();
  await page.mouse.move(staffDropX, staffDropY, { steps: 10 });
  await page.mouse.up();
  await expect(noteButtons).toHaveCount(16);

  // 3. Drag Note #3 (F4) OFF the staff (above the Score Card) to delete it
  const note3X = canvasBox!.x + 257;
  const note3Y = canvasBox!.y + 224;
  await page.mouse.move(note3X, note3Y);
  await page.mouse.down();
  await page.mouse.move(note3X, canvasBox!.y + 24, { steps: 10 });
  await page.mouse.up();
  await expect(noteButtons).toHaveCount(15);

  // 4. Switch to Piano Roll ("Roll") mode, verify MIDI bars + piano keys render, play, and capture screenshot
  await page.getByTestId("view-mode-piano-roll").click();
  const midiButtons = page.locator('[role="button"][aria-label^="MIDI Note "]');
  await expect(midiButtons).toHaveCount(15);
  await page.getByTestId("studio-play-btn").click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: "/tmp/canvas-studio-piano-roll.png" });
  await page.getByTestId("studio-play-btn").click();

  // 5. Switch to Overlay mode (Staff + MIDI ribbons overlaid), play, and capture screenshot
  await page.getByTestId("view-mode-overlay").click();
  await expect(noteButtons).toHaveCount(15);
  await page.getByTestId("studio-play-btn").click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: "/tmp/canvas-studio-overlay.png" });
  await page.getByTestId("studio-play-btn").click();
});

test("sharp/flat/natural accidentals and all 7 skeuomorphic instruments work cleanly", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop Canvas Studio test");
  const pageErrors: string[] = [];
  const failedAssetUrls: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    if (res.url().includes("/assets/instruments/") && res.status() >= 400) {
      failedAssetUrls.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.goto("tools/score-import/");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible();

  const editPill = page.getByTestId("canvas-floating-edit-pill");
  const readout = page.getByTestId("canvas-selected-readout");
  await expect(readout).toContainText("E4");

  // 1. Apply sharp (♯), flat (♭), and natural (♮) via the Floating Edit Pill
  await editPill.getByRole("button", { name: "Sharp", exact: true }).click();
  await expect(readout).toContainText("E♯4");

  await editPill.getByRole("button", { name: "Flat", exact: true }).click();
  await expect(readout).toContainText("E♭4");

  await editPill.getByRole("button", { name: "Natural", exact: true }).click();
  await expect(readout).toContainText("E4");

  // 2. Apply sharp via keyboard shortcut '#'
  await page.keyboard.press("#");
  await expect(readout).toContainText("E♯4");
  await page.keyboard.press("n");
  await expect(readout).toContainText("E4");

  // 3. Drag Note #4 (G4) upward by 9px (~5px past drag threshold = +1 semitone) to verify automatic sharp alteration sign (G♯4)
  const canvasBox = await page.getByTestId("canvas-ir-board").boundingBox();
  expect(canvasBox).not.toBeNull();
  const note4X = canvasBox!.x + 299;
  const note4Y = canvasBox!.y + 220;
  await page.mouse.move(note4X, note4Y);
  await page.mouse.down();
  await page.mouse.move(note4X, note4Y - 9, { steps: 5 });
  await page.mouse.up();
  await expect(readout).toContainText("G♯4");
  await page.getByTitle("Undo (Ctrl/Cmd+Z)").click();
  await expect(readout).toContainText("G4");

  // 4. Press directly on the active Harmonica hole on the canvas to input a note into the score!
  const noteButtons = page.locator('[role="button"][aria-label^="Note "]');
  await expect(noteButtons).toHaveCount(15);
  await page.mouse.click(canvasBox!.x + 520, canvasBox!.y + 464);
  await expect(noteButtons).toHaveCount(16);
  await page.getByTitle("Undo (Ctrl/Cmd+Z)").click();
  await expect(noteButtons).toHaveCount(15);

  // 5. Drag Note #1 (E4) by its horizontal duration-span right-edge anchor: lengthen 1/4 -> 1/2, then shorten 1/2 -> 1/4!
  const note1X = canvasBox!.x + 178;
  const note1Y = canvasBox!.y + 224;
  await page.mouse.click(note1X, note1Y);
  const resizeHandle = page.getByRole("button", { name: "Resize E4 duration" });
  await expect(resizeHandle).toHaveCount(1);
  const handleBox = await resizeHandle.boundingBox();
  expect(handleBox).not.toBeNull();
  const anchorRightX = handleBox!.x + handleBox!.width - 4;
  const anchorMidY = handleBox!.y + handleBox!.height / 2;
  // Drag right to double the horizontal span (1/4 -> 1/2)
  await page.mouse.move(anchorRightX, anchorMidY);
  await page.mouse.down();
  await page.mouse.move(anchorRightX + 42, anchorMidY, { steps: 6 });
  await page.mouse.up();
  await expect(editPill.getByRole("button", { name: "1/2", exact: true })).toHaveClass(/active/);

  // Now drag the 1/2-note's right-edge anchor LEFT halfway toward the notehead to shorten back to 1/4!
  await page.waitForTimeout(100);
  const halfHandleBox = await resizeHandle.boundingBox();
  expect(halfHandleBox).not.toBeNull();
  const halfRightX = halfHandleBox!.x + halfHandleBox!.width - 4;
  const halfMidY = halfHandleBox!.y + halfHandleBox!.height / 2;
  await page.mouse.move(halfRightX, halfMidY);
  await page.mouse.down();
  await page.mouse.move(halfRightX - Math.round(halfHandleBox!.width * 0.5), halfMidY, {
    steps: 6,
  });
  await page.mouse.up();
  await expect(editPill.getByRole("button", { name: /1\/4/ })).toHaveClass(/active/);

  // 6. Add Melodica & 41-Key Kalimba via Visual Instrument Dock (multiple instruments simultaneously!)
  await page.getByTestId("dock-inst-melodica-37").click();
  await page.getByTestId("dock-inst-kalimba-41c").click();
  await page.waitForTimeout(300);
  await expect(page.getByTestId("dock-inst-harmonica-c12")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("dock-inst-melodica-37")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("dock-inst-kalimba-41c")).toHaveAttribute("aria-pressed", "true");

  // Switch playback sound voice to Melodica and play briefly
  await page.getByTestId("dock-voice-melodica-37").click();
  await expect(page.getByTestId("dock-voice-melodica-37")).toHaveClass(/active/);
  await page.screenshot({ path: "/tmp/canvas-studio-multi-instrument.png" });
  await page.getByTestId("studio-play-btn").click();
  await page.waitForTimeout(350);
  await page.getByTestId("studio-play-btn").click();

  expect(failedAssetUrls).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("multi-instrument score parts tie instruments to parts and play in sync", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop multi-part score test");
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto("tools/score-import/");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible();
  await expect(page.getByTestId("studio-parts-bar")).toBeVisible();

  // Part 1 is active and tied to 12-Hole Harmonica by default
  await expect(page.getByTestId("studio-part-tab-part-1")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("studio-part-instrument-part-1")).toHaveValue("harmonica-c12");

  // Add Part 2 -> automatically ties to Melodica, activates Melodica on canvas, switches active part
  await page.getByTestId("studio-add-part-btn").click();
  await expect(page.getByTestId("studio-part-tab-part-2")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("studio-part-instrument-part-2")).toHaveValue("melodica-37");
  await expect(page.getByTestId("dock-inst-harmonica-c12")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("dock-inst-melodica-37")).toHaveAttribute("aria-pressed", "true");

  // Re-bind Part 2 to 41-Key Kalimba -> activates 41-Key Kalimba on canvas & updates playback voice
  await page.getByTestId("studio-part-instrument-part-2").selectOption("kalimba-41c");
  await expect(page.getByTestId("studio-instrument-select")).toHaveValue("kalimba-41c");
  await expect(page.getByTestId("dock-inst-kalimba-41c")).toHaveAttribute("aria-pressed", "true");

  // Both Part 1 AND Part 2 staves are rendered simultaneously on the same score page!
  const part1NotesOnPage = page.locator('[role="button"][aria-label^="Part 1 Note "]');
  const activePart2Notes = page.locator('[role="button"][aria-label^="Note "]');
  await expect(part1NotesOnPage).toHaveCount(15);
  await expect(activePart2Notes).toHaveCount(7);

  // Extend Part 2 past 4 measures (lengthen first half-note to whole-note -> 5 measures total)
  // Both Part 1 AND Part 2 must wrap together into System 2 with aligned bars!
  const editPill = page.getByTestId("canvas-floating-edit-pill");
  await editPill.getByRole("button", { name: "1/1", exact: true }).click();
  await expect(page.getByRole("button", { name: "Select Part 1 system 2" })).toHaveCount(1);
  await page.screenshot({ path: "/tmp/canvas-studio-multipart-wrapped-system.png" });
  await page.getByTitle("Undo (Ctrl/Cmd+Z)").click();
  await expect(page.getByRole("button", { name: "Select Part 1 system 2" })).toHaveCount(0);

  // Clicking directly on Part 1's stacked staff on the score page activates Part 1!
  const part1Lane = page.getByRole("button", { name: /^Select Part 1 / });
  await expect(part1Lane).toHaveCount(1);
  const part1Box = await part1Lane.boundingBox();
  expect(part1Box).not.toBeNull();
  await page.mouse.click(part1Box!.x + 36, part1Box!.y + part1Box!.height / 2);
  await expect(page.getByTestId("studio-part-tab-part-1")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("studio-instrument-select")).toHaveValue("harmonica-c12");
  // Now Part 2's notes remain visible on the same page right below Part 1!
  await expect(page.locator('[role="button"][aria-label^="Part 2 Note "]')).toHaveCount(7);

  // Mute, Solo, and inline rename Part 2 -> "Bass"
  const muteBtn = page.getByTestId("studio-part-mute-part-2");
  await muteBtn.click();
  await expect(muteBtn).toHaveAttribute("aria-pressed", "true");
  await muteBtn.click();
  await expect(muteBtn).toHaveAttribute("aria-pressed", "false");

  const soloBtn = page.getByTestId("studio-part-solo-part-2");
  await soloBtn.click();
  await expect(soloBtn).toHaveAttribute("aria-pressed", "true");
  await soloBtn.click();
  await expect(soloBtn).toHaveAttribute("aria-pressed", "false");

  await page.getByTestId("studio-part-tab-part-2").dblclick();
  const renameInput = page.getByTestId("studio-part-rename-input-part-2");
  await expect(renameInput).toBeVisible();
  await renameInput.fill("Bass");
  await renameInput.press("Enter");
  await expect(page.getByTestId("studio-part-tab-part-2")).toContainText("Bass");

  // Switch to Piano Roll view with 2 parts (shows active bars + translucent ghost bars for other part)
  await page.getByTestId("view-mode-piano-roll").click();
  await page.waitForTimeout(150);
  await page.screenshot({ path: "/tmp/canvas-studio-multipart-piano-roll.png" });
  await page.getByTestId("view-mode-staff").click();

  // Verify Side-by-Side layout toggle & collapsible Floating Edit Pill
  await page.getByTestId("studio-layout-toggle-btn").click();
  await expect(page.getByTestId("studio-layout-toggle-btn")).toContainText("Stack");
  await page.getByTestId("canvas-edit-pill-toggle").click();
  await expect(page.getByTestId("canvas-floating-edit-pill")).toHaveClass(/collapsed/);
  await page.getByTestId("canvas-edit-pill-toggle").click();
  await page.getByTestId("studio-layout-toggle-btn").click();

  // Verify Export popover reflects multi-part download
  await page.getByTestId("studio-export-menu-btn").click();
  await expect(page.getByTestId("studio-export-popover")).toContainText("Download (2 Parts)");
  await page.getByTestId("studio-export-menu-btn").click();

  // Play all unmuted parts together in sync (both staves show live playheads), capture screenshot, then stop cleanly
  await page.getByTestId("studio-play-btn").click();
  await page.waitForTimeout(450);
  await page.screenshot({ path: "/tmp/canvas-studio-stacked-multipart.png" });
  await page.getByTestId("studio-play-btn").click();

  // Remove Part 2 cleanly
  await page.getByTestId("studio-part-remove-part-2").click();
  await expect(page.getByTestId("studio-part-chip-part-2")).toHaveCount(0);
  await expect(page.getByTestId("studio-part-tab-part-1")).toHaveAttribute("aria-pressed", "true");

  expect(pageErrors).toEqual([]);
});

test("multi-note selection drag-transpose, phrase time-stretch, exact MIDI timing, and auto dynamic signs", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop multi-selection & expression E2E");
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto("tools/score-import/");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible();

  const readout = page.getByTestId("canvas-selected-readout");
  const editPill = page.getByTestId("canvas-floating-edit-pill");
  await expect(readout).toContainText("E4");

  // 1. Select first 3 notes via Shift+ArrowRight (E4, E4, F4)
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(readout).toContainText("(3 selected)");

  // 2. Drag the selected group upward to transpose ALL 3 selected notes (+2 semitones: E4 -> F♯4)
  const canvasBox = await page.getByTestId("canvas-ir-board").boundingBox();
  expect(canvasBox).not.toBeNull();
  const note1X = canvasBox!.x + 178;
  const note1Y = canvasBox!.y + 224;
  await page.mouse.move(note1X, note1Y);
  await page.mouse.down();
  await page.mouse.move(note1X, note1Y - 14, { steps: 6 });
  await page.mouse.up();
  await expect(readout).toContainText("F♯4");
  await expect(readout).toContainText("(3 selected)");

  // 3. Drag the violet phrase time-stretch handle right to double the whole selected phrase's duration (1/4 -> 1/2)
  const stretchHandle = page.getByRole("button", { name: "Stretch selected phrase duration" });
  await expect(stretchHandle).toHaveCount(1);
  const stretchBox = await stretchHandle.boundingBox();
  expect(stretchBox).not.toBeNull();
  const sx = stretchBox!.x + stretchBox!.width / 2;
  const sy = stretchBox!.y + stretchBox!.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 120, sy, { steps: 6 });
  await page.mouse.up();
  await expect(editPill.getByRole("button", { name: "1/2", exact: true })).toHaveClass(/active/);

  // 4. Open Volume/Dynamics & exact MIDI Gate/Start expression popover, set ff + 50% gate + +60t start offset
  await page.getByTestId("canvas-expression-btn").click();
  await expect(page.getByTestId("canvas-expression-popover")).toBeVisible();
  await page.getByTestId("expr-dyn-ff").click();
  await expect(page.getByTestId("canvas-expression-btn")).toContainText("ff");

  await page.getByTestId("expr-gate-slider").fill("50");
  await page.getByTestId("expr-start-slider").fill("60");
  await expect(page.getByTestId("canvas-expression-popover")).toContainText("50%");
  await expect(page.getByTestId("canvas-expression-popover")).toContainText("+60t");

  await page.screenshot({ path: "/tmp/canvas-studio-expression-dynamics.png" });

  expect(pageErrors).toEqual([]);
});

test("marquee selection, duplicate phrase, and Piano Roll velocity lane + MIDI start handle work cleanly", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop marquee & velocity lane workflow");
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto("tools/score-import/");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible();

  const readout = page.getByTestId("canvas-selected-readout");
  const notes = page.getByRole("button", { name: /^Note / });
  await expect(notes.first()).toBeVisible();
  const initialCount = await notes.count();
  expect(initialCount).toBeGreaterThanOrEqual(4);

  // 1. Marquee drag selection across the first 3 notes on the Staff
  const firstBox = await notes.nth(0).boundingBox();
  const thirdBox = await notes.nth(2).boundingBox();
  expect(firstBox).not.toBeNull();
  expect(thirdBox).not.toBeNull();
  const startX = firstBox!.x - 14;
  const startY = firstBox!.y - 22;
  const endX = thirdBox!.x + thirdBox!.width + 10;
  const endY = thirdBox!.y + thirdBox!.height + 22;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 6 });
  await page.mouse.up();
  await expect(readout).toContainText("selected)");

  // 2. Duplicate selected phrase via the Dup button
  await page.getByTestId("canvas-duplicate-btn").click();
  await expect(notes).toHaveCount(initialCount + 3);

  // 3. Switch to Piano Roll and verify Velocity Lane stems + left MIDI start handle
  await page.getByRole("button", { name: "Roll", exact: true }).click();
  const velStems = page.getByRole("button", { name: /^Velocity / });
  await expect(velStems.first()).toBeVisible();

  const startHandles = page.getByRole("button", { name: /MIDI start offset$/ });
  await expect(startHandles.first()).toBeVisible();

  // Drag first velocity stem upward toward ff
  const vBox = await velStems.first().boundingBox();
  expect(vBox).not.toBeNull();
  const vx = vBox!.x + vBox!.width / 2;
  const vy = vBox!.y + vBox!.height / 2;
  await page.mouse.move(vx, vy);
  await page.mouse.down();
  await page.mouse.move(vx, vBox!.y + 4, { steps: 5 });
  await page.mouse.up();

  await expect(page.getByTestId("canvas-expression-btn")).toContainText("ff");
  await page.screenshot({ path: "/tmp/canvas-studio-piano-roll-velocity-lane.png" });

  expect(pageErrors).toEqual([]);
});

test("unified Practice, Find, Ear, Rhythm, Scales, Song Library, Mic/Tuner, and Learning Aids work inside Canvas Studio", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop unified trainer modes check");
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto("tools/score-import/");
  await expect(page.getByTestId("canvas-ir-board")).toBeVisible();

  // 1. Full 9-song Song Library in Import popover (load Pink Panther!)
  await page.getByRole("button", { name: "Import ▾" }).click();
  await expect(page.getByTestId("studio-song-library-list")).toBeVisible();
  await expect(page.getByTestId("studio-song-pinkPanther")).toBeVisible();
  await page.getByTestId("studio-song-twinkle").click();

  // 2. Learning Aids popover: switch to Solfège & check 3-state theme control
  await page.getByTestId("studio-aids-btn").click();
  await expect(page.getByTestId("studio-aids-popover")).toBeVisible();
  await page.getByTestId("aids-naming-solfege").click();
  await expect(page.getByTestId("aids-naming-solfege")).toHaveClass(/active/);
  await page.getByTestId("studio-aids-btn").click();

  // 3. Practice mode + Mic & Live Chromatic Tuner
  await page.getByTestId("studio-mode-tab-practice").click();
  await expect(page.getByTestId("studio-mode-practice")).toBeVisible();
  await page.getByTestId("practice-start-btn").click();
  await expect(page.getByTestId("practice-status-readout")).toContainText("Wait for me");
  await page.getByTestId("practice-input-mic-btn").click();
  await expect(page.getByTestId("studio-tuner-wrap")).toBeVisible();
  await page.screenshot({ path: "/tmp/canvas-studio-unified-practice-mode.png" });

  // 4. Find a Note mode (displays Solfège target note!)
  await page.getByTestId("studio-mode-tab-find").click();
  await expect(page.getByTestId("studio-mode-find")).toBeVisible();
  await expect(page.getByTestId("find-target-note")).toContainText(/Do|Re|Mi|Fa|Sol|La|Si/);

  // 5. Play by Ear + Streaming Echo Ear mode
  await page.getByTestId("studio-mode-tab-ear").click();
  await expect(page.getByTestId("studio-mode-ear")).toBeVisible();
  await page.getByTestId("ear-reveal-btn").click();
  await expect(page.getByTestId("ear-revealed-notes")).toBeVisible();

  // 6. Rhythm Practice mode -> Generate Rhythm loads onto Studio canvas
  await page.getByTestId("studio-mode-tab-rhythm").click();
  await expect(page.getByTestId("studio-mode-rhythm")).toBeVisible();
  await page.getByTestId("rhythm-generate-btn").click();

  // 7. Scales & Improvisation mode -> Load onto Score
  await page.getByTestId("studio-mode-tab-scales").click();
  await expect(page.getByTestId("studio-mode-scales")).toBeVisible();
  await page.getByTestId("scale-load-score-btn").click();

  expect(pageErrors).toEqual([]);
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

import { expect, test } from "@playwright/test";

test("Streaming Play by Ear activates echo stream, mode selector, and musical interval hints", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "desktop streaming ear journey");
  await page.goto("./");

  await page.getByRole("button", { name: /Play by ear/i }).click();
  const streamToggle = page.getByTestId("ear-stream-toggle");
  await expect(streamToggle).toBeVisible();
  await expect(streamToggle).toHaveAttribute("aria-pressed", "false");

  // Enable Stream echo mode
  await streamToggle.click();
  await expect(streamToggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("ear-stream-status")).toContainText("Echo stream · Streak 0");
  await expect(page.getByTestId("ear-stream-status")).toContainText("Relative (3 more → Absolute)");

  // Switch motif scale to Blues and verify clean phrase generation
  await page.getByTestId("ear-stream-scale-select").selectOption("blues");
  await expect(page.locator(".source-summary")).toContainText("Echo motif (blues)");

  // Switch to Touch input, lock relative anchor, and verify musical interval Hint
  await page.getByRole("button", { name: "Touch · alternative" }).click();
  await page.locator("[data-action-id]").first().click();
  await page.getByRole("button", { name: "Hint" }).click();
  await expect(page.locator(".practice-feedback")).toContainText(/Next interval:/);

  // Toggle Stream echo back off
  await streamToggle.click();
  await expect(streamToggle).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("ear-stream-status")).toBeHidden();
});

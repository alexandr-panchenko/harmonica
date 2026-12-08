import { describe, expect, test } from "bun:test";
import {
  CANVAS_IR_COLOR_PAIRS,
  contrastRatio,
  modePalette,
  neutralPalette,
  paletteCss,
  resolveStudioTheme,
} from "../../src/design/palette";

describe("Canvas IR aligned palette", () => {
  test("generation is deterministic", () => expect(paletteCss()).toBe(paletteCss()));
  test("all 16 Canvas IR v1 pairs pass WCAG AA in both themes", () => {
    for (const scheme of ["light", "dark"] as const) {
      const families = Object.values(CANVAS_IR_COLOR_PAIRS[scheme]);
      expect(families).toHaveLength(16);
      for (const pair of families) {
        expect(contrastRatio(pair.fg, pair.bg)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  test("all five Harmonica mode pairs pass WCAG AA in light and dark themes", () => {
    expect(Object.keys(modePalette)).toHaveLength(5);
    for (const pair of Object.values(modePalette)) {
      expect(contrastRatio(pair.dark, pair.light)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(pair.darkAccent, pair.darkFill)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(pair.dark, neutralPalette.light.surface1)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(pair.darkAccent, neutralPalette.dark.surface1)).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });
  test("neutral copy and Canvas Studio resolved themes pass WCAG AA/AAA", () => {
    for (const scheme of ["light", "dark"] as const) {
      const tokens = neutralPalette[scheme];
      expect(contrastRatio(tokens.textPrimary, tokens.canvas)).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(tokens.textSecondary, tokens.canvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tokens.textMuted, tokens.surface1)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tokens.focusRing, tokens.canvas)).toBeGreaterThanOrEqual(3);

      const studio = resolveStudioTheme(scheme);
      expect(contrastRatio(studio.textCol, studio.cardBg)).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(studio.accentCol, studio.accentFill)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(studio.playingCol, studio.playingFill)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(studio.targetCol, studio.targetFill)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(studio.warnCol, studio.warnFill)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

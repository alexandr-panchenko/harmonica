import {
  CANVAS_IR_COLOR_PAIRS,
  contrastRatio,
  modePalette,
  neutralPalette,
  paletteCss,
  resolveStudioTheme,
} from "../src/design/palette";
import { readFileSync } from "node:fs";

const failures: string[] = [];
const check = (label: string, foreground: string, background: string, minimum: number) => {
  const ratio = contrastRatio(foreground, background);
  console.log(`${label.padEnd(38)} ${foreground} / ${background}  ${ratio.toFixed(2)}:1`);
  if (ratio < minimum) failures.push(`${label}: ${ratio.toFixed(2)} < ${minimum}`);
};

// 1. Verify all 16 shared Canvas IR v1 color pairs in both light and dark themes
for (const scheme of ["light", "dark"] as const) {
  for (const [family, pair] of Object.entries(CANVAS_IR_COLOR_PAIRS[scheme])) {
    check(`canvas-ir ${scheme} ${family}`, pair.fg, pair.bg, 4.5);
  }
}

// 2. Verify Harmonica learning mode pairs and surface contrast
for (const [id, pair] of Object.entries(modePalette)) {
  check(`${id} light pair (${pair.family})`, pair.dark, pair.light, 4.5);
  check(`${id} dark pair (${pair.family})`, pair.darkAccent, pair.darkFill, 4.5);
  check(`${id} light accent / surface1`, pair.dark, neutralPalette.light.surface1, 4.5);
  check(`${id} dark accent / surface1`, pair.darkAccent, neutralPalette.dark.surface1, 4.5);
}

// 3. Verify neutral & semantic cues against actual rendered surfaces
for (const [theme, tokens] of Object.entries(neutralPalette)) {
  check(`${theme} primary / canvas`, tokens.textPrimary, tokens.canvas, 7);
  check(`${theme} secondary / canvas`, tokens.textSecondary, tokens.canvas, 4.5);
  check(`${theme} muted / surface1`, tokens.textMuted, tokens.surface1, 4.5);
  check(`${theme} borderStrong / surface1`, tokens.borderStrong, tokens.surface1, 3);
  check(`${theme} focus / canvas`, tokens.focusRing, tokens.canvas, 3);
  check(`${theme} focus / raised`, tokens.focusRing, tokens.surfaceRaised, 3);
  check(`${theme} success / canvas`, tokens.success, tokens.canvas, 4.5);
  check(`${theme} warning / canvas`, tokens.warning, tokens.canvas, 4.5);
  check(`${theme} error / canvas`, tokens.error, tokens.canvas, 4.5);
}

// 4. Verify Canvas Studio resolved theme tokens (surfaces, playback, target, selection, warnings)
for (const scheme of ["light", "dark"] as const) {
  const studio = resolveStudioTheme(scheme);
  check(`studio ${scheme} text / cardBg`, studio.textCol, studio.cardBg, 7);
  check(`studio ${scheme} muted / cardBg`, studio.mutedCol, studio.cardBg, 4.5);
  check(`studio ${scheme} accent / cardBg`, studio.accentCol, studio.cardBg, 4.5);
  check(`studio ${scheme} accent / accentFill`, studio.accentCol, studio.accentFill, 4.5);
  check(`studio ${scheme} playing / cardBg`, studio.playingCol, studio.cardBg, 4.5);
  check(`studio ${scheme} playing / playingFill`, studio.playingCol, studio.playingFill, 4.5);
  check(`studio ${scheme} target / cardBg`, studio.targetCol, studio.cardBg, 4.5);
  check(`studio ${scheme} target / targetFill`, studio.targetCol, studio.targetFill, 4.5);
  check(`studio ${scheme} warn / cardBg`, studio.warnCol, studio.cardBg, 4.5);
  check(`studio ${scheme} expr / cardBg`, studio.expressionCol, studio.cardBg, 4.5);
}

if (paletteCss() !== paletteCss()) failures.push("palette output is not deterministic");
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
for (const [id, pair] of Object.entries(modePalette)) {
  if (
    !css.includes(`--mode-${id}-dark: ${pair.dark}`) ||
    !css.includes(`--mode-${id}-light: ${pair.light}`) ||
    !css.includes(`--mode-${id}-dark-accent: ${pair.darkAccent}`) ||
    !css.includes(`--mode-${id}-dark-fill: ${pair.darkFill}`)
  )
    failures.push(`${id}: generated CSS tokens are stale`);
}
if (failures.length) throw new Error(`Colour verification failed:\n${failures.join("\n")}`);
console.log("All required Canvas IR & Harmonica colour contrasts pass.");

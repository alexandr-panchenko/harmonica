import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

/**
 * Verifies CSS and design token rules across stylesheets:
 * 1. Runs `scripts/verify-colors.ts` (WCAG contrast ratios and deterministic LCh palette tokens).
 * 2. Rejects `!important` declarations in first-party stylesheets (`src/styles.css`).
 */
export function verifyStyles(cssSource: string, filePath = "src/styles.css"): string[] {
  const violations: string[] = [];
  const lines = cssSource.split("\n");
  lines.forEach((line, index) => {
    const stripped = line.replace(/\/\*.*?\*\//g, "");
    if (/(?:^|[^\w-])!important\b/i.test(stripped)) {
      violations.push(`${filePath}:${index + 1} Disallowed !important declaration`);
    }
  });
  return violations;
}

if (import.meta.main) {
  const colorProc = Bun.spawn(["bun", "run", "scripts/verify-colors.ts"], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  const exitCode = await colorProc.exited;
  if (exitCode !== 0) {
    process.exit(exitCode);
  }

  const cssPath = resolve(root, "src/styles.css");
  const cssSource = await readFile(cssPath, "utf8");
  const violations = verifyStyles(cssSource, "src/styles.css");
  if (violations.length > 0) {
    console.error("Style verification failed:\n" + violations.map((v) => `- ${v}`).join("\n"));
    process.exit(1);
  }
  console.log("CSS style and design token rules verified.");
}

import { access, readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectAcceptance, type TestSource } from "./lib/acceptance-status.ts";

const root = fileURLToPath(new URL("../", import.meta.url));

const REQUIRED_SUITES = [
  "tests/unit/score-import.test.ts",
  "tests/unit/score-editor.test.ts",
  "tests/unit/collab-and-instruments.test.ts",
  "tests/unit/abc-adapter.test.ts",
  "tests/unit/harmonica.test.ts",
  "tests/unit/palette.test.ts",
  "tests/unit/playback.test.ts",
  "tests/unit/practice.test.ts",
  "tests/tooling/quality-gates.test.ts",
];

async function collectTests(directory: string): Promise<TestSource[]> {
  const collected: TestSource[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      collected.push(...(await collectTests(fullPath)));
    } else if (entry.isFile() && entry.name.endsWith(".test.ts")) {
      const relPath = fullPath.slice(root.length).replace(/^\/+/, "");
      collected.push({ path: relPath, source: await readFile(fullPath, "utf8") });
    }
  }
  return collected;
}

async function main(): Promise<void> {
  const unitSources = await collectTests(resolve(root, "tests/unit"));
  let toolingSources: TestSource[] = [];
  try {
    toolingSources = await collectTests(resolve(root, "tests/tooling"));
  } catch {
    // tests/tooling may not exist yet before initialization
  }
  const sources = [...unitSources, ...toolingSources];

  let hasEntries = false;
  try {
    await access(resolve(root, "index.html"));
    await access(resolve(root, "tools/score-import/index.html"));
    await access(resolve(root, "src/main.tsx"));
    await access(resolve(root, "src/score-import/main.tsx"));
    hasEntries = true;
  } catch {
    hasEntries = false;
  }

  const problems = inspectAcceptance(REQUIRED_SUITES, sources, hasEntries);
  if (problems.length > 0) {
    console.error(
      "Acceptance incomplete:\n" + problems.map((problem) => `- ${problem}`).join("\n"),
    );
    process.exitCode = 1;
  } else {
    console.log(
      `All ${REQUIRED_SUITES.length} required acceptance suites and ${sources.length} total test files verified with active tests.`,
    );
  }
}

await main();

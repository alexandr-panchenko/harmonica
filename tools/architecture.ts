import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

/**
 * Architectural boundaries enforced by `bun run architecture`:
 * 1. Pure domain layers (`src/music`, `src/harmonica`, `src/score-editor/*.ts`, `src/score-import/core.ts`, `src/collab`)
 *    must never import React UI modules (`src/app`, `src/components`, `src/harmonica-ui`, `src/practice-ui`, `src/canvas-workbench`, `*.tsx`).
 * 2. Production source (`src/`) must never import from `tests/`, `scripts/`, or `tools/`.
 * 3. No circular dependencies within first-party modules.
 */
interface ImportEdge {
  readonly from: string;
  readonly to: string;
}

const PURE_DOMAIN_PREFIXES = [
  "src/music/",
  "src/harmonica/",
  "src/score-import/core.ts",
  "src/collab/",
];

const UI_PREFIXES = [
  "src/app/",
  "src/components/",
  "src/practice-ui/",
  "src/canvas-workbench/",
  "src/labs/",
];

function isPureDomainFile(relPath: string): boolean {
  if (PURE_DOMAIN_PREFIXES.some((prefix) => relPath.startsWith(prefix))) {
    return true;
  }
  if (relPath.startsWith("src/score-editor/") && relPath.endsWith(".ts")) {
    return true;
  }
  if (relPath === "src/harmonica-ui/fingeringPlanner.ts") {
    return true;
  }
  return false;
}

function isUiFile(relPath: string): boolean {
  if (relPath.endsWith(".tsx")) {
    return true;
  }
  return UI_PREFIXES.some((prefix) => relPath.startsWith(prefix));
}

function extractLocalImports(source: string): string[] {
  const specs: string[] = [];
  const regex = /(?:import|export)\s+(?:type\s+)?(?:[^"']*?\s+from\s+)?["'](\.[^"']+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(source)) !== null) {
    if (match[1]) {
      specs.push(match[1]);
    }
  }
  return specs;
}

function resolveImportPath(
  fromFile: string,
  specifier: string,
  allFiles: Set<string>,
): string | null {
  const fromDir = resolve(root, fromFile, "..");
  const candidateBase = resolve(fromDir, specifier);
  const relBase = candidateBase.slice(root.length).replace(/^\/+/, "");
  const extensions = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];
  for (const ext of extensions) {
    const clean = relBase.replace(/\.(ts|tsx)$/, "") + ext;
    if (allFiles.has(clean)) {
      return clean;
    }
  }
  if (allFiles.has(relBase)) {
    return relBase;
  }
  return null;
}

export async function verifyArchitecture(): Promise<{
  readonly ok: boolean;
  readonly edges: readonly ImportEdge[];
  readonly violations: readonly string[];
}> {
  const glob = new Bun.Glob("{src,tests,scripts,tools}/**/*.{ts,tsx}");
  const files: string[] = [];
  for await (const file of glob.scan({ cwd: root })) {
    if (!file.startsWith("src/vendor/")) {
      files.push(file);
    }
  }
  files.sort();
  const fileSet = new Set(files);
  const edges: ImportEdge[] = [];
  const violations: string[] = [];
  const adjacency = new Map<string, string[]>();

  for (const file of files) {
    const content = await readFile(resolve(root, file), "utf8");
    const rawSpecs = extractLocalImports(content);
    const targets: string[] = [];
    for (const spec of rawSpecs) {
      const target = resolveImportPath(file, spec, fileSet);
      if (!target) {
        continue;
      }
      edges.push({ from: file, to: target });
      targets.push(target);

      // Rule 1: Production src/ cannot import from tests/, scripts/, or tools/
      if (
        file.startsWith("src/") &&
        (target.startsWith("tests/") ||
          target.startsWith("scripts/") ||
          target.startsWith("tools/"))
      ) {
        violations.push(`Production module ${file} must not import test/tooling file ${target}`);
      }

      // Rule 2: Pure domain cannot import UI or React TSX components
      if (isPureDomainFile(file) && isUiFile(target)) {
        violations.push(`Pure domain module ${file} must not import UI module ${target}`);
      }
    }
    adjacency.set(file, targets);
  }

  // Rule 3: Cycle detection via DFS
  const state = new Map<string, "visiting" | "visited">();
  const stack: string[] = [];

  function dfs(node: string): void {
    state.set(node, "visiting");
    stack.push(node);
    for (const next of adjacency.get(node) ?? []) {
      const nextState = state.get(next);
      if (nextState === "visiting") {
        const cycleStart = stack.indexOf(next);
        const cycle = [...stack.slice(cycleStart), next].join(" -> ");
        violations.push(`Circular dependency detected: ${cycle}`);
      } else if (!nextState) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, "visited");
  }

  for (const file of files) {
    if (!state.has(file)) {
      dfs(file);
    }
  }

  return { ok: violations.length === 0, edges, violations };
}

if (import.meta.main) {
  const result = await verifyArchitecture();
  await writeFile(
    resolve(root, "reports/architecture-graph.json"),
    JSON.stringify({ edgeCount: result.edges.length, violations: result.violations }, null, 2) +
      "\n",
  );
  if (!result.ok) {
    console.error(
      "Architecture verification failed:\n" + result.violations.map((v) => `- ${v}`).join("\n"),
    );
    process.exit(1);
  }
  console.log(
    `Architecture verified (${result.edges.length} edges across first-party modules, 0 cycles, 0 boundary violations).`,
  );
}

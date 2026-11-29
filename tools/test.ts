import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

export type TestScope = "unit" | "tooling" | "all";

const SCOPE_GLOBS: Record<Exclude<TestScope, "all">, readonly string[]> = {
  unit: ["tests/unit/**/*.test.{ts,tsx}"],
  tooling: ["tests/tooling/**/*.test.{ts,tsx}"],
};

export async function discoverTests(scope: string): Promise<string[]> {
  if (scope !== "unit" && scope !== "tooling" && scope !== "all") {
    throw new Error(`Unknown test scope "${scope}". Expected one of: unit, tooling, all.`);
  }
  const patterns =
    scope === "all" ? [...SCOPE_GLOBS.unit, ...SCOPE_GLOBS.tooling] : SCOPE_GLOBS[scope];
  const found = new Set<string>();
  for (const pattern of patterns) {
    const glob = new Bun.Glob(pattern);
    for await (const file of glob.scan({ cwd: root })) {
      found.add(file);
    }
  }
  const sorted = [...found].sort();
  if (sorted.length === 0) {
    throw new Error(`Test discovery for scope "${scope}" matched 0 files.`);
  }
  return sorted;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length > 1) {
    console.error(`Unexpected extra arguments: ${args.slice(1).join(" ")}`);
    process.exit(1);
  }
  const scope = args[0] ?? "all";
  let files: string[];
  try {
    files = await discoverTests(scope);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  const proc = Bun.spawn(["bun", "test", ...files], {
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
  });
  const exitCode = await proc.exited;
  process.exit(exitCode);
}

import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

export type GateProfile = "dev" | "core" | "full";

export interface GateStageSpec {
  readonly id: string;
  readonly label: string;
  readonly command: readonly string[];
}

export interface GateStageResult {
  readonly id: string;
  readonly label: string;
  readonly status: "pending" | "passed" | "failed" | "skipped";
  readonly durationMs: number;
  readonly exitCode?: number;
}

export interface GateReport {
  readonly profile: GateProfile;
  readonly startedAt: string;
  readonly completedAt?: string;
  readonly commit: string;
  readonly dirtyWorktree: boolean;
  readonly complete: boolean;
  readonly stages: readonly GateStageResult[];
}

const STAGES_DEV: readonly GateStageSpec[] = [
  {
    id: "format:check",
    label: "Formatting verification",
    command: ["./node_modules/.bin/prettier", "--check", "."],
  },
  { id: "typecheck", label: "Type checking", command: ["./node_modules/.bin/tsc", "--noEmit"] },
  {
    id: "lint",
    label: "Linting",
    command: [
      "./node_modules/.bin/eslint",
      ".",
      "--max-warnings",
      "0",
      "--format",
      "./tools/formatter.ts",
    ],
  },
  {
    id: "architecture",
    label: "Architecture boundaries and cycles",
    command: ["bun", "tools/architecture.ts"],
  },
  {
    id: "styles",
    label: "Style and colour token verification",
    command: ["bun", "tools/styles.ts"],
  },
  {
    id: "deadcode",
    label: "Unused code and dependency analysis (Knip)",
    command: ["./node_modules/.bin/knip"],
  },
  { id: "test:all", label: "Unit and tooling tests", command: ["bun", "tools/test.ts", "all"] },
];

const STAGES_CORE: readonly GateStageSpec[] = [
  ...STAGES_DEV,
  {
    id: "build:bundle",
    label: "Production bundle build",
    command: ["./node_modules/.bin/vite", "build"],
  },
  {
    id: "acceptance:check",
    label: "Acceptance inventory check",
    command: ["bun", "scripts/check-acceptance.ts"],
  },
];

const STAGES_FULL: readonly GateStageSpec[] = [
  ...STAGES_CORE,
  {
    id: "test:browser",
    label: "Browser verification matrix",
    command: ["./node_modules/.bin/playwright", "test", "--workers=6"],
  },
];

export function stagesForProfile(profile: GateProfile): readonly GateStageSpec[] {
  if (profile === "dev") return STAGES_DEV;
  if (profile === "core") return STAGES_CORE;
  return STAGES_FULL;
}

async function readGitState(): Promise<{ commit: string; dirty: boolean }> {
  try {
    const shaProc = Bun.spawn(["git", "rev-parse", "HEAD"], {
      cwd: root,
      stdout: "pipe",
      stderr: "ignore",
    });
    const commit = (await new Response(shaProc.stdout).text()).trim();
    await shaProc.exited;

    const statusProc = Bun.spawn(["git", "status", "--porcelain"], {
      cwd: root,
      stdout: "pipe",
      stderr: "ignore",
    });
    const statusText = (await new Response(statusProc.stdout).text()).trim();
    await statusProc.exited;
    return { commit: commit || "unknown", dirty: statusText.length > 0 };
  } catch {
    return { commit: "unknown", dirty: false };
  }
}

async function writeGateReport(reportPath: string, report: GateReport): Promise<void> {
  await mkdir(resolve(reportPath, ".."), { recursive: true });
  await writeFile(reportPath, JSON.stringify(report, null, 2) + "\n", "utf8");
}

export async function runQualityGate(
  profile: GateProfile,
  reportPath = resolve(root, ".artifacts/quality-gate-report.json"),
): Promise<{ readonly exitCode: number; readonly report: GateReport }> {
  const specs = stagesForProfile(profile);
  const git = await readGitState();
  const startedAt = new Date().toISOString();
  const stageResults: GateStageResult[] = specs.map((s) => ({
    id: s.id,
    label: s.label,
    status: "pending",
    durationMs: 0,
  }));

  let currentReport: GateReport = {
    profile,
    startedAt,
    commit: git.commit,
    dirtyWorktree: git.dirty,
    complete: false,
    stages: [...stageResults],
  };

  // Initialize report as incomplete before execution per ml-collab-codec Gate Contract
  await writeGateReport(reportPath, currentReport);

  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]!;
    console.log(
      `\n==> [${profile.toUpperCase()} GATE ${i + 1}/${specs.length}] ${spec.label} (${spec.id})`,
    );
    const t0 = performance.now();
    const proc = Bun.spawn([...spec.command], {
      cwd: root,
      stdout: "inherit",
      stderr: "inherit",
    });
    const exitCode = await proc.exited;
    const durationMs = Math.round(performance.now() - t0);

    if (exitCode !== 0) {
      stageResults[i] = {
        id: spec.id,
        label: spec.label,
        status: "failed",
        durationMs,
        exitCode,
      };
      for (let j = i + 1; j < specs.length; j++) {
        stageResults[j] = {
          ...stageResults[j]!,
          status: "skipped",
        };
      }
      currentReport = {
        ...currentReport,
        completedAt: new Date().toISOString(),
        complete: false,
        stages: [...stageResults],
      };
      await writeGateReport(reportPath, currentReport);
      return { exitCode, report: currentReport };
    }

    stageResults[i] = {
      id: spec.id,
      label: spec.label,
      status: "passed",
      durationMs,
      exitCode: 0,
    };
    currentReport = {
      ...currentReport,
      stages: [...stageResults],
    };
    await writeGateReport(reportPath, currentReport);
  }

  currentReport = {
    ...currentReport,
    completedAt: new Date().toISOString(),
    complete: true,
    stages: [...stageResults],
  };
  await writeGateReport(reportPath, currentReport);
  console.log(`\n✓ Quality gate (${profile}) completed all ${specs.length} stages.`);
  return { exitCode: 0, report: currentReport };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let profile: GateProfile = "core";
  if (args.length === 0 || (args.length === 1 && args[0] === "--core")) {
    profile = "core";
  } else if (args.length === 1 && args[0] === "--dev") {
    profile = "dev";
  } else if (args.length === 1 && args[0] === "--full") {
    profile = "full";
  } else {
    console.error(`Unknown gate arguments: ${args.join(" ")}. Expected --dev, --core, or --full.`);
    process.exit(1);
  }
  const { exitCode } = await runQualityGate(profile);
  process.exit(exitCode);
}

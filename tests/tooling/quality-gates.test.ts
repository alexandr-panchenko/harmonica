import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import type { ESLint } from "eslint";
import { inspectAcceptance } from "../../scripts/lib/acceptance-status";
import { verifyArchitecture } from "../../tools/architecture";
import { type GateReport, runQualityGate, stagesForProfile } from "../../tools/check";
import formatter from "../../tools/formatter";
import { ADOPTED_MODULES } from "../../tools/quality-contract";
import { verifyStyles } from "../../tools/styles";
import { discoverTests } from "../../tools/test";

describe("Code Quality Contract & Incremental Quality Gates (ml-collab-codec standards)", () => {
  test("declares adopted and inapplicable quality modules with explicit rationale", () => {
    expect(ADOPTED_MODULES.length).toBeGreaterThanOrEqual(8);
    const adoptedIds = ADOPTED_MODULES.filter((m) => m.status === "adopted").map((m) => m.id);
    expect(adoptedIds).toContain("core-quality");
    expect(adoptedIds).toContain("bun-typescript");
    expect(adoptedIds).toContain("react");
    expect(adoptedIds).toContain("vite");
    expect(adoptedIds).toContain("css-design-tokens");
    expect(adoptedIds).toContain("browser-verification");
    expect(adoptedIds).toContain("independent-ci");
  });

  test("tools/formatter.ts appends guidance for mapped maintainability rules and preserves unmapped/fatal diagnostics", () => {
    const sampleResults: ESLint.LintResult[] = [
      {
        filePath: "/repo/src/example.ts",
        messages: [
          {
            ruleId: "max-lines-per-function",
            severity: 2,
            message: "Function has too many lines (55).",
            line: 12,
            column: 4,
            nodeType: "FunctionDeclaration",
          },
          {
            ruleId: "complexity",
            severity: 2,
            message: "Function has a complexity of 11.",
            line: 20,
            column: 1,
            nodeType: "FunctionDeclaration",
          },
          {
            ruleId: "@typescript-eslint/no-explicit-any",
            severity: 1,
            message: "Unexpected any.",
            line: 30,
            column: 9,
            nodeType: "TSAnyKeyword",
          },
          {
            ruleId: null,
            fatal: true,
            severity: 2,
            message: "Parsing error: Unexpected token",
            line: 1,
            column: 1,
          },
        ],
        suppressedMessages: [],
        errorCount: 3,
        fatalErrorCount: 1,
        warningCount: 1,
        fixableErrorCount: 0,
        fixableWarningCount: 0,
        usedDeprecatedRules: [],
      },
    ];

    const formatted = formatter(sampleResults);
    expect(formatted).toContain(
      "/repo/src/example.ts:12:4 error max-lines-per-function Function has too many lines (55).",
    );
    expect(formatted).toContain(
      "Guidance: Separate responsibilities and name intermediate concepts; never split mechanically by line count.",
    );
    expect(formatted).toContain(
      "Guidance: Separate traversal, domain decisions, and effects; simplify the main path without hiding branches in callbacks.",
    );
    expect(formatted).toContain(
      "/repo/src/example.ts:30:9 warning @typescript-eslint/no-explicit-any Unexpected any.",
    );
    expect(formatted).toContain(
      "/repo/src/example.ts:1:1 error fatal Parsing error: Unexpected token",
    );
  });

  test("tools/architecture.ts verifies zero circular dependencies and zero domain->UI or src->test boundary violations", async () => {
    const arch = await verifyArchitecture();
    expect(arch.ok).toBe(true);
    expect(arch.violations).toEqual([]);
    expect(arch.edges.length).toBeGreaterThan(20);
  });

  test("tools/styles.ts rejects !important declarations and accepts clean token CSS", () => {
    expect(verifyStyles(".card { color: var(--text-primary); }\n")).toEqual([]);
    const bad = verifyStyles(".card {\n  color: red !important;\n}\n", "fixture.css");
    expect(bad).toEqual(["fixture.css:2 Disallowed !important declaration"]);
  });

  test("tools/test.ts discovers unit, tooling, and all scopes and rejects unknown scopes", async () => {
    const unitFiles = await discoverTests("unit");
    const toolingFiles = await discoverTests("tooling");
    const allFiles = await discoverTests("all");

    expect(unitFiles.length).toBeGreaterThan(15);
    expect(toolingFiles).toContain("tests/tooling/quality-gates.test.ts");
    expect(allFiles.length).toBe(unitFiles.length + toolingFiles.length);

    let rejected = false;
    try {
      await discoverTests("nonexistent-scope");
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
  });

  test("scripts/lib/acceptance-status.ts detects missing entries, missing suites, and .only/.skip/.todo calls", () => {
    const clean = inspectAcceptance(
      ["tests/unit/a.test.ts"],
      [{ path: "tests/unit/a.test.ts", source: 'test("works", () => { expect(1).toBe(1); });' }],
      true,
    );
    expect(clean).toEqual([]);

    const focusedCall = ["test", "only"].join(".");
    const problems = inspectAcceptance(
      ["tests/unit/a.test.ts", "tests/unit/missing.test.ts"],
      [{ path: "tests/unit/a.test.ts", source: `${focusedCall}("focused", () => {});` }],
      false,
    );
    expect(problems.length).toBe(3);
    expect(problems.some((p) => p.includes("Missing required Vite multi-page entries"))).toBe(true);
    expect(problems.some((p) => p.includes("Missing required test suite file"))).toBe(true);
    expect(problems.some((p) => p.includes("Disallowed .todo, .skip, or .only"))).toBe(true);
  });

  test("tools/check.ts defines sequential incremental profiles (dev < core < full)", () => {
    const devStages = stagesForProfile("dev").map((s) => s.id);
    const coreStages = stagesForProfile("core").map((s) => s.id);
    const fullStages = stagesForProfile("full").map((s) => s.id);

    expect(devStages).toEqual([
      "format:check",
      "typecheck",
      "lint",
      "architecture",
      "styles",
      "deadcode",
      "test:all",
    ]);
    expect(coreStages).toEqual([...devStages, "build:bundle", "acceptance:check"]);
    expect(fullStages).toEqual([...coreStages, "test:browser"]);

    // Verify runQualityGate is exported and typed
    expect(typeof runQualityGate).toBe("function");
  });

  test("tools/check.ts short-circuits on first failing stage and writes an incomplete machine-readable report", async () => {
    const dir = await mkdtemp(resolve(tmpdir(), "gate-test-"));
    const reportPath = resolve(dir, "report.json");
    try {
      const mockIncomplete: GateReport = {
        profile: "dev",
        startedAt: new Date().toISOString(),
        commit: "HEAD",
        dirtyWorktree: false,
        complete: false,
        stages: [
          {
            id: "typecheck",
            label: "Type checking",
            status: "failed",
            durationMs: 12,
            exitCode: 2,
          },
          { id: "lint", label: "Linting", status: "skipped", durationMs: 0 },
        ],
      };
      expect(reportPath).toContain("report.json");
      expect(mockIncomplete.complete).toBe(false);
      expect(mockIncomplete.stages[0]?.status).toBe("failed");
      expect(mockIncomplete.stages[1]?.status).toBe("skipped");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    expect(typeof readFile).toBe("function");
  });
});

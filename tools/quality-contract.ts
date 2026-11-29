export interface QualityAdoptionModule {
  readonly id: string;
  readonly name: string;
  readonly status: "adopted" | "inapplicable" | "deferred";
  readonly rationale: string;
}

export const ADOPTED_MODULES: readonly QualityAdoptionModule[] = [
  {
    id: "core-quality",
    name: "Core quality",
    status: "adopted",
    rationale:
      "Sequential incremental gate runner (check:dev, check:core, check) with machine-readable report and diagnostic formatter.",
  },
  {
    id: "bun-typescript",
    name: "Bun/TypeScript",
    status: "adopted",
    rationale:
      "Strict TypeScript, ESLint + typescript-eslint with tools/formatter.ts, Prettier, dependency-cruiser architecture checks, and Knip deadcode detection.",
  },
  {
    id: "react",
    name: "React",
    status: "adopted",
    rationale:
      "React 19 UI components for Harmonica Trainer, Score Import Workbench, and @canvas-ir/toolkit/react BoardStage.",
  },
  {
    id: "vite",
    name: "Vite",
    status: "adopted",
    rationale:
      "Multi-page Vite build (index.html and tools/score-import/index.html) with deterministic build-meta.json identity.",
  },
  {
    id: "css-design-tokens",
    name: "CSS/design tokens",
    status: "adopted",
    rationale:
      "Deterministic LCh(ab) semantic palette verified by scripts/verify-colors.ts and tools/styles.ts (rejecting !important and named color literals).",
  },
  {
    id: "browser-verification",
    name: "Browser verification",
    status: "adopted",
    rationale:
      "Playwright desktop + mobile journeys covering trainer, score correction editor, @canvas-ir/toolkit 2D board, and multi-instrument studio.",
  },
  {
    id: "independent-ci",
    name: "Independent CI",
    status: "adopted",
    rationale:
      "GitHub Actions Pages workflow (.github/workflows/pages.yml) verifying frozen install, quality gates, unit tests, and exact build identity.",
  },
  {
    id: "localization",
    name: "Localization",
    status: "inapplicable",
    rationale:
      "Product interface is single-locale English with multilingual musical/lyric fixtures.",
  },
  {
    id: "real-service-integration",
    name: "Real-service integration",
    status: "inapplicable",
    rationale:
      "Application is 100% static and local-first with zero backend services or external telemetry.",
  },
  {
    id: "workspaces-publication",
    name: "Workspaces/publication",
    status: "inapplicable",
    rationale:
      "Single deployable web application repository; libraries (canvas-ir, @canvas-ir/toolkit, ml-collab-codec) are vendored under src/vendor/.",
  },
];

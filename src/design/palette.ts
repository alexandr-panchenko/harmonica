export type ColorScheme = "light" | "dark";

export type ModeId = "find" | "score" | "ear" | "rhythm" | "guided";

/**
 * Shared Canvas IR Theme Color Pairs (v1 reference values).
 * Source: https://github.com/AnimaticML/canvas-ir/blob/main/docs/color-pairs.md
 * Hue family names carry no application meaning; Harmonica assigns product roles below.
 */
export type CanvasIrColorFamily =
  | "red"
  | "coral"
  | "orange"
  | "amber"
  | "yellow"
  | "olive"
  | "green"
  | "mint"
  | "teal"
  | "cyan"
  | "blue"
  | "indigo"
  | "violet"
  | "plum"
  | "pink"
  | "raspberry";

export interface CanvasIrColorPair {
  readonly fg: string;
  readonly bg: string;
}

export const CANVAS_IR_COLOR_PAIRS: Record<
  ColorScheme,
  Record<CanvasIrColorFamily, CanvasIrColorPair>
> = {
  light: {
    red: { fg: "#a63f45", bg: "#ffeceb" },
    coral: { fg: "#9c4a2e", bg: "#ffede6" },
    orange: { fg: "#92521d", bg: "#feede2" },
    amber: { fg: "#815b1a", bg: "#fbefe0" },
    yellow: { fg: "#676517", bg: "#f3f1df" },
    olive: { fg: "#546a2b", bg: "#edf3e1" },
    green: { fg: "#2f7031", bg: "#e7f4e5" },
    mint: { fg: "#00724b", bg: "#e1f6ea" },
    teal: { fg: "#007066", bg: "#ddf6f1" },
    cyan: { fg: "#006e81", bg: "#def5fb" },
    blue: { fg: "#2867a5", bg: "#eaf1ff" },
    indigo: { fg: "#4061b3", bg: "#eef0ff" },
    violet: { fg: "#6258b5", bg: "#f2efff" },
    plum: { fg: "#844f93", bg: "#faedfc" },
    pink: { fg: "#9a437e", bg: "#ffebf7" },
    raspberry: { fg: "#a53c68", bg: "#ffecf1" },
  },
  dark: {
    red: { fg: "#ffa9a7", bg: "#513332" },
    coral: { fg: "#ffab8d", bg: "#4e352c" },
    orange: { fg: "#fcae75", bg: "#4b3728" },
    amber: { fg: "#e6b873", bg: "#463925" },
    yellow: { fg: "#c9c372", bg: "#3e3c25" },
    olive: { fg: "#b2c984", bg: "#363e27" },
    green: { fg: "#8ed18a", bg: "#2d402c" },
    mint: { fg: "#77d3a6", bg: "#254133" },
    teal: { fg: "#59d5c4", bg: "#1d423c" },
    cyan: { fg: "#4dd2ef", bg: "#1c4149" },
    blue: { fg: "#9cc4ff", bg: "#2e3d52" },
    indigo: { fg: "#b1bfff", bg: "#363b52" },
    violet: { fg: "#c6b9ff", bg: "#3d3950" },
    plum: { fg: "#e8acf7", bg: "#47364b" },
    pink: { fg: "#ffa4de", bg: "#4d3343" },
    raspberry: { fg: "#ffa7c5", bg: "#50333d" },
  },
};

/** Harmonica learning-mode assignments to Canvas IR hue families. */
export const HARMONICA_MODE_FAMILIES: Record<ModeId, { family: CanvasIrColorFamily; hue: number }> =
  {
    find: { family: "blue", hue: 265 },
    score: { family: "teal", hue: 184 },
    ear: { family: "plum", hue: 318 },
    rhythm: { family: "amber", hue: 75 },
    guided: { family: "green", hue: 139 },
  };

/** Harmonica UI & Canvas Studio semantic role assignments to Canvas IR hue families. */
export const HARMONICA_CUE_FAMILIES = {
  selection: "blue",
  focus: "blue",
  playback: "green",
  success: "green",
  target: "amber",
  warning: "amber",
  error: "red",
  outOfRange: "red",
  expression: "violet",
} as const satisfies Record<string, CanvasIrColorFamily>;

export const HARMONICA_PART_FAMILIES: readonly CanvasIrColorFamily[] = [
  "blue",
  "green",
  "amber",
  "violet",
  "red",
];

export interface ModePalette {
  readonly family: CanvasIrColorFamily;
  readonly hue: number;
  readonly dark: string;
  readonly light: string;
  readonly darkFill: string;
  readonly lightFill: string;
  readonly darkAccent: string;
}

export const neutralPalette = {
  light: {
    canvas: "#f6f4ef",
    surface1: "#fffdf9",
    surface2: "#f0eee8",
    surfaceRaised: "#ffffff",
    textPrimary: "#252725",
    textSecondary: "#505450",
    textMuted: "#676c67",
    borderSubtle: "#d9d7d0",
    borderStrong: "#8a8e88",
    focusRing: CANVAS_IR_COLOR_PAIRS.light[HARMONICA_CUE_FAMILIES.focus].fg,
    success: CANVAS_IR_COLOR_PAIRS.light[HARMONICA_CUE_FAMILIES.success].fg,
    warning: CANVAS_IR_COLOR_PAIRS.light[HARMONICA_CUE_FAMILIES.warning].fg,
    error: CANVAS_IR_COLOR_PAIRS.light[HARMONICA_CUE_FAMILIES.error].fg,
  },
  dark: {
    canvas: "#1b1c1b",
    surface1: "#242624",
    surface2: "#2c2f2c",
    surfaceRaised: "#333633",
    textPrimary: "#f4f2ec",
    textSecondary: "#d0d0c9",
    textMuted: "#afb1aa",
    borderSubtle: "#454943",
    borderStrong: "#7a7f77",
    focusRing: CANVAS_IR_COLOR_PAIRS.dark[HARMONICA_CUE_FAMILIES.focus].fg,
    success: CANVAS_IR_COLOR_PAIRS.dark[HARMONICA_CUE_FAMILIES.success].fg,
    warning: CANVAS_IR_COLOR_PAIRS.dark[HARMONICA_CUE_FAMILIES.warning].fg,
    error: CANVAS_IR_COLOR_PAIRS.dark[HARMONICA_CUE_FAMILIES.error].fg,
  },
} as const;

export const modePalette = Object.fromEntries(
  (
    Object.entries(HARMONICA_MODE_FAMILIES) as [
      ModeId,
      { family: CanvasIrColorFamily; hue: number },
    ][]
  ).map(([id, meta]) => {
    const lightPair = CANVAS_IR_COLOR_PAIRS.light[meta.family];
    const darkPair = CANVAS_IR_COLOR_PAIRS.dark[meta.family];
    return [
      id,
      {
        family: meta.family,
        hue: meta.hue,
        // Light-theme foreground (dark ink) and light-theme tint fill
        dark: lightPair.fg,
        light: lightPair.bg,
        lightFill: lightPair.bg,
        // Dark-theme foreground (light ink) and dark-theme tint fill
        darkAccent: darkPair.fg,
        darkFill: darkPair.bg,
      } satisfies ModePalette,
    ];
  }),
) as Record<ModeId, ModePalette>;

export interface ResolvedStudioTheme {
  readonly scheme: ColorScheme;
  readonly dark: boolean;
  readonly canvasBg: string;
  readonly cardBg: string;
  readonly headerBg: string;
  readonly subtleGrid: string;
  readonly borderCol: string;
  readonly borderStrong: string;
  readonly textCol: string;
  readonly mutedCol: string;
  readonly accentCol: string;
  readonly accentFill: string;
  readonly playingCol: string;
  readonly playingFill: string;
  readonly targetCol: string;
  readonly targetFill: string;
  readonly warnCol: string;
  readonly warnFill: string;
  readonly expressionCol: string;
  readonly expressionFill: string;
  readonly partColors: readonly string[];
  readonly toolkit: {
    readonly bg: string;
    readonly panel: string;
    readonly text: string;
    readonly muted: string;
    readonly border: string;
    readonly accent: string;
    readonly hover: string;
  };
}

export function resolveStudioTheme(scheme: ColorScheme): ResolvedStudioTheme {
  const n = neutralPalette[scheme];
  const pairs = CANVAS_IR_COLOR_PAIRS[scheme];
  const sel = pairs[HARMONICA_CUE_FAMILIES.selection];
  const play = pairs[HARMONICA_CUE_FAMILIES.playback];
  const target = pairs[HARMONICA_CUE_FAMILIES.target];
  const warn = pairs[HARMONICA_CUE_FAMILIES.outOfRange];
  const expr = pairs[HARMONICA_CUE_FAMILIES.expression];
  return {
    scheme,
    dark: scheme === "dark",
    canvasBg: n.canvas,
    cardBg: n.surface1,
    headerBg: n.surface2,
    subtleGrid: scheme === "dark" ? "#2e312e" : "#e2dfd6",
    borderCol: n.borderSubtle,
    borderStrong: n.borderStrong,
    textCol: n.textPrimary,
    mutedCol: n.textMuted,
    accentCol: sel.fg,
    accentFill: sel.bg,
    playingCol: play.fg,
    playingFill: play.bg,
    targetCol: target.fg,
    targetFill: target.bg,
    warnCol: warn.fg,
    warnFill: warn.bg,
    expressionCol: expr.fg,
    expressionFill: expr.bg,
    partColors: HARMONICA_PART_FAMILIES.map((fam) => pairs[fam].fg),
    toolkit: {
      bg: n.canvas,
      panel: n.surface1,
      text: n.textPrimary,
      muted: n.textMuted,
      border: n.borderSubtle,
      accent: sel.fg,
      hover: target.fg,
    },
  };
}

export function relativeLuminance(hex: string): number {
  const values = hex
    .slice(1)
    .match(/.{2}/g)!
    .map((value) => Number.parseInt(value, 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return values[0]! * 0.2126 + values[1]! * 0.7152 + values[2]! * 0.0722;
}

export function contrastRatio(a: string, b: string): number {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (lighter! + 0.05) / (darker! + 0.05);
}

export function paletteCss(): string {
  return (Object.entries(modePalette) as [ModeId, ModePalette][])
    .flatMap(([id, value]) => [
      `--mode-${id}-dark:${value.dark}`,
      `--mode-${id}-light:${value.light}`,
      `--mode-${id}-dark-accent:${value.darkAccent}`,
      `--mode-${id}-dark-fill:${value.darkFill}`,
    ])
    .join(";");
}

import { STANDARD_C10, STANDARD_C12, type HarmonicaProfile } from "../harmonica/profile";
import { noteName } from "../music/pitch";

export type PitchControlMode = "discrete" | "continuous" | "hybrid";
export type ArticulationMode = "breath" | "key" | "pluck" | "strike" | "bow";

export interface InstrumentPlacement {
  id: string;
  pitchMidi: number;
  label: string;
  /** For harmonica */
  hole?: number;
  breath?: "blow" | "draw";
  slide?: "out" | "in";
  /** For melodica / MIDI keyboard */
  discreteKey?: number;
  isBlackKey?: boolean;
  /** For kalimba */
  tineIndex?: number;
  side?: "left" | "center" | "right";
  rankFromCenter?: number;
  layer?: "lower" | "middle" | "upper";
  /** For continuous fretless instruments (Pontic lyra) */
  stringIndex?: number;
  stringName?: string;
  normalizedPosition?: number;
  fingering?: string;
  articulationHint?: string;
}

export interface PortableInstrumentProfile {
  id: string;
  name: string;
  shortName: string;
  family: "harmonica" | "melodica" | "midi-keyboard" | "kalimba" | "pontic-lyra";
  pitchControl: PitchControlMode;
  articulation: ArticulationMode;
  minMidi: number;
  maxMidi: number;
  isResearchConcept?: boolean;
  description: string;
  placementsForPitch(midi: number): InstrumentPlacement[];
  allPlacements(): InstrumentPlacement[];
}

function buildHarmonicaInstrumentProfile(profile: HarmonicaProfile): PortableInstrumentProfile {
  const all: InstrumentPlacement[] = profile.physicalActions.map((a) => ({
    id: a.id,
    pitchMidi: a.canonicalMidi,
    label: `Hole ${a.hole} · ${a.breath}${a.slide === "in" ? " + slide" : ""}`,
    hole: a.hole,
    breath: a.breath,
    slide: a.slide,
    articulationHint: `${a.breath === "blow" ? "↑ Blow" : "↓ Draw"}${a.slide === "in" ? " · Slide in" : ""}`,
  }));
  const midis = all.map((p) => p.pitchMidi);
  return {
    id: profile.id === "standard-c-10" ? "harmonica-c10" : "harmonica-c12",
    name: `${profile.holeCount}-Hole Chromatic Harmonica (C)`,
    shortName: `Harmonica (${profile.holeCount}H)`,
    family: "harmonica",
    pitchControl: "discrete",
    articulation: "breath",
    minMidi: Math.min(...midis),
    maxMidi: Math.max(...midis),
    description: `Solo-tuned ${profile.holeCount}-hole C chromatic harmonica (breath + slide).`,
    placementsForPitch: (midi) => all.filter((p) => p.pitchMidi === Math.round(midi)),
    allPlacements: () => all,
  };
}

function isBlackPianoKey(midi: number): boolean {
  return [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12);
}

function buildKeyboardProfile(
  id: string,
  name: string,
  shortName: string,
  family: "melodica" | "midi-keyboard",
  minMidi: number,
  maxMidi: number,
  articulation: ArticulationMode,
  description: string,
): PortableInstrumentProfile {
  const all: InstrumentPlacement[] = [];
  for (let m = minMidi; m <= maxMidi; m++) {
    all.push({
      id: `key-${m}`,
      pitchMidi: m,
      label: `Key ${noteName(m)} (MIDI ${m})`,
      discreteKey: m,
      isBlackKey: isBlackPianoKey(m),
      articulationHint:
        family === "melodica" ? "Press key + steady breath" : "Direct key press / WebMIDI",
    });
  }
  return {
    id,
    name,
    shortName,
    family,
    pitchControl: "discrete",
    articulation,
    minMidi,
    maxMidi,
    description,
    placementsForPitch: (midi) => all.filter((p) => p.pitchMidi === Math.round(midi)),
    allPlacements: () => all,
  };
}

/**
 * 17-key C Major Kalimba with real alternating left/right metal tines outward from center C4 (MIDI 60).
 * Center = 0 (C4), Left1 = D4, Right1 = E4, Left2 = F4, Right2 = G4, ...
 */
function buildKalimba17Profile(): PortableInstrumentProfile {
  const cMajorDegrees = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84, 86, 88];
  // Build physical left-to-right order: odd indices on left (descending toward center), center 0, even indices on right (ascending outward)
  const leftDegrees: { midi: number; rank: number }[] = [];
  const rightDegrees: { midi: number; rank: number }[] = [];
  for (let i = 1; i < cMajorDegrees.length; i++) {
    const rank = Math.ceil(i / 2);
    if (i % 2 === 1) {
      leftDegrees.unshift({ midi: cMajorDegrees[i]!, rank });
    } else {
      rightDegrees.push({ midi: cMajorDegrees[i]!, rank });
    }
  }
  const ordered = [
    ...leftDegrees.map((d) => ({ ...d, side: "left" as const })),
    { midi: 60, rank: 0, side: "center" as const },
    ...rightDegrees.map((d) => ({ ...d, side: "right" as const })),
  ];

  const all: InstrumentPlacement[] = ordered.map((item, idx) => ({
    id: `tine-${idx + 1}-${item.midi}`,
    pitchMidi: item.midi,
    label: `Tine ${idx + 1} (${item.side.toUpperCase()} ${item.rank === 0 ? "center" : item.rank}) · ${noteName(item.midi)}`,
    tineIndex: idx,
    side: item.side,
    rankFromCenter: item.rank,
    articulationHint:
      item.side === "left"
        ? "Left thumb pluck"
        : item.side === "right"
          ? "Right thumb pluck"
          : "Center tine (either thumb)",
  }));

  return {
    id: "kalimba-17c",
    name: "17-Tine Kalimba (Alternating C Major)",
    shortName: "Kalimba (17-Tine)",
    family: "kalimba",
    pitchControl: "discrete",
    articulation: "pluck",
    minMidi: 60,
    maxMidi: 88,
    description:
      "Alternating left/right metal tines radiating outward from center C4 (diatonic C4–E6).",
    placementsForPitch: (midi) => all.filter((p) => p.pitchMidi === Math.round(midi)),
    allPlacements: () => all,
  };
}

/**
 * Exploratory Pontic Lyra (Karadeniz kemençesi) — 3 fretless strings tuned in fourths (A3=57, D4=62, G4=67).
 * Stress-tests continuous-pitch string position + separate bow direction without claiming microphone string detection.
 */
function buildPonticLyraProfile(): PortableInstrumentProfile {
  const strings = [
    { index: 0, name: "String III (Low A3)", openMidi: 57, maxSemitones: 14 },
    { index: 1, name: "String II (Middle D4)", openMidi: 62, maxSemitones: 14 },
    { index: 2, name: "String I (High G4)", openMidi: 67, maxSemitones: 17 },
  ];

  return {
    id: "pontic-lyra",
    name: "Pontic Lyra / Karadeniz Kemençesi (Research Map)",
    shortName: "Pontic Lyra (3-String)",
    family: "pontic-lyra",
    pitchControl: "continuous",
    articulation: "bow",
    minMidi: 57,
    maxMidi: 84,
    isResearchConcept: true,
    description:
      "Fretless 3-string bowed instrument (research mapping: continuous finger position + separate bow cue; microphone detects pitch/cents, not string).",
    placementsForPitch: (midi) => {
      const results: InstrumentPlacement[] = [];
      for (const s of strings) {
        const offset = midi - s.openMidi;
        if (offset >= 0 && offset <= s.maxSemitones) {
          const norm = Math.round((offset / s.maxSemitones) * 1000) / 1000;
          const finger =
            offset === 0
              ? "Open string"
              : offset <= 2
                ? "1st finger zone"
                : offset <= 4
                  ? "2nd finger zone"
                  : offset <= 5
                    ? "3rd finger zone"
                    : "4th / upper position";
          results.push({
            id: `lyra-s${s.index + 1}-${Math.round(midi * 10)}`,
            pitchMidi: midi,
            label: `${s.name} · ${finger} (${Math.round(norm * 100)}% stop)`,
            stringIndex: s.index,
            stringName: s.name,
            normalizedPosition: norm,
            fingering: finger,
            articulationHint: "Suggested bow ↓/↑ (not detected by microphone)",
          });
        }
      }
      // Prefer highest string where the note lies in first position (smallest normalizedPosition)
      return results.sort((a, b) => (a.normalizedPosition ?? 0) - (b.normalizedPosition ?? 0));
    },
    allPlacements: () => [],
  };
}

interface KalimbaTineSpec {
  readonly col: number; // 0..16 left-to-right column (center = 8)
  readonly midi: number;
  readonly layer: "lower" | "middle" | "upper";
}

function buildMultiRowKalimbaProfile(
  id: string,
  name: string,
  shortName: string,
  tines: readonly KalimbaTineSpec[],
  description: string,
): PortableInstrumentProfile {
  const all: InstrumentPlacement[] = tines.map((t) => {
    const rankFromCenter = Math.abs(t.col - 8);
    const side: "left" | "center" | "right" = t.col < 8 ? "left" : t.col > 8 ? "right" : "center";
    const rowLabel = t.layer === "upper" ? "Upper" : t.layer === "lower" ? "Lower bass" : "Main";
    return {
      id: `tine-${t.layer}-${t.col + 1}-${t.midi}`,
      pitchMidi: t.midi,
      label: `Col ${t.col + 1} (${rowLabel} · ${noteName(t.midi)})`,
      tineIndex: t.col,
      side,
      rankFromCenter,
      layer: t.layer,
      articulationHint:
        t.layer === "upper"
          ? "Upper chromatic row pluck"
          : t.layer === "lower"
            ? "Lower bass extension row pluck"
            : "Main diatonic row pluck",
    };
  });
  const minMidi = Math.min(...all.map((p) => p.pitchMidi));
  const maxMidi = Math.max(...all.map((p) => p.pitchMidi));

  return {
    id,
    name,
    shortName,
    family: "kalimba",
    pitchControl: "discrete",
    articulation: "pluck",
    minMidi,
    maxMidi,
    description,
    placementsForPitch: (midi) => all.filter((p) => p.pitchMidi === Math.round(midi)),
    allPlacements: () => all,
  };
}

// Exact 17-column Seeds kalimba layout (col 0..16, center = 8)
const SEEDS_MAIN_17: readonly KalimbaTineSpec[] = [
  { col: 0, midi: 86, layer: "middle" }, // D6
  { col: 1, midi: 83, layer: "middle" }, // B5
  { col: 2, midi: 79, layer: "middle" }, // G5
  { col: 3, midi: 76, layer: "middle" }, // E5
  { col: 4, midi: 72, layer: "middle" }, // C5
  { col: 5, midi: 69, layer: "middle" }, // A4
  { col: 6, midi: 65, layer: "middle" }, // F4
  { col: 7, midi: 62, layer: "middle" }, // D4
  { col: 8, midi: 60, layer: "middle" }, // C4
  { col: 9, midi: 64, layer: "middle" }, // E4
  { col: 10, midi: 67, layer: "middle" }, // G4
  { col: 11, midi: 71, layer: "middle" }, // B4
  { col: 12, midi: 74, layer: "middle" }, // D5
  { col: 13, midi: 77, layer: "middle" }, // F5
  { col: 14, midi: 81, layer: "middle" }, // A5
  { col: 15, midi: 84, layer: "middle" }, // C6
  { col: 16, midi: 88, layer: "middle" }, // E6
];

const SEEDS_BASS_4: readonly KalimbaTineSpec[] = [
  { col: 5, midi: 59, layer: "lower" }, // B3 (7.)
  { col: 6, midi: 57, layer: "lower" }, // A3 (6.)
  { col: 7, midi: 55, layer: "lower" }, // G3 (5.)
  { col: 8, midi: 53, layer: "lower" }, // F3 (4.)
];

const SEEDS_BASS_EXTRA_3: readonly KalimbaTineSpec[] = [
  { col: 9, midi: 54, layer: "lower" }, // F#3 (#4.)
  { col: 10, midi: 56, layer: "lower" }, // G#3 (#5.)
  { col: 11, midi: 58, layer: "lower" }, // A#3 (#6.)
];

const SEEDS_UPPER_13: readonly KalimbaTineSpec[] = [
  { col: 0, midi: 87, layer: "upper" }, // D#6 (#2'')
  { col: 1, midi: 84, layer: "upper" }, // C6 (1'')
  { col: 2, midi: 80, layer: "upper" }, // G#5 (#5')
  { col: 3, midi: 77, layer: "upper" }, // F5 (4')
  { col: 4, midi: 73, layer: "upper" }, // C#5 (#1')
  { col: 5, midi: 70, layer: "upper" }, // A#4 (#6)
  { col: 10, midi: 68, layer: "upper" }, // G#4 (#5)
  { col: 11, midi: 72, layer: "upper" }, // C5 (1')
  { col: 12, midi: 75, layer: "upper" }, // D#5 (#2')
  { col: 13, midi: 78, layer: "upper" }, // F#5 (#4')
  { col: 14, midi: 82, layer: "upper" }, // A#5 (#6')
  { col: 15, midi: 85, layer: "upper" }, // C#6 (#1'')
  { col: 16, midi: 89, layer: "upper" }, // F6 (4'')
];

const SEEDS_UPPER_EXTRA_4: readonly KalimbaTineSpec[] = [
  { col: 6, midi: 66, layer: "upper" }, // F#4 (#4)
  { col: 7, midi: 63, layer: "upper" }, // D#4 (#2)
  { col: 8, midi: 61, layer: "upper" }, // C#4 (#1)
  { col: 9, midi: 65, layer: "upper" }, // F4 (4)
];

export const PORTABLE_INSTRUMENTS: readonly PortableInstrumentProfile[] = [
  buildHarmonicaInstrumentProfile(STANDARD_C12),
  buildHarmonicaInstrumentProfile(STANDARD_C10),
  buildKalimba17Profile(),
  buildMultiRowKalimbaProfile(
    "kalimba-34c",
    "34-Key Chromatic Kalimba (Double-Layer C)",
    "Kalimba (34-Key)",
    [...SEEDS_MAIN_17, ...SEEDS_BASS_4, ...SEEDS_UPPER_13],
    "34-key chromatic flatboard kalimba (17 main + 4 lower bass + 13 upper chromatic tines, F3–F6).",
  ),
  buildMultiRowKalimbaProfile(
    "kalimba-41c",
    "41-Key Chromatic Kalimba (3-Row C)",
    "Kalimba (41-Key)",
    [
      ...SEEDS_MAIN_17,
      ...SEEDS_BASS_4,
      ...SEEDS_BASS_EXTRA_3,
      ...SEEDS_UPPER_13,
      ...SEEDS_UPPER_EXTRA_4,
    ],
    "41-key 3-row chromatic flatboard kalimba (17 upper + 17 main + 7 lower bass tines, full F3–F6 chromatic).",
  ),
  buildKeyboardProfile(
    "melodica-37",
    "37-Key Melodica (F3–F6)",
    "Melodica (37-Key)",
    "melodica",
    53,
    89,
    "breath",
    "37-key breath-driven keyboard instrument (F3–F6).",
  ),
  buildKeyboardProfile(
    "midi-keyboard-49",
    "MIDI Keyboard (C2–C6 · WebMIDI Ready)",
    "MIDI Keyboard",
    "midi-keyboard",
    36,
    84,
    "key",
    "Chromatic keyboard with deterministic WebMIDI key-on/velocity support.",
  ),
  buildPonticLyraProfile(),
] as const;

export type PortableInstrumentId = string;

export function getPortableInstrumentProfile(id: string): PortableInstrumentProfile {
  return (
    PORTABLE_INSTRUMENTS.find((item) => item.id === id) ??
    (id === "standard-c-10" || id === "harmonica-10-c"
      ? PORTABLE_INSTRUMENTS.find((item) => item.id === "harmonica-c10")!
      : id === "kalimba-17-c"
        ? PORTABLE_INSTRUMENTS.find((item) => item.id === "kalimba-17c")!
        : id === "pontic-lyra-3"
          ? PORTABLE_INSTRUMENTS.find((item) => item.id === "pontic-lyra")!
          : PORTABLE_INSTRUMENTS[0]!)
  );
}

export function getPrimaryInstrumentPlacement(
  profile: PortableInstrumentProfile,
  midi: number,
): InstrumentPlacement | null {
  const list = profile.placementsForPitch(midi);
  return list[0] ?? null;
}

export function findContinuousFingerPlacement(
  profile: PortableInstrumentProfile,
  midi: number,
): InstrumentPlacement | null {
  const list = profile.placementsForPitch(midi);
  return list[0] ?? null;
}

import type { Alignment } from "../exercises/evaluation";
import { CANONICAL_PPQ, type EditableArrangement } from "../score-editor/editorTypes";

export const LAST_PRACTICE_TAKE_STORAGE_KEY = "harmonica-last-practice-take";

export interface PracticeMeasureStats {
  readonly measureNumber: number;
  readonly totalNotes: number;
  readonly missedCount: number;
  readonly wrongPitchCount: number;
  readonly avgPitchScore: number;
  readonly avgTimingScore: number;
}

export interface PracticeTakeRecord {
  readonly schemaVersion: 1;
  readonly songTitle: string;
  readonly tempoQpm: number;
  readonly meter: { readonly numerator: number; readonly denominator: number };
  readonly overallPitchScore: number;
  readonly overallTimingScore: number;
  readonly measures: readonly PracticeMeasureStats[];
}

export interface PracticeHotspot {
  readonly measureNumber: number;
  readonly severity: "high" | "medium";
  readonly reasons: readonly string[];
  readonly eventIds: readonly string[];
}

export interface PracticeDiagnosticReport {
  readonly source: "practice-take" | "score-analysis";
  readonly summary: string;
  readonly recommendedTempoQpm: number;
  readonly hotspots: readonly PracticeHotspot[];
  readonly primaryMeasureNumber: number | null;
}

/**
 * Aggregates real-time practice alignment rows into a deterministic per-measure summary.
 */
export function summarizePracticeTake(
  rows: readonly Alignment[],
  meta: {
    readonly songTitle: string;
    readonly tempoQpm: number;
    readonly meter: { readonly numerator: number; readonly denominator: number };
  },
): PracticeTakeRecord {
  const beatsPerMeasure = Math.max(0.5, meta.meter.numerator * (4 / meta.meter.denominator));
  const byMeasure = new Map<
    number,
    {
      total: number;
      missed: number;
      wrongPitch: number;
      pitchSum: number;
      timingSum: number;
    }
  >();

  let totalTargets = 0;
  let totalPitch = 0;
  let totalTiming = 0;

  for (const row of rows) {
    if (!row.target || row.target.midi === undefined) continue;
    const measureNumber = Math.floor(row.target.startBeat / beatsPerMeasure) + 1;
    const bucket = byMeasure.get(measureNumber) ?? {
      total: 0,
      missed: 0,
      wrongPitch: 0,
      pitchSum: 0,
      timingSum: 0,
    };
    bucket.total += 1;
    if (row.kind === "missing") {
      bucket.missed += 1;
    } else if (row.pitch < 75) {
      bucket.wrongPitch += 1;
    }
    bucket.pitchSum += row.pitch;
    bucket.timingSum += row.timing;
    byMeasure.set(measureNumber, bucket);

    totalTargets += 1;
    totalPitch += row.pitch;
    totalTiming += row.timing;
  }

  const measures: PracticeMeasureStats[] = [...byMeasure.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([measureNumber, b]) => ({
      measureNumber,
      totalNotes: b.total,
      missedCount: b.missed,
      wrongPitchCount: b.wrongPitch,
      avgPitchScore: b.total > 0 ? Math.round(b.pitchSum / b.total) : 100,
      avgTimingScore: b.total > 0 ? Math.round(b.timingSum / b.total) : 100,
    }));

  return {
    schemaVersion: 1,
    songTitle: meta.songTitle,
    tempoQpm: meta.tempoQpm,
    meter: meta.meter,
    overallPitchScore: totalTargets > 0 ? Math.round(totalPitch / totalTargets) : 100,
    overallTimingScore: totalTargets > 0 ? Math.round(totalTiming / totalTargets) : 100,
    measures,
  };
}

/**
 * Diagnoses difficult measures from a recorded Practice Take (when available) and
 * structural playability checks on the arrangement (wide leaps, out-of-range notes, fast notes).
 */
export function diagnoseArrangementAndTake(
  arrangement: EditableArrangement,
  instrumentRange: { readonly minMidi: number; readonly maxMidi: number },
  take?: PracticeTakeRecord | null,
): PracticeDiagnosticReport {
  const measureTicks = Math.max(
    1,
    Math.round(arrangement.meter.numerator * (4 / arrangement.meter.denominator) * CANONICAL_PPQ),
  );

  const measureEvents = new Map<number, typeof arrangement.events>();
  for (const ev of arrangement.events) {
    const mNum = Math.floor(ev.startTick / measureTicks) + 1;
    const list = measureEvents.get(mNum) ?? [];
    list.push(ev);
    measureEvents.set(mNum, list);
  }

  const takeByMeasure = new Map<number, PracticeMeasureStats>();
  if (take) {
    for (const m of take.measures) {
      takeByMeasure.set(m.measureNumber, m);
    }
  }

  const hotspots: PracticeHotspot[] = [];
  let prevNoteMidi: number | undefined;

  const sortedMeasures = [...measureEvents.keys()].sort((a, b) => a - b);
  for (const mNum of sortedMeasures) {
    const evs = measureEvents.get(mNum) ?? [];
    const reasons: string[] = [];
    let severity: "high" | "medium" = "medium";

    const takeStat = takeByMeasure.get(mNum);
    if (takeStat) {
      if (takeStat.missedCount > 0) {
        reasons.push(`${takeStat.missedCount} missed note(s) in practice take`);
        severity = "high";
      }
      if (takeStat.wrongPitchCount > 0) {
        reasons.push(`${takeStat.wrongPitchCount} wrong pitch(es) in practice take`);
        severity = "high";
      }
      if (takeStat.avgTimingScore < 75) {
        reasons.push(`timing accuracy ${takeStat.avgTimingScore}%`);
      }
    }

    let wideLeaps = 0;
    let outOfRange = 0;
    let fastNotes = 0;

    for (const ev of evs) {
      if (ev.kind !== "note" || ev.midi === undefined) continue;
      if (ev.midi < instrumentRange.minMidi || ev.midi > instrumentRange.maxMidi) {
        outOfRange += 1;
      }
      if (prevNoteMidi !== undefined && Math.abs(ev.midi - prevNoteMidi) > 9) {
        wideLeaps += 1;
      }
      if (ev.durationTick < CANONICAL_PPQ / 2 && arrangement.tempoQpm >= 96) {
        fastNotes += 1;
      }
      prevNoteMidi = ev.midi;
    }

    if (outOfRange > 0) {
      reasons.push(`${outOfRange} note(s) outside playable range`);
      severity = "high";
    }
    if (wideLeaps > 0) {
      reasons.push(`${wideLeaps} wide leap(s) (> 9 semitones)`);
    }
    if (fastNotes > 0) {
      reasons.push(`${fastNotes} fast subdivision(s) at ${arrangement.tempoQpm} BPM`);
    }

    if (reasons.length > 0) {
      hotspots.push({
        measureNumber: mNum,
        severity,
        reasons,
        eventIds: evs.filter((e) => e.kind === "note").map((e) => e.id),
      });
    }
  }

  hotspots.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "high" ? -1 : 1;
    return b.reasons.length - a.reasons.length || a.measureNumber - b.measureNumber;
  });

  const primary = hotspots[0] ?? null;
  const tempoFactor = primary?.severity === "high" ? 0.72 : 0.8;
  const recommendedTempoQpm = Math.max(
    48,
    Math.min(arrangement.tempoQpm, Math.round(arrangement.tempoQpm * tempoFactor)),
  );
  const usedTake = Boolean(take && take.measures.length > 0);

  const summary = primary
    ? `Repeat Measure ${primary.measureNumber} at ${recommendedTempoQpm} BPM (${primary.reasons.join("; ")}).`
    : `All measures are playable; try a focused tempo drill at ${recommendedTempoQpm} BPM for steady tone.`;

  return {
    source: usedTake ? "practice-take" : "score-analysis",
    summary,
    recommendedTempoQpm,
    hotspots,
    primaryMeasureNumber: primary ? primary.measureNumber : null,
  };
}

export function loadLastPracticeTake(): PracticeTakeRecord | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(LAST_PRACTICE_TAKE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PracticeTakeRecord>;
    if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.measures)) return null;
    return parsed as PracticeTakeRecord;
  } catch {
    return null;
  }
}

export function saveLastPracticeTake(record: PracticeTakeRecord): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(LAST_PRACTICE_TAKE_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota / private-mode restrictions
  }
}

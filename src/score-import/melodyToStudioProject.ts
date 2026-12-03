import type { Melody } from "../music/melody";
import {
  createEditableArrangementFromCandidate,
  deterministicSettingsHash,
} from "../score-editor/EditableArrangement";
import { CANONICAL_PPQ, type EditableArrangementProject } from "../score-editor/editorTypes";
import type { Candidate, Project, RawImportedNote, Settings } from "./core";

/**
 * Converts any canonical Melody (from built-in SONGS, procedural Rhythm generator,
 * Ear phrase generator, or Scale/Improvisation prompts) into an immutable Project
 * and its EditableArrangementProject so it loads natively into Canvas Studio.
 */
export function melodyToStudioProject(
  melody: Melody,
  sourceFileName?: string,
): { project: Project; editableProject: EditableArrangementProject } {
  const sourceHash = deterministicSettingsHash(
    `${melody.id}:${melody.title}:${melody.tempoQpm}:${melody.events.length}`,
  );
  const meter = melody.meter ?? { numerator: 4, denominator: 4 };
  const rawNotes: RawImportedNote[] = melody.events
    .filter((ev) => ev.kind === "note" && ev.midi !== undefined)
    .map((ev) => ({
      id: ev.id,
      midi: ev.midi!,
      startTick: Math.round(ev.startBeat * CANONICAL_PPQ),
      durationTick: Math.max(120, Math.round(ev.durationBeats * CANONICAL_PPQ)),
      writtenPitch: ev.writtenPitch ? { ...ev.writtenPitch } : undefined,
      velocity: ev.velocity !== undefined ? Math.round(ev.velocity * 127) : undefined,
    }));

  const midis = rawNotes.map((n) => n.midi);
  const minMidi = midis.length > 0 ? Math.min(...midis) : 60;
  const maxMidi = midis.length > 0 ? Math.max(...midis) : 72;

  const settings: Settings = {
    sourceId: melody.id,
    strategy: "as-written",
    overlapPolicy: "trim-previous",
    grid: "off",
    tempoQpm: melody.tempoQpm || 100,
    meter: { numerator: meter.numerator, denominator: meter.denominator },
    prefer: "sharps",
    octaveShift: 0,
    minMidi: 48,
    maxMidi: 84,
  };

  const candidateId = `cand-${melody.id}-${sourceHash.slice(0, 8)}`;
  const candidate: Candidate = {
    id: candidateId,
    label: melody.title,
    sourceDescription: sourceFileName ?? `${melody.id}.abc`,
    rawNotes,
    canonicalEvents: melody.events.map((ev) => ({
      ...ev,
      writtenPitch: ev.writtenPitch ? { ...ev.writtenPitch } : undefined,
    })),
    tempoQpm: melody.tempoQpm || 100,
    meter: { numerator: meter.numerator, denominator: meter.denominator },
    key: { tonic: "C", mode: "major", prefer: "sharps" },
    settings,
    warnings: [],
    metrics: {
      noteCount: rawNotes.length,
      minMidi,
      maxMidi,
    },
  };

  const project: Project = {
    schemaVersion: 1,
    provenance: {
      sourceType: "midi",
      fileName: sourceFileName ?? `${melody.id}.abc`,
      byteLength: rawNotes.length * 16,
      sha256: sourceHash,
      importer: "studio-melody",
      importerVersion: "1.0.0",
    },
    sourceSummary: {
      format: "abc",
      tempoChanges: 0,
      meterChanges: 0,
      inventory: [
        {
          id: melody.id,
          label: melody.title,
          noteCount: rawNotes.length,
          minMidi,
          maxMidi,
        },
      ],
    },
    candidates: [candidate],
    selectedCandidateId: candidateId,
    settingsHash: sourceHash,
  };

  const editableProject = createEditableArrangementFromCandidate(project, candidateId);
  return { project, editableProject };
}

import { midiToFrequency } from "../music/pitch";
import type { Melody } from "../music/melody";
import { OutputContaminationGuard } from "./OutputContaminationGuard";
import { ReferencePlaybackSession } from "./ReferencePlaybackSession";

export type SampleZoneStatus = "idle" | "loading" | "sampled" | "failed";
export type PlaybackVoiceFamily =
  "harmonica" | "kalimba" | "melodica" | "midi-keyboard" | "pontic-lyra";

interface SampleZone {
  midi: number;
  file: string;
  buffer?: AudioBuffer;
  status: SampleZoneStatus;
  error?: string;
}
interface Voice {
  source: AudioScheduledSourceNode;
  extraSources?: AudioScheduledSourceNode[];
  gain: GainNode;
  referenceSessionId?: number;
}
const SAMPLE_FILES = ["c4", "e4", "g4", "c5", "e5", "g5", "c6", "e6", "g6", "c7"] as const;
export type PlaybackInstrumentStatus = "loading" | "sampled" | "degraded";
type SampleFetch = (input: RequestInfo | URL) => Promise<Response>;

export class PlaybackEngine {
  private context?: AudioContext;
  private preloadPromise?: Promise<void>;
  private voiceFamily: PlaybackVoiceFamily = "harmonica";
  private zones: SampleZone[] = [60, 64, 67, 72, 76, 79, 84, 88, 91, 96].map((midi, index) => ({
    midi,
    file: SAMPLE_FILES[index]!,
    status: "idle",
  }));
  private voices = new Map<string, Voice>();
  private pendingRelease = new Set<string>();
  private referenceGeneration = 0;
  private referenceSession?: ReferencePlaybackSession;
  private error?: string;
  readonly guard = new OutputContaminationGuard(180);
  constructor(
    private readonly contextFactory: () => AudioContext = () =>
      new AudioContext({ latencyHint: "interactive" }),
    private readonly sampleFetch: SampleFetch = (input) => globalThis.fetch(input),
  ) {}
  setVoiceFamily(family: PlaybackVoiceFamily): void {
    this.voiceFamily = family;
  }
  getVoiceFamily(): PlaybackVoiceFamily {
    return this.voiceFamily;
  }
  async ready(): Promise<AudioContext> {
    this.context ??= this.contextFactory();
    if (this.context.state === "suspended") await this.context.resume();
    return this.context;
  }
  async preload(): Promise<void> {
    if (this.preloadPromise) return this.preloadPromise;
    this.preloadPromise = (async () => {
      const context = await this.ready();
      const pending = this.zones.filter((zone) => !zone.buffer);
      pending.forEach((zone) => {
        zone.status = "loading";
        zone.error = undefined;
      });
      const results = await Promise.allSettled(
        pending.map(async (zone) => {
          const response = await this.sampleFetch(
            `${import.meta.env.BASE_URL}audio/harmonica/${zone.file}.wav`,
          );
          if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
          zone.buffer = await context.decodeAudioData(await response.arrayBuffer());
          zone.status = "sampled";
        }),
      );
      results.forEach((result, index) => {
        if (result.status === "rejected") {
          const zone = pending[index]!;
          zone.status = "failed";
          zone.error =
            result.reason instanceof Error ? result.reason.message : String(result.reason);
        }
      });
      const failed = this.zones.filter((zone) => zone.status === "failed");
      this.error = failed.length
        ? `${failed.length} sampled zone${failed.length === 1 ? "" : "s"} unavailable; ${this.zones.some((zone) => zone.buffer) ? "using nearest decoded sample" : "using oscillator fallback"}`
        : undefined;
      if (!this.zones.some((zone) => zone.buffer)) throw new Error(this.error);
    })();
    try {
      await this.preloadPromise;
    } finally {
      if (this.zones.some((zone) => zone.status === "failed")) this.preloadPromise = undefined;
    }
  }
  async noteOn(
    key: string,
    midi: number,
    at?: number,
    voiceFamily: PlaybackVoiceFamily = this.voiceFamily,
  ): Promise<void> {
    const context = await this.ready();
    if (voiceFamily === "harmonica") {
      try {
        await this.preload();
      } catch {
        /* explicit fallback below */
      }
    }
    const start = Math.max(context.currentTime, at ?? context.currentTime),
      gain = context.createGain();
    gain.connect(context.destination);
    let source: AudioScheduledSourceNode;
    let extraSources: AudioScheduledSourceNode[] | undefined;
    if (voiceFamily === "harmonica") {
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.22, start + 0.035);
      const zone = nearestZone(this.zones, midi);
      if (zone?.buffer) {
        const sampler = context.createBufferSource();
        sampler.buffer = zone.buffer;
        sampler.playbackRate.value = 2 ** ((midi - zone.midi) / 12);
        sampler.loop = true;
        sampler.loopStart = Math.min(0.7, zone.buffer.duration * 0.2);
        sampler.loopEnd = Math.max(sampler.loopStart + 0.25, zone.buffer.duration - 0.45);
        sampler.connect(gain);
        source = sampler;
      } else {
        const oscillator = context.createOscillator();
        oscillator.type = "triangle";
        oscillator.frequency.value = midiToFrequency(midi);
        oscillator.connect(gain);
        source = oscillator;
      }
      source.start(start);
    } else {
      const synth = buildSynthesizedVoice(context, gain, midi, start, voiceFamily);
      source = synth.source;
      extraSources = synth.extraSources;
      source.start(start);
      extraSources?.forEach((s) => s.start(start));
    }
    stopVoiceSources(this.voices.get(key));
    this.voices.set(key, { source, extraSources, gain });
    this.guard.blockFor(60_000);
    source.addEventListener("ended", () => {
      if (this.voices.get(key)?.source === source) this.voices.delete(key);
    });
    if (this.pendingRelease.delete(key)) this.noteOff(key);
  }
  noteOff(key: string, at?: number): void {
    const voice = this.voices.get(key);
    if (!voice || !this.context) {
      this.pendingRelease.add(key);
      return;
    }
    const stopAt = Math.max(this.context.currentTime, at ?? this.context.currentTime);
    voice.gain.gain.cancelScheduledValues(stopAt);
    voice.gain.gain.setValueAtTime(Math.max(0.001, voice.gain.gain.value), stopAt);
    voice.gain.gain.exponentialRampToValueAtTime(0.001, stopAt + 0.12);
    stopVoiceSources(voice, stopAt + 0.14);
    this.voices.delete(key);
    if (!this.voices.size) this.guard.releaseAfterTail();
  }
  async playNote(midi: number, durationSec = 0.7, at?: number): Promise<void> {
    const context = await this.ready(),
      start = at ?? context.currentTime,
      key = `scheduled-${midi}-${start}`;
    try {
      await this.preload();
    } catch {
      /* explicit degraded fallback below */
    }
    this.scheduleVoice(key, midi, start, start + durationSec);
    this.guard.blockFor(Math.max(0, start - context.currentTime + durationSec) * 1000);
  }
  async playMelody(melody: Melody, tempoScale = 1, countInBeats = 0): Promise<number> {
    const session = await this.startReferencePlayback(melody, 0, tempoScale, countInBeats);
    return session?.state.startedAtAudioTime ?? (await this.ready()).currentTime;
  }
  async startReferencePlayback(
    melody: Melody,
    requestedStartBeat = 0,
    tempoScale = 1,
    countInBeats = 0,
  ): Promise<ReferencePlaybackSession | undefined> {
    this.stopReferencePlayback();
    const request = ++this.referenceGeneration,
      context = await this.ready();
    try {
      await this.preload();
    } catch {
      /* explicit degraded fallback below */
    }
    if (request !== this.referenceGeneration) return undefined;
    const endBeat = melody.events.reduce(
      (end, event) => Math.max(end, event.startBeat + event.durationBeats),
      0,
    );
    const startedAtBeat =
      requestedStartBeat >= endBeat - 0.001
        ? 0
        : Math.max(0, Math.min(requestedStartBeat, endBeat));
    const beatSec = 60 / (melody.tempoQpm * tempoScale),
      startedAtAudioTime = context.currentTime + 0.06 + countInBeats * beatSec;
    const session = new ReferencePlaybackSession({
      id: request,
      startedAtAudioTime,
      startedAtBeat,
      endBeat,
      tempoQpm: melody.tempoQpm * tempoScale,
    });
    this.referenceSession = session;
    for (const event of melody.events) {
      const effectiveStart = Math.max(0, event.startBeat + (event.midiStartOffsetBeats ?? 0));
      const effectiveDur = Math.max(0.05, event.durationBeats * (event.midiGateRatio ?? 1));
      const eventEnd = effectiveStart + effectiveDur;
      if (event.kind !== "note" || event.midi === undefined || eventEnd <= startedAtBeat) continue;
      const voiceStart = startedAtAudioTime + Math.max(0, effectiveStart - startedAtBeat) * beatSec;
      const voiceEnd = startedAtAudioTime + (eventEnd - startedAtBeat) * beatSec;
      this.scheduleVoice(
        `reference-${request}-${event.id}`,
        event.midi,
        voiceStart,
        voiceEnd,
        request,
        this.voiceFamily,
        event.velocity,
      );
    }
    this.guard.blockFor(
      (startedAtAudioTime - context.currentTime + (endBeat - startedAtBeat) * beatSec) * 1000,
    );
    return session;
  }
  async startMultiPartPlayback(
    parts: readonly {
      readonly id: string;
      readonly melody: Melody;
      readonly voiceFamily: PlaybackVoiceFamily;
    }[],
    requestedStartBeat = 0,
    tempoScale = 1,
    countInBeats = 0,
  ): Promise<ReferencePlaybackSession | undefined> {
    this.stopReferencePlayback();
    if (parts.length === 0) return undefined;
    const request = ++this.referenceGeneration,
      context = await this.ready();
    if (parts.some((p) => p.voiceFamily === "harmonica")) {
      try {
        await this.preload();
      } catch {
        /* explicit degraded fallback below */
      }
    }
    if (request !== this.referenceGeneration) return undefined;
    const endBeat = parts.reduce(
      (maxEnd, part) =>
        part.melody.events.reduce(
          (end, event) => Math.max(end, event.startBeat + event.durationBeats),
          maxEnd,
        ),
      0,
    );
    const tempoQpm = parts[0]!.melody.tempoQpm;
    const startedAtBeat =
      requestedStartBeat >= endBeat - 0.001
        ? 0
        : Math.max(0, Math.min(requestedStartBeat, endBeat));
    const beatSec = 60 / (tempoQpm * tempoScale),
      startedAtAudioTime = context.currentTime + 0.06 + countInBeats * beatSec;
    const session = new ReferencePlaybackSession({
      id: request,
      startedAtAudioTime,
      startedAtBeat,
      endBeat,
      tempoQpm: tempoQpm * tempoScale,
    });
    this.referenceSession = session;
    for (const part of parts) {
      for (const event of part.melody.events) {
        const effectiveStart = Math.max(0, event.startBeat + (event.midiStartOffsetBeats ?? 0));
        const effectiveDur = Math.max(0.05, event.durationBeats * (event.midiGateRatio ?? 1));
        const eventEnd = effectiveStart + effectiveDur;
        if (event.kind !== "note" || event.midi === undefined || eventEnd <= startedAtBeat) {
          continue;
        }
        const voiceStart =
          startedAtAudioTime + Math.max(0, effectiveStart - startedAtBeat) * beatSec;
        const voiceEnd = startedAtAudioTime + (eventEnd - startedAtBeat) * beatSec;
        this.scheduleVoice(
          `reference-${request}-${part.id}-${event.id}`,
          event.midi,
          voiceStart,
          voiceEnd,
          request,
          part.voiceFamily,
          event.velocity,
        );
      }
    }
    this.guard.blockFor(
      (startedAtAudioTime - context.currentTime + (endBeat - startedAtBeat) * beatSec) * 1000,
    );
    return session;
  }
  referenceSnapshot(): {
    status: "idle" | "playing" | "complete";
    positionBeat: number;
    session?: ReferencePlaybackSession;
  } {
    const session = this.referenceSession;
    if (!session || !this.context) return { status: "idle", positionBeat: 0 };
    const positionBeat = session.positionBeat(this.context.currentTime);
    if (session.isComplete(this.context.currentTime)) {
      this.stopReferencePlayback(true);
      return { status: "complete", positionBeat, session };
    }
    return { status: "playing", positionBeat, session };
  }
  stopReferencePlayback(completed = false): void {
    this.referenceGeneration++;
    const session = this.referenceSession;
    this.referenceSession = undefined;
    if (session)
      for (const [key, voice] of this.voices) {
        if (voice.referenceSessionId === session.state.id) {
          stopVoiceSources(voice);
          this.voices.delete(key);
        }
      }
    if (!completed) this.guard.releaseAfterTail();
  }
  private scheduleVoice(
    key: string,
    midi: number,
    start: number,
    end: number,
    referenceSessionId?: number,
    voiceFamily: PlaybackVoiceFamily = this.voiceFamily,
    velocity = 0.68,
  ): void {
    const context = this.context!;
    const velScale = Math.max(0.12, Math.min(1.45, velocity / 0.68));
    const gain = context.createGain();
    const outGain = context.createGain();
    outGain.gain.value = velScale;
    gain.connect(outGain);
    outGain.connect(context.destination);
    let source: AudioScheduledSourceNode;
    let extraSources: AudioScheduledSourceNode[] | undefined;

    if (voiceFamily === "harmonica") {
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.22, start + 0.035);
      const zone = nearestZone(this.zones, midi);
      if (zone?.buffer) {
        const sampler = context.createBufferSource();
        sampler.buffer = zone.buffer;
        sampler.playbackRate.value = 2 ** ((midi - zone.midi) / 12);
        sampler.loop = true;
        sampler.loopStart = Math.min(0.7, zone.buffer.duration * 0.2);
        sampler.loopEnd = Math.max(sampler.loopStart + 0.25, zone.buffer.duration - 0.45);
        sampler.connect(gain);
        source = sampler;
      } else {
        const oscillator = context.createOscillator();
        oscillator.type = "triangle";
        oscillator.frequency.value = midiToFrequency(midi);
        oscillator.connect(gain);
        source = oscillator;
      }
      const releaseAt = Math.max(start, end - 0.08);
      gain.gain.setValueAtTime(0.22, releaseAt);
      gain.gain.exponentialRampToValueAtTime(0.001, end + 0.1);
      source.start(start);
      source.stop(end + 0.12);
    } else {
      const synth = buildSynthesizedVoice(context, gain, midi, start, voiceFamily, end);
      source = synth.source;
      extraSources = synth.extraSources;
      const stopTime = end + (voiceFamily === "kalimba" ? 0.35 : 0.14);
      source.start(start);
      source.stop(stopTime);
      extraSources?.forEach((s) => {
        s.start(start);
        s.stop(stopTime);
      });
    }

    stopVoiceSources(this.voices.get(key));
    this.voices.set(key, { source, extraSources, gain, referenceSessionId });
    source.addEventListener("ended", () => {
      if (this.voices.get(key)?.source === source) this.voices.delete(key);
    });
  }
  stop(): void {
    this.referenceGeneration++;
    this.referenceSession = undefined;
    for (const voice of this.voices.values()) {
      stopVoiceSources(voice);
    }
    this.voices.clear();
    this.pendingRelease.clear();
    this.guard.releaseAfterTail();
  }
  get diagnostics(): {
    status: PlaybackInstrumentStatus;
    instrument: string;
    error?: string;
    zones: Record<string, SampleZoneStatus>;
    zoneErrors: Record<string, string>;
    sampleRate?: number;
    baseLatency?: number;
    outputLatency?: number;
  } {
    const sampled = this.zones.filter((zone) => zone.buffer).length,
      loading = this.zones.some((zone) => zone.status === "loading" || zone.status === "idle"),
      status: PlaybackInstrumentStatus = loading
        ? "loading"
        : sampled === this.zones.length
          ? "sampled"
          : "degraded";
    return {
      status,
      instrument: sampled ? "VCSL Hohner Super 64 samples" : "oscillator fallback",
      error: this.error,
      zones: Object.fromEntries(this.zones.map((zone) => [zone.file, zone.status])),
      zoneErrors: Object.fromEntries(
        this.zones.filter((zone) => zone.error).map((zone) => [zone.file, zone.error!]),
      ),
      sampleRate: this.context?.sampleRate,
      baseLatency: this.context?.baseLatency,
      outputLatency: this.context?.outputLatency,
    };
  }
  get activeReferenceVoiceCount(): number {
    return [...this.voices.values()].filter((voice) => voice.referenceSessionId !== undefined)
      .length;
  }
  get activeReferenceSessionCount(): number {
    return this.referenceSession ? 1 : 0;
  }
}

function stopVoiceSources(voice?: Voice, at?: number): void {
  if (!voice) return;
  const all = [voice.source, ...(voice.extraSources ?? [])];
  for (const s of all) {
    try {
      if (at !== undefined) s.stop(at);
      else s.stop();
    } catch {
      /* already stopped */
    }
  }
}

/**
 * Expressive local WebAudio synthesis for non-harmonica studio instruments
 * (kalimba plucked tine, melodica free-reed, Pontic lyra bowed string, keyboard piano).
 */
function buildSynthesizedVoice(
  context: AudioContext,
  masterGain: GainNode,
  midi: number,
  start: number,
  family: Exclude<PlaybackVoiceFamily, "harmonica">,
  end?: number,
): { source: AudioScheduledSourceNode; extraSources?: AudioScheduledSourceNode[] } {
  const freq = midiToFrequency(midi);
  const canFilter = typeof context.createBiquadFilter === "function";

  if (family === "kalimba") {
    // Plucked spring-steel tine: warm fundamental + 2.756x bar mode + 5.404x brief pluck ping + mahogany box resonance
    const fundamental = context.createOscillator();
    fundamental.type = "sine";
    fundamental.frequency.value = freq;

    const overtone = context.createOscillator();
    overtone.type = "sine";
    overtone.frequency.value = freq * 2.756;
    const overtoneGain = context.createGain();
    overtoneGain.gain.setValueAtTime(0.18, start);
    overtoneGain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);

    const pluckPing = context.createOscillator();
    pluckPing.type = "sine";
    pluckPing.frequency.value = Math.min(8500, freq * 5.404);
    const pingGain = context.createGain();
    pingGain.gain.setValueAtTime(0.08, start);
    pingGain.gain.exponentialRampToValueAtTime(0.001, start + 0.032);

    if (canFilter) {
      const boxRes = context.createBiquadFilter();
      boxRes.type = "peaking";
      boxRes.frequency.value = 340;
      boxRes.Q.value = 1.8;
      boxRes.gain.value = 4.5;

      const body = context.createBiquadFilter();
      body.type = "lowpass";
      body.frequency.value = Math.min(4800, freq * 5.5);

      fundamental.connect(boxRes);
      overtone.connect(overtoneGain);
      overtoneGain.connect(boxRes);
      pluckPing.connect(pingGain);
      pingGain.connect(boxRes);
      boxRes.connect(body);
      body.connect(masterGain);
    } else {
      fundamental.connect(masterGain);
      overtone.connect(overtoneGain);
      overtoneGain.connect(masterGain);
      pluckPing.connect(pingGain);
      pingGain.connect(masterGain);
    }

    masterGain.gain.setValueAtTime(0.0001, start);
    masterGain.gain.linearRampToValueAtTime(0.34, start + 0.005);
    const decayEnd = end !== undefined ? Math.max(start + 0.5, end + 0.34) : start + 1.25;
    masterGain.gain.exponentialRampToValueAtTime(0.001, decayEnd);
    return { source: fundamental, extraSources: [overtone, pluckPing] };
  }

  if (family === "melodica") {
    // Free-reed breath keyboard: gently detuned saw + triangle + nasal reed formant + warm breath envelope
    const reed1 = context.createOscillator();
    reed1.type = "sawtooth";
    reed1.frequency.value = freq;

    const reed2 = context.createOscillator();
    reed2.type = "triangle";
    reed2.frequency.value = freq * 1.003;

    if (canFilter) {
      const formant = context.createBiquadFilter();
      formant.type = "peaking";
      formant.frequency.value = Math.min(1800, Math.max(850, freq * 2.2));
      formant.Q.value = 2.4;
      formant.gain.value = 5;

      const filter = context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.setValueAtTime(Math.min(3000, Math.max(1200, freq * 4.2)), start);
      filter.frequency.exponentialRampToValueAtTime(
        Math.min(2200, Math.max(900, freq * 2.9)),
        start + 0.18,
      );
      filter.Q.value = 1.3;

      reed1.connect(formant);
      reed2.connect(formant);
      formant.connect(filter);
      filter.connect(masterGain);
    } else {
      reed1.connect(masterGain);
      reed2.connect(masterGain);
    }

    masterGain.gain.setValueAtTime(0.0001, start);
    masterGain.gain.linearRampToValueAtTime(0.18, start + 0.028);
    if (end !== undefined) {
      const releaseAt = Math.max(start + 0.032, end - 0.05);
      masterGain.gain.setValueAtTime(0.18, releaseAt);
      masterGain.gain.exponentialRampToValueAtTime(0.001, end + 0.09);
    }
    return { source: reed1, extraSources: [reed2] };
  }

  if (family === "pontic-lyra") {
    // Bowed fretless string: sawtooth + harmonic shimmer + wooden body formants + expressive bow vibrato
    const stringOsc = context.createOscillator();
    stringOsc.type = "sawtooth";
    stringOsc.frequency.value = freq;

    const shimmer = context.createOscillator();
    shimmer.type = "triangle";
    shimmer.frequency.value = freq * 2.001;
    const shimmerGain = context.createGain();
    shimmerGain.gain.value = 0.22;

    const vibrato = context.createOscillator();
    vibrato.type = "sine";
    vibrato.frequency.value = 5.6;
    const vibratoDepth = context.createGain();
    vibratoDepth.gain.setValueAtTime(0.0001, start);
    vibratoDepth.gain.linearRampToValueAtTime(freq * 0.0085, start + 0.14);
    vibrato.connect(vibratoDepth);
    vibratoDepth.connect(stringOsc.frequency);

    if (canFilter) {
      const bodyLow = context.createBiquadFilter();
      bodyLow.type = "peaking";
      bodyLow.frequency.value = 440;
      bodyLow.Q.value = 2.0;
      bodyLow.gain.value = 4;

      const body = context.createBiquadFilter();
      body.type = "bandpass";
      body.frequency.value = Math.min(2200, Math.max(760, freq * 2.2));
      body.Q.value = 1.3;

      stringOsc.connect(bodyLow);
      shimmer.connect(shimmerGain);
      shimmerGain.connect(bodyLow);
      bodyLow.connect(body);
      body.connect(masterGain);
    } else {
      stringOsc.connect(masterGain);
      shimmer.connect(shimmerGain);
      shimmerGain.connect(masterGain);
    }

    masterGain.gain.setValueAtTime(0.0001, start);
    masterGain.gain.linearRampToValueAtTime(0.25, start + 0.055);
    if (end !== undefined) {
      const releaseAt = Math.max(start + 0.06, end - 0.06);
      masterGain.gain.setValueAtTime(0.25, releaseAt);
      masterGain.gain.exponentialRampToValueAtTime(0.001, end + 0.11);
    }
    return { source: stringOsc, extraSources: [shimmer, vibrato] };
  }

  // MIDI Keyboard / Piano: hammer-struck fundamental + 2nd/3rd harmonics through brightness-decay lowpass
  const osc1 = context.createOscillator();
  osc1.type = "triangle";
  osc1.frequency.value = freq;
  const osc2 = context.createOscillator();
  osc2.type = "sine";
  osc2.frequency.value = freq * 2;
  const osc2Gain = context.createGain();
  osc2Gain.gain.setValueAtTime(0.16, start);
  osc2Gain.gain.exponentialRampToValueAtTime(0.001, start + 0.36);

  const osc3 = context.createOscillator();
  osc3.type = "sine";
  osc3.frequency.value = freq * 3;
  const osc3Gain = context.createGain();
  osc3Gain.gain.setValueAtTime(0.06, start);
  osc3Gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);

  if (canFilter) {
    const lp = context.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(Math.min(5600, freq * 7), start);
    lp.frequency.exponentialRampToValueAtTime(Math.min(2200, freq * 2.8), start + 0.28);
    osc1.connect(lp);
    osc2.connect(osc2Gain);
    osc2Gain.connect(lp);
    osc3.connect(osc3Gain);
    osc3Gain.connect(lp);
    lp.connect(masterGain);
  } else {
    osc1.connect(masterGain);
    osc2.connect(osc2Gain);
    osc2Gain.connect(masterGain);
    osc3.connect(osc3Gain);
    osc3Gain.connect(masterGain);
  }

  masterGain.gain.setValueAtTime(0.0001, start);
  masterGain.gain.linearRampToValueAtTime(0.27, start + 0.007);
  if (end !== undefined) {
    const releaseAt = Math.max(start + 0.02, end - 0.06);
    masterGain.gain.exponentialRampToValueAtTime(0.13, releaseAt);
    masterGain.gain.exponentialRampToValueAtTime(0.001, end + 0.13);
  }
  return { source: osc1, extraSources: [osc2, osc3] };
}

function nearestZone(zones: readonly SampleZone[], midi: number): SampleZone | undefined {
  return zones
    .filter((zone) => zone.buffer)
    .sort((a, b) => Math.abs(a.midi - midi) - Math.abs(b.midi - midi))[0];
}

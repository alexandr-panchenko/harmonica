/**
 * Local-only WebMIDI 1.0 input adapter for MIDI keyboards and electronic melodicas.
 * Framework-independent and testable via an injectable `requestMIDIAccess` provider.
 */

export type WebMidiStatus =
  "unsupported" | "idle" | "connecting" | "connected" | "denied" | "error";

export interface WebMidiDeviceInfo {
  readonly id: string;
  readonly name: string;
  readonly manufacturer: string;
  readonly state: "connected" | "disconnected";
}

export interface ActiveMidiNote {
  readonly midi: number;
  readonly velocity: number;
  readonly velocityNormalized: number;
  readonly channel: number;
  readonly deviceId: string;
  readonly startedAt: number;
}

export interface CompletedMidiNote extends ActiveMidiNote {
  readonly endedAt: number;
  readonly durationMs: number;
}

export type ParsedMidiMessage =
  | {
      readonly type: "noteon";
      readonly channel: number;
      readonly midi: number;
      readonly velocity: number;
      readonly velocityNormalized: number;
      readonly timestampMs: number;
    }
  | {
      readonly type: "noteoff";
      readonly channel: number;
      readonly midi: number;
      readonly velocity: number;
      readonly velocityNormalized: number;
      readonly timestampMs: number;
    }
  | {
      readonly type: "allnotesoff";
      readonly channel: number;
      readonly timestampMs: number;
    };

export interface WebMidiSnapshot {
  readonly status: WebMidiStatus;
  readonly errorMessage: string;
  readonly devices: readonly WebMidiDeviceInfo[];
  readonly selectedDeviceId: string;
  readonly activeNotes: readonly ActiveMidiNote[];
  readonly lastNote: ActiveMidiNote | null;
}

/** Minimal subset of the standard WebMIDI API needed by the adapter. */
export interface MidiMessageEventLike {
  readonly data: Uint8Array | null;
  readonly timeStamp?: number;
}

export interface MidiInputPortLike {
  readonly id: string;
  readonly name?: string | null;
  readonly manufacturer?: string | null;
  readonly state?: string;
  onmidimessage: ((event: MidiMessageEventLike) => void) | null;
}

export interface MidiAccessLike {
  readonly inputs: ReadonlyMap<string, MidiInputPortLike>;
  onstatechange: ((event: unknown) => void) | null;
}

export type RequestMidiAccessFn = (options?: { sysex?: boolean }) => Promise<MidiAccessLike>;

export interface WebMidiCallbacks {
  onNoteOn?: (note: ActiveMidiNote) => void;
  onNoteOff?: (note: CompletedMidiNote) => void;
  onStateChange?: (snapshot: WebMidiSnapshot) => void;
}

/**
 * Parses a raw MIDI 1.0 channel voice packet into a typed note/all-notes-off event.
 * Returns `null` for unsupported or malformed messages (clock, active sensing, CC, etc.).
 */
export function parseMidiMessage(
  data: Uint8Array | null | undefined,
  timestampMs: number,
): ParsedMidiMessage | null {
  if (!data || data.length < 2) {
    return null;
  }
  const statusByte = data[0]!;
  // Ignore system realtime / common messages (0xF0..0xFF) and invalid data bytes (< 0x80)
  if (statusByte < 0x80 || statusByte >= 0xf0) {
    return null;
  }
  const command = statusByte & 0xf0;
  const channel = statusByte & 0x0f;
  const data1 = data[1]! & 0x7f;
  const data2 = data.length >= 3 ? data[2]! & 0x7f : 0;

  if (command === 0x90) {
    if (data2 === 0) {
      return {
        type: "noteoff",
        channel,
        midi: data1,
        velocity: 0,
        velocityNormalized: 0,
        timestampMs,
      };
    }
    return {
      type: "noteon",
      channel,
      midi: data1,
      velocity: data2,
      velocityNormalized: Number((data2 / 127).toFixed(3)),
      timestampMs,
    };
  }

  if (command === 0x80) {
    return {
      type: "noteoff",
      channel,
      midi: data1,
      velocity: data2,
      velocityNormalized: Number((data2 / 127).toFixed(3)),
      timestampMs,
    };
  }

  // Control Change: 120 = All Sound Off, 123 = All Notes Off
  if (command === 0xb0 && (data1 === 120 || data1 === 123)) {
    return {
      type: "allnotesoff",
      channel,
      timestampMs,
    };
  }

  return null;
}

function defaultRequestMidiAccess(): RequestMidiAccessFn | null {
  if (typeof navigator === "undefined" || typeof navigator.requestMIDIAccess !== "function") {
    return null;
  }
  return (options) => navigator.requestMIDIAccess(options) as unknown as Promise<MidiAccessLike>;
}

export class WebMidiInput {
  private readonly requestAccess: RequestMidiAccessFn | null;
  private readonly now: () => number;
  private callbacks: WebMidiCallbacks;
  private access: MidiAccessLike | null = null;
  private boundPorts = new Set<MidiInputPortLike>();
  private status: WebMidiStatus;
  private errorMessage = "";
  private selectedDeviceId = "all";
  private readonly activeNotes = new Map<string, ActiveMidiNote>();
  private lastNote: ActiveMidiNote | null = null;

  constructor(options?: {
    requestMIDIAccess?: RequestMidiAccessFn | null;
    now?: () => number;
    callbacks?: WebMidiCallbacks;
  }) {
    this.requestAccess =
      options?.requestMIDIAccess !== undefined
        ? options.requestMIDIAccess
        : defaultRequestMidiAccess();
    this.now = options?.now ?? (() => performance.now());
    this.callbacks = options?.callbacks ?? {};
    this.status = this.requestAccess ? "idle" : "unsupported";
  }

  setCallbacks(callbacks: WebMidiCallbacks): void {
    this.callbacks = callbacks;
  }

  getSnapshot(): WebMidiSnapshot {
    const devices = this.listDevices();
    const notes = [...this.activeNotes.values()].sort((a, b) => a.startedAt - b.startedAt);
    return {
      status: this.status,
      errorMessage: this.errorMessage,
      devices,
      selectedDeviceId: this.selectedDeviceId,
      activeNotes: notes,
      lastNote: this.lastNote,
    };
  }

  async connect(): Promise<WebMidiSnapshot> {
    if (!this.requestAccess) {
      this.status = "unsupported";
      this.errorMessage = "WebMIDI API is not supported in this browser.";
      this.emitState();
      return this.getSnapshot();
    }

    this.status = "connecting";
    this.errorMessage = "";
    this.emitState();

    try {
      const access = await this.requestAccess({ sysex: false });
      this.detachPorts();
      this.access = access;
      this.access.onstatechange = () => {
        this.bindActivePorts();
        this.emitState();
      };
      this.bindActivePorts();
      this.status = "connected";
      this.errorMessage = "";
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      this.status = name === "SecurityError" || name === "NotAllowedError" ? "denied" : "error";
      this.errorMessage =
        err instanceof Error ? err.message : "Failed to initialize WebMIDI access.";
    }

    this.emitState();
    return this.getSnapshot();
  }

  selectDevice(deviceId: string): void {
    this.selectedDeviceId = deviceId || "all";
    this.releaseAllActiveNotes(this.now());
    this.bindActivePorts();
    this.emitState();
  }

  disconnect(): void {
    this.releaseAllActiveNotes(this.now());
    this.detachPorts();
    if (this.access) {
      this.access.onstatechange = null;
      this.access = null;
    }
    this.status = this.requestAccess ? "idle" : "unsupported";
    this.errorMessage = "";
    this.emitState();
  }

  dispose(): void {
    this.disconnect();
    this.callbacks = {};
  }

  /**
   * Feeds a raw MIDI packet directly into the controller (useful for deterministic tests or virtual MIDI bridges).
   */
  injectMessage(data: Uint8Array, deviceId = "virtual-midi", timestampMs?: number): void {
    this.handlePacket(data, deviceId, timestampMs ?? this.now());
  }

  private listDevices(): WebMidiDeviceInfo[] {
    if (!this.access) {
      return [];
    }
    const devices: WebMidiDeviceInfo[] = [];
    for (const port of this.access.inputs.values()) {
      devices.push({
        id: port.id,
        name: port.name?.trim() || `MIDI Input ${devices.length + 1}`,
        manufacturer: port.manufacturer?.trim() || "",
        state: port.state === "disconnected" ? "disconnected" : "connected",
      });
    }
    return devices;
  }

  private bindActivePorts(): void {
    this.detachPorts();
    if (!this.access) {
      return;
    }
    for (const port of this.access.inputs.values()) {
      if (this.selectedDeviceId !== "all" && port.id !== this.selectedDeviceId) {
        continue;
      }
      port.onmidimessage = (event) => {
        if (!event.data) return;
        const ts =
          typeof event.timeStamp === "number" && Number.isFinite(event.timeStamp)
            ? event.timeStamp
            : this.now();
        this.handlePacket(event.data, port.id, ts);
      };
      this.boundPorts.add(port);
    }
  }

  private detachPorts(): void {
    for (const port of this.boundPorts) {
      port.onmidimessage = null;
    }
    this.boundPorts.clear();
  }

  private noteKey(deviceId: string, channel: number, midi: number): string {
    return `${deviceId}:${channel}:${midi}`;
  }

  private handlePacket(data: Uint8Array, deviceId: string, timestampMs: number): void {
    const parsed = parseMidiMessage(data, timestampMs);
    if (!parsed) {
      return;
    }

    if (parsed.type === "allnotesoff") {
      this.releaseAllActiveNotes(timestampMs, deviceId, parsed.channel);
      this.emitState();
      return;
    }

    const key = this.noteKey(deviceId, parsed.channel, parsed.midi);

    if (parsed.type === "noteon") {
      const active: ActiveMidiNote = {
        midi: parsed.midi,
        velocity: parsed.velocity,
        velocityNormalized: parsed.velocityNormalized,
        channel: parsed.channel,
        deviceId,
        startedAt: timestampMs,
      };
      this.activeNotes.set(key, active);
      this.lastNote = active;
      this.callbacks.onNoteOn?.(active);
      this.emitState();
      return;
    }

    const existing = this.activeNotes.get(key);
    this.activeNotes.delete(key);
    const startedAt = existing?.startedAt ?? timestampMs;
    const durationMs = Math.max(20, Math.round(timestampMs - startedAt));
    const completed: CompletedMidiNote = {
      midi: parsed.midi,
      velocity: existing?.velocity ?? parsed.velocity,
      velocityNormalized: existing?.velocityNormalized ?? parsed.velocityNormalized,
      channel: parsed.channel,
      deviceId,
      startedAt,
      endedAt: timestampMs,
      durationMs,
    };
    this.callbacks.onNoteOff?.(completed);
    this.emitState();
  }

  private releaseAllActiveNotes(timestampMs: number, deviceId?: string, channel?: number): void {
    for (const [key, active] of this.activeNotes.entries()) {
      if (deviceId !== undefined && active.deviceId !== deviceId) continue;
      if (channel !== undefined && active.channel !== channel) continue;
      this.activeNotes.delete(key);
      const completed: CompletedMidiNote = {
        ...active,
        endedAt: timestampMs,
        durationMs: Math.max(20, Math.round(timestampMs - active.startedAt)),
      };
      this.callbacks.onNoteOff?.(completed);
    }
  }

  private emitState(): void {
    this.callbacks.onStateChange?.(this.getSnapshot());
  }
}

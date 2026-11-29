import { useCallback, useEffect, useRef, useState } from "react";
import {
  type ActiveMidiNote,
  type CompletedMidiNote,
  WebMidiInput,
  type WebMidiSnapshot,
} from "./WebMidiInput";

export interface UseWebMidiOptions {
  readonly enabled?: boolean;
  readonly onNoteOn?: (note: ActiveMidiNote) => void;
  readonly onNoteOff?: (note: CompletedMidiNote) => void;
}

export interface UseWebMidiResult extends WebMidiSnapshot {
  readonly connect: () => Promise<void>;
  readonly disconnect: () => void;
  readonly selectDevice: (deviceId: string) => void;
  readonly activeMidis: readonly number[];
}

export function useWebMidi(options: UseWebMidiOptions = {}): UseWebMidiResult {
  const { enabled = true, onNoteOn, onNoteOff } = options;
  const controllerRef = useRef<WebMidiInput | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new WebMidiInput();
  }

  const callbacksRef = useRef({ onNoteOn, onNoteOff, enabled });
  callbacksRef.current = { onNoteOn, onNoteOff, enabled };

  const [snapshot, setSnapshot] = useState<WebMidiSnapshot>(() =>
    controllerRef.current!.getSnapshot(),
  );

  useEffect(() => {
    const controller = controllerRef.current!;
    controller.setCallbacks({
      onStateChange: (next) => setSnapshot(next),
      onNoteOn: (note) => {
        if (callbacksRef.current.enabled) {
          callbacksRef.current.onNoteOn?.(note);
        }
      },
      onNoteOff: (note) => {
        if (callbacksRef.current.enabled) {
          callbacksRef.current.onNoteOff?.(note);
        }
      },
    });
    return () => {
      controller.dispose();
    };
  }, []);

  const connect = useCallback(async () => {
    await controllerRef.current?.connect();
  }, []);

  const disconnect = useCallback(() => {
    controllerRef.current?.disconnect();
  }, []);

  const selectDevice = useCallback((deviceId: string) => {
    controllerRef.current?.selectDevice(deviceId);
  }, []);

  const activeMidis = snapshot.activeNotes.map((note) => note.midi);

  return {
    ...snapshot,
    activeMidis,
    connect,
    disconnect,
    selectDevice,
  };
}

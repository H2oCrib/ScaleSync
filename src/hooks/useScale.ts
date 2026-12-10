import { useState, useCallback, useRef, useEffect } from 'react';
import { SERIAL_CONFIG, CMD, parseWeightResponse } from '../lib/serial-protocol';
import type { ScaleReading } from '../lib/types';

export interface UseScaleReturn {
  connected: boolean;
  currentReading: ScaleReading | null;
  connect: () => Promise<boolean>;
  disconnect: () => Promise<void>;
  tare: () => Promise<void>;
  zero: () => Promise<void>;
  startContinuous: () => Promise<void>;
  stopContinuous: () => Promise<void>;
  error: string | null;
}

// Set localStorage 'scalesync-debug-serial' = '1' to log raw serial traffic.
const DEBUG = (() => {
  try { return localStorage.getItem('scalesync-debug-serial') === '1'; } catch { return false; }
})();
const encoder = new TextEncoder();

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function useScale(): UseScaleReturn {
  const [connected, setConnected] = useState(false);
  const [currentReading, setCurrentReading] = useState<ScaleReading | null>(null);
  const [error, setError] = useState<string | null>(null);

  const portRef = useRef<SerialPort | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<string> | null>(null);
  const writerRef = useRef<WritableStreamDefaultWriter<Uint8Array> | null>(null);
  const pipeClosedRef = useRef<Promise<void> | null>(null);
  const readLoopDoneRef = useRef<Promise<void> | null>(null);
  const readingLoopRef = useRef(false);
  const bufferRef = useRef('');

  const sendCommand = useCallback(async (cmd: string) => {
    const writer = writerRef.current;
    if (!writer) return;
    if (DEBUG) console.log('[scale-cmd]', JSON.stringify(cmd));
    try {
      await writer.write(encoder.encode(cmd));
    } catch (e) {
      setError(`Write failed: ${errorMessage(e)}`);
    }
  }, []);

  /** Release reader/writer locks and close the port. Safe to call repeatedly. */
  const teardown = useCallback(async () => {
    readingLoopRef.current = false;
    if (readerRef.current) {
      try { await readerRef.current.cancel(); } catch { /* already closed */ }
    }
    // The read loop releases its lock in `finally`; wait so the port's
    // readable stream is unlocked before close(), otherwise close() throws
    // and the port stays open (next connect hits InvalidStateError).
    if (readLoopDoneRef.current) await readLoopDoneRef.current.catch(() => {});
    if (pipeClosedRef.current) await pipeClosedRef.current.catch(() => {});
    readerRef.current = null;
    readLoopDoneRef.current = null;
    pipeClosedRef.current = null;
    if (writerRef.current) {
      try { writerRef.current.releaseLock(); } catch { /* ignore */ }
      writerRef.current = null;
    }
    if (portRef.current) {
      try { await portRef.current.close(); } catch { /* ignore */ }
      portRef.current = null;
    }
    bufferRef.current = '';
  }, []);

  const startReadLoop = useCallback((port: SerialPort) => {
    if (!port.readable) return;

    const decoder = new TextDecoderStream();
    pipeClosedRef.current = port.readable.pipeTo(decoder.writable as unknown as WritableStream<Uint8Array>);
    const reader = decoder.readable.getReader();
    readerRef.current = reader;
    readingLoopRef.current = true;

    readLoopDoneRef.current = (async () => {
      try {
        while (readingLoopRef.current) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value) continue;
          bufferRef.current += value;
          const lines = bufferRef.current.split(/\r?\n/);
          bufferRef.current = lines.pop() || '';
          for (const line of lines) {
            if (!line.trim()) continue;
            const reading = parseWeightResponse(line);
            if (DEBUG) console.log('[scale-raw]', JSON.stringify(line), reading);
            if (reading) setCurrentReading(reading);
          }
        }
      } catch (e) {
        if (readingLoopRef.current) setError(`Read error: ${errorMessage(e)}`);
      } finally {
        try { reader.releaseLock(); } catch { /* ignore */ }
      }
      // Loop ended without an explicit disconnect → the device went away.
      if (readingLoopRef.current) {
        readingLoopRef.current = false;
        setConnected(false);
        setCurrentReading(null);
      }
    })();
  }, []);

  // Handle the USB cable being pulled while connected.
  useEffect(() => {
    if (!('serial' in navigator)) return;
    const onDisconnect = (e: Event) => {
      if (e.target !== portRef.current) return;
      setError('Scale disconnected — check the USB cable and reconnect.');
      setConnected(false);
      setCurrentReading(null);
      void teardown();
    };
    navigator.serial.addEventListener('disconnect', onDisconnect);
    return () => navigator.serial.removeEventListener('disconnect', onDisconnect);
  }, [teardown]);

  // Close the port if the component using the hook unmounts.
  useEffect(() => () => { void teardown(); }, [teardown]);

  const connect = useCallback(async (): Promise<boolean> => {
    let port: SerialPort | null = null;
    try {
      setError(null);
      await teardown();
      port = await navigator.serial.requestPort();

      // Port may already be open from prior session (tab refresh, HMR, crash).
      // Attempt open; if InvalidStateError, close and retry once.
      try {
        await port.open(SERIAL_CONFIG);
      } catch (openErr) {
        const name = openErr instanceof DOMException ? openErr.name : '';
        if (name === 'InvalidStateError' || /already open/i.test(errorMessage(openErr))) {
          try { await port.close(); } catch { /* ignore */ }
          await new Promise(r => setTimeout(r, 200)); // let the driver release
          await port.open(SERIAL_CONFIG);
        } else {
          throw openErr;
        }
      }

      portRef.current = port;
      if (port.writable) writerRef.current = port.writable.getWriter();
      startReadLoop(port);
      setConnected(true);
      // Ask for one reading so the display populates immediately.
      await sendCommand(CMD.IMMEDIATE_PRINT);
      return true;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'NotFoundError') return false; // user cancelled picker
      await teardown();
      if (port && portRef.current !== port) { try { await port.close(); } catch { /* ignore */ } }
      setConnected(false);
      setError(`Connection failed: ${errorMessage(e)}`);
      return false;
    }
  }, [startReadLoop, sendCommand, teardown]);

  const disconnect = useCallback(async () => {
    await teardown();
    setConnected(false);
    setCurrentReading(null);
  }, [teardown]);

  const tare = useCallback(() => sendCommand(CMD.TARE), [sendCommand]);
  const zero = useCallback(() => sendCommand(CMD.ZERO), [sendCommand]);
  const startContinuous = useCallback(() => sendCommand(CMD.CONTINUOUS_PRINT), [sendCommand]);
  const stopContinuous = useCallback(() => sendCommand(CMD.STOP_CONTINUOUS), [sendCommand]);

  return { connected, currentReading, connect, disconnect, tare, zero, startContinuous, stopContinuous, error };
}

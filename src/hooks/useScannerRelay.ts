import { useState, useEffect, useRef } from 'react';

interface UseScannerRelayOptions {
  enabled: boolean;
  onTagReceived: (tagId: string) => void;
}

/** WebSocket URL of the dev-server scanner relay, matching the page's protocol. */
export function scannerRelayUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}/ws/scanner`;
}

const RECONNECT_MS = 2000;

export function useScannerRelay({ enabled, onTagReceived }: UseScannerRelayOptions) {
  const [connected, setConnected] = useState(false);
  const onTagRef = useRef(onTagReceived);
  onTagRef.current = onTagReceived;

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      return;
    }

    // `disposed` stops the onclose handler from scheduling a reconnect after
    // the effect is torn down (unmount, or enabled → false).
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const open = () => {
      if (disposed) return;
      ws = new WebSocket(scannerRelayUrl());

      ws.onopen = () => setConnected(true);

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'scan' && typeof data.tagId === 'string' && data.tagId) {
            onTagRef.current(data.tagId);
          }
        } catch {
          // ignore non-JSON messages
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!disposed) reconnectTimer = window.setTimeout(open, RECONNECT_MS);
      };

      ws.onerror = () => ws?.close();
    };

    open();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [enabled]);

  return { connected };
}

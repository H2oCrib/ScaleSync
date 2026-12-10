import { useCallback, useEffect, useState } from 'react';

// Talks to the dev server's /__scalesync/launcher endpoint, which builds a
// desktop icon (macOS .app / Windows shortcut) that starts the server and
// opens the app. Only the local dev server has it; on a hosted copy the
// status request fails and `available` stays false.

export type LauncherPlatform = 'macos' | 'windows' | 'other';

interface LauncherStatus {
  platform: LauncherPlatform;
  supported: boolean;
  installed: boolean;
}

export interface DesktopLauncherState {
  /** null while checking */
  available: boolean | null;
  platform: LauncherPlatform;
  installed: boolean;
  creating: boolean;
  error: string | null;
  create: () => Promise<boolean>;
}

export function useDesktopLauncher(): DesktopLauncherState {
  const [status, setStatus] = useState<LauncherStatus | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/__scalesync/launcher', { cache: 'no-store' });
        const type = res.headers.get('content-type') ?? '';
        if (!res.ok || !type.includes('application/json')) throw new Error('unavailable');
        const body = (await res.json()) as LauncherStatus;
        if (cancelled) return;
        setStatus(body);
        setAvailable(body.supported);
      } catch {
        if (!cancelled) setAvailable(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const create = useCallback(async () => {
    setCreating(true);
    setError(null);
    try {
      const res = await fetch('/__scalesync/launcher', {
        method: 'POST',
        headers: { 'X-ScaleSync-Request': '1' },
      });
      const body = (await res.json().catch(() => ({}))) as Partial<LauncherStatus> & { error?: string };
      if (!res.ok) {
        setError(body.error || `Couldn't create the icon (error ${res.status}).`);
        return false;
      }
      setStatus((prev) => ({ ...(prev ?? { platform: 'other', supported: true }), ...body, installed: true } as LauncherStatus));
      return true;
    } catch {
      setError("Couldn't reach the ScaleSync server. Is it still running?");
      return false;
    } finally {
      setCreating(false);
    }
  }, []);

  return {
    available,
    platform: status?.platform ?? 'other',
    installed: status?.installed ?? false,
    creating,
    error,
    create,
  };
}

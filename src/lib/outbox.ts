/**
 * Offline-safe outbox queue for cloud writes.
 *
 * Writes are ALWAYS enqueued synchronously to localStorage, never awaited by
 * the UI capture path. A background worker drains the queue whenever the
 * browser is online, with exponential backoff on failure.
 *
 * Ops are idempotent thanks to client-generated UUIDs + upsert onConflict:'id',
 * so replaying the queue after a crash is safe.
 */

import { cloudEnabled } from './supabase';
import {
  pushHarvest,
  pushReadings,
  deleteReadings,
  markHarvestCompleted,
  type Result,
} from './cloud';
import type { HarvestSession, WetWeightReading, WorkflowMode } from './types';

// ─── Op types ──────────────────────────────────────────────────────────────

export type OutboxOp =
  | {
      kind: 'pushHarvest';
      opId: string;
      session: HarvestSession;
      workflowMode: WorkflowMode;
      deviceId: string;
    }
  | {
      kind: 'pushReadings';
      opId: string;
      harvestId: string;
      readings: WetWeightReading[];
      deviceId: string;
    }
  | {
      kind: 'deleteReadings';
      opId: string;
      harvestId: string;
      readingIds: string[];
    }
  | {
      kind: 'markCompleted';
      opId: string;
      harvestId: string;
    };

function harvestIdOf(op: OutboxOp): string {
  return op.kind === 'pushHarvest' ? op.session.config.id : op.harvestId;
}

interface OutboxEntry {
  op: OutboxOp;
  attempts: number;
  nextAttemptAt: number;
  lastError: string | null;
}

// ─── Persistence ───────────────────────────────────────────────────────────

const STORAGE_KEY = 'scalesync-outbox';

function readQueue(): OutboxEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as OutboxEntry[];
    // Dates in readings were JSON-stringified — rehydrate when an op is popped.
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(q: OutboxEntry[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(q));
  } catch {
    // Quota exceeded — drop silently; data is still in local session.
  }
}

// Rehydrate Date fields on a session/readings pulled from localStorage.
function rehydrateOp(op: OutboxOp): OutboxOp {
  if (op.kind === 'pushHarvest') {
    return {
      ...op,
      session: {
        ...op.session,
        config: {
          ...op.session.config,
          date:
            op.session.config.date instanceof Date
              ? op.session.config.date
              : new Date(op.session.config.date as unknown as string),
        },
        readings: op.session.readings.map(r => ({
          ...r,
          timestamp:
            r.timestamp instanceof Date
              ? r.timestamp
              : new Date(r.timestamp as unknown as string),
        })),
      },
    };
  }
  if (op.kind === 'pushReadings') {
    return {
      ...op,
      readings: op.readings.map(r => ({
        ...r,
        timestamp:
          r.timestamp instanceof Date
            ? r.timestamp
            : new Date(r.timestamp as unknown as string),
      })),
    };
  }
  return op;
}

// ─── Status pub/sub ───────────────────────────────────────────────────────

export interface OutboxStatus {
  queued: number;
  lastError: string | null;
  lastSuccessAt: Date | null;
  online: boolean;
}

const statusTarget = new EventTarget();
let lastSuccessAt: Date | null = null;
let lastError: string | null = null;

function emit(): void {
  statusTarget.dispatchEvent(new Event('change'));
}

export function getStatus(): OutboxStatus {
  return {
    queued: readQueue().length,
    lastError,
    lastSuccessAt,
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  };
}

export function subscribeStatus(listener: (s: OutboxStatus) => void): () => void {
  const handler = () => listener(getStatus());
  statusTarget.addEventListener('change', handler);
  const online = () => emit();
  window.addEventListener('online', online);
  window.addEventListener('offline', online);
  // Push immediately so callers can render without waiting for first tick.
  listener(getStatus());
  return () => {
    statusTarget.removeEventListener('change', handler);
    window.removeEventListener('online', online);
    window.removeEventListener('offline', online);
  };
}

// ─── Enqueue ───────────────────────────────────────────────────────────────

export function enqueue(op: OutboxOp): void {
  if (!cloudEnabled) return;
  const q = readQueue();
  q.push({ op, attempts: 0, nextAttemptAt: Date.now(), lastError: null });
  writeQueue(q);
  emit();
}

// ─── Worker ────────────────────────────────────────────────────────────────

const MAX_BACKOFF_MS = 60_000;
const BASE_BACKOFF_MS = 1_000;
const TICK_MS = 1_000;

async function executeOp(op: OutboxOp): Promise<Result> {
  const fresh = rehydrateOp(op);
  if (fresh.kind === 'pushHarvest') {
    return pushHarvest(fresh.session, fresh.workflowMode, fresh.deviceId);
  }
  if (fresh.kind === 'pushReadings') {
    return pushReadings(fresh.harvestId, fresh.readings, fresh.deviceId);
  }
  if (fresh.kind === 'deleteReadings') {
    return deleteReadings(fresh.harvestId, fresh.readingIds);
  }
  return markHarvestCompleted(fresh.harvestId);
}

function backoff(attempts: number): number {
  return Math.min(BASE_BACKOFF_MS * Math.pow(2, attempts), MAX_BACKOFF_MS);
}

/**
 * Pick the next op to run. Ops for the same harvest run strictly in order —
 * a reading must not be pushed before its harvest row exists, and a delete
 * must not race the push it undoes. Ops for different harvests don't block
 * each other.
 */
function pickNext(q: OutboxEntry[], now: number): OutboxEntry | null {
  const blocked = new Set<string>();
  for (const entry of q) {
    const hid = harvestIdOf(entry.op);
    if (blocked.has(hid)) continue;
    if (entry.nextAttemptAt <= now) return entry;
    blocked.add(hid); // earlier op for this harvest is backing off
  }
  return null;
}

let ticking = false;

async function tick(): Promise<void> {
  // Never run two ticks at once: a slow request would otherwise let the next
  // interval execute the same op again.
  if (ticking) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const entry = pickNext(readQueue(), Date.now());
  if (!entry) return;

  ticking = true;
  try {
    const result = await executeOp(entry.op);

    // Re-read: other ops may have been enqueued while the request was in
    // flight. Writing back the stale snapshot would silently drop them.
    const q = readQueue();
    const idx = q.findIndex(e => e.op.opId === entry.op.opId);
    if (result.ok) {
      if (idx !== -1) q.splice(idx, 1);
      lastSuccessAt = new Date();
      lastError = null;
    } else {
      if (idx !== -1) {
        const attempts = q[idx].attempts + 1;
        q[idx] = {
          ...q[idx],
          attempts,
          nextAttemptAt: Date.now() + backoff(attempts),
          lastError: result.error,
        };
      }
      lastError = result.error;
    }
    writeQueue(q);
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e);
  } finally {
    ticking = false;
    emit();
  }
}

let workerId: ReturnType<typeof setInterval> | null = null;

export function startFlushWorker(): () => void {
  if (!cloudEnabled) return () => {};
  if (workerId !== null) {
    // Already running; return a no-op cleanup so callers can't stop it twice.
    return () => {};
  }
  workerId = setInterval(() => {
    void tick();
  }, TICK_MS);
  // Retry right away when the network comes back instead of waiting out backoff.
  const onOnline = () => {
    const q = readQueue().map(e => ({ ...e, nextAttemptAt: Date.now() }));
    writeQueue(q);
    void tick();
  };
  window.addEventListener('online', onOnline);
  // Drain once immediately on start.
  void tick();
  return () => {
    window.removeEventListener('online', onOnline);
    if (workerId !== null) {
      clearInterval(workerId);
      workerId = null;
    }
  };
}

import { useEffect, useState } from 'react';
import { listCompletedHarvests, type CloudHarvestHistoryItem } from '../lib/cloud';
import { GRAMS_PER_LB } from '../lib/types';
import { DesktopIconCard } from './DesktopIconCard';

interface ScaleConnectionProps {
  connected: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  onDemoMode: () => void;
  error: string | null;
  onViewHistory?: () => void;
  historyEnabled?: boolean;
}

function formatShortDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function ScaleConnection({ connected, onConnect, onDisconnect, onDemoMode, error, onViewHistory, historyEnabled }: ScaleConnectionProps) {
  const today = new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const webSerial = typeof navigator !== 'undefined' && 'serial' in navigator;

  const [recent, setRecent] = useState<CloudHarvestHistoryItem[] | null>(null);
  const [recentLoading, setRecentLoading] = useState(false);

  useEffect(() => {
    if (!historyEnabled) return;
    let cancelled = false;
    setRecentLoading(true);
    (async () => {
      const result = await listCompletedHarvests(3);
      if (cancelled) return;
      setRecentLoading(false);
      if (result.ok) setRecent(result.data);
      else setRecent([]);
    })();
    return () => { cancelled = true; };
  }, [historyEnabled]);

  return (
    <div className="px-4 sm:px-8 py-6 sm:py-10 grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8 max-w-6xl mx-auto">
      {/* LEFT — Hero */}
      <div className="flex flex-col">
        <ScaleIllustration connected={connected} />
        <p className="text-[14px] text-gray-500 mt-6">{today}</p>
        <h1 className="mt-1 text-[44px] lg:text-[52px] font-semibold text-gray-50">
          Ready to weigh in
        </h1>
        <p className="text-[16px] leading-[1.5] text-gray-400 max-w-[400px] mt-3">
          Connect the OHAUS Valor 7000, or try the flow in demo mode. Sessions save as you go.
        </p>

        {!connected ? (
          <>
            <div className="flex flex-wrap gap-2.5 mt-7">
              <button
                onClick={onConnect}
                className="inline-flex items-center gap-2 px-[22px] py-[14px] rounded-xl bg-cyan-500 hover:bg-cyan-400 text-base-950 font-semibold text-[16px] transition-colors"
              >
                <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2v10M5.636 5.636a9 9 0 1012.728 0" />
                </svg>
                Connect scale
              </button>
              <button
                onClick={onDemoMode}
                className="inline-flex items-center gap-2 px-[22px] py-[14px] rounded-xl bg-base-850 border border-base-600 hover:border-gray-600 text-gray-100 font-medium text-[16px] transition-colors"
              >
                Demo mode
              </button>
            </div>

            {!webSerial && (
              <p className="mt-4 text-red-400 text-sm bg-red-500/10 px-4 py-2.5 rounded-xl border border-red-500/15 max-w-[400px]">
                Web Serial not supported — use Chrome or Edge
              </p>
            )}

            <p className="mt-5 text-[13px] text-gray-600">
              USB serial, 9600 baud, 8-N-1
            </p>
          </>
        ) : (
          <div className="mt-7 flex items-center gap-4 max-w-[400px]">
            <div className="flex items-center gap-3 px-5 py-3 rounded-xl border border-cyan-500/30 bg-cyan-500/10 flex-1">
              <span className="w-2 h-2 rounded-full bg-cyan-400" />
              <div>
                <p className="text-green-400 font-semibold text-sm">Connected</p>
                <p className="tabular-nums text-[12px] text-gray-500">Scale ready</p>
              </div>
            </div>
            <button
              onClick={onDisconnect}
              className="text-[13px] text-gray-500 hover:text-gray-300 transition-colors"
            >
              Disconnect
            </button>
          </div>
        )}

        {error && (
          <p className="mt-4 text-red-400 text-sm bg-red-500/10 px-4 py-2.5 rounded-xl border border-red-500/15 max-w-[400px]">
            {error}
          </p>
        )}

        <DesktopIconCard />
      </div>

      {/* RIGHT — Recent Harvests */}
      <div
        className="relative rounded-2xl border border-base-700 bg-base-900 p-6 sm:p-7 flex flex-col overflow-hidden min-h-[340px]"
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-[24px] font-semibold text-gray-50">
            Recent harvests
          </h2>
          {historyEnabled && onViewHistory && (
            <button
              onClick={onViewHistory}
              className="text-[13px] text-cyan-400 hover:text-cyan-300 transition-colors inline-flex items-center gap-1 font-medium"
            >
              View all
              <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 5l7 7-7 7" />
              </svg>
            </button>
          )}
        </div>

        {!historyEnabled && (
          <div className="flex-1 flex items-center justify-center text-center">
            <p className="text-[13px] text-gray-500 max-w-[240px]">
              Cloud sync off — harvest history unavailable. Complete a harvest locally to export a report.
            </p>
          </div>
        )}

        {historyEnabled && recentLoading && (
          <div className="flex-1 flex items-center justify-center text-[13px] text-gray-500">
            Loading…
          </div>
        )}

        {historyEnabled && !recentLoading && recent && recent.length === 0 && (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-2.5">
            <p className="text-[13px] text-gray-400 max-w-[240px]">
              No completed harvests yet. They'll appear here after you finish a cloud-synced harvest.
            </p>
            {onViewHistory && (
              <button
                onClick={onViewHistory}
                className="text-[13px] text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1 transition-colors font-medium"
              >
                Open history
                <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M9 5l7 7-7 7" />
                </svg>
              </button>
            )}
          </div>
        )}

        {historyEnabled && !recentLoading && recent && recent.length > 0 && (
          <div className="flex-1 flex flex-col gap-2">
            {recent.map(h => {
              const lbs = h.total_weight_grams / GRAMS_PER_LB;
              return (
                <button
                  key={h.id}
                  onClick={onViewHistory}
                  className="group text-left rounded-xl border border-base-700 hover:border-cyan-500/40 bg-base-900/40 hover:bg-base-900/70 px-4 py-3 transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-[14px] font-semibold text-gray-100 truncate group-hover:text-cyan-300 transition-colors">{h.batch_name}</p>
                    <p className="tabular-nums text-[13px] text-gray-500 mt-0.5">
                      {formatShortDate(h.completed_at)} &middot; {h.reading_count}/{h.total_plants} plants
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-[15px] font-semibold text-gray-100 tabular-nums">
                      {lbs.toFixed(2)}<span className="text-[13px] text-gray-500 ml-1 font-light">lbs</span>
                    </p>
                    <p className="text-[12px] text-gray-600 tabular-nums">{h.total_weight_grams.toFixed(0)} g</p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** Bench scale + terminal, the app's one drawn picture. */
function ScaleIllustration({ connected }: { connected: boolean }) {
  const lcd = connected ? 'var(--color-green-400)' : 'var(--color-gray-600)';
  return (
    <svg viewBox="0 0 520 230" className="w-full max-w-[520px] h-auto" role="img" aria-label="Bench scale with terminal display">
      <defs>
        <linearGradient id="pan" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-base-700)" />
          <stop offset="1" stopColor="var(--color-gray-700)" />
        </linearGradient>
        <linearGradient id="head" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-base-850)" />
          <stop offset="1" stopColor="var(--color-base-700)" />
        </linearGradient>
      </defs>
      {/* floor shadow */}
      <ellipse cx="260" cy="214" rx="220" ry="12" fill="var(--color-base-800)" />
      {/* base */}
      <path d="M70 176h380l-14 32H84z" fill="var(--color-gray-500)" />
      <path d="M84 208h352l-4 6H88z" fill="var(--color-gray-400)" />
      {/* stainless pan */}
      <path d="M52 158h416l-12 18H64z" fill="url(#pan)" />
      <rect x="52" y="150" width="416" height="9" rx="2" fill="var(--color-base-600)" />
      {/* column */}
      <rect x="246" y="84" width="28" height="68" fill="var(--color-gray-600)" />
      <rect x="246" y="84" width="8" height="68" fill="var(--color-gray-700)" />
      {/* terminal head */}
      <rect x="142" y="10" width="236" height="84" rx="12" fill="url(#head)" stroke="var(--color-base-600)" />
      <rect x="158" y="22" width="150" height="60" rx="6" fill="var(--color-base-950)" stroke="var(--color-base-600)" />
      <text x="290" y="68" textAnchor="end" fontFamily="Barlow Condensed, sans-serif" fontWeight="500" fontSize="42" fill={lcd}>0.0</text>
      <text x="298" y="68" fontFamily="Barlow, sans-serif" fontSize="14" fill={lcd} opacity="0.8">g</text>
      <circle cx="168" cy="32" r="3" fill={lcd} />
      {/* keys */}
      {[30, 52, 74].map(y => (
        <rect key={y} x="320" y={y - 8} width="44" height="16" rx="4" fill="var(--color-base-600)" />
      ))}
      {/* METRC tag hanging off the pan */}
      <path d="M430 159 l10 30" stroke="var(--color-gray-500)" strokeWidth="1.5" />
      <rect x="426" y="186" width="34" height="22" rx="3" transform="rotate(-8 443 197)" fill="var(--color-amber-400)" />
      <rect x="431" y="192" width="22" height="3" transform="rotate(-8 443 197)" fill="var(--color-base-950)" opacity="0.55" />
      <rect x="431" y="198" width="16" height="3" transform="rotate(-8 443 197)" fill="var(--color-base-950)" opacity="0.55" />
    </svg>
  );
}

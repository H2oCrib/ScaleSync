import type { WorkflowMode } from '../lib/types';

interface ModeSelectProps {
  onSelectMode: (mode: WorkflowMode) => void;
  onDisconnect: () => void;
  demoMode: boolean;
  onViewHistory?: () => void;
  historyEnabled?: boolean;
}

const MODES: {
  k: WorkflowMode;
  title: string;
  sub: string;
  detail: string;
  tone: 'green' | 'cyan';
}[] = [
  {
    k: 'wet',
    title: 'Wet harvest',
    sub: 'Scan each plant’s METRC tag and capture its wet weight.',
    detail: 'Per-plant, per-strain totals · cloud sync',
    tone: 'green',
  },
  {
    k: 'dry',
    title: 'Dry weight',
    sub: 'Weigh packaged units and bags against the claimed weight.',
    detail: 'Flower, trim and popcorn · ±5 g tolerance',
    tone: 'cyan',
  },
];

const TONE = {
  green: { card: 'bg-base-900 border-base-700 hover:border-cyan-500 shadow-sm', ink: 'text-cyan-400', art: 'var(--color-green-500)' },
  cyan: { card: 'bg-base-900 border-base-700 hover:border-cyan-500 shadow-sm', ink: 'text-cyan-400', art: 'var(--color-gray-500)' },
};

/** Fan of serrated leaflets — wet harvest. */
function LeafArt({ color }: { color: string }) {
  const leaflets = [-62, -32, 0, 32, 62];
  return (
    <svg viewBox="0 0 160 160" className="w-28 h-28 sm:w-36 sm:h-36" aria-hidden="true">
      <g transform="translate(80 132)">
        <path d="M0 0 L0 22" stroke={color} strokeWidth="4" strokeLinecap="round" />
        {leaflets.map((a, i) => {
          const len = i === 2 ? 112 : i === 1 || i === 3 ? 92 : 64;
          return (
            <path
              key={a}
              transform={`rotate(${a})`}
              d={`M0 0 C ${len * 0.16} ${-len * 0.3}, ${len * 0.12} ${-len * 0.75}, 0 ${-len} C ${-len * 0.12} ${-len * 0.75}, ${-len * 0.16} ${-len * 0.3}, 0 0 Z`}
              fill={color}
              opacity={i === 2 ? 1 : 0.82}
            />
          );
        })}
      </g>
    </svg>
  );
}

/** Stack of sealed bags with a weight label — dry verification. */
function BagArt({ color }: { color: string }) {
  return (
    <svg viewBox="0 0 160 160" className="w-28 h-28 sm:w-36 sm:h-36" aria-hidden="true">
      <rect x="22" y="86" width="116" height="52" rx="8" fill={color} opacity="0.55" />
      <rect x="34" y="40" width="92" height="58" rx="8" fill={color} opacity="0.8" />
      <rect x="34" y="40" width="92" height="10" rx="4" fill="var(--color-gray-50)" opacity="0.25" />
      <rect x="50" y="60" width="60" height="26" rx="4" fill="var(--color-base-950)" />
      <rect x="57" y="68" width="34" height="4" rx="2" fill="var(--color-gray-600)" />
      <rect x="57" y="76" width="22" height="4" rx="2" fill="var(--color-gray-700)" />
      <path d="M44 146 h72" stroke={color} strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

export function ModeSelect({ onSelectMode, onDisconnect, demoMode, onViewHistory, historyEnabled }: ModeSelectProps) {
  return (
    <div className="px-4 sm:px-8 py-6 sm:py-10 max-w-6xl mx-auto flex flex-col">
      <h1 className="text-[36px] lg:text-[44px] font-semibold text-gray-50 mb-6">
        What are we weighing?
      </h1>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {MODES.map(m => {
          const t = TONE[m.tone];
          return (
            <button
              key={m.k}
              onClick={() => onSelectMode(m.k)}
              className={`group text-left p-6 sm:p-7 rounded-2xl border transition-colors flex items-end justify-between gap-4 min-h-[240px] ${t.card}`}
            >
              <div className="flex flex-col h-full justify-between min-w-0">
                <div>
                  <div className="text-[32px] sm:text-[38px] font-display font-semibold leading-none text-gray-50">{m.title}</div>
                  <p className="text-[16px] text-gray-300 mt-3 max-w-[300px]">{m.sub}</p>
                  <p className="text-[14px] text-gray-500 mt-2">{m.detail}</p>
                </div>
                <span className={`mt-8 inline-flex items-center gap-1.5 text-[16px] font-semibold ${t.ink}`}>
                  Start
                  <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className="transition-transform group-hover:translate-x-1">
                    <path d="M5 12h14M13 6l6 6-6 6" />
                  </svg>
                </span>
              </div>
              <div className="shrink-0 self-center">
                {m.k === 'wet' ? <LeafArt color={t.art} /> : <BagArt color={t.art} />}
              </div>
            </button>
          );
        })}
      </div>

      <div className="mt-5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 text-[14px] text-gray-500">
          <button onClick={onDisconnect} className="hover:text-gray-200 transition-colors">
            Disconnect
          </button>
          {demoMode && <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 text-[13px] font-medium">Demo mode</span>}
        </div>
        {historyEnabled && onViewHistory && (
          <button
            onClick={onViewHistory}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-base-600 bg-base-850 hover:border-gray-600 text-[15px] font-medium text-gray-200 transition-colors"
          >
            <svg className="w-4 h-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            Harvest history
          </button>
        )}
      </div>
    </div>
  );
}

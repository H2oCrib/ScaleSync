import { useState } from 'react';
import { useDesktopLauncher } from '../hooks/useDesktopLauncher';
import { useInstallPrompt } from '../hooks/useInstallPrompt';

// Start-page card that puts a ScaleSync icon on the desktop.
// On the local dev server it builds a real launcher (macOS .app / Windows
// shortcut) that starts the server and opens the app, so it still works after
// a restart. On a hosted copy it falls back to the browser's own app install.

function MonitorIcon() {
  return (
    <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

const cardCls = 'mt-6 max-w-[460px] rounded-2xl border bg-base-900 p-4 flex gap-3.5 items-start';
const primaryBtn = 'h-10 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-600 disabled:opacity-60 text-white text-[14px] font-semibold transition-colors';

export function DesktopIconCard() {
  const launcher = useDesktopLauncher();
  const pwa = useInstallPrompt();
  const [justCreated, setJustCreated] = useState(false);
  const [pwaResult, setPwaResult] = useState<'accepted' | 'dismissed' | 'unavailable' | null>(null);

  if (launcher.available === null) return null; // still checking

  if (launcher.available) {
    const done = justCreated || launcher.installed;
    const where = launcher.platform === 'macos' ? 'your Desktop' : 'your desktop';

    if (done) {
      return (
        <div className={`${cardCls} border-green-500/30`} role="status">
          <span className="w-10 h-10 rounded-xl bg-green-500/10 text-green-500 flex items-center justify-center shrink-0">
            <CheckIcon />
          </span>
          <div className="flex-1 min-w-0">
            <p className="text-[16px] font-semibold text-gray-50">ScaleSync is on {where}</p>
            <p className="text-[14px] text-gray-400 mt-0.5 leading-[1.45]">
              Double-click the ScaleSync icon to open the app. It starts everything it needs, even after a restart.
            </p>
            {launcher.error && <p className="text-[14px] text-red-400 mt-2">{launcher.error}</p>}
            {!justCreated && (
              <button
                onClick={async () => { if (await launcher.create()) setJustCreated(true); }}
                disabled={launcher.creating}
                className="mt-2 text-[14px] font-medium text-cyan-400 hover:text-cyan-600 disabled:opacity-60 transition-colors"
              >
                {launcher.creating ? 'Rebuilding…' : 'Rebuild icon'}
              </button>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className={`${cardCls} border-base-700`}>
        <span className="w-10 h-10 rounded-xl bg-cyan-500/10 text-cyan-400 flex items-center justify-center shrink-0">
          <MonitorIcon />
        </span>
        <div className="flex-1 min-w-0">
          <p className="text-[16px] font-semibold text-gray-50">Add ScaleSync to {where}</p>
          <p className="text-[14px] text-gray-400 mt-0.5 leading-[1.45]">
            Get an icon you can double-click to open ScaleSync in its own window, no terminal needed.
          </p>
          {launcher.error && <p className="text-[14px] text-red-400 mt-2">{launcher.error}</p>}
          <button
            onClick={async () => { if (await launcher.create()) setJustCreated(true); }}
            disabled={launcher.creating}
            className={`mt-3 ${primaryBtn}`}
          >
            {launcher.creating ? 'Adding…' : 'Add to desktop'}
          </button>
        </div>
      </div>
    );
  }

  // Hosted copy: use the browser's own install, if it offers one.
  if (pwa.installed || pwaResult === 'accepted') return null;
  if (!pwa.canInstall) return null;

  return (
    <div className={`${cardCls} border-base-700`}>
      <span className="w-10 h-10 rounded-xl bg-cyan-500/10 text-cyan-400 flex items-center justify-center shrink-0">
        <MonitorIcon />
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-[16px] font-semibold text-gray-50">Install ScaleSync</p>
        <p className="text-[14px] text-gray-400 mt-0.5 leading-[1.45]">
          Adds an app icon so ScaleSync opens in its own window.
        </p>
        {pwaResult === 'dismissed' && <p className="text-[14px] text-gray-500 mt-2">Install cancelled. You can try again any time.</p>}
        {pwaResult === 'unavailable' && <p className="text-[14px] text-amber-400 mt-2">{pwa.instructions}</p>}
        <button onClick={async () => setPwaResult(await pwa.install())} className={`mt-3 ${primaryBtn}`}>
          Install app
        </button>
      </div>
    </div>
  );
}

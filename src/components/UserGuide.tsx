import { useState, useEffect } from 'react';
import { useInstallPrompt } from '../hooks/useInstallPrompt';

interface UserGuideProps {
  open: boolean;
  onClose: () => void;
}

type Section = 'overview' | 'install' | 'connect' | 'dry' | 'wet' | 'scanner' | 'shortcuts' | 'troubleshoot';

export function UserGuide({ open, onClose }: UserGuideProps) {
  const [section, setSection] = useState<Section>('overview');
  const install = useInstallPrompt();
  const [installStatus, setInstallStatus] = useState<'idle' | 'pending' | 'accepted' | 'dismissed' | 'unavailable'>('idle');

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;

  const nav: { id: Section; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'install', label: 'Install app' },
    { id: 'connect', label: 'Connect scale' },
    { id: 'dry', label: 'Dry weight' },
    { id: 'wet', label: 'Wet harvest' },
    { id: 'scanner', label: 'Scanner setup' },
    { id: 'shortcuts', label: 'Shortcuts' },
    { id: 'troubleshoot', label: 'Troubleshoot' },
  ];

  const platformLabel = install.platform === 'macos' ? 'macOS'
    : install.platform === 'windows' ? 'Windows'
    : install.platform === 'ios' ? 'iOS'
    : install.platform === 'android' ? 'Android'
    : install.platform === 'linux' ? 'Linux'
    : 'Desktop';

  const handleInstall = async () => {
    setInstallStatus('pending');
    const result = await install.install();
    setInstallStatus(result);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-base-950/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guide-title"
      onClick={onClose}
    >
      <div
        className="bg-base-900 border border-base-700 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3 border-b border-base-700">
          <h2 id="guide-title" className="text-base sm:text-lg font-semibold text-gray-100">User guide</h2>
          <button
            onClick={onClose}
            className="text-gray-500 hover:text-gray-300 text-xl leading-none"
            aria-label="Close guide"
          >
            ×
          </button>
        </div>

        <div className="flex-1 flex flex-col sm:flex-row overflow-hidden">
          {/* Nav */}
          <nav className="sm:w-44 shrink-0 border-b sm:border-b-0 sm:border-r border-base-700 p-2 sm:p-3 overflow-x-auto sm:overflow-y-auto">
            <div className="flex sm:flex-col gap-1">
              {nav.map(n => (
                <button
                  key={n.id}
                  onClick={() => setSection(n.id)}
                  className={`text-left px-3 py-2 rounded-lg text-[13px] sm:text-sm whitespace-nowrap transition-colors ${ section === n.id ? 'bg-cyan-500/15 text-cyan-400 border border-cyan-500/20' : 'text-gray-400 hover:bg-base-800 border border-transparent' }`}
                >
                  {n.label}
                </button>
              ))}
            </div>
          </nav>

          {/* Content */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 text-sm text-gray-400 leading-relaxed space-y-4">
            {section === 'overview' && (
              <>
                <h3 className="text-lg font-semibold text-gray-100">Welcome to ScaleSync</h3>
                <p>Weight verification system for cannabis facilities. Two workflows:</p>
                <ul className="space-y-2 ml-4 list-disc">
                  <li><span className="text-cyan-400 font-medium">Dry weight</span> — Verify packaged product weights against claimed values. Supports flower, trim, popcorn.</li>
                  <li><span className="text-cyan-400 font-medium">Wet harvest</span> — Harvest flow. Scan METRC plant tags, capture wet weight per plant, group by strain.</li>
                </ul>
                <p>Both export to styled Excel. Sessions auto-save every state change — survive tab refresh or crash.</p>
                <div className="bg-base-800/50 border border-base-700 rounded-lg p-3 mt-4">
                  <p className="text-[13px] text-gray-500"><span className="text-gray-300 font-medium">Tip:</span> Demo mode lets you test the full app without hardware. Simulated scale readings included.</p>
                </div>

                {!install.installed && (
                  <button
                    onClick={() => setSection('install')}
                    className="w-full flex items-center justify-between gap-3 px-4 py-3 bg-cyan-500/10 hover:bg-cyan-500/15 border border-cyan-500/30 rounded-xl transition-colors"
                  >
                    <div className="text-left">
                      <p className="text-sm font-semibold text-cyan-300">Install ScaleSync on your desktop</p>
                      <p className="text-[13px] text-gray-400 mt-0.5">One-click launch, runs as its own window. {platformLabel} detected.</p>
                    </div>
                    <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className="text-cyan-400">
                      <path d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                )}
              </>
            )}

            {section === 'install' && (
              <>
                <h3 className="text-lg font-semibold text-gray-100">Install ScaleSync</h3>
                <p>Pin ScaleSync to your desktop / Start Menu as a proper app. Launches in its own window, no browser chrome.</p>

                <div className="bg-base-800/60 border border-base-700 rounded-xl p-4 mt-4">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div>
                      <p className="text-[13px] text-gray-500 font-medium">Detected</p>
                      <p className="text-[15px] font-semibold text-gray-100 mt-0.5">{platformLabel}</p>
                    </div>
                    {install.installed ? (
                      <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-cyan-300 text-[13px] font-semibold">
                        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
                        Already installed
                      </div>
                    ) : install.canInstall ? (
                      <button
                        onClick={handleInstall}
                        disabled={installStatus === 'pending'}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-base-950 font-semibold text-sm transition-colors"
                      >
                        <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 3v12m0 0l-4-4m4 4l4-4 M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
                        </svg>
                        {installStatus === 'pending' ? 'Opening install…' : 'Install to desktop'}
                      </button>
                    ) : (
                      <div className="text-[13px] text-gray-500 max-w-[280px] text-right">
                        Your browser didn't expose a one-click install. Follow the steps below.
                      </div>
                    )}
                  </div>

                  {installStatus === 'accepted' && (
                    <p className="text-[13px] text-cyan-400 mt-3">Installed! Look for ScaleSync on your desktop / Start Menu.</p>
                  )}
                  {installStatus === 'dismissed' && (
                    <p className="text-[13px] text-amber-400 mt-3">Install cancelled. You can try again any time.</p>
                  )}
                  {installStatus === 'unavailable' && (
                    <p className="text-[13px] text-amber-400 mt-3">Install prompt unavailable — use the manual steps below.</p>
                  )}
                </div>

                <div className="mt-4 bg-base-800/40 border border-base-700 rounded-xl p-4">
                  <p className="text-[13px] text-gray-500 mb-2 font-medium">Manual steps</p>
                  <p className="text-sm text-gray-300">{install.instructions}</p>
                </div>

                <div className="mt-4 text-[13px] text-gray-500 space-y-1.5">
                  <p><span className="text-gray-300 font-medium">What you get:</span> ScaleSync in your app switcher, taskbar / Dock pin, dedicated window (no tabs), works offline once loaded.</p>
                  <p><span className="text-gray-300 font-medium">Safari on macOS:</span> only File → Add to Dock works. For the one-click install button, use Chrome or Edge.</p>
                  <p><span className="text-gray-300 font-medium">Firefox:</span> doesn't support PWA install. Use Chrome, Edge, or Safari (macOS).</p>
                </div>
              </>
            )}

            {section === 'connect' && (
              <>
                <h3 className="text-lg font-semibold text-gray-100">Connect the Scale</h3>
                <ol className="space-y-2 ml-4 list-decimal">
                  <li>Plug OHAUS Valor 7000 into computer via USB-to-RS-232 adapter (Prolific PL2303 chip recommended).</li>
                  <li>On macOS: install PL2303Serial driver + approve in System Settings → Login Items & Extensions.</li>
                  <li>Click <span className="text-cyan-400 font-medium">Connect scale</span>. Browser serial picker opens.</li>
                  <li>Select the USB serial device from list.</li>
                  <li>App advances to mode select when scale responds.</li>
                </ol>
                <p className="mt-3">Scale config: 9600 baud, 8 data bits, no parity, 1 stop bit.</p>
                <p>If no scale available, click <span className="text-amber-400 font-medium">Demo mode</span> to test with simulated readings.</p>
              </>
            )}

            {section === 'dry' && (
              <>
                <h3 className="text-lg font-semibold text-gray-100">Dry Weight Verification</h3>
                <p>Verify packaged product weights against expected values per unit.</p>
                <ol className="space-y-2 ml-4 list-decimal">
                  <li><span className="text-gray-200 font-medium">Add strains.</span> For each, enter name, product type (Flower/Trim/Popcorn), unit count, and claimed weight (lbs for flower, grams for trim/popcorn).</li>
                  <li><span className="text-gray-200 font-medium">Start weighing.</span> Place unit on scale → weight captured when stable (auto mode) or click Record Weight.</li>
                  <li><span className="text-gray-200 font-medium">Review data table.</span> Single-click any cell to edit. Red × to delete row.</li>
                  <li><span className="text-gray-200 font-medium">Finish & export.</span> Summary shows VERIFIED (within ±5g tolerance) or VARIANCE per strain. Export Excel.</li>
                </ol>
                <p className="mt-3">Partials: mark units as partial + enter partial size if unit is not full weight.</p>
              </>
            )}

            {section === 'wet' && (
              <>
                <h3 className="text-lg font-semibold text-gray-100">Wet harvest</h3>
                <p>Scan METRC tags, capture wet weight per plant, group by strain.</p>
                <ol className="space-y-2 ml-4 list-decimal">
                  <li><span className="text-gray-200 font-medium">Setup batch.</span> Enter batch name, add strains with expected plant count each.</li>
                  <li><span className="text-gray-200 font-medium">Scan tag.</span> Pull scanner trigger or type tag ID. Duplicates rejected.</li>
                  <li><span className="text-gray-200 font-medium">Place plant on scale.</span> Weight auto-captures when stable (3 readings within 0.5g) OR hit Space/Enter to record immediately.</li>
                  <li><span className="text-gray-200 font-medium">Strain assignment.</span> Auto-assigns to first strain with remaining plants. Tap pill to pick different strain.</li>
                  <li><span className="text-gray-200 font-medium">Edit entries.</span> Click any row in Entries table to edit tag, strain, or weight. Trash icon deletes.</li>
                  <li><span className="text-gray-200 font-medium">Finish & export.</span> Summary groups by strain. Export Excel with summary + detail sheets.</li>
                </ol>
                <div className="bg-base-800/50 border border-base-700 rounded-lg p-3 mt-3">
                  <p className="text-[13px] text-gray-500"><span className="text-gray-300 font-medium">Save progress:</span> Click SAVE in header to download a .json file. Reload later via "Resume Previous Session" on batch setup page.</p>
                </div>
              </>
            )}

            {section === 'scanner' && (
              <>
                <h3 className="text-lg font-semibold text-gray-100">Scanner setup</h3>
                <p>Wet weight mode supports three scanner types:</p>
                <div className="space-y-3 mt-2">
                  <div>
                    <p className="text-gray-200 font-medium mb-1">USB Barcode Scanner</p>
                    <p className="text-[13px]">Plug in. No setup. App auto-detects typed tag IDs. Scanner indicator turns green in wet weighing header.</p>
                  </div>
                  <div>
                    <p className="text-gray-200 font-medium mb-1">Bluetooth Scanner (Tera 5100)</p>
                    <ol className="text-[13px] space-y-1 ml-4 list-decimal">
                      <li>Scan "BT HID" barcode in Tera manual to enable HID mode</li>
                      <li>Hold trigger 3s until blue LED flash</li>
                      <li>Pair in System Settings → Bluetooth</li>
                      <li>Scanner acts as keyboard — works automatically</li>
                    </ol>
                  </div>
                  <div>
                    <p className="text-gray-200 font-medium mb-1">Chainway C72 RFID (WiFi relay)</p>
                    <ol className="text-[13px] space-y-1 ml-4 list-decimal">
                      <li>Connect C72 to same WiFi as computer</li>
                      <li>Open Chrome on C72 → http://[computer-ip]:5173/#/scanner</li>
                      <li>Configure KeyboardEmulator: trigger 139, UHF RFID on, keyboard output, Enter suffix</li>
                      <li>Pull trigger — tags relay to main app via WebSocket</li>
                    </ol>
                  </div>
                </div>
                <p className="mt-3">Manual entry always works as fallback — just type tag ID and press Enter.</p>
              </>
            )}

            {section === 'shortcuts' && (
              <>
                <h3 className="text-lg font-semibold text-gray-100">Keyboard shortcuts</h3>
                <p>Available during weighing (when not typing in input):</p>
                <div className="tabular-nums bg-base-800/50 border border-base-700 rounded-lg p-3 mt-2 space-y-2 text-[13px]">
                  <div className="flex justify-between"><span className="text-gray-300">Space / Enter</span><span className="text-gray-500">Record current weight</span></div>
                  <div className="flex justify-between"><span className="text-gray-300">Z</span><span className="text-gray-500">Undo last entry</span></div>
                  <div className="flex justify-between"><span className="text-gray-300">T</span><span className="text-gray-500">Tare scale</span></div>
                  <div className="flex justify-between"><span className="text-gray-300">Escape</span><span className="text-gray-500">Cancel pending tag / close dialog</span></div>
                </div>
                <p className="mt-3">In edit mode (clicking a table row): Enter saves, Escape cancels.</p>
              </>
            )}

            {section === 'troubleshoot' && (
              <>
                <h3 className="text-lg font-semibold text-gray-100">Troubleshooting</h3>
                <div className="space-y-3">
                  <div>
                    <p className="text-gray-200 font-medium">Scale shows 0.0 and won't update</p>
                    <p className="text-[13px] mt-1">Check cable is fully seated. Try a different USB port. Swap to a known-good USB-to-RS-232 adapter (defective cables are the most common cause).</p>
                  </div>
                  <div>
                    <p className="text-gray-200 font-medium">"Connection failed: failed to execute open on serial port"</p>
                    <p className="text-[13px] mt-1">App auto-retries. If persists: close any other app using the serial port (Arduino IDE, terminal, etc.) and try again.</p>
                  </div>
                  <div>
                    <p className="text-gray-200 font-medium">Stuck "Settling" — never captures</p>
                    <p className="text-[13px] mt-1">App bypasses scale's stable flag. Captures on 3 consecutive readings within 0.5g. If scale output is noisy, press Space/Enter to capture manually.</p>
                  </div>
                  <div>
                    <p className="text-gray-200 font-medium">Scanner not detected</p>
                    <p className="text-[13px] mt-1">Test scanner in Notes/TextEdit first — if typing appears, it's working. Ensure it sends Enter after each scan. USB detection needs &gt;4 chars in &lt;80ms between keystrokes.</p>
                  </div>
                  <div>
                    <p className="text-gray-200 font-medium">Lost session data</p>
                    <p className="tabular-nums text-[13px] mt-1">Sessions auto-save to localStorage. Check DevTools → Application → Local Storage for key <span className="font-mono">scalesync-session</span>. Also try SAVE button to download .json backup during any session.</p>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

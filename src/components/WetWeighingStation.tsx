import { useState, useCallback, useEffect, useRef } from 'react';
import type { AppPhase, ScaleReading, HarvestSession, WetWeightReading } from '../lib/types';
import { GRAMS_PER_LB } from '../lib/types';
import { useAutoCapture } from '../hooks/useAutoCapture';
import { useAudio } from '../hooks/useAudio';
import { useScannerRelay } from '../hooks/useScannerRelay';
import { useUSBScanner } from '../hooks/useUSBScanner';
import { exportSessionFile } from '../lib/session-persistence';
import { formatTimeAgo } from '../lib/format';

interface WetWeighingStationProps {
  session: HarvestSession;
  currentReading: ScaleReading | null;
  onRecordPlant: (reading: WetWeightReading) => void;
  onUpdateReadings: (readings: WetWeightReading[]) => void;
  onFinish: () => void;
  onTare: () => void;
  onZero: () => void;
  onStartContinuous: () => void;
  onStopContinuous: () => void;
  workflowMode: 'dry' | 'wet';
  phase: AppPhase;
  lastSavedAt?: Date | null;
  /** False when neither a real scale nor demo mode is feeding readings. */
  scaleAvailable: boolean;
  onConnectScale: () => void;
  scaleError?: string | null;
}

export function WetWeighingStation({
  session,
  currentReading,
  onRecordPlant,
  onUpdateReadings,
  onFinish,
  onTare,
  onZero,
  onStartContinuous,
  onStopContinuous,
  workflowMode,
  phase,
  lastSavedAt,
  scaleAvailable,
  onConnectScale,
  scaleError,
}: WetWeighingStationProps) {
  const [autoCapture, setAutoCapture] = useState(true);
  // App starts continuous print when entering the station.
  const [continuousActive, setContinuousActive] = useState(true);
  const [editError, setEditError] = useState<string | null>(null);
  const [scannedTag, setScannedTag] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [selectedStrain, setSelectedStrain] = useState('');
  const [duplicateAlert, setDuplicateAlert] = useState<string | null>(null);
  const [awaitingWeight, setAwaitingWeight] = useState(false);
  const [lastRecorded, setLastRecorded] = useState<WetWeightReading | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValues, setEditValues] = useState<{ tagId: string; strain: string; weightGrams: string }>({ tagId: '', strain: '', weightGrams: '' });
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [, setTimeTick] = useState(0);
  type FlashState =
    | { kind: 'success'; strain: string; plantNumber: number; total: number; weightGrams: number }
    | { kind: 'error'; tagId: string }
    | null;
  const [flash, setFlash] = useState<FlashState>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerFlash = useCallback((state: Exclude<FlashState, null>) => {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    setFlash(state);
    flashTimerRef.current = setTimeout(
      () => setFlash(null),
      state.kind === 'success' ? 1100 : 550,
    );
  }, []);

  useEffect(() => () => { if (flashTimerRef.current) clearTimeout(flashTimerRef.current); }, []);

  // Tick every 15s to refresh "saved Xs ago" / ETA labels
  useEffect(() => {
    const id = setInterval(() => setTimeTick(t => t + 1), 15_000);
    return () => clearInterval(id);
  }, []);

  const startEditing = (r: WetWeightReading) => {
    setEditError(null);
    setEditingId(r.id);
    setEditValues({ tagId: r.tagId, strain: r.strain, weightGrams: r.weightGrams.toFixed(1) });
  };

  const saveEdit = () => {
    if (!editingId) return;
    const weight = parseFloat(editValues.weightGrams);
    const tag = editValues.tagId.trim();
    if (isNaN(weight) || weight <= 0 || !tag) return;
    if (session.readings.some(r => r.id !== editingId && r.tagId === tag)) {
      setEditError(`Tag ${tag} is already recorded`);
      return;
    }
    setEditError(null);
    const updated = session.readings.map(r =>
      r.id === editingId
        ? { ...r, tagId: tag, strain: editValues.strain, weightGrams: Math.round(weight * 10) / 10 }
        : r
    );
    onUpdateReadings(updated);
    setEditingId(null);
  };

  const cancelEdit = () => { setEditingId(null); setEditError(null); };

  const deleteReading = (id: string) => {
    const updated = session.readings.filter(r => r.id !== id);
    const renumbered = updated.map((r, i) => ({ ...r, plantNumber: i + 1 }));
    onUpdateReadings(renumbered);
    setEditingId(null);
  };

  const scanInputRef = useRef<HTMLInputElement>(null);
  const { playCapture, playComplete, playError } = useAudio();

  // Scanner relay ref — set after useAutoCapture so resetAutoCapture is available
  const relayTagHandlerRef = useRef<(tagId: string) => void>(() => {});

  useScannerRelay({
    enabled: true,
    onTagReceived: (tagId: string) => relayTagHandlerRef.current(tagId),
  });

  const { connected: usbScannerConnected } = useUSBScanner({
    inputRef: scanInputRef,
    onScan: () => {},
    enabled: true,
  });

  // ── Tab Protection ──

  // Warn before closing/refreshing tab during active session
  useEffect(() => {
    if (session.readings.length === 0) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [session.readings.length]);

  // Wake Lock — prevent device sleep during long sessions
  useEffect(() => {
    let wakeLock: WakeLockSentinel | null = null;
    const requestWakeLock = async () => {
      try {
        wakeLock = await navigator.wakeLock.request('screen');
      } catch {
        // Wake Lock API not supported or denied — silent
      }
    };
    requestWakeLock();

    // Re-acquire on visibility change (released when tab goes hidden)
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') requestWakeLock();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      wakeLock?.release();
    };
  }, []);

  // Keep-alive ping — prevent browser from discarding background tab
  useEffect(() => {
    const interval = setInterval(() => {
      // Trivial operation to keep JS context alive
      void document.hidden;
    }, 30_000);
    return () => clearInterval(interval);
  }, []);

  const totalPlants = session.config.strains.reduce((sum, s) => sum + s.plantCount, 0);
  const nextPlant = session.readings.length + 1;
  const allDone = nextPlant > totalPlants;
  const progress = session.readings.length / totalPlants;
  const singleStrain = session.config.strains.length === 1;

  // Per-strain counts
  const strainCounts = session.config.strains.map(sc => {
    const weighed = session.readings.filter(r => r.strain === sc.strain).length;
    return { ...sc, weighed, remaining: sc.plantCount - weighed };
  });

  // Running totals
  const runningTotalGrams = session.readings.reduce((sum, r) => sum + r.weightGrams, 0);
  const runningTotalLbs = runningTotalGrams / GRAMS_PER_LB;

  // Pace / ETA — use last 30 readings as rolling window so early-session spikes don't skew
  let paceLabel = '—';
  let etaLabel = '—';
  if (session.readings.length >= 2) {
    const window = session.readings.slice(-30);
    const first = new Date(window[0].timestamp).getTime();
    const last = new Date(window[window.length - 1].timestamp).getTime();
    const spanMin = Math.max((last - first) / 60000, 0.01);
    const perMin = (window.length - 1) / spanMin;
    const perHr = perMin * 60;
    paceLabel = perHr >= 10 ? `${perHr.toFixed(0)}/hr` : `${perHr.toFixed(1)}/hr`;
    const remaining = totalPlants - session.readings.length;
    if (remaining > 0 && perMin > 0) {
      const etaMin = remaining / perMin;
      if (etaMin < 1) etaLabel = '<1m';
      else if (etaMin < 60) etaLabel = `${Math.round(etaMin)}m`;
      else {
        const h = Math.floor(etaMin / 60);
        const m = Math.round(etaMin % 60);
        etaLabel = `${h}h${m ? ` ${m}m` : ''}`;
      }
    } else if (remaining === 0) {
      etaLabel = 'done';
    }
  }

  // Auto-select first strain with remaining plants
  useEffect(() => {
    if (!selectedStrain || strainCounts.find(s => s.strain === selectedStrain)?.remaining === 0) {
      const firstWithRemaining = strainCounts.find(s => s.remaining > 0);
      if (firstWithRemaining) setSelectedStrain(firstWithRemaining.strain);
    }
  }, [session.readings.length]);

  // Re-focus scanner input after capture or when not awaiting weight
  useEffect(() => {
    if (!awaitingWeight) {
      const timer = setTimeout(() => scanInputRef.current?.focus(), 100);
      return () => clearTimeout(timer);
    }
  }, [awaitingWeight, session.readings.length]);

  const handleCapture = useCallback((weight: number) => {
    if (!awaitingWeight || allDone || !scannedTag) return;

    const reading: WetWeightReading = {
      id: crypto.randomUUID(),
      tagId: scannedTag,
      strain: selectedStrain,
      weightGrams: Math.round(weight * 10) / 10,
      timestamp: new Date(),
      plantNumber: nextPlant,
    };
    onRecordPlant(reading);
    setLastRecorded(reading);
    setScannedTag('');
    setAwaitingWeight(false);
    triggerFlash({
      kind: 'success',
      strain: reading.strain,
      plantNumber: reading.plantNumber,
      total: totalPlants,
      weightGrams: reading.weightGrams,
    });

    if (nextPlant >= totalPlants) {
      playComplete();
    } else {
      playCapture();
      setTimeout(() => scanInputRef.current?.focus(), 50);
    }
  }, [awaitingWeight, allDone, scannedTag, selectedStrain, nextPlant, totalPlants, onRecordPlant, playCapture, playComplete, triggerFlash]);

  const { armed, reset: resetAutoCapture } = useAutoCapture({
    enabled: autoCapture && awaitingWeight && !allDone,
    currentReading,
    onCapture: handleCapture,
  });

  // Update relay handler now that resetAutoCapture is available
  relayTagHandlerRef.current = (tagId: string) => {
    const isDuplicate = session.readings.some(r => r.tagId === tagId);
    if (isDuplicate) {
      setDuplicateAlert(tagId);
      playError();
      triggerFlash({ kind: 'error', tagId });
      setTimeout(() => setDuplicateAlert(null), 3000);
      return;
    }
    setScannedTag(tagId);
    setTagInput('');
    setAwaitingWeight(true);
    setDuplicateAlert(null);
    resetAutoCapture();
  };

  const handleTagSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tagInput.trim()) return;

    const tag = tagInput.trim();
    const isDuplicate = session.readings.some(r => r.tagId === tag);
    if (isDuplicate) {
      setDuplicateAlert(tag);
      playError();
      triggerFlash({ kind: 'error', tagId: tag });
      setTagInput('');
      setTimeout(() => setDuplicateAlert(null), 3000);
      return;
    }

    setScannedTag(tag);
    setTagInput('');
    setAwaitingWeight(true);
    setDuplicateAlert(null);
    resetAutoCapture();
  };

  // Manual capture via Space/Enter
  const handleManualRecord = useCallback(() => {
    if (!currentReading || !awaitingWeight) return;
    handleCapture(currentReading.weight);
  }, [currentReading, awaitingWeight, handleCapture]);

  const handleCancelTag = () => {
    setScannedTag('');
    setAwaitingWeight(false);
    scanInputRef.current?.focus();
  };

  const handleUndoLast = () => {
    if (session.readings.length === 0) return;
    onUpdateReadings(session.readings.slice(0, -1));
    setAwaitingWeight(false);
    setScannedTag('');
    setLastRecorded(null);
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.target instanceof HTMLSelectElement) return;

      if ((e.key === 'Enter' || e.key === ' ') && awaitingWeight) {
        e.preventDefault();
        handleManualRecord();
      }
      if (e.key === 'z' && !e.ctrlKey && !e.metaKey) {
        handleUndoLast();
      }
      if (e.key === 't') onTare();
      if (e.key === 'Escape') handleCancelTag();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // handleUndoLast / handleCancelTag read session.readings; re-bind when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleManualRecord, awaitingWeight, onTare, session.readings]);

  const toggleContinuous = async () => {
    if (continuousActive) {
      await onStopContinuous();
      setContinuousActive(false);
    } else {
      await onStartContinuous();
      setContinuousActive(true);
    }
  };

  const displayWeight = currentReading?.weight ?? 0;
  const displayUnit = currentReading?.unit ?? 'g';
  const isStable = currentReading?.stable ?? false;

  return (
    <div className="max-w-5xl mx-auto py-2 sm:py-4 px-2 sm:px-4">
      {/* Full-screen capture flash — green for success (with strain/count), red for duplicate */}
      {flash && (
        <div
          aria-hidden="true"
          className={`fixed inset-0 pointer-events-none z-40 flex items-center justify-center ${ flash.kind === 'success' ? 'bg-green-500/30 motion-safe:animate-flash-success' : 'bg-red-500/35 motion-safe:animate-flash-error' }`}
        >
          {flash.kind === 'success' && (
            <div className="motion-safe:animate-flash-content text-center px-6 py-5 bg-green-600/90 backdrop-blur-sm border-2 border-green-400 rounded-2xl shadow-2xl">
              <p className="text-[12px] sm:text-[13px] font-semibold text-green-100/80 mb-1">Recorded</p>
              <p className="text-2xl sm:text-4xl font-bold text-white tracking-tight mb-1 truncate max-w-[80vw]">
                {flash.strain}
              </p>
              <p className="text-base sm:text-xl text-white/90 tabular-nums">
                {flash.plantNumber} / {flash.total}
              </p>
              <p className="tabular-nums text-[13px] sm:text-sm text-green-100/80 mt-1">
                {flash.weightGrams.toFixed(1)} g
              </p>
            </div>
          )}
          {flash.kind === 'error' && (
            <div className="motion-safe:animate-flash-content text-center px-5 py-3 bg-red-600/90 backdrop-blur-sm border-2 border-red-400 rounded-xl shadow-2xl">
              <p className="text-[12px] sm:text-[13px] font-semibold text-red-100/80 mb-0.5">Duplicate</p>
              <p className="text-sm sm:text-base font-mono text-white truncate max-w-[70vw]">{flash.tagId}</p>
            </div>
          )}
        </div>
      )}
      {/* Header */}
      <div className="flex justify-between items-start gap-3 mb-3 sm:mb-4 flex-wrap">
        <div className="min-w-0 flex-1 basis-[260px]">
          <h2 className="text-[30px] sm:text-[40px] font-semibold text-gray-50 truncate">{session.config.batchName}</h2>
          <div className="mt-1.5 flex items-center gap-x-4 gap-y-1 text-[14px] text-gray-400 flex-wrap tabular-nums">
            {!singleStrain && <span>{session.config.strains.length} strains</span>}
            {session.readings.length >= 2 && (
              <>
                <span title="Recent pace">{paceLabel}</span>
                <span title="Estimated time remaining" className={etaLabel === 'done' ? 'text-green-400' : ''}>
                  {etaLabel === 'done' ? 'Done' : `${etaLabel} left`}
                </span>
              </>
            )}
            <span className={`inline-flex items-center gap-1.5 ${currentReading ? 'text-green-300' : 'text-gray-500'}`}>
              <span className={`w-2 h-2 rounded-full ${currentReading ? 'bg-green-400' : 'bg-gray-600'}`} />
              Scale
            </span>
            <span className={`inline-flex items-center gap-1.5 ${usbScannerConnected ? 'text-green-300' : 'text-gray-500'}`}>
              <span className={`w-2 h-2 rounded-full ${usbScannerConnected ? 'bg-green-400' : 'bg-gray-600'}`} />
              Scanner
            </span>
            {lastSavedAt && (
              <span className="text-gray-500" title={`Last auto-save: ${lastSavedAt.toLocaleTimeString()}`}>
                Saved {formatTimeAgo(lastSavedAt)}
              </span>
            )}
          </div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <div className="flex gap-2 flex-wrap">
            <button onClick={onTare} className="h-10 px-3.5 bg-base-850 hover:bg-base-800 border border-base-600 rounded-lg text-[14px] font-medium text-gray-200 transition-colors">
              Tare
            </button>
            <button onClick={onZero} className="h-10 px-3.5 bg-base-850 hover:bg-base-800 border border-base-600 rounded-lg text-[14px] font-medium text-gray-200 transition-colors">
              Zero
            </button>
            <button
              onClick={toggleContinuous}
              className={`h-10 px-3.5 border rounded-lg text-[14px] font-medium transition-colors ${ continuousActive ? 'bg-cyan-500/10 border-cyan-500/40 text-cyan-300' : 'bg-base-850 hover:bg-base-800 border-base-600 text-gray-200' }`}
              title={continuousActive ? 'Stop continuous readings' : 'Start continuous readings'}
            >
              {continuousActive ? 'Streaming' : 'Stream'}
            </button>
            <button
              onClick={() => exportSessionFile(session, workflowMode, phase)}
              disabled={session.readings.length === 0}
              className="h-10 px-3.5 bg-base-850 hover:bg-base-800 disabled:opacity-40 border border-base-600 rounded-lg text-[14px] font-medium text-gray-200 transition-colors"
              title="Save progress to a .json file"
            >
              Save file
            </button>
          </div>
        </div>
      </div>

      {/* Live readout — the scale terminal's display, drawn large */}
      <div className="bg-base-900 border border-base-700 rounded-2xl p-3 sm:p-4 mb-3 sm:mb-4">
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto] gap-3 sm:gap-4">
          <div className="bg-base-950 rounded-xl px-4 sm:px-6 pt-3 pb-2 sm:pt-4 sm:pb-3 border border-base-800 flex flex-col">
            <span className={`self-start inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[13px] font-semibold ${
              !currentReading ? 'bg-base-800 text-gray-500' : isStable ? 'bg-green-500/15 text-green-300' : 'bg-amber-500/15 text-amber-300'
            }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${!currentReading ? 'bg-gray-600' : isStable ? 'bg-green-400' : 'bg-amber-400 motion-safe:animate-pulse'}`} />
              {!currentReading ? 'No reading' : isStable ? 'Stable' : 'Settling'}
            </span>
            <div className="flex items-baseline gap-2 mt-1 my-auto">
              <span className={`font-display font-medium leading-[0.9] tabular-nums text-[88px] sm:text-[132px] ${
                !currentReading ? 'text-gray-700' : isStable ? 'text-gray-50' : 'text-gray-500'
              }`}>
                {displayWeight.toFixed(1)}
              </span>
              <span className="font-display text-[28px] sm:text-[36px] text-gray-500">{displayUnit}</span>
            </div>
          </div>
          <div className="grid grid-cols-3 md:grid-cols-1 gap-2 md:w-[200px]">
            <div className="rounded-xl bg-base-850 px-3.5 py-2.5">
              <p className="text-[13px] text-gray-500">Plants</p>
              <p className="font-display text-[28px] sm:text-[32px] leading-tight tabular-nums text-gray-50">
                {session.readings.length}<span className="text-gray-600 text-[20px]"> / {totalPlants}</span>
              </p>
            </div>
            <div className="rounded-xl bg-base-850 px-3.5 py-2.5">
              <p className="text-[13px] text-gray-500">Total</p>
              <p className="font-display text-[28px] sm:text-[32px] leading-tight tabular-nums text-gray-50">
                {(runningTotalGrams / 1000).toFixed(2)}<span className="text-gray-500 text-[18px] ml-1">kg</span>
              </p>
            </div>
            <div className="rounded-xl bg-base-850 px-3.5 py-2.5">
              <p className="text-[13px] text-gray-500">Pounds</p>
              <p className="font-display text-[28px] sm:text-[32px] leading-tight tabular-nums text-gray-50">
                {runningTotalLbs.toFixed(2)}<span className="text-gray-500 text-[18px] ml-1">lb</span>
              </p>
            </div>
          </div>
        </div>
        <div className="mt-3 sm:mt-4 px-1">
          <div className="h-2.5 rounded-full bg-base-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-cyan-500 transition-[width] duration-300"
              style={{ width: `${Math.min(progress * 100, 100)}%` }}
            />
          </div>
          <div className="flex justify-between text-[13px] text-gray-500 mt-1.5 tabular-nums">
            <span>{Math.round(Math.min(progress, 1) * 100)}% weighed</span>
            <span>{Math.max(totalPlants - session.readings.length, 0)} to go</span>
          </div>
        </div>
      </div>

      {/* No scale feeding readings (e.g. resumed session) */}
      {!scaleAvailable && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5 sm:p-3 mb-2 sm:mb-4 flex items-center justify-between gap-3">
          <span className="text-amber-300 text-[13px] sm:text-sm">
            {scaleError ?? 'No scale connected — weights can’t be captured until you connect one.'}
          </span>
          <button
            onClick={onConnectScale}
            className="shrink-0 h-10 px-4 bg-cyan-500 hover:bg-cyan-600 rounded-lg text-[14px] font-semibold text-white transition-colors"
          >
            Connect scale
          </button>
        </div>
      )}

      {/* Duplicate Alert */}
      {duplicateAlert && (
        <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-2.5 sm:p-3 mb-2 sm:mb-4 flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
          <span className="text-red-400 text-[13px] sm:text-sm font-medium truncate">
            Duplicate: <span className="font-mono">{duplicateAlert}</span>
          </span>
        </div>
      )}

      <div className="space-y-2 sm:space-y-3">
        {/* Scan card — step 1 tag, step 2 weight */}
        <div className="bg-base-900 border border-base-700 rounded-2xl p-3 sm:p-4">
          <div className="flex items-center gap-2 mb-2.5 text-[14px] font-medium">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg ${!awaitingWeight ? 'bg-cyan-500 text-base-950' : 'bg-base-800 text-gray-400'}`}>
              <span className="tabular-nums">1</span> Scan tag
            </span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="text-gray-600" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg ${awaitingWeight ? 'bg-cyan-500 text-base-950' : 'bg-base-800 text-gray-400'}`}>
              <span className="tabular-nums">2</span> Place plant
            </span>
            <label className="ml-auto inline-flex items-center gap-2 cursor-pointer text-gray-300 select-none">
              <span className="hidden sm:inline">Auto-capture</span>
              <span className="sm:hidden">Auto</span>
              <button
                type="button"
                role="switch"
                aria-checked={autoCapture}
                onClick={() => setAutoCapture(v => !v)}
                className={`relative w-11 h-6 rounded-full transition-colors ${autoCapture ? 'bg-cyan-500' : 'bg-base-600'}`}
              >
                <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${autoCapture ? 'translate-x-5' : ''}`} />
              </button>
            </label>
          </div>

          <form onSubmit={handleTagSubmit}>
            <input
              ref={scanInputRef}
              type="text"
              value={tagInput}
              onChange={e => setTagInput(e.target.value)}
              placeholder={awaitingWeight ? 'Weighing… Space or Enter records now' : 'Scan METRC tag or type the ID'}
              disabled={awaitingWeight}
              aria-label="METRC tag"
              className="w-full px-4 py-4 bg-base-950 border-2 border-base-700 rounded-xl text-gray-50 placeholder-gray-600 placeholder:font-sans focus:outline-none focus:border-cyan-500 font-mono text-[18px] sm:text-[22px] text-center disabled:opacity-60 disabled:cursor-wait"
              autoFocus
            />
          </form>

          {awaitingWeight ? (
            <div className="mt-2.5 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="px-2 py-1 rounded-md bg-amber-400 text-base-950 font-mono text-[14px] font-semibold truncate max-w-[220px] sm:max-w-none">
                  {scannedTag}
                </span>
                <span className={`text-[14px] font-medium ${autoCapture ? (armed ? 'text-cyan-300' : 'text-gray-400') : 'text-gray-400'}`}>
                  {autoCapture ? (armed ? 'Waiting for a steady weight' : 'Stabilizing…') : 'Press Space or Enter to record'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleManualRecord}
                  disabled={!currentReading}
                  className="h-10 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-base-950 text-[14px] font-semibold transition-colors"
                >
                  Record now
                </button>
                <button onClick={handleCancelTag} className="h-10 px-3 rounded-lg text-[14px] text-gray-400 hover:text-gray-100">
                  Cancel
                </button>
              </div>
            </div>
          ) : !allDone ? (
            <p className="mt-2.5 text-[14px] text-gray-500">
              Next: plant {nextPlant}{selectedStrain && !singleStrain ? `, ${selectedStrain}` : ''}
            </p>
          ) : null}
        </div>

        {/* Strain selector */}
        {!singleStrain && (
          <div className="flex flex-wrap gap-2">
            {strainCounts.map(sc => (
              <button
                key={sc.id}
                onClick={() => setSelectedStrain(sc.strain)}
                disabled={sc.remaining <= 0}
                className={`h-11 px-3.5 rounded-xl text-[15px] font-medium transition-colors border ${ selectedStrain === sc.strain ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-200' : sc.remaining > 0 ? 'bg-base-850 border-base-700 text-gray-300 hover:border-base-600' : 'bg-base-900 border-base-800 text-gray-600 line-through cursor-not-allowed' }`}
              >
                {sc.strain}
                <span className="tabular-nums ml-2 text-[14px] opacity-70">{sc.weighed}/{sc.plantCount}</span>
              </button>
            ))}
          </div>
        )}

        {/* Last recorded confirmation + undo */}
        {lastRecorded && (
          <div className="flex items-center justify-between gap-3 bg-base-900 border border-base-700 rounded-xl px-3.5 py-2.5">
            <div className="flex items-center gap-3 min-w-0 text-[14px]">
              <span className="w-2 h-2 rounded-full bg-green-400 shrink-0" />
              <span className="text-gray-300 tabular-nums shrink-0">Plant {lastRecorded.plantNumber}</span>
              <span className="font-mono text-gray-400 truncate">{lastRecorded.tagId}</span>
              <span className="tabular-nums font-semibold text-gray-50 shrink-0">{lastRecorded.weightGrams.toFixed(1)} g</span>
            </div>
            <button
              onClick={handleUndoLast}
              className="h-9 px-3 rounded-lg border border-base-600 text-[14px] text-gray-300 hover:text-red-300 hover:border-red-500/50 transition-colors shrink-0"
            >
              Undo
            </button>
          </div>
        )}

        {allDone && (
          <div className="bg-cyan-500/15 border border-cyan-500/40 rounded-xl p-3.5 text-center">
            <p className="text-cyan-200 font-semibold text-[16px]">
              All {totalPlants} plants weighed. Finish the harvest below.
            </p>
          </div>
        )}

        {/* Strain totals — one bar per strain, filled by plants weighed */}
        <div className="bg-base-900 border border-base-700 rounded-2xl px-3.5 sm:px-4 py-3">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-4 gap-y-2.5 items-center text-[14px]">
            {strainCounts.map(sc => {
              const strainGrams = session.readings.filter(r => r.strain === sc.strain).reduce((sum, r) => sum + r.weightGrams, 0);
              const pct = sc.plantCount > 0 ? Math.min(100, (sc.weighed / sc.plantCount) * 100) : 0;
              return (
                <div key={sc.id} className="contents">
                  <div className="min-w-0">
                    <div className="flex justify-between gap-2">
                      <span className="text-gray-200 font-medium truncate">{sc.strain}</span>
                      <span className="tabular-nums text-gray-500 shrink-0">{sc.weighed}/{sc.plantCount}</span>
                    </div>
                    <div className="mt-1 h-1.5 rounded-full bg-base-800 overflow-hidden">
                      <div className="h-full bg-cyan-500/80" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <span className="tabular-nums text-gray-100 text-right whitespace-nowrap">{strainGrams.toFixed(0)} g</span>
                  <span className="tabular-nums text-gray-500 text-right whitespace-nowrap">{(strainGrams / GRAMS_PER_LB).toFixed(2)} lb</span>
                </div>
              );
            })}
            {!singleStrain && (
              <>
                <span className="text-gray-50 font-semibold border-t border-base-700 pt-2">Total</span>
                <span className="tabular-nums text-gray-50 font-semibold text-right whitespace-nowrap border-t border-base-700 pt-2">{runningTotalGrams.toFixed(0)} g</span>
                <span className="tabular-nums text-gray-300 text-right whitespace-nowrap border-t border-base-700 pt-2">{runningTotalLbs.toFixed(2)} lb</span>
              </>
            )}
          </div>
        </div>

        {/* Recent Entries — click row to edit */}
        {session.readings.length > 0 && (
          <div className="bg-base-900 border border-base-700 rounded-2xl overflow-hidden">
            <div className="px-3.5 sm:px-4 py-2.5 border-b border-base-700 flex justify-between items-center gap-3">
              <h3 className="text-[20px] font-semibold text-gray-50">
                Entries <span className="text-gray-500 tabular-nums">{session.readings.length}</span>
              </h3>
              {editError
                ? <span className="text-[14px] text-red-300">{editError}</span>
                : <span className="text-[14px] text-gray-500">Tap a row to edit</span>}
            </div>
            <div className="max-h-48 sm:max-h-64 overflow-y-auto">
              <table className="w-full text-left text-[14px] sm:text-[15px]">
                <thead className="sticky top-0 bg-base-900 border-b border-base-700">
                  <tr>
                    <th className="px-2 sm:px-4 py-1 sm:py-1.5 text-[12px] sm:text-[13px] font-medium text-gray-500">#</th>
                    <th className="px-2 sm:px-4 py-1 sm:py-1.5 text-[12px] sm:text-[13px] font-medium text-gray-500">Tag ID</th>
                    <th className="hidden sm:table-cell px-4 py-1.5 text-[13px] font-medium text-gray-500">Strain</th>
                    <th className="px-2 sm:px-4 py-1 sm:py-1.5 text-[12px] sm:text-[13px] font-medium text-gray-500 text-right">Weight</th>
                    <th className="w-8"></th>
                  </tr>
                </thead>
                <tbody>
                  {[...session.readings].reverse().slice(0, 30).map((r, i) => (
                    editingId === r.id ? (
                      <tr key={r.id} className="bg-cyan-500/5 border-y border-cyan-500/20">
                        <td className="tabular-nums px-2 sm:px-4 py-1.5 text-gray-400">{r.plantNumber}</td>
                        <td className="px-1 sm:px-2 py-1">
                          <input
                            type="text"
                            value={editValues.tagId}
                            onChange={e => setEditValues(v => ({ ...v, tagId: e.target.value }))}
                            onKeyDown={e => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') cancelEdit(); }}
                            className="tabular-nums w-full px-1.5 py-0.5 bg-base-800 border border-cyan-500/30 rounded text-cyan-400 text-[13px] focus:outline-none focus:border-cyan-500/60"
                            autoFocus
                          />
                        </td>
                        <td className="hidden sm:table-cell px-2 py-1">
                          <select
                            value={editValues.strain}
                            onChange={e => setEditValues(v => ({ ...v, strain: e.target.value }))}
                            className="w-full px-1.5 py-0.5 bg-base-800 border border-cyan-500/30 rounded text-gray-300 text-[13px] focus:outline-none focus:border-cyan-500/60"
                          >
                            {session.config.strains.map(s => (
                              <option key={s.id} value={s.strain}>{s.strain}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-1 sm:px-2 py-1 text-right">
                          <input
                            type="number"
                            step="0.1"
                            value={editValues.weightGrams}
                            onChange={e => setEditValues(v => ({ ...v, weightGrams: e.target.value }))}
                            onKeyDown={e => { if (e.key === 'Enter') saveEdit(); if (e.key === 'Escape') cancelEdit(); }}
                            className="tabular-nums w-16 sm:w-20 px-1.5 py-0.5 bg-base-800 border border-cyan-500/30 rounded text-gray-200 text-[13px] text-right focus:outline-none focus:border-cyan-500/60"
                          />
                        </td>
                        <td className="px-1 py-1">
                          <div className="flex gap-1">
                            <button onClick={saveEdit} className="text-cyan-400 hover:text-cyan-300 text-[13px]" title="Save">&#10003;</button>
                            <button onClick={cancelEdit} className="text-gray-500 hover:text-gray-300 text-[13px]" title="Cancel">&#10005;</button>
                            <button onClick={() => deleteReading(r.id)} className="text-red-500/50 hover:text-red-400 text-[13px]" title="Delete">&#128465;</button>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      <tr
                        key={r.id}
                        onClick={() => startEditing(r)}
                        className={`cursor-pointer hover:bg-base-700/50 transition-colors ${i % 2 === 0 ? 'bg-base-900' : 'bg-base-800/30'}`}
                      >
                        <td className="px-2 sm:px-4 py-1 sm:py-1.5 font-mono text-gray-400">{r.plantNumber}</td>
                        <td className="px-2 sm:px-4 py-1 sm:py-1.5 font-mono text-cyan-400/80 truncate max-w-[120px] sm:max-w-none">{r.tagId}</td>
                        <td className="hidden sm:table-cell px-4 py-1.5 text-gray-300">{r.strain}</td>
                        <td className="tabular-nums px-2 sm:px-4 py-1 sm:py-1.5 text-right text-gray-200">{r.weightGrams.toFixed(1)}</td>
                        <td></td>
                      </tr>
                    )
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Shortcuts hint strip */}
      <div className="mt-3 sm:mt-4">
        <button
          onClick={() => setShowShortcuts(v => !v)}
          className="w-full flex items-center justify-between px-3 py-1.5 bg-base-900 hover:bg-base-800 border border-base-700 rounded text-[12px] sm:text-[13px] text-gray-500 transition-colors"
          aria-expanded={showShortcuts}
        >
          <span className="font-medium">Keyboard shortcuts</span>
          <span>{showShortcuts ? '▲' : '▼'}</span>
        </button>
        {showShortcuts && (
          <div className="mt-1 px-3 py-2 bg-base-900/60 border border-base-700/60 rounded text-[12px] sm:text-[13px] text-gray-500 grid grid-cols-2 sm:grid-cols-5 gap-y-1 gap-x-3 font-mono">
            <span><kbd className="px-1 py-0.5 bg-base-800 border border-base-600 rounded text-gray-400">Space</kbd> / <kbd className="px-1 py-0.5 bg-base-800 border border-base-600 rounded text-gray-400">Enter</kbd> record</span>
            <span><kbd className="px-1 py-0.5 bg-base-800 border border-base-600 rounded text-gray-400">Z</kbd> undo last</span>
            <span><kbd className="px-1 py-0.5 bg-base-800 border border-base-600 rounded text-gray-400">T</kbd> tare</span>
            <span><kbd className="px-1 py-0.5 bg-base-800 border border-base-600 rounded text-gray-400">Esc</kbd> cancel tag</span>
            <span><kbd className="px-1 py-0.5 bg-base-800 border border-base-600 rounded text-gray-400">?</kbd> user guide</span>
          </div>
        )}
      </div>

      {/* Finish Button */}
      <div className="mt-2 sm:mt-4">
        <button
          onClick={() => setConfirmFinish(true)}
          className={`w-full h-14 font-semibold rounded-xl transition-colors border text-[17px] ${ allDone ? 'bg-cyan-500 hover:bg-cyan-400 text-base-950 border-cyan-400' : 'bg-base-850 hover:bg-base-800 text-gray-200 border-base-600' }`}
        >
          Finish harvest {!allDone && `(${session.readings.length}/${totalPlants})`}
        </button>
      </div>

      {/* Finish Confirmation Modal */}
      {confirmFinish && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm px-4"
          onClick={() => setConfirmFinish(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="bg-base-900 border border-base-700 rounded-lg p-5 sm:p-6 max-w-sm w-full"
            onClick={e => e.stopPropagation()}
          >
            <h3 className="text-base sm:text-lg font-semibold text-gray-100 mb-1">
              Finish harvest?
            </h3>
            <p className="text-[13px] sm:text-sm text-gray-500 mb-4">
              {allDone
                ? 'All plants weighed. This will lock the session and open the summary.'
                : `Only ${session.readings.length} of ${totalPlants} plants recorded. Finishing now closes the session — use Save file first if you may need to continue it later.`}
            </p>
            <div className="bg-base-800 border border-base-700 rounded p-3 mb-4 grid grid-cols-3 gap-2 text-center">
              <div>
                <p className="text-[12px] text-gray-600 font-medium">Plants</p>
                <p className="tabular-nums text-sm text-gray-200">{session.readings.length}/{totalPlants}</p>
              </div>
              <div>
                <p className="text-[12px] text-gray-600 font-medium">Total</p>
                <p className="tabular-nums text-sm text-gray-200">{runningTotalGrams.toFixed(0)}g</p>
              </div>
              <div>
                <p className="text-[12px] text-gray-600 font-medium">Lbs</p>
                <p className="tabular-nums text-sm text-gray-200">{runningTotalLbs.toFixed(2)}</p>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setConfirmFinish(false)}
                className="flex-1 py-2.5 bg-base-800 hover:bg-base-700 border border-base-600 text-gray-300 text-sm rounded transition-colors"
              >
                Keep weighing
              </button>
              <button
                onClick={() => { setConfirmFinish(false); onFinish(); }}
                className={`flex-1 py-2.5 text-sm font-medium rounded transition-colors border ${ allDone ? 'bg-cyan-600 hover:bg-cyan-500 text-white border-cyan-500/30' : 'bg-amber-600 hover:bg-amber-500 text-white border-amber-500/30' }`}
              >
                {allDone ? 'Finish' : 'Finish anyway'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useScale } from './hooks/useScale';
import { ScaleConnection } from './components/ScaleConnection';
import { ModeSelect } from './components/ModeSelect';
import { SessionSetup } from './components/SessionSetup';
import { WeighingStation } from './components/WeighingStation';
import { VerificationSummary } from './components/VerificationSummary';
import { ScannerPortal } from './components/ScannerPortal';
import { scannerRelayUrl } from './hooks/useScannerRelay';
import { WetSetup } from './components/WetSetup';
import { WetWeighingStation } from './components/WetWeighingStation';
import { WetSummary } from './components/WetSummary';
import { HarvestHistory } from './components/HarvestHistory';
import { UserGuide } from './components/UserGuide';
import { loadSession, clearSession, createDebouncedSave, peekSession, type SaveMode } from './lib/session-persistence';
import { enqueue as enqueueCloudOp, startFlushWorker } from './lib/outbox';
import { getDeviceId } from './lib/device-id';
import { cloudEnabled } from './lib/supabase';
import { listCloudHarvests, countReadingsPerHarvest, loadCloudHarvest, type CloudHarvestSummary } from './lib/cloud';
import { useCloudHarvest } from './hooks/useCloudHarvest';
import { formatTimeAgo } from './lib/format';
import type {
  AppPhase, ScaleReading, StrainConfig, StrainSession, WeightReading,
  WorkflowMode, HarvestBatchConfig, HarvestSession, WetWeightReading,
} from './lib/types';

function App() {
  // Check if this is the scanner portal route
  const isScannerPortal = window.location.hash === '#/scanner';

  if (isScannerPortal) {
    return <ScannerPortal wsUrl={scannerRelayUrl()} />;
  }

  return <MainApp />;
}

function MainApp() {
  const scale = useScale();
  const [phase, setPhase] = useState<AppPhase>('connect');
  const [workflowMode, setWorkflowMode] = useState<WorkflowMode | null>(null);

  // Dry weight state
  const [strainConfigs, setStrainConfigs] = useState<StrainConfig[]>([]);
  const [sessions, setSessions] = useState<StrainSession[]>([]);
  const [activeSessionIndex, setActiveSessionIndex] = useState(0);

  // Wet weight state
  const [harvestSession, setHarvestSession] = useState<HarvestSession | null>(null);

  // Demo mode
  const [demoMode, setDemoMode] = useState(false);
  const [demoReading, setDemoReading] = useState<ScaleReading | null>(null);
  const demoIntervalRef = useRef<number | null>(null);

  const [sessionRestored, setSessionRestored] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [pendingResume, setPendingResume] = useState<ReturnType<typeof peekSession>>(null);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [saveMode, setSaveMode] = useState<SaveMode>('local');
  const [cloudResumeList, setCloudResumeList] = useState<Array<CloudHarvestSummary & { recorded: number }>>([]);
  const [cloudResumeDismissed, setCloudResumeDismissed] = useState(false);
  const [cloudLoadError, setCloudLoadError] = useState<string | null>(null);
  const deviceIdRef = useRef<string>('');
  if (!deviceIdRef.current) deviceIdRef.current = getDeviceId();

  // Latest harvest session, readable from callbacks without stale closures and
  // without side effects inside setState updaters (StrictMode runs those twice).
  const harvestSessionRef = useRef<HarvestSession | null>(null);
  harvestSessionRef.current = harvestSession;

  // Global ? shortcut to open guide
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === '?' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        setGuideOpen(true);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const debouncedSave = useMemo(
    () => createDebouncedSave(300, at => setLastSavedAt(at)),
    [],
  );

  // Peek at saved session on mount — show resume card instead of auto-restoring
  useEffect(() => {
    const meta = peekSession();
    if (meta && meta.recorded > 0 && meta.recorded < meta.total) {
      setPendingResume(meta);
    }
  }, []);

  // Start cloud outbox flush worker once. No-op if cloud is disabled.
  useEffect(() => {
    const stop = startFlushWorker();
    return stop;
  }, []);

  // Fetch list of active cloud harvests so user can resume one started on another device.
  useEffect(() => {
    if (!cloudEnabled) return;
    let cancelled = false;
    (async () => {
      const listResult = await listCloudHarvests(10);
      if (cancelled || !listResult.ok) return;
      const ids = listResult.data.map(h => h.id);
      const countResult = await countReadingsPerHarvest(ids);
      if (cancelled) return;
      const counts = countResult.ok ? countResult.data : {};
      // Filter to harvests that are still in progress — skip ones that hit their total.
      const filtered = listResult.data
        .map(h => ({ ...h, recorded: counts[h.id] ?? 0 }))
        .filter(h => h.recorded < h.total_plants);
      setCloudResumeList(filtered);
    })();
    return () => { cancelled = true; };
  }, []);

  const handleResumeCloud = async (harvestId: string) => {
    setCloudLoadError(null);
    const result = await loadCloudHarvest(harvestId);
    if (!result.ok) {
      setCloudLoadError(result.error);
      return;
    }
    setHarvestSession(result.data);
    setWorkflowMode('wet');
    setPhase('wetWeighing');
    setSaveMode('cloud');         // continue syncing new captures back
    // Demo mode is NOT forced on: it feeds simulated weights, which would be
    // auto-captured into a real harvest. The station offers "Connect scale".
    setCloudResumeDismissed(true);
    setPendingResume(null);
    setCloudResumeList([]);
  };

  const handleDismissCloudResume = () => {
    setCloudResumeDismissed(true);
  };

  const handleResumeSession = () => {
    const saved = loadSession();
    if (saved) {
      setHarvestSession(saved.harvestSession);
      setWorkflowMode(saved.workflowMode);
      setPhase(saved.phase);
      setSaveMode(saved.saveMode);
      setSessionRestored(true);
      setTimeout(() => setSessionRestored(false), 4000);
    }
    setPendingResume(null);
  };

  const handleDiscardResume = () => {
    clearSession();
    setPendingResume(null);
  };

  // Auto-save whenever harvestSession changes
  useEffect(() => {
    if (harvestSession && workflowMode) {
      debouncedSave(harvestSession, workflowMode, phase, saveMode);
    }
  }, [harvestSession, workflowMode, phase, saveMode, debouncedSave]);

  const demoTargetRef = useRef(450);
  const demoTickRef = useRef(0);

  useEffect(() => {
    if (demoMode && (phase === 'weighing' || phase === 'wetWeighing')) {
      // Pick a new target weight each time we enter weighing
      demoTargetRef.current = 300 + Math.random() * 300;
      demoTickRef.current = 0;

      demoIntervalRef.current = window.setInterval(() => {
        demoTickRef.current++;
        const tick = demoTickRef.current;
        const target = demoTargetRef.current;

        // First few ticks: fluctuate, then settle to stable target
        let weight: number;
        let stable: boolean;
        if (tick <= 3) {
          // Settling — jitter around target
          weight = target + (Math.random() - 0.5) * 20;
          stable = false;
        } else {
          // Stable — exact same value every time
          weight = target;
          stable = true;
        }

        setDemoReading({
          weight: Math.round(weight * 10) / 10,
          unit: 'g',
          stable,
          mode: 'G',
        });
      }, 500);
      return () => {
        if (demoIntervalRef.current) clearInterval(demoIntervalRef.current);
        setDemoReading(null);
      };
    }
  }, [demoMode, phase]);

  // ── Connection ──
  const handleDemoMode = () => {
    setDemoMode(true);
    setPhase('modeSelect');
  };

  const handleConnect = async () => {
    await scale.connect(); // phase advances via the effect below once connected
  };

  // Connect from inside a resumed weighing session and start streaming.
  const handleConnectMidSession = async () => {
    if (await scale.connect()) await scale.startContinuous();
  };

  // Auto-advance when scale connects
  useEffect(() => {
    if (scale.connected && phase === 'connect') {
      setPhase('modeSelect');
    }
  }, [scale.connected, phase]);

  // Leaves the auto-saved session alone so it can still be resumed later.
  const handleDisconnect = async () => {
    await scale.disconnect();
    setDemoMode(false);
    setWorkflowMode(null);
    setHarvestSession(null);
    setPhase('connect');
    setPendingResume(prev => prev ?? (() => {
      const meta = peekSession();
      return meta && meta.recorded > 0 && meta.recorded < meta.total ? meta : null;
    })());
  };

  // ── Mode Selection ──
  const handleSelectMode = (mode: WorkflowMode) => {
    setWorkflowMode(mode);
    setPhase(mode === 'dry' ? 'setup' : 'wetSetup');
  };

  // ── Dry Weight Handlers ──
  const handleAddStrain = (config: StrainConfig) => {
    setStrainConfigs(prev => [...prev, config]);
  };

  const handleStartWeighing = async () => {
    const newSessions: StrainSession[] = strainConfigs.map(config => ({
      config,
      readings: [],
      completed: false,
    }));
    setSessions(newSessions);
    setActiveSessionIndex(0);
    setPhase('weighing');
    await scale.startContinuous();
  };

  const handleRecordWeight = useCallback((reading: WeightReading) => {
    setSessions(prev => {
      const updated = [...prev];
      updated[activeSessionIndex] = {
        ...updated[activeSessionIndex],
        readings: [...updated[activeSessionIndex].readings, reading],
      };
      return updated;
    });
    if (demoMode) {
      demoTargetRef.current = 300 + Math.random() * 300;
      demoTickRef.current = 0;
    }
  }, [activeSessionIndex, demoMode]);

  const handleUpdateReadings = useCallback((readings: WeightReading[]) => {
    setSessions(prev => {
      const updated = [...prev];
      updated[activeSessionIndex] = {
        ...updated[activeSessionIndex],
        readings,
      };
      return updated;
    });
  }, [activeSessionIndex]);

  const handleSwitchStrain = useCallback((index: number) => {
    if (index < 0 || index >= sessions.length) return;
    setActiveSessionIndex(index);
  }, [sessions.length]);

  const handleFinishStrain = async () => {
    const updated = sessions.map((s, i) => (i === activeSessionIndex ? { ...s, completed: true } : s));
    setSessions(updated);

    // Strains can be switched mid-session, so "next" is the next unfinished
    // strain (wrapping around), not simply index + 1.
    const n = updated.length;
    for (let step = 1; step < n; step++) {
      const i = (activeSessionIndex + step) % n;
      if (!updated[i].completed) {
        setActiveSessionIndex(i);
        return;
      }
    }
    await scale.stopContinuous();
    setPhase('summary');
  };

  const handleExport = async () => {
    const { exportExcel } = await import('./lib/export');
    await exportExcel(sessions);
  };

  const handleNewSession = () => {
    setStrainConfigs([]);
    setSessions([]);
    setActiveSessionIndex(0);
    setPhase('modeSelect');
  };

  // ── Wet Weight Handlers ──
  const handleStartWetWeighing = async (config: HarvestBatchConfig, mode: SaveMode = 'local') => {
    const session: HarvestSession = { config, readings: [], completed: false };
    setHarvestSession(session);
    setSaveMode(mode);
    setPhase('wetWeighing');
    if (mode === 'cloud') {
      enqueueCloudOp({
        kind: 'pushHarvest',
        opId: crypto.randomUUID(),
        session,
        workflowMode: 'wet',
        deviceId: deviceIdRef.current,
      });
    }
    await scale.startContinuous();
  };

  const handleRecordPlant = useCallback((reading: WetWeightReading) => {
    setHarvestSession(prev => prev ? {
      ...prev,
      readings: [...prev.readings, reading],
    } : prev);
    // Reset demo to simulate next plant (new weight, settling first)
    if (demoMode) {
      demoTargetRef.current = 300 + Math.random() * 300;
      demoTickRef.current = 0;
    }
    // Fire-and-forget cloud push — never blocks capture.
    const current = harvestSessionRef.current;
    if (saveMode === 'cloud' && current) {
      enqueueCloudOp({
        kind: 'pushReadings',
        opId: crypto.randomUUID(),
        harvestId: current.config.id,
        readings: [reading],
        deviceId: deviceIdRef.current,
      });
    }
  }, [demoMode, saveMode]);

  // Edits, deletes and undo. In cloud mode, mirror the change to Supabase so
  // removed plants don't linger there and edited weights/tags/renumbering match.
  const handleUpdateWetReadings = useCallback((readings: WetWeightReading[]) => {
    const prev = harvestSessionRef.current;
    if (!prev) return;
    setHarvestSession({ ...prev, readings });

    if (saveMode !== 'cloud') return;
    const nextById = new Map(readings.map(r => [r.id, r]));
    const removed = prev.readings.filter(r => !nextById.has(r.id)).map(r => r.id);
    const prevById = new Map(prev.readings.map(r => [r.id, r]));
    const changed = readings.filter(r => {
      const old = prevById.get(r.id);
      return !old || old.tagId !== r.tagId || old.strain !== r.strain
        || old.weightGrams !== r.weightGrams || old.plantNumber !== r.plantNumber;
    });
    const harvestId = prev.config.id;
    if (removed.length > 0) {
      enqueueCloudOp({ kind: 'deleteReadings', opId: crypto.randomUUID(), harvestId, readingIds: removed });
    }
    if (changed.length > 0) {
      enqueueCloudOp({
        kind: 'pushReadings',
        opId: crypto.randomUUID(),
        harvestId,
        readings: changed,
        deviceId: deviceIdRef.current,
      });
    }
  }, [saveMode]);

  // Realtime merge — another device wrote a reading, append if we don't have it.
  const handleRemoteReading = useCallback((incoming: WetWeightReading) => {
    setHarvestSession(prev => {
      if (!prev) return prev;
      if (prev.readings.some(r => r.tagId === incoming.tagId)) return prev;
      return { ...prev, readings: [...prev.readings, incoming] };
    });
  }, []);

  useCloudHarvest({
    enabled: saveMode === 'cloud' && phase === 'wetWeighing',
    harvestId: harvestSession?.config.id ?? null,
    deviceId: deviceIdRef.current,
    onRemoteReading: handleRemoteReading,
  });

  const handleFinishHarvest = async () => {
    await scale.stopContinuous();
    setHarvestSession(prev => prev ? { ...prev, completed: true } : prev);
    setPhase('wetSummary');
    if (saveMode === 'cloud' && harvestSession) {
      enqueueCloudOp({
        kind: 'markCompleted',
        opId: crypto.randomUUID(),
        harvestId: harvestSession.config.id,
      });
    }
  };

  const handleWetExport = async () => {
    if (!harvestSession) return;
    const { exportWetExcel } = await import('./lib/wet-export');
    await exportWetExcel(harvestSession);
  };

  // Continue a session from a saved .json file. File sessions are local-only.
  const handleLoadSession = async (session: HarvestSession) => {
    setHarvestSession({ ...session, completed: false });
    setSaveMode('local');
    setPhase('wetWeighing');
    await scale.startContinuous();
  };

  const handleWetNewSession = () => {
    setHarvestSession(null);
    setPhase('modeSelect');
    clearSession();
  };

  const activeSession = sessions[activeSessionIndex];
  const isConnected = scale.connected || demoMode;

  const workflowChip = workflowMode === 'wet'
    ? { label: 'Wet harvest', cls: 'bg-base-800 text-gray-300' }
    : workflowMode === 'dry'
      ? { label: 'Dry weight', cls: 'bg-base-800 text-gray-300' }
      : null;

  return (
    <div className="min-h-screen flex flex-col">
      <header className="px-4 sm:px-8 h-14 flex justify-between items-center gap-3 border-b border-base-700 bg-base-900">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-display text-[22px] font-semibold text-gray-50 leading-none">ScaleSync</span>
          {workflowChip && (
            <span className={`px-2 py-0.5 rounded-md text-[13px] font-medium ${workflowChip.cls}`}>{workflowChip.label}</span>
          )}
          {demoMode && (
            <span className="px-2 py-0.5 rounded-md text-[13px] font-medium bg-amber-500/15 text-amber-300">Demo</span>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {isConnected && !demoMode && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[13px] text-gray-400">
              <span className="w-2 h-2 rounded-full bg-green-400" />
              Scale connected
            </span>
          )}
          <button
            onClick={() => setGuideOpen(true)}
            className="w-9 h-9 rounded-full border border-base-600 hover:border-gray-500 text-gray-400 hover:text-gray-100 text-[15px] font-semibold transition-colors flex items-center justify-center"
            aria-label="Open user guide"
            title="User guide (?)"
          >
            ?
          </button>
        </div>
      </header>

      <UserGuide open={guideOpen} onClose={() => setGuideOpen(false)} />

      {/* Session Restored Toast */}
      {sessionRestored && (
        <div className="bg-cyan-500/10 border-b border-cyan-500/20 px-4 py-2 text-center">
          <span className="text-[14px] font-medium text-green-300">Session restored from auto-save</span>
        </div>
      )}

      {/* Cloud resume list — active harvests started on any device */}
      {!cloudResumeDismissed && cloudResumeList.length > 0 && (phase === 'connect' || phase === 'modeSelect') && (
        <section className="border-b border-base-800 bg-base-900 px-4 sm:px-8 py-4">
          <div className="max-w-6xl mx-auto">
            <div className="flex items-center justify-between mb-2.5">
              <h2 className="text-[20px] font-semibold text-gray-50">
                In progress on the cloud
              </h2>
              <button
                onClick={handleDismissCloudResume}
                className="text-[14px] text-gray-500 hover:text-gray-200 transition-colors"
              >
                Hide
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              {cloudResumeList.map(h => {
                const isThisDevice = h.device_id === deviceIdRef.current;
                const pct = h.total_plants > 0 ? Math.min(100, (h.recorded / h.total_plants) * 100) : 0;
                return (
                  <div key={h.id} className="rounded-xl border border-base-700 bg-base-850 px-3.5 py-3 flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold text-[15px] text-gray-100 truncate">{h.batch_name}</span>
                        <span className="tabular-nums text-[14px] text-gray-300 shrink-0">{h.recorded}/{h.total_plants}</span>
                      </div>
                      <div className="mt-1.5 h-1 rounded-full bg-base-700 overflow-hidden">
                        <div className="h-full bg-cyan-500" style={{ width: `${pct}%` }} />
                      </div>
                      <p className="mt-1.5 text-[13px] text-gray-500 truncate">
                        Started {formatTimeAgo(new Date(h.started_at))}{isThisDevice ? '' : ', other device'}
                      </p>
                    </div>
                    <button
                      onClick={() => handleResumeCloud(h.id)}
                      className="px-3 py-2 rounded-lg border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/15 text-[14px] font-semibold transition-colors shrink-0"
                    >
                      Resume
                    </button>
                  </div>
                );
              })}
            </div>
            {cloudLoadError && (
              <p className="text-[13px] text-red-400 mt-2">Load failed: {cloudLoadError}</p>
            )}
          </div>
        </section>
      )}

      {/* Resume Pending Session Card */}
      {pendingResume && (phase === 'connect' || phase === 'modeSelect') && (
        <section className="bg-cyan-500/[0.08] border-b border-cyan-500/25 px-4 sm:px-8 py-3">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-3 flex-wrap">
            <p className="text-[15px] text-gray-200 min-w-0">
              Unfinished on this device: <span className="font-semibold text-gray-50">{pendingResume.batchName}</span>,{' '}
              <span className="tabular-nums">{pendingResume.recorded} of {pendingResume.total}</span> plants,
              saved {formatTimeAgo(new Date(pendingResume.savedAt))}
            </p>
            <div className="flex gap-2 shrink-0">
              <button
                onClick={handleResumeSession}
                className="px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-base-950 text-[14px] font-semibold rounded-lg transition-colors"
              >
                Resume
              </button>
              <button
                onClick={handleDiscardResume}
                className="px-4 py-2 border border-base-600 hover:border-gray-500 text-gray-300 text-[14px] font-medium rounded-lg transition-colors"
              >
                Discard
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Main Content */}
      <main className="flex-1">
        {phase === 'connect' && (
          <ScaleConnection
            connected={scale.connected}
            onConnect={handleConnect}
            onDisconnect={handleDisconnect}
            onDemoMode={handleDemoMode}
            error={scale.error}
            onViewHistory={() => setPhase('history')}
            historyEnabled={cloudEnabled}
          />
        )}

        {phase === 'modeSelect' && (
          <ModeSelect
            onSelectMode={handleSelectMode}
            onDisconnect={handleDisconnect}
            demoMode={demoMode}
            onViewHistory={() => setPhase('history')}
            historyEnabled={cloudEnabled}
          />
        )}

        {phase === 'history' && (
          <HarvestHistory onBack={() => setPhase(scale.connected || demoMode ? 'modeSelect' : 'connect')} />
        )}

        {phase === 'setup' && (
          <SessionSetup
            onAddStrain={handleAddStrain}
            onStartWeighing={handleStartWeighing}
            strains={strainConfigs}
          />
        )}

        {phase === 'weighing' && activeSession && (
          <WeighingStation
            session={activeSession}
            sessions={sessions}
            activeSessionIndex={activeSessionIndex}
            onSwitchStrain={handleSwitchStrain}
            currentReading={demoMode ? demoReading : scale.currentReading}
            onRecordWeight={handleRecordWeight}
            onUpdateReadings={handleUpdateReadings}
            onFinishStrain={handleFinishStrain}
            onTare={demoMode ? async () => {} : scale.tare}
            onZero={demoMode ? async () => {} : scale.zero}
            onStartContinuous={demoMode ? async () => {} : scale.startContinuous}
            onStopContinuous={demoMode ? async () => {} : scale.stopContinuous}
          />
        )}

        {phase === 'summary' && (
          <VerificationSummary
            sessions={sessions}
            onExport={handleExport}
            onNewSession={handleNewSession}
          />
        )}

        {phase === 'wetSetup' && (
          <WetSetup
            onStartWeighing={handleStartWetWeighing}
            onLoadSession={handleLoadSession}
            onBack={() => setPhase('modeSelect')}
          />
        )}

        {phase === 'wetWeighing' && harvestSession && (
          <WetWeighingStation
            session={harvestSession}
            currentReading={demoMode ? demoReading : scale.currentReading}
            onRecordPlant={handleRecordPlant}
            onUpdateReadings={handleUpdateWetReadings}
            onFinish={handleFinishHarvest}
            onTare={demoMode ? async () => {} : scale.tare}
            onZero={demoMode ? async () => {} : scale.zero}
            onStartContinuous={demoMode ? async () => {} : scale.startContinuous}
            onStopContinuous={demoMode ? async () => {} : scale.stopContinuous}
            workflowMode={workflowMode ?? 'wet'}
            phase={phase}
            lastSavedAt={lastSavedAt}
            scaleAvailable={scale.connected || demoMode}
            onConnectScale={handleConnectMidSession}
            scaleError={scale.error}
          />
        )}

        {phase === 'wetSummary' && harvestSession && (
          <WetSummary
            session={harvestSession}
            onExport={handleWetExport}
            onNewSession={handleWetNewSession}
          />
        )}
      </main>
    </div>
  );
}

export default App;

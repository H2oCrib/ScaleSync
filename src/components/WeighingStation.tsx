import { useState, useCallback, useEffect, lazy, Suspense } from 'react';
import type { ScaleReading, StrainSession, WeightReading } from '../lib/types';
import { GRAMS_PER_LB, isBaggedType } from '../lib/types';
import { useAutoCapture } from '../hooks/useAutoCapture';
import { useAudio } from '../hooks/useAudio';
// ag-grid is large; load it only once the dry station is shown.
const WeightGrid = lazy(() => import('./WeightGrid').then(m => ({ default: m.WeightGrid })));

interface WeighingStationProps {
  session: StrainSession;
  sessions: StrainSession[];
  activeSessionIndex: number;
  onSwitchStrain: (index: number) => void;
  currentReading: ScaleReading | null;
  onRecordWeight: (reading: WeightReading) => void;
  onUpdateReadings: (readings: WeightReading[]) => void;
  onFinishStrain: () => void;
  onTare: () => void;
  onZero: () => void;
  onStartContinuous: () => void;
  onStopContinuous: () => void;
}

export function WeighingStation({
  session,
  sessions,
  activeSessionIndex,
  onSwitchStrain,
  currentReading,
  onRecordWeight,
  onUpdateReadings,
  onFinishStrain,
  onTare,
  onZero,
  onStartContinuous,
  onStopContinuous,
}: WeighingStationProps) {
  const [autoMode, setAutoMode] = useState(false);
  // App starts continuous print when entering the station.
  const [continuousActive, setContinuousActive] = useState(true);
  const { playCapture, playComplete } = useAudio();

  const isBagged = isBaggedType(session.config.type);
  const itemLabel = isBagged ? 'Bag' : 'Unit';
  const itemsLabel = isBagged ? 'bags' : 'units';

  const fullUnits = session.config.totalUnits;
  const partialCount = session.config.partialCount || 0;
  const partialSizeGrams = session.config.partialSizeGrams || 226.8;
  const totalItems = fullUnits + partialCount;
  const nextItem = session.readings.length + 1;
  const allDone = nextItem > totalItems;
  const progress = session.readings.length / totalItems;

  const isPartialPhase = nextItem > fullUnits && nextItem <= totalItems;
  const partialLabel = `${partialSizeGrams}g`;

  const runningTotalGrams = session.readings.reduce((sum, r) => sum + r.weightGrams, 0);
  const runningTotalLbs = runningTotalGrams / GRAMS_PER_LB;

  const hasClaimed = session.config.claimedLbs != null || session.config.claimedGrams != null;
  const claimedGrams = session.config.claimedLbs != null
    ? session.config.claimedLbs * GRAMS_PER_LB
    : session.config.claimedGrams ?? 0;
  const tolerancePercent = hasClaimed && claimedGrams > 0
    ? ((runningTotalGrams - claimedGrams) / claimedGrams) * 100
    : null;

  const totalRecorded = sessions.reduce((n, s) => n + s.readings.length, 0);

  // Warn before closing/refreshing the tab — dry sessions aren't auto-saved.
  useEffect(() => {
    if (totalRecorded === 0) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [totalRecorded]);

  const handleCapture = useCallback((weight: number) => {
    if (allDone) return;
    const currentIsPartial = nextItem > fullUnits;
    const reading: WeightReading = {
      id: crypto.randomUUID(),
      unitNumber: nextItem,
      weightGrams: Math.round(weight * 10) / 10,
      timestamp: new Date(),
      strain: session.config.strain,
      isPartial: currentIsPartial,
      partialSizeGrams: currentIsPartial ? partialSizeGrams : undefined,
    };
    onRecordWeight(reading);
    if (nextItem >= totalItems) {
      playComplete();
    } else {
      playCapture();
    }
  }, [allDone, nextItem, fullUnits, totalItems, partialSizeGrams, session.config.strain, onRecordWeight, playCapture, playComplete]);

  const { armed } = useAutoCapture({
    enabled: autoMode && !allDone,
    currentReading,
    onCapture: handleCapture,
  });

  const handleManualRecord = useCallback(() => {
    if (!currentReading || allDone || autoMode) return;
    handleCapture(currentReading.weight);
  }, [currentReading, allDone, autoMode, handleCapture]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.key === 'Enter' || e.key === ' ') && !allDone && !autoMode) {
        e.preventDefault();
        handleManualRecord();
      }
      if (e.key === 'z' && !e.ctrlKey && !e.metaKey) {
        if (session.readings.length > 0) {
          onUpdateReadings(session.readings.slice(0, -1));
        }
      }
      if (e.key === 't') onTare();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [handleManualRecord, allDone, autoMode, session.readings, onUpdateReadings, onTare]);

  const handleUndoLast = () => {
    if (session.readings.length === 0) return;
    onUpdateReadings(session.readings.slice(0, -1));
  };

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
    <div className="max-w-5xl mx-auto py-4 px-4">
      {/* Header */}
      <div className="flex justify-between items-start gap-3 mb-3 sm:mb-4 flex-wrap">
        <div className="min-w-0 flex-1 basis-[260px]">
          <h2 className="text-[30px] sm:text-[40px] font-semibold text-gray-50 truncate">{session.config.strain}</h2>
          <p className="tabular-nums text-[15px] text-gray-400 mt-1">
            {session.config.type},{' '}
            {isPartialPhase ? (
              <span className="text-amber-300">partial {nextItem - fullUnits} of {partialCount} ({partialLabel})</span>
            ) : (
              <>{itemLabel.toLowerCase()} {Math.min(nextItem, fullUnits)} of {fullUnits}{partialCount > 0 && `, plus ${partialCount} partials`}</>
            )}
            {session.readings.length > 0 && <>, avg {(runningTotalGrams / session.readings.length).toFixed(1)} g</>}
          </p>
        </div>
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
        </div>
      </div>

      {sessions.length > 1 && (
        <div className="flex flex-wrap gap-2 mb-3 sm:mb-4">
          {sessions.map((s, i) => {
            const active = i === activeSessionIndex;
            const done = s.completed;
            return (
              <button
                key={s.config.id}
                onClick={() => onSwitchStrain(i)}
                className={`h-11 px-3.5 rounded-xl border transition-colors text-[15px] font-medium ${ active ? 'bg-cyan-500/15 border-cyan-500/60 text-cyan-200' : done ? 'bg-base-900 border-base-800 text-gray-500' : 'bg-base-850 border-base-700 text-gray-300 hover:border-base-600' }`}
              >
                {done && !active && <span aria-hidden="true" className="mr-1.5 text-cyan-400">✓</span>}
                {s.config.strain}
                <span className="tabular-nums ml-2 text-[14px] opacity-70">
                  {s.readings.length}/{s.config.totalUnits + (s.config.partialCount || 0)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Live readout — the scale terminal's display, drawn large */}
      <div className="bg-base-900 border border-base-700 rounded-2xl p-3 sm:p-4 mb-4">
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto] gap-3 sm:gap-4">
          <div className="bg-base-950 rounded-xl px-4 sm:px-6 pt-3 pb-2 sm:pt-4 sm:pb-3 border border-base-800 flex flex-col">
            <div className="flex items-center gap-2">
              <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[13px] font-semibold ${
                !currentReading ? 'bg-base-800 text-gray-500' : isStable ? 'bg-green-500/15 text-green-300' : 'bg-amber-500/15 text-amber-300'
              }`}>
                <span className={`w-1.5 h-1.5 rounded-full ${!currentReading ? 'bg-gray-600' : isStable ? 'bg-green-400' : 'bg-amber-400 motion-safe:animate-pulse'}`} />
                {!currentReading ? 'No reading' : isStable ? 'Stable' : 'Settling'}
              </span>
              {autoMode && (
                <span className={`px-2 py-0.5 rounded-md text-[13px] font-semibold ${armed ? 'bg-cyan-500/15 text-cyan-300' : 'bg-base-800 text-gray-400'}`}>
                  Auto {armed ? 'armed' : 'waiting'}
                </span>
              )}
            </div>
            <div className="flex items-baseline gap-2 my-auto pt-1">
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
              <p className="text-[13px] text-gray-500">{isBagged ? 'Bags' : 'Units'}</p>
              <p className="font-display text-[28px] sm:text-[32px] leading-tight tabular-nums text-gray-50">
                {session.readings.length}<span className="text-gray-600 text-[20px]"> / {totalItems}</span>
              </p>
            </div>
            <div className="rounded-xl bg-base-850 px-3.5 py-2.5">
              <p className="text-[13px] text-gray-500">Total</p>
              <p className="font-display text-[28px] sm:text-[32px] leading-tight tabular-nums text-gray-50">
                {runningTotalGrams.toFixed(1)}<span className="text-gray-500 text-[18px] ml-1">g</span>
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
          <div className="h-2.5 rounded-full bg-base-800 overflow-hidden flex">
            <div
              className="h-full bg-cyan-500 transition-[width] duration-300"
              style={{ width: `${Math.min(progress * 100, 100)}%` }}
            />
          </div>
          <div className="flex justify-between text-[13px] text-gray-500 mt-1.5 tabular-nums">
            <span>{session.readings.length} of {totalItems} weighed</span>
            <span>{Math.max(totalItems - session.readings.length, 0)} to go</span>
          </div>
        </div>
      </div>

      {/* Tolerance Band */}
      {hasClaimed && session.readings.length > 0 && (
        <div className="bg-base-900 border border-base-700 rounded-lg p-3 mb-4">
          <div className="flex justify-between items-center mb-1.5">
            <span className="text-[13px] font-medium text-gray-500">Variance</span>
            <span className={`text-[13px] font-medium ${ tolerancePercent != null && Math.abs(tolerancePercent) <= 1 ? 'text-green-400' : tolerancePercent != null && Math.abs(tolerancePercent) <= 3 ? 'text-amber-400' : 'text-red-400' }`}>
              {tolerancePercent != null ? `${tolerancePercent > 0 ? '+' : ''}${tolerancePercent.toFixed(2)}%` : '—'}
            </span>
          </div>
          <div className="relative h-2 bg-base-800 rounded-full overflow-hidden">
            <div className="absolute inset-y-0 left-[40%] right-[40%] bg-green-500/25 rounded" />
            <div className="absolute inset-y-0 left-[30%] right-[60%] bg-amber-500/10 rounded" />
            <div className="absolute inset-y-0 left-[60%] right-[30%] bg-amber-500/10 rounded" />
            {tolerancePercent != null && (
              <div
                className={`absolute top-0 bottom-0 w-1 rounded-full transition-all duration-300 ${ Math.abs(tolerancePercent) <= 1 ? 'bg-green-400' : Math.abs(tolerancePercent) <= 3 ? 'bg-amber-400' : 'bg-red-400' }`}
                style={{ left: `${Math.max(2, Math.min(98, 50 + tolerancePercent * 5))}%` }}
              />
            )}
          </div>
          <div className="flex justify-between mt-1">
            <span className="tabular-nums text-[12px] text-gray-600">
              {isBagged ? `${runningTotalGrams.toFixed(1)} g actual` : `${runningTotalLbs.toFixed(2)} lbs actual`}
            </span>
            <span className="tabular-nums text-[12px] text-gray-600">
              {session.config.claimedGrams != null
                ? `${session.config.claimedGrams.toFixed(1)} g claimed`
                : `${session.config.claimedLbs!.toFixed(2)} lbs claimed`}
            </span>
          </div>
        </div>
      )}

      {/* Controls */}
      <div className="flex gap-2 mb-4">
        {!allDone && (
          <>
            <button
              onClick={handleManualRecord}
              disabled={!currentReading || autoMode}
              className="flex-1 py-3 bg-cyan-500 hover:bg-cyan-400 disabled:bg-base-800 disabled:text-gray-600 disabled:border-base-700 text-base-950 font-semibold rounded-xl transition-colors border border-cyan-400/40"
            >
              Record weight
              <span className="tabular-nums text-white/70 text-[13px] ml-2">Enter</span>
            </button>
            <button
              onClick={() => setAutoMode(prev => !prev)}
              className={`px-5 py-3 rounded-xl font-medium transition-colors border text-sm ${ autoMode ? 'bg-cyan-500/15 border-cyan-500/30 text-cyan-400' : 'bg-base-800 hover:bg-base-700 border-base-600 text-gray-400' }`}
            >
              Auto-record {autoMode ? 'on' : 'off'}
            </button>
          </>
        )}
        <button
          onClick={handleUndoLast}
          disabled={session.readings.length === 0}
          className="px-4 py-3 bg-base-800 hover:bg-base-700 disabled:bg-base-900 disabled:text-gray-700 disabled:border-base-800 text-gray-400 rounded-xl transition-colors border border-base-600 disabled:border-base-800 text-sm"
        >
          Undo <span className="text-gray-600 text-[13px] ml-1">Z</span>
        </button>
      </div>

      {allDone && (
        <div className="bg-green-500/10 border border-green-500/30 rounded-lg p-3 mb-4 text-center">
          <p className="text-green-400 font-medium text-[15px]">
            All {fullUnits} {itemsLabel}{partialCount > 0 && ` + ${partialCount} partials`} weighed
          </p>
        </div>
      )}


      <Suspense fallback={<div className="h-40 bg-base-900 border border-base-700 rounded-lg" />}>
        <WeightGrid readings={session.readings} onUpdateReadings={onUpdateReadings} />
      </Suspense>

      <div className="mt-4">
        <button
          onClick={onFinishStrain}
          className={`w-full h-14 font-semibold rounded-xl transition-colors border text-[17px] ${ allDone ? 'bg-cyan-500 hover:bg-cyan-400 text-base-950 border-cyan-400' : 'bg-base-850 hover:bg-base-800 text-gray-200 border-base-600' }`}
        >
          Finish strain {!allDone && `(${session.readings.length}/${totalItems} ${itemsLabel})`}
        </button>
      </div>
    </div>
  );
}

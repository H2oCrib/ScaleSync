import type { StrainSession, StrainSummary } from './types';
import { GRAMS_PER_LB, VERIFICATION_TOLERANCE_GRAMS } from './types';

export function computeSummaries(sessions: StrainSession[]): StrainSummary[] {
  return sessions.map(s => {
    const totalGrams = s.readings.reduce((sum, r) => sum + r.weightGrams, 0);
    const totalLbs = totalGrams / GRAMS_PER_LB;

    // Determine claimed in grams for comparison
    let claimedInGrams: number | null = null;
    if (s.config.claimedLbs != null) claimedInGrams = s.config.claimedLbs * GRAMS_PER_LB;
    else if (s.config.claimedGrams != null) claimedInGrams = s.config.claimedGrams;

    const differenceGrams = claimedInGrams != null ? totalGrams - claimedInGrams : null;

    const fullCount = s.readings.filter(r => !r.isPartial).length;
    const partialReadings = s.readings.filter(r => r.isPartial);

    return {
      strain: s.config.strain,
      type: s.config.type,
      units: fullCount + partialReadings.length,
      fullUnits: fullCount,
      partials: partialReadings.length,
      totalGrams: Math.round(totalGrams * 10) / 10,
      totalLbs: Math.round(totalLbs * 100) / 100,
      claimedLbs: s.config.claimedLbs,
      claimedGrams: s.config.claimedGrams,
      differenceGrams: differenceGrams != null ? Math.round(differenceGrams * 10) / 10 : null,
      status: differenceGrams != null
        ? (Math.abs(differenceGrams) <= VERIFICATION_TOLERANCE_GRAMS ? 'VERIFIED' : 'VARIANCE')
        : null,
    };
  });
}

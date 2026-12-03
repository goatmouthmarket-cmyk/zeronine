import type { CoreForecast } from './predictionEngine.ts';

/**
 * The one signal-quality classification.
 *
 * Every surface that shows a colour (market rings, cow cards, the research
 * board, global best picks) reads the tone produced here. Probability alone
 * never decides it: a 78% contract with no verified payout is `watch`, and a
 * 65% contract with a verified positive payout-adjusted edge is `strong`.
 *
 * - strong: fresh, enough samples, a live payout quote, and a positive edge
 *           whose lower confidence bound also clears zero.
 * - weak:   fresh, enough samples, a live payout quote, zero/negative edge.
 * - watch:  usable data, but the payout is missing or only an estimate, or the
 *           quoted edge is still inside the estimate's own uncertainty.
 * - analysing: fewer digits than a usable estimate needs.
 * - stale:  the market tick is older than the freshness window.
 */
export type CoreSignalTone = 'strong' | 'weak' | 'watch' | 'analysing' | 'stale';

export interface CoreSignalQuality {
  tone: CoreSignalTone;
  label: string;
  reason: string;
  /** True only for a quote-backed classification. */
  verified: boolean;
}

/** Must match the forecast engine's minimum usable sample count. */
export const CORE_MIN_SIGNAL_SAMPLES = 30;

export type CoreQualityInput = Pick<CoreForecast,
  'status' | 'samples' | 'payoutSource' | 'payoutRatio' | 'edge' | 'expectedROI' | 'edgeVerified'> & {
  fresh?: boolean;
  /** Edge after the uncertainty allowance; absent means the raw edge decides. */
  edgeLower?: number | null;
};

export function classifyCoreForecast(forecast: CoreQualityInput | null | undefined): CoreSignalQuality {
  const stale: CoreSignalQuality = {
    tone: 'stale', label: 'STALE', verified: false,
    reason: 'The latest tick is too old to signal from; this is history only.',
  };
  if (!forecast) return { tone: 'analysing', label: 'ANALYSING', verified: false, reason: 'No forecast for this contract yet.' };
  const samples = Number(forecast.samples) || 0;
  if (forecast.fresh === false || forecast.status === 'stale_market') return stale;
  if (samples < CORE_MIN_SIGNAL_SAMPLES || forecast.status === 'insufficient_data') {
    return {
      tone: 'analysing', label: 'ANALYSING', verified: false,
      reason: 'Only ' + samples + ' digits so far; ' + CORE_MIN_SIGNAL_SAMPLES + ' are needed before any signal is meaningful.',
    };
  }
  const priced = forecast.payoutSource !== 'none' && forecast.payoutRatio !== null &&
    Number.isFinite(forecast.payoutRatio) && Number.isFinite(forecast.edge);
  if (!priced) {
    return {
      tone: 'watch', label: 'WATCH', verified: false,
      reason: 'No payout quote for this contract, so no edge is claimed.',
    };
  }
  if (forecast.edgeVerified !== true || forecast.payoutSource !== 'live_quote') {
    return {
      tone: 'watch', label: 'WATCH', verified: false,
      reason: 'Edge is based on an estimated payout; a live quote is needed before it counts.',
    };
  }
  const edge = forecast.edge as number;
  if (edge > 0) {
    const lower = forecast.edgeLower === undefined || forecast.edgeLower === null ? edge : Number(forecast.edgeLower);
    if (!Number.isFinite(lower) || lower <= 0) {
      return {
        tone: 'watch', label: 'WATCH', verified: false,
        reason: 'The quoted edge is positive but still inside the estimate\'s uncertainty; more evidence is needed before it counts.',
      };
    }
    return {
      tone: 'strong', label: 'STRONG', verified: true,
      reason: 'Verified quote: the payout-adjusted edge is positive after its uncertainty allowance.',
    };
  }
  return {
    tone: 'weak', label: 'WEAK', verified: true,
    reason: 'Verified quote: the payout-adjusted edge is zero or negative at this probability.',
  };
}

/** Presentation order, also used when a board summarises its tones. */
export const CORE_SIGNAL_TONES: readonly CoreSignalTone[] = ['strong', 'weak', 'watch', 'analysing', 'stale'];

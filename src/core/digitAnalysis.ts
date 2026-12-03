/**
 * Multi-window digit analysis for the shared Core engine.
 *
 * Every window is computed independently from the same tick history, so a
 * short window can disagree with a long one without either being hidden. The
 * analysis only describes recorded ticks: it never invents a payout, an edge or
 * a probability for data that is not there.
 */
import type { CoreTick } from './predictionEngine.ts';

export const CORE_ANALYSIS_WINDOWS = [10, 20, 30, 50, 60] as const;
/** Digits compared against the older history when detecting a regime change. */
export const CORE_ANALYSIS_RECENT_SAMPLES = 20;
/** Shorter window used to see whether dispersion has just jumped. */
export const CORE_ANALYSIS_SHORT_WINDOW = 10;

const PRIOR_SAMPLES = 200;
/** ~95% two-sided normal band around a uniform digit share. */
const HOT_Z = 1.96;
/** A frequency change smaller than this is called stable, not a trend. */
const TREND_DELTA = .04;
const REGIME_STABLE = .05;
const REGIME_BREAK = .15;
const VOLATILITY_JUMP = .15;

export type CoreDigitTrend = 'rising' | 'falling' | 'stable';
export type CoreDigitTemperature = 'hot' | 'cold' | 'normal';
export type CoreRegimeState = 'stable' | 'shifting' | 'break';

export interface CoreDigitWindow {
  /** Requested window length. */
  window: number;
  /** Digits actually available in that window. */
  samples: number;
  /** Raw count for each digit 0-9. */
  counts: readonly number[];
  /** Recorded share of each digit (count / samples). */
  frequency: readonly number[];
  /** Posterior probability used by the contract forecast (prior-smoothed). */
  smoothed: readonly number[];
  entropy: number;
  volatility: number;
  even: number;
  odd: number;
  /** P(digit > barrier) for barriers 0..8. */
  over: readonly number[];
  /** P(digit < barrier) for barriers 1..9, indexed by barrier - 1. */
  under: readonly number[];
  /** P(digit = d) for every digit. */
  matches: readonly number[];
  /** P(digit != d) for every digit. */
  differs: readonly number[];
  /** Standard score of each digit against a uniform 10% share. */
  zScores: readonly number[];
  temperature: readonly CoreDigitTemperature[];
  /** Per-digit direction of the newer half of the window against its older half. */
  trend: readonly CoreDigitTrend[];
  evenTrend: CoreDigitTrend;
  hot: readonly number[];
  cold: readonly number[];
}

export interface CoreDigitAnalysis {
  engineVersion: 'core-v1';
  windowSizes: readonly number[];
  windows: readonly CoreDigitWindow[];
  samples: number;
  latestDigit: number | null;
  /** Full-history count for each digit 0-9. */
  distribution: readonly number[];
  /** Full-history share of each digit. */
  frequency: readonly number[];
  /** Full-history posterior probability of each digit. */
  smoothed: readonly number[];
  hot: readonly number[];
  cold: readonly number[];
  trend: readonly CoreDigitTrend[];
  parity: { even: number; odd: number; recentEven: number; trend: CoreDigitTrend };
  /** Full-history P(digit > barrier) for barriers 0..8. */
  over: readonly number[];
  /** Full-history P(digit < barrier) for barriers 1..9. */
  under: readonly number[];
  matches: readonly number[];
  differs: readonly number[];
  volatility: { overall: number; short: number; spread: number; unstable: boolean };
  regime: {
    state: CoreRegimeState;
    /** Total-variation distance between older history and the recent digits. */
    distance: number;
    /** Even share of the older history and of the recent digits. */
    historicalEven: number;
    recentEven: number;
  };
  at: number;
}

const zeros = (): number[] => Array.from({ length: 10 }, () => 0);
const clamp = (value: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, value));
const evenShareOf = (digits: readonly number[]): number =>
  digits.length ? digits.filter(digit => digit % 2 === 0).length / digits.length : .5;

export function digitCounts(digits: readonly number[]): number[] {
  const counts = zeros();
  for (const digit of digits) if (Number.isInteger(digit) && digit >= 0 && digit <= 9) counts[digit]++;
  return counts;
}

const frequencyOf = (counts: readonly number[], samples: number): number[] =>
  counts.map(count => samples > 0 ? count / samples : 0);

const smoothedOf = (counts: readonly number[], samples: number): number[] =>
  counts.map(count => (count + PRIOR_SAMPLES * .1) / (samples + PRIOR_SAMPLES));

function entropyOf(counts: readonly number[]): number {
  const samples = counts.reduce((sum, count) => sum + count, 0);
  if (!samples) return 0;
  return -counts.reduce((sum, count) => count ? sum + (count / samples) * Math.log(count / samples) : sum, 0) / Math.log(10);
}

/** Normalised dispersion of the digits themselves, 0 = one digit, 1 = uniform. */
function volatilityOf(digits: readonly number[]): number {
  if (digits.length < 2) return 0;
  const mean = digits.reduce((sum, digit) => sum + digit, 0) / digits.length;
  const variance = digits.reduce((sum, digit) => sum + (digit - mean) ** 2, 0) / digits.length;
  return clamp(Math.sqrt(variance) / 2.872, 0, 1);
}

const zScoresOf = (counts: readonly number[], samples: number): number[] =>
  samples > 0
    ? counts.map(count => (count - samples / 10) / Math.sqrt(samples * .09))
    : zeros();

const temperatureOf = (zScores: readonly number[], samples: number): CoreDigitTemperature[] =>
  zScores.map(z => samples < 10 ? 'normal' : z >= HOT_Z ? 'hot' : z <= -HOT_Z ? 'cold' : 'normal');

const directionOf = (older: number, newer: number): CoreDigitTrend => {
  const delta = newer - older;
  return delta >= TREND_DELTA ? 'rising' : delta <= -TREND_DELTA ? 'falling' : 'stable';
};

function trendOf(digits: readonly number[]): { digit: CoreDigitTrend[]; even: CoreDigitTrend } {
  const half = Math.floor(digits.length / 2);
  if (half < 5) return { digit: Array.from({ length: 10 }, () => 'stable' as CoreDigitTrend), even: 'stable' };
  const older = digits.slice(0, half);
  const newer = digits.slice(digits.length - half);
  const olderFrequency = frequencyOf(digitCounts(older), older.length);
  const newerFrequency = frequencyOf(digitCounts(newer), newer.length);
  const digit = olderFrequency.map((value, index) => directionOf(value, newerFrequency[index]));
  const evenOf = (list: readonly number[]): number =>
    list.length ? list.filter(digit => digit % 2 === 0).length / list.length : .5;
  return { digit, even: directionOf(evenOf(older), evenOf(newer)) };
}

function cumulative(counts: readonly number[]): { over: number[]; under: number[] } {
  const samples = counts.reduce((sum, count) => sum + count, 0);
  const share = samples > 0 ? counts.map(count => count / samples) : zeros();
  const over = Array.from({ length: 9 }, (_, barrier) =>
    share.reduce((sum, probability, digit) => digit > barrier ? sum + probability : sum, 0));
  // Barrier 1 needs P(digit < 1), barrier 9 needs P(digit < 9).
  const under = Array.from({ length: 9 }, (_, index) => {
    const barrier = index + 1;
    return share.reduce((sum, probability, digit) => digit < barrier ? sum + probability : sum, 0);
  });
  return { over, under };
}

function totalVariation(a: readonly number[], b: readonly number[]): number {
  let distance = 0;
  for (let index = 0; index < a.length; index++) distance += Math.abs(a[index] - b[index]);
  return distance / 2;
}

function windowAnalysis(window: number, digits: readonly number[]): CoreDigitWindow {
  const samples = digits.length;
  const counts = digitCounts(digits);
  const frequency = frequencyOf(counts, samples);
  const smoothed = smoothedOf(counts, samples);
  const zScores = zScoresOf(counts, samples);
  const temperature = temperatureOf(zScores, samples);
  const trend = trendOf(digits);
  const { over, under } = cumulative(smoothed);
  const evenShare = samples
    ? counts.reduce((sum, count, digit) => digit % 2 === 0 ? sum + count : sum, 0) / samples
    : 0;
  return {
    window, samples, counts, frequency, smoothed,
    entropy: entropyOf(counts),
    volatility: volatilityOf(digits),
    even: evenShare,
    odd: 1 - evenShare,
    over, under,
    matches: smoothed.map(probability => clamp(probability, 0, 1)),
    differs: smoothed.map(probability => clamp(1 - probability, 0, 1)),
    zScores, temperature,
    trend: trend.digit,
    evenTrend: trend.even,
    hot: temperature.flatMap((state, digit) => state === 'hot' ? [digit] : []),
    cold: temperature.flatMap((state, digit) => state === 'cold' ? [digit] : []),
  };
}

/**
 * Independent 10/20/30/50/60-tick readings of one market, plus the full-history
 * distribution, hot/cold digits, parity, every Over/Under barrier, every digit's
 * Matches/Differs probability, dispersion and a regime comparison.
 */
export function analyzeDigitWindows(ticks: readonly CoreTick[], now = Date.now()): CoreDigitAnalysis {
  const digits = ticks
    .map(tick => Number(tick?.digit))
    .filter(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9);
  const samples = digits.length;
  const counts = digitCounts(digits);
  const frequency = frequencyOf(counts, samples);
  const smoothed = smoothedOf(counts, samples);
  const zScores = zScoresOf(counts, samples);
  const temperature = temperatureOf(zScores, samples);
  const trend = trendOf(digits);
  const { over, under } = cumulative(smoothed);
  const recent = digits.slice(-Math.min(CORE_ANALYSIS_RECENT_SAMPLES, samples));
  const prior = digits.slice(0, samples - recent.length);
  const recentEven = recent.length
    ? recent.filter(digit => digit % 2 === 0).length / recent.length
    : .5;
  const historicalEven = prior.length
    ? prior.filter(digit => digit % 2 === 0).length / prior.length
    : .5;
  const hasHistory = prior.length >= CORE_ANALYSIS_RECENT_SAMPLES;
  // A regime comparison uses the recorded shares, not the prior-smoothed ones:
  // smoothing is for pricing uncertainty, while this asks how different the
  // newest digits actually are from the history that preceded them.
  const distance = hasHistory ? totalVariation(frequencyOf(digitCounts(prior), prior.length), frequencyOf(digitCounts(recent), recent.length)) : 0;
  const overall = volatilityOf(digits);
  const short = volatilityOf(digits.slice(-CORE_ANALYSIS_SHORT_WINDOW));
  const spread = Math.abs(short - overall);
  return {
    engineVersion: 'core-v1',
    windowSizes: CORE_ANALYSIS_WINDOWS,
    windows: CORE_ANALYSIS_WINDOWS.map(size => windowAnalysis(size, digits.slice(-size))),
    samples,
    latestDigit: samples ? digits[samples - 1] : null,
    distribution: counts,
    frequency,
    smoothed,
    hot: temperature.flatMap((state, digit) => state === 'hot' ? [digit] : []),
    cold: temperature.flatMap((state, digit) => state === 'cold' ? [digit] : []),
    trend: trend.digit,
    parity: { even: evenShareOf(digits), odd: 1 - evenShareOf(digits), recentEven, trend: trend.even },
    over,
    under,
    matches: smoothed,
    differs: smoothed.map(probability => clamp(1 - probability, 0, 1)),
    volatility: { overall, short, spread, unstable: samples >= CORE_ANALYSIS_SHORT_WINDOW && spread >= VOLATILITY_JUMP },
    regime: {
      state: !hasHistory || distance < REGIME_STABLE ? 'stable' : distance < REGIME_BREAK ? 'shifting' : 'break',
      distance,
      historicalEven,
      recentEven,
    },
    at: now,
  };
}

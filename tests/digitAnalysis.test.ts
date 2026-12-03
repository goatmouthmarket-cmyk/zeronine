import test from 'node:test';
import assert from 'node:assert/strict';
import { MarketRegistry } from '../src/core/marketState.ts';
import { buildCoreSignal } from '../src/core/coreSignal.ts';
import {
  analyzeDigitWindows, CORE_ANALYSIS_WINDOWS, CORE_ANALYSIS_RECENT_SAMPLES,
} from '../src/core/digitAnalysis.ts';

const tick = (digit: number, epoch: number) => ({ epoch, quote: 1000 + epoch, digit, sequence: epoch, segment: 'a' });
const ticks = (digits: readonly number[]) => digits.map((digit, index) => tick(digit, index + 1));
const cycle = (length: number): number[] => Array.from({ length }, (_, index) => index % 10);
const windowOf = (analysis: ReturnType<typeof analyzeDigitWindows>, size: number) => {
  const window = analysis.windows.find(item => item.window === size);
  assert.ok(window, 'window ' + size + ' is present');
  return window;
};

test('each window is read independently from the same history', () => {
  const full = analyzeDigitWindows(ticks(cycle(60)));
  assert.deepEqual(full.windowSizes, [...CORE_ANALYSIS_WINDOWS]);
  assert.deepEqual(full.windows.map(window => window.window), [10, 20, 30, 50, 60]);
  assert.deepEqual(full.windows.map(window => window.samples), [10, 20, 30, 50, 60]);
  for (const window of full.windows) {
    assert.equal(window.counts.length, 10);
    assert.equal(window.counts.reduce((sum, count) => sum + count, 0), window.samples);
  }
  // A short history fills every window with what exists, never with invented digits.
  const short = analyzeDigitWindows(ticks(cycle(25)));
  assert.deepEqual(short.windows.map(window => window.samples), [10, 20, 25, 25, 25]);
  // The 10-tick window ignores older digits entirely.
  const skewed = analyzeDigitWindows(ticks([...cycle(50), ...Array.from({ length: 10 }, () => 9)]));
  assert.equal(windowOf(skewed, 10).counts[9], 10, 'the short window sees only the newest digits');
  assert.equal(windowOf(skewed, 60).counts[9], 15, 'the long window keeps the older nines');
});

test('digit distribution and frequency cover every digit from 0 to 9', () => {
  const analysis = analyzeDigitWindows(ticks(cycle(60)));
  assert.equal(analysis.distribution.length, 10);
  assert.equal(analysis.distribution.reduce((sum, count) => sum + count, 0), 60);
  assert.equal(analysis.frequency.length, 10);
  assert.ok(Math.abs(analysis.frequency.reduce((sum, value) => sum + value, 0) - 1) < 1e-9);
  assert.equal(analysis.latestDigit, 9);
  assert.ok(analysis.windows.every(window => window.frequency.every(value => value >= 0 && value <= 1)));
});

test('hot and cold digits are measured against a uniform share', () => {
  const digits = [...cycle(40), ...Array.from({ length: 60 }, () => 7)];
  const analysis = analyzeDigitWindows(ticks(digits));
  assert.ok(analysis.hot.includes(7), 'the over-represented digit is hot');
  assert.ok(analysis.cold.length > 0, 'under-represented digits are cold');
  assert.equal(windowOf(analysis, 10).temperature[7], 'hot');
  assert.ok(windowOf(analysis, 10).zScores[7] > 2, 'the z score is large for ten sevens in ten ticks');
  // Too few digits is never called hot or cold.
  assert.ok(analyzeDigitWindows(ticks([7, 7, 7, 7, 7])).windows.every(window => window.temperature.every(state => state === 'normal')));
});

test('per-digit trend compares the newer half with the older half', () => {
  const rising = analyzeDigitWindows(ticks([...Array.from({ length: 10 }, () => 0), ...Array.from({ length: 10 }, () => 7)]));
  assert.equal(rising.trend[7], 'rising');
  assert.equal(rising.trend[0], 'falling');
  const steady = analyzeDigitWindows(ticks([...cycle(10), ...cycle(10)]));
  assert.ok(steady.trend.every(state => state === 'stable'), 'a repeating cycle has no trend');
  assert.equal(windowOf(rising, 20).trend[7], 'rising', 'the window carries its own trend');
  assert.ok(windowOf(rising, 10).trend.every(state => state === 'stable'), 'a single half has no trend to compare');
});

test('parity is tracked with its recent change', () => {
  const evenOnly = analyzeDigitWindows(ticks([0, 2, 4, 6, 8, 0, 2, 4, 6, 8, 0, 2, 4, 6, 8, 0, 2, 4, 6, 8]));
  assert.equal(evenOnly.parity.even, 1);
  assert.equal(evenOnly.parity.odd, 0);
  assert.equal(evenOnly.parity.recentEven, 1);
  assert.equal(evenOnly.parity.trend, 'stable');
  const flip = analyzeDigitWindows(ticks([0, 2, 4, 6, 8, 1, 3, 5, 7, 9, 0, 2, 4, 6, 8, 1, 3, 5, 7, 9]));
  assert.equal(flip.parity.even, .5);
  assert.equal(flip.parity.recentEven, .5);
  const cooling = analyzeDigitWindows(ticks([...Array.from({ length: 10 }, (_, index) => index * 2 % 10), ...Array.from({ length: 10 }, (_, index) => (index * 2 + 1) % 10)]));
  assert.equal(cooling.parity.trend, 'falling');
  assert.equal(windowOf(cooling, 20).evenTrend, 'falling');
});

test('every Over/Under barrier and every digit is priced from the same distribution', () => {
  const analysis = analyzeDigitWindows(ticks([...cycle(30), 9, 9, 9, 9, 9]));
  const window = windowOf(analysis, 30);
  for (let barrier = 0; barrier <= 8; barrier++) {
    const expected = window.smoothed.reduce((sum, probability, digit) => digit > barrier ? sum + probability : sum, 0);
    assert.ok(Math.abs(window.over[barrier] - expected) < 1e-9, 'Over ' + barrier + ' matches the distribution');
    if (barrier > 0) assert.ok(window.over[barrier] <= window.over[barrier - 1] + 1e-9, 'Over ' + barrier + ' cannot exceed a lower barrier');
  }
  for (let index = 0; index < 9; index++) {
    const barrier = index + 1;
    const expected = window.smoothed.reduce((sum, probability, digit) => digit < barrier ? sum + probability : sum, 0);
    assert.ok(Math.abs(window.under[index] - expected) < 1e-9, 'Under ' + barrier + ' matches the distribution');
    if (index > 0) assert.ok(window.under[index] >= window.under[index - 1] - 1e-9, 'Under ' + barrier + ' cannot be below a lower barrier');
  }
  for (let digit = 0; digit <= 9; digit++) {
    assert.ok(Math.abs(window.matches[digit] + window.differs[digit] - 1) < 1e-9, 'Matches and Differs are complements for ' + digit);
    assert.ok(Math.abs(window.matches[digit] - window.smoothed[digit]) < 1e-9, 'Matches ' + digit + ' is that digit probability');
  }
});

test('volatility and regime detect a distribution that stopped resembling its history', () => {
  const steady = analyzeDigitWindows(ticks(cycle(60)));
  assert.equal(steady.regime.state, 'stable');
  assert.ok(steady.regime.distance < .05);
  assert.equal(steady.volatility.unstable, false);
  const broke = analyzeDigitWindows(ticks([...cycle(60), ...Array.from({ length: CORE_ANALYSIS_RECENT_SAMPLES }, () => 9)]));
  assert.equal(broke.regime.state, 'break');
  assert.ok(broke.regime.distance > .15, 'the recent digits no longer resemble the history');
  assert.equal(broke.volatility.unstable, true, 'dispersion collapsed in the newest ten ticks');
  assert.ok(broke.windows.some(window => window.volatility > .8), 'the long windows still show wide dispersion');
});

test('an empty feed produces a complete zeroed analysis', () => {
  const empty = analyzeDigitWindows([]);
  assert.equal(empty.samples, 0);
  assert.equal(empty.latestDigit, null);
  assert.equal(empty.regime.state, 'stable');
  assert.equal(empty.volatility.unstable, false);
  const numbers = [empty.frequency, empty.over, empty.under, empty.matches, empty.differs, empty.windows.flatMap(window => window.frequency)];
  assert.ok(numbers.every(list => list.every(value => Number.isFinite(value))), 'no NaN reaches the wire');
  assert.ok(empty.windows.every(window => window.samples === 0 && window.counts.every(count => count === 0)));
});

test('the published signal carries the analysis for every market', () => {
  const registry = new MarketRegistry({ onTick: () => {} });
  registry.ensure('R_100');
  registry.setDisplay('R_100', 'Volatility 100');
  const now = Math.floor(Date.now() / 1000);
  for (let index = 0; index < 70; index++) registry.push('R_100', 1000 + index / 100, now - 69 + index, index % 10);
  const signal = buildCoreSignal(registry);
  assert.equal(signal.digitAnalysis.length, 1);
  const analysis = signal.digitAnalysis[0];
  assert.equal(analysis.symbol, 'R_100');
  assert.deepEqual(analysis.windowSizes, [10, 20, 30, 50, 60]);
  assert.equal(analysis.windows.length, 5);
  assert.equal(analysis.windows[4].samples, 60);
  assert.equal(analysis.windows[4].counts.reduce((sum, count) => sum + count, 0), 60);
  assert.equal(analysis.over.length, 9);
  assert.equal(analysis.under.length, 9);
  assert.equal(analysis.matches.length, 10);
  assert.equal(analysis.differs.length, 10);
  assert.ok(['stable', 'shifting', 'break'].includes(analysis.regime.state));
  assert.ok(analysis.windows.every(window => window.temperature.length === 10 && window.trend.length === 10));
});

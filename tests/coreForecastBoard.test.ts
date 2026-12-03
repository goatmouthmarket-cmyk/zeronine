import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rankCoreCandidates, rankCoreForecasts, rankCoreForecastBoard, coreForecastDefinitions,
  coreForecastWon, CoreForecastBoard, CORE_FORECAST_TOTAL,
  type CoreForecast, type CoreMarketInput,
} from '../src/core/predictionEngine.ts';
import { MarketRegistry } from '../src/core/marketState.ts';

const NOW = 1_800_000_000_000;
const ticks = (digits: number[], patch: { segment?: string; startSequence?: number } = {}) => digits.map((digit, i) => ({
  digit, quote: 100 + i / 1000, epoch: NOW / 1000 - digits.length + i + 1,
  sequence: (patch.startSequence ?? 0) + i + 1, segment: patch.segment ?? 'a',
}));
const market = (digits = Array.from({ length: 60 }, (_, i) => i % 10), patch: Partial<CoreMarketInput> = {}): CoreMarketInput => ({
  symbol: 'R_100', display: 'Volatility 100', fresh: true, precision: 3,
  recentTicks: ticks(digits), ...patch,
});
const pick = (forecasts: CoreForecast[], kind: string, barrier: number | null) =>
  forecasts.find(f => f.kind === kind && f.barrier === barrier)!;

test('the contract menu is exactly 40 forecasts and every one is produced from one snapshot', () => {
  const definitions = coreForecastDefinitions();
  assert.equal(definitions.length, CORE_FORECAST_TOTAL);
  assert.equal(definitions.filter(d => d.kind === 'over').length, 9);
  assert.equal(definitions.filter(d => d.kind === 'under').length, 9);
  assert.equal(definitions.filter(d => d.kind === 'even').length, 1);
  assert.equal(definitions.filter(d => d.kind === 'odd').length, 1);
  assert.equal(definitions.filter(d => d.kind === 'matches').length, 10);
  assert.equal(definitions.filter(d => d.kind === 'differs').length, 10);

  const forecasts = rankCoreForecasts([market()], [], NOW);
  assert.equal(forecasts.length, 40);
  assert.equal(new Set(forecasts.map(f => f.forecastId)).size, 40);
  assert.ok(forecasts.every(f => f.market === 'R_100' && f.policy === 'digit-forecast-v3'));
  // Every forecast is one snapshot: same cutoff tick on all 40.
  assert.equal(new Set(forecasts.map(f => f.cutoff.sequence)).size, 1);
});

test('Even/Odd and Matches/Differs are complementary and Over/Under match the shared decision', () => {
  const forecasts = rankCoreForecasts([market()], [], NOW);
  const even = pick(forecasts, 'even', null), odd = pick(forecasts, 'odd', null);
  assert.ok(Math.abs(even.probability + odd.probability - 1) < 1e-12);
  for (let digit = 0; digit <= 9; digit++) {
    const matches = pick(forecasts, 'matches', digit), differs = pick(forecasts, 'differs', digit);
    assert.ok(Math.abs(matches.probability + differs.probability - 1) < 1e-12, 'digit ' + digit + ' is complementary');
    assert.equal(differs.probability, 1 - matches.probability);
  }
  const decisions = rankCoreCandidates([market()], [], NOW);
  for (const decision of decisions) {
    const forecast = pick(forecasts, decision.direction, decision.barrier);
    assert.equal(forecast.probability, decision.probability);
  }
  // The digit distribution itself agrees with the Over/Under estimates.
  const overTwo = pick(forecasts, 'over', 2);
  const summed = pick(forecasts, 'matches', 3).probability + pick(forecasts, 'matches', 4).probability +
    pick(forecasts, 'matches', 5).probability + pick(forecasts, 'matches', 6).probability +
    pick(forecasts, 'matches', 7).probability + pick(forecasts, 'matches', 8).probability +
    pick(forecasts, 'matches', 9).probability;
  assert.ok(Math.abs(overTwo.probability - summed) < 1e-12);
});

test('forecasts exist without a trade: stale and thin markets are labelled, never actionable', () => {
  const stale = market(Array.from({ length: 60 }, (_, i) => i % 10));
  stale.recentTicks = stale.recentTicks.map(tick => ({ ...tick, epoch: tick.epoch - 60 }));
  const staleForecasts = rankCoreForecasts([stale], [], NOW);
  assert.equal(staleForecasts.length, 40, 'a stale market still produces its forecasts');
  assert.ok(staleForecasts.every(f => f.status === 'stale_market' && f.actionable === false));
  assert.equal(rankCoreForecastBoard(staleForecasts, NOW).status, 'stale_market');

  const thin = rankCoreForecasts([market([1, 2, 3, 4, 5])], [], NOW);
  assert.equal(thin.length, 40);
  assert.ok(thin.every(f => f.status === 'insufficient_data' && f.actionable === false));
  assert.equal(rankCoreForecastBoard(thin, NOW).status, 'insufficient_data');
  // Small samples never produce an extreme probability.
  const matchesSeven = pick(thin, 'matches', 7);
  assert.ok(matchesSeven.probability > 0 && matchesSeven.probability < .2);
});

test('a payout is only used when supplied; without one no edge or ROI is claimed', () => {
  const unpriced = rankCoreForecasts([market()], [], NOW);
  for (const family of ['even', 'odd', 'matches', 'differs'] as const) {
    const forecast = unpriced.find(f => f.kind === family)!;
    assert.equal(forecast.payoutSource, 'none');
    assert.equal(forecast.edge, null);
    assert.equal(forecast.expectedROI, null);
    assert.equal(forecast.edgeVerified, false);
    assert.equal(forecast.actionable, false);
  }
  // No family invents a payout: every contract waits for a real quote.
  const over = pick(unpriced, 'over', 1);
  assert.equal(over.payoutSource, 'none');
  assert.equal(over.payoutRatio, null);
  assert.equal(over.edgeVerified, false);

  const quoted = rankCoreForecasts([market(Array.from({ length: 60 }, (_, i) => i % 10), {
    contractPayouts: [{ kind: 'even', ratio: 2.2, quotedAt: NOW }],
  })], [], NOW);
  const even = pick(quoted, 'even', null);
  assert.equal(even.payoutSource, 'live_quote');
  assert.equal(even.edgeVerified, true);
  assert.ok(Math.abs(even.edge! - (even.probability - 1 / 2.2)) < 1e-12);
  assert.ok(Math.abs(even.expectedROI! - (even.probability * 2.2 - 1)) < 1e-12);
  assert.equal(pick(quoted, 'odd', null).payoutSource, 'none');
});

test('ranking compares payout-adjusted return and only inside the executable pool', () => {
  const forecasts = rankCoreForecasts([market(Array.from({ length: 60 }, (_, i) => i % 10), {
    contractPayouts: [{ kind: 'over', barrier: 2, ratio: 1.6, quotedAt: NOW }],
    payoutRatios: [{ direction: 'over', barrier: 2, ratio: 1.6, quotedAt: NOW }],
  })], [], NOW);
  const overTwo = pick(forecasts, 'over', 2);
  assert.equal(overTwo.probability, .7);
  assert.equal(overTwo.payoutSource, 'live_quote');
  assert.ok(Math.abs(overTwo.edge! - (0.7 - 1 / 1.6)) < 1e-12);
  assert.equal(overTwo.actionable, true);
  const board = rankCoreForecastBoard(forecasts, NOW);
  assert.equal(board.status, 'opportunity_available');
  assert.equal(board.actionable, 1);
  assert.equal(board.total, 40);
  assert.equal(board.bestOpportunity?.label, 'Over 2');
  assert.equal(board.bestOverUnder?.label, 'Over 2');
  // A high-probability contract with a poor payout must not outrank a better return.
  const ranked = rankCoreForecasts([market(Array.from({ length: 60 }, (_, i) => i % 10), {
    contractPayouts: [
      { kind: 'over', barrier: 0, ratio: 1.02, quotedAt: NOW },
      { kind: 'over', barrier: 2, ratio: 1.6, quotedAt: NOW },
    ],
  })], [], NOW);
  assert.ok((pick(ranked, 'over', 0).probability) > (pick(ranked, 'over', 2).probability));
  assert.ok(ranked.indexOf(pick(ranked, 'over', 2)) < ranked.indexOf(pick(ranked, 'over', 0)));
});

test('settled digits score finished forecasts and expose rolling accuracy and Brier score', () => {
  const board = new CoreForecastBoard();
  const forecasts = rankCoreForecasts([market()], [], NOW);
  board.capture(forecasts);
  assert.equal(board.pendingCount('R_100'), 40);
  assert.equal(board.settle('R_100', 9, NOW + 1000), 40);
  assert.equal(board.pendingCount(), 0);
  assert.equal(board.settle('R_100', 9, NOW + 2000), 0, 'nothing is scored twice');
  const summary = board.summary();
  assert.equal(summary.settled, 40);
  assert.equal(summary.wins, forecasts.filter(f => coreForecastWon(f.kind, f.barrier, 9)).length);
  assert.ok(summary.accuracy! >= 0 && summary.accuracy! <= 1);
  assert.ok(Number.isFinite(summary.brier) && Number.isFinite(summary.baselineBrier));
  assert.ok(summary.brier! >= 0);
  assert.equal(summary.byKind.matches.settled, 10);
  assert.equal(summary.byKind.matches.wins, 1, 'only Matches 9 wins on a 9');
  assert.equal(summary.byKind.differs.wins, 9);
});

test('historical seeds never enter live transitions or live samples', () => {
  const registry = new MarketRegistry({ onTick: () => {} });
  registry.ensure('R_100');
  const now = Math.floor(Date.now() / 1000);
  registry.seed('R_100', Array.from({ length: 80 }, (_, i) => ({ quote: 100 + i / 100, epoch: now - 120 + i, digit: i % 10 })));
  const seeded = registry.snapshot('R_100');
  assert.equal(seeded.historicalSamples, 80);
  assert.equal(seeded.liveSamples, 0);
  assert.equal(seeded.transitionSamples, 0, 'seeded history cannot create a live transition');
  assert.equal(registry.feedState('R_100').historicalSamples, 80);
  assert.equal(registry.feedState('R_100').liveSamples, 0);

  for (let i = 0; i < 30; i++) registry.push('R_100', 100 + i / 100, now + i, i % 10);
  const live = registry.snapshot('R_100');
  assert.equal(live.liveSamples, 30);
  assert.equal(live.historicalSamples, 80);
  assert.equal(live.transitionSamples, 29, 'transitions come only from consecutive live arrivals');
  assert.equal(registry.liveTicks('R_100').length, 30);
  assert.equal(registry.marketTransitions('R_100').samples, 29);
  assert.equal(registry.feedState('R_100').sufficientTransitions, true);
  assert.ok(live.volatility > 0 && live.volatility <= 1);
  assert.equal(registry.feedState('R_100').current, true);

  const segment = live.segment;
  registry.push('R_100', 101, now + 30 + 60, 4);
  const afterGap = registry.feedState('R_100');
  assert.notEqual(afterGap.segment, segment, 'a feed gap starts a new segment');
  assert.equal(afterGap.newSegment, true);
  assert.equal(afterGap.feedInterrupted, true);
});

test('every contract carries a green/red/flat verdict against its fair odds', () => {
  const forecasts = rankCoreForecasts([market(Array.from({ length: 200 }, (_, i) => i % 10 === 0 ? 7 : i % 10))], [], NOW);
  for (const forecast of forecasts) {
    assert.ok(['green', 'red', 'flat'].includes(forecast.verdict));
    assert.ok(Math.abs(forecast.probabilityEdge - (forecast.probability - forecast.baseProbability)) < 1e-12);
    assert.equal(forecast.verdict, forecast.probabilityEdge >= .005 ? 'green' : forecast.probabilityEdge <= -.005 ? 'red' : 'flat');
  }
  const board = rankCoreForecastBoard(forecasts, NOW);
  assert.equal(board.green + board.red + board.flat, forecasts.length);
  assert.ok(board.green > 0, 'a concentrated digit makes some contracts favoured');
  // The board explains itself with signal counts instead of a bare hold.
  assert.match(board.reason, /favoured|against|contract/i);
});

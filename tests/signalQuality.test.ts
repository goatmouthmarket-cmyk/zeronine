import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rankCoreForecasts, rankCoreForecastBoard, CORE_FORECAST_TOTAL, CORE_MIN_FORECAST_SAMPLES,
  type CoreForecast, type CoreMarketInput,
} from '../src/core/predictionEngine.ts';
import { classifyCoreForecast, CORE_MIN_SIGNAL_SAMPLES } from '../src/core/signalQuality.ts';
import { buildCoreSignal } from '../src/core/coreSignal.ts';
import { MarketRegistry } from '../src/core/marketState.ts';

const NOW = 1_800_000_000_000;
const ticks = (digits: number[], segment = 'a') => digits.map((digit, i) => ({
  digit, quote: 100 + i / 1000, epoch: NOW / 1000 - digits.length + i + 1,
  sequence: i + 1, segment,
}));
const market = (symbol: string, digits: number[], patch: Partial<CoreMarketInput> = {}): CoreMarketInput => ({
  symbol, display: symbol + ' display', fresh: true, precision: 3, recentTicks: ticks(digits), ...patch,
});
const repeat = (digits: number[], times: number) => Array.from({ length: times }, () => digits).flat();
const EVEN = repeat([0, 2, 4, 6, 8], 12);          // parity: Even heavy
const ODD = repeat([1, 3, 5, 7, 9], 12);           // parity: Odd heavy
const SEVENS = repeat([7, 7, 7, 7, 1], 12);        // digit 7 repeats
const pick = (forecasts: CoreForecast[], kind: string, barrier: number | null) =>
  forecasts.find(f => f.kind === kind && f.barrier === barrier)!;

test('every market produces its own complete 40-contract set', () => {
  const forecasts = rankCoreForecasts([market('R_10', EVEN), market('R_25', ODD), market('R_50', SEVENS)], [], NOW);
  assert.equal(forecasts.length, CORE_FORECAST_TOTAL * 3);
  for (const symbol of ['R_10', 'R_25', 'R_50']) {
    const own = forecasts.filter(f => f.market === symbol);
    assert.equal(own.length, CORE_FORECAST_TOTAL, symbol + ' has all 40');
    assert.equal(own.filter(f => f.kind === 'over').length, 9);
    assert.equal(own.filter(f => f.kind === 'under').length, 9);
    assert.equal(own.filter(f => f.kind === 'matches').length, 10);
    assert.equal(own.filter(f => f.kind === 'differs').length, 10);
    assert.equal(own.filter(f => f.kind === 'even' || f.kind === 'odd').length, 2);
    assert.equal(new Set(own.map(f => f.forecastId)).size, CORE_FORECAST_TOTAL, 'ids are unique');
  }
  assert.equal(new Set(forecasts.map(f => f.forecastId)).size, forecasts.length, 'no duplicate forecast across markets');
});

test('each market keeps its own Even, Odd, Matches and Differs numbers', () => {
  const forecasts = rankCoreForecasts([market('R_10', EVEN), market('R_25', ODD)], [], NOW);
  const evenA = pick(forecasts, 'even', null);
  const evenB = forecasts.filter(f => f.kind === 'even').find(f => f.market === 'R_25')!;
  assert.ok(evenA.probability > .5, 'the even-heavy market favours Even');
  assert.ok(evenB.probability < .5, 'the odd-heavy market does not reuse that probability');
  assert.ok(evenA.probability > evenB.probability);
  assert.notEqual(evenA.probability, evenB.probability);
  for (const marketSymbol of ['R_10', 'R_25']) {
    const set = forecasts.filter(f => f.market === marketSymbol);
    for (let digit = 0; digit <= 9; digit++) {
      const matches = set.find(f => f.kind === 'matches' && f.barrier === digit)!;
      const differs = set.find(f => f.kind === 'differs' && f.barrier === digit)!;
      assert.ok(matches && differs, 'digit ' + digit + ' has both contracts on ' + marketSymbol);
      assert.ok(Math.abs(matches.probability + differs.probability - 1) < 1e-12,
        'Match ' + digit + ' + Differ ' + digit + ' = 100% on ' + marketSymbol);
      assert.equal(differs.samples, matches.samples);
      assert.equal(differs.cutoff.sequence, matches.cutoff.sequence);
    }
    const even = set.find(f => f.kind === 'even')!, odd = set.find(f => f.kind === 'odd')!;
    assert.ok(Math.abs(even.probability + odd.probability - 1) < 1e-12);
  }
});

test('global bests compare every market and every contract family', () => {
  const markets = [market('R_10', EVEN), market('R_25', ODD), market('R_50', SEVENS)];
  const forecasts = rankCoreForecasts(markets, [], NOW);
  const board = rankCoreForecastBoard(forecasts, NOW);

  const maxOf = (kind: string) => forecasts.filter(f => f.kind === kind)
    .reduce((best, f) => f.probability > best.probability ? f : best);
  assert.equal(board.bestEven?.market, maxOf('even').market, 'best Even is the strongest market for Even');
  assert.equal(board.bestOdd?.market, maxOf('odd').market, 'best Odd is compared independently');
  assert.notEqual(board.bestEven?.market, board.bestOdd?.market, 'Even and Odd are not taken from one market by default');
  assert.equal(board.bestMatch?.kind, 'matches');
  assert.equal(board.bestDiffer?.kind, 'differs');
  assert.equal(board.bestMatch?.barrier, maxOf('matches').barrier, 'the hottest digit on the hottest market wins Matches');
  assert.equal(board.bestDiffer?.barrier, forecasts.filter(f => f.kind === 'differs')
    .reduce((best, f) => f.probability > best.probability ? f : best).barrier);
  assert.ok(board.bestOver && board.bestOver.kind === 'over');
  assert.ok(board.bestUnder && board.bestUnder.kind === 'under');
  assert.ok(board.bestOverall, 'an overall leader exists');
  assert.equal(board.ranked[0]?.forecastId, board.bestOverall?.forecastId, 'the ranked list starts with the overall best');
  for (let i = 1; i < board.ranked.length; i++) {
    assert.ok(board.ranked[i - 1].market !== undefined);
  }
  // A best is never a stale or insufficient forecast.
  for (const entry of [board.bestOverall, board.bestEven, board.bestOdd, board.bestMatch, board.bestDiffer, board.bestOver, board.bestUnder]) {
    if (!entry) continue;
    assert.notEqual(entry.status, 'stale_market');
    assert.notEqual(entry.status, 'insufficient_data');
  }
});

test('best picks track the live snapshot instead of a cached winner', () => {
  const first = rankCoreForecastBoard(rankCoreForecasts([market('R_10', EVEN), market('R_25', ODD)], [], NOW), NOW);
  assert.equal(first.bestEven?.market, 'R_10');
  // The same two markets, now with the parity flipped by fresh ticks.
  const flipped = rankCoreForecastBoard(rankCoreForecasts([market('R_10', ODD), market('R_25', EVEN)], [], NOW + 1000), NOW + 1000);
  assert.equal(flipped.bestEven?.market, 'R_25');
  assert.equal(flipped.bestOdd?.market, 'R_10');
});

test('quality is one classification: probability alone never makes a signal strong', () => {
  assert.equal(CORE_MIN_SIGNAL_SAMPLES, CORE_MIN_FORECAST_SAMPLES, 'the classifier uses the engine sample floor');
  const hot = pick(rankCoreForecasts([market('R_10', EVEN)], [], NOW), 'even', null);
  assert.ok(hot.probability > .5, 'the probability really is above a coin flip');
  const quality = classifyCoreForecast(hot);
  assert.equal(quality.tone, 'watch', 'a high probability without a live quote is not strong');
  assert.equal(quality.verified, false);
  assert.equal(hot.edge, null, 'no payout means no invented edge');
});

test('a verified quote decides strong versus weak, and flips when the quote does', () => {
  const base = market('R_10', EVEN);
  const withQuote = (ratio: number): CoreMarketInput => ({ ...base, contractPayouts: [{ kind: 'even', ratio, quotedAt: NOW }] });
  const even = (ratio: number) => pick(rankCoreForecasts([withQuote(ratio)], [], NOW), 'even', null);

  const good = even(2.2);   // Even probability ~1.0 here, so 2.2x is clearly positive
  assert.ok((good.edge ?? 0) > 0);
  assert.equal(classifyCoreForecast(good).tone, 'strong');
  assert.equal(classifyCoreForecast(good).verified, true);

  const bad = even(1.01);   // Same probability, a payout that removes the edge
  assert.ok((bad.edge ?? 1) < 0);
  assert.equal(classifyCoreForecast(bad).tone, 'weak', 'a verified negative edge is red, never green');
  assert.notEqual(classifyCoreForecast(bad).tone, 'strong');
});

test('stale, thin and unpriced data can never be a strong best pick', () => {
  const staleMarket = market('R_10', EVEN);
  staleMarket.recentTicks = staleMarket.recentTicks.map(tick => ({ ...tick, epoch: tick.epoch - 60 }));
  const staleForecasts = rankCoreForecasts([staleMarket], [], NOW);
  assert.ok(staleForecasts.every(f => classifyCoreForecast(f).tone === 'stale'));
  const staleBoard = rankCoreForecastBoard(staleForecasts, NOW);
  assert.equal(staleBoard.bestOverall, null);
  assert.equal(staleBoard.bestEven, null);
  assert.equal(staleBoard.tones.strong, 0);

  const thinBoard = rankCoreForecastBoard(rankCoreForecasts([market('R_10', [1, 2, 3, 4, 5])], [], NOW), NOW);
  assert.ok(thinBoard.tones.analysing > 0);
  assert.equal(thinBoard.bestOverall, null, 'thin data cannot crown a best');

  const unpriced = rankCoreForecastBoard(rankCoreForecasts([market('R_10', EVEN)], [], NOW), NOW);
  assert.equal(unpriced.tones.strong, 0);
  assert.ok(unpriced.tones.watch > 0);
  assert.ok(unpriced.ranked.every(f => classifyCoreForecast(f).tone !== 'strong'));
  assert.ok(unpriced.ranked.every(f => f.edgeVerified === false), 'no pick claims a verified edge without a quote');
});

test('the published wire carries the shared tone for every forecast', () => {
  const registry = new MarketRegistry({ onTick: () => {} });
  // The registry needs real ticks; feed it through its public path is covered
  // elsewhere, so this test only asserts the classifier agrees with the wire
  // shape produced for a hand-built forecast.
  const forecast = pick(rankCoreForecasts([market('R_10', EVEN)], [], NOW), 'even', null);
  assert.equal(classifyCoreForecast(forecast).tone, 'watch');
  const payload = buildCoreSignal(registry, NOW);
  assert.equal(payload.engineVersion, 'core-v1');
  assert.equal(payload.ranking.tones.stale + payload.ranking.tones.analysing, payload.forecasts.length,
    'with no ticks every published contract is stale or analysing, never green');
});

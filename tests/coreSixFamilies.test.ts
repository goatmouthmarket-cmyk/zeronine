import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CONTRACT_TYPE, CONTRACT_NEEDS_BARRIER, proposal, estimateWinRate, winDigits, expectedProfit, breakevenWinRate,
  type DigitContractKind,
} from '../src/core/digitMath.ts';
import {
  rankCoreForecasts, coreSelectOpportunity, coreQualifiedOpportunities, CORE_FORECAST_POLICY,
  type CoreMarketInput, type CoreForecastKind,
} from '../src/core/predictionEngine.ts';
import { classifyCoreForecast } from '../src/core/signalQuality.ts';

const NOW = 1_800_000_000_000;
const FAMILIES: readonly DigitContractKind[] = ['over', 'under', 'even', 'odd', 'matches', 'differs'];

type Quote = { kind: CoreForecastKind; barrier?: number; ratio: number; quotedAt?: number };
function market(digits: number[], payouts: Quote[] = [], symbol = 'R_100'): CoreMarketInput {
  const ticks = digits.map((digit, index) => ({
    epoch: Math.floor(NOW / 1000) - digits.length + 1 + index,
    quote: 100 + index / 1000, digit, sequence: index + 1, segment: 'a',
  }));
  return {
    symbol, display: 'Volatility 100', fresh: true, precision: 3, recentTicks: ticks,
    contractPayouts: payouts.map(p => ({ ...p, quotedAt: p.quotedAt ?? NOW })),
  } as unknown as CoreMarketInput;
}
const uniform = (count: number): number[] => Array.from({ length: count }, (_, i) => i % 10);
const forecastOf = (digits: number[], payouts: Quote[], kind: CoreForecastKind, barrier: number | null = null) => {
  const found = rankCoreForecasts([market(digits, payouts)], [], NOW)
    .find(f => f.kind === kind && (f.barrier ?? null) === barrier);
  assert.ok(found, `forecast ${kind}:${barrier}`);
  return found!;
};

test('every family submits the Deriv contract it forecasts, with the right barrier rule', () => {
  assert.deepEqual(CONTRACT_TYPE, {
    over: 'DIGITOVER', under: 'DIGITUNDER', even: 'DIGITEVEN', odd: 'DIGITODD', matches: 'DIGITMATCH', differs: 'DIGITDIFF',
  });
  for (const direction of FAMILIES) {
    const message = proposal({ direction, barrier: 4, amount: 1, currency: 'USD', duration: 1, durationUnit: 't', symbol: 'R_100', reqId: 7 });
    assert.equal(message.contract_type, CONTRACT_TYPE[direction]);
    assert.equal(message.underlying_symbol, 'R_100');
    if (CONTRACT_NEEDS_BARRIER[direction]) assert.equal(message.barrier, '4', `${direction} keeps its barrier`);
    else assert.equal('barrier' in message, false, `${direction} takes no barrier`);
  }
  assert.equal(CONTRACT_NEEDS_BARRIER.even, false);
  assert.equal(CONTRACT_NEEDS_BARRIER.odd, false);
  for (const direction of ['matches', 'differs'] as const) {
    for (let digit = 0; digit <= 9; digit += 1) {
      assert.equal(proposal({ direction, barrier: digit, amount: 1, currency: 'USD', duration: 1, durationUnit: 't', symbol: 'R_100', reqId: 1 }).barrier, String(digit));
    }
  }
});

test('parity, range and matched-digit probabilities follow their own rules', () => {
  const flat = Array(10).fill(.1) as number[];
  assert.ok(Math.abs(estimateWinRate(flat, 'even', 0) - .5) < 1e-12);
  assert.ok(Math.abs(estimateWinRate(flat, 'odd', 0) - .5) < 1e-12);
  assert.ok(Math.abs(estimateWinRate(flat, 'even', 0) + estimateWinRate(flat, 'odd', 0) - 1) < 1e-12);
  for (let barrier = 0; barrier <= 8; barrier += 1) {
    assert.equal(winDigits('over', barrier).length, 9 - barrier);
    assert.equal(winDigits('over', barrier).length + winDigits('under', barrier + 1).length, 10);
  }
  const skewed = [0.4, 0.2, 0.1, 0.1, 0.05, 0.05, 0.05, 0.03, 0.01, 0.01];
  assert.ok(Math.abs(estimateWinRate(skewed, 'over', 2) - .3) < 1e-12);
  assert.ok(Math.abs(estimateWinRate(skewed, 'matches', 0) - .4) < 1e-12);
  assert.ok(Math.abs(estimateWinRate(skewed, 'differs', 0) - .6) < 1e-12);
  assert.ok(Math.abs(estimateWinRate(skewed, 'matches', 0) + estimateWinRate(skewed, 'differs', 0) - 1) < 1e-12);
  assert.ok(Math.abs(estimateWinRate(skewed, 'under', 2) - .6) < 1e-12);
});

test('expected value and break-even use the quoted payout, not the fair odds', () => {
  assert.ok(Math.abs(expectedProfit(.5, 1, 2.2) - .1) < 1e-12);
  assert.ok(Math.abs(expectedProfit(.5, 1, 2) - 0) < 1e-12);
  assert.ok(Math.abs(expectedProfit(.5, 1, 1.8) + .1) < 1e-12);
  assert.ok(Math.abs(breakevenWinRate(1, 2.2) - (1 / 2.2)) < 1e-12);
});

test('all six families produce their own probability, baseline and barrier', () => {
  const forecasts = rankCoreForecasts([market(uniform(400))], [], NOW);
  assert.equal(forecasts.length, 40);
  assert.ok(forecasts.every(f => f.policy === CORE_FORECAST_POLICY && Number.isFinite(f.probability) && Number.isFinite(f.baseProbability)));
  const even = forecastOf(uniform(400), [], 'even');
  const odd = forecastOf(uniform(400), [], 'odd');
  assert.ok(Math.abs(even.probability + odd.probability - 1) < 1e-9, 'parity probabilities are complementary');
  for (let digit = 0; digit <= 9; digit += 1) {
    for (const kind of ['matches', 'differs'] as const) {
      const forecast = forecastOf(uniform(400), [], kind, digit);
      assert.equal(forecast.barrier, digit);
      assert.ok(Number.isFinite(forecast.standardError) && forecast.standardError > 0, 'each contract carries its own uncertainty');
    }
  }
  const overTwo = forecastOf(uniform(400), [], 'over', 2);
  const underThree = forecastOf(uniform(400), [], 'under', 3);
  assert.ok(Math.abs(overTwo.probability + underThree.probability - 1) < 1e-9, 'adjacent Over/Under are complements');
});

test('no quote means no edge, no ROI and no selectable opportunity for any family', () => {
  const forecasts = rankCoreForecasts([market(uniform(400))], [], NOW);
  assert.ok(forecasts.every(f => f.payoutSource === 'none' && f.payoutRatio === null && f.edge === null &&
    f.expectedROI === null && f.edgeLower === null && f.actionable === false));
  assert.equal(coreSelectOpportunity(forecasts), null);
  assert.deepEqual(coreQualifiedOpportunities(forecasts), []);
});

test('one shared selector justifies the contract on verified expected value', () => {
  const digits = uniform(2000);
  const forecasts = rankCoreForecasts([market(digits, [{ kind: 'even', ratio: 2.3 }, { kind: 'over', barrier: 0, ratio: 1.14 }])], [], NOW);
  const even = forecastOf(digits, [{ kind: 'even', ratio: 2.3 }], 'even');
  const overZero = forecastOf(digits, [{ kind: 'over', barrier: 0, ratio: 1.14 }], 'over', 0);
  assert.ok(even.edge! > 0 && even.edgeLower! > 0, 'the quoted Even contract clears its uncertainty');
  assert.ok(overZero.edge! > 0, 'Over 0 also has a positive raw edge');
  assert.ok(even.payoutRatio! > overZero.payoutRatio!, 'the winning contract is not the safest-looking one');
  const chosen = coreSelectOpportunity(forecasts);
  assert.equal(chosen?.kind, 'even', 'selection follows the lower confidence bound, not the payout or probability');
  assert.equal(chosen?.barrier, null);
  assert.deepEqual(coreQualifiedOpportunities(forecasts).map(f => f.kind), ['even', 'over']);
});

test('a positive edge inside its uncertainty is not an opportunity', () => {
  const thin = uniform(60);
  const forecast = forecastOf(thin, [{ kind: 'odd', ratio: 2.05 }], 'odd');
  assert.ok((forecast.edge ?? 0) > 0, 'the point estimate leans positive');
  assert.ok((forecast.edgeLower ?? 0) < 0, 'but the confidence bound does not clear zero');
  assert.equal(forecast.actionable, false);
  assert.equal(forecast.status, 'no_positive_edge');
  assert.equal(classifyCoreForecast(forecast).tone, 'watch');
  assert.equal(coreSelectOpportunity(rankCoreForecasts([market(thin, [{ kind: 'odd', ratio: 2.05 }])], [], NOW)), null);
});

test('a negative quoted edge is weak and never selected', () => {
  const digits = uniform(2000);
  const forecast = forecastOf(digits, [{ kind: 'differs', barrier: 3, ratio: 1.02 }], 'differs', 3);
  assert.ok(forecast.edge! < 0);
  assert.ok(forecast.edgeLower! < 0);
  assert.equal(forecast.actionable, false);
  assert.equal(classifyCoreForecast(forecast).tone, 'weak');
  assert.equal(coreSelectOpportunity(rankCoreForecasts([market(digits, [{ kind: 'differs', barrier: 3, ratio: 1.02 }])], [], NOW)), null);
});

test('stale quotes and stale feeds never qualify', () => {
  const digits = uniform(2000);
  const stale = rankCoreForecasts([market(digits, [{ kind: 'even', ratio: 2.3, quotedAt: NOW - 60_000 }])], [], NOW);
  const even = stale.find(f => f.kind === 'even')!;
  assert.equal(even.payoutSource, 'none');
  assert.equal(even.actionable, false);
  assert.equal(coreSelectOpportunity(stale), null);
  const staleFeed = market(digits, [{ kind: 'even', ratio: 2.3 }]);
  staleFeed.recentTicks = staleFeed.recentTicks.map(tick => ({ ...tick, epoch: tick.epoch - 120 }));
  const staleForecasts = rankCoreForecasts([staleFeed], [], NOW);
  assert.ok(staleForecasts.every(f => f.status === 'stale_market' && f.actionable === false));
  assert.equal(coreSelectOpportunity(staleForecasts), null);
});

test('stored contract vocabulary covers all six families', async () => {
  process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'digit-vocab-'));
  const { DIGIT_CONTRACT_TYPES, DIGIT_TYPES_SQL, digitContractType, digitContractDirection, isDigitContractType } =
    await import('../src/db/store.ts');
  assert.equal(DIGIT_CONTRACT_TYPES.length, 6);
  for (const direction of ['over', 'under', 'even', 'odd', 'matches', 'differs'] as const) {
    const type = digitContractType(direction);
    assert.ok(isDigitContractType(type));
    assert.equal(digitContractDirection(type), direction);
    assert.ok(DIGIT_TYPES_SQL.includes(`'${type}'`), `${type} is in the shared SQL list`);
  }
  assert.equal(isDigitContractType('MULTUP'), false);
  assert.equal(digitContractDirection('MULTUP'), 'over', 'non-digit rows fall back safely');
});

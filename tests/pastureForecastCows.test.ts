import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../web/public/trading-room-core.js', import.meta.url), 'utf8');

function between(name: string, next: string): string {
  const start = source.indexOf('function ' + name + '(');
  const end = source.indexOf('function ' + next + '(', start);
  assert.ok(start >= 0 && end > start, 'renderer function boundaries exist: ' + name);
  return source.slice(start, end);
}

const forecast = (kind: string, barrier: number | null, probability: number, patch: Record<string, unknown> = {}) => ({
  forecastId: 'forecast-' + kind + '-' + String(barrier),
  market: 'R_100', display: 'Volatility 100', kind, barrier, digit: barrier,
  label: kind + ' ' + String(barrier), probability, baseProbability: .1, confidence: .6,
  samples: 240, recentSamples: 30, edge: null, expectedROI: null, payoutRatio: null,
  payoutSource: 'none', edgeVerified: false, actionable: false,
  status: 'checking_quote', reason: 'No payout quote is available for this contract, so no edge is claimed.',
  cutoff: { sequence: 51, segment: 'a', epoch: 1, quote: 100, digit: 1 }, ...patch,
});

function harness(coreForecasts: Array<Record<string, unknown>>) {
  const cows = Array.from({ length: 5 }, () => ({ alive: true, contract: null }));
  const ctx = vm.createContext({
    liveMarkets: [], contracts: [], cows, target: null, marketTickSequences: new Map(),
    observeMarketFreshness: () => {}, updateMarketTickSequences: () => {},
    quoteFreshness: () => ({ fresh: true }), rank: () => {}, updatePastureHighlightTargets: () => {},
    performance: { now: () => 100 }, lastRoomState: { coreForecasts }, Math, Number, String, Array, JSON, Date,
  });
  vm.runInContext(between('applyMarkets', 'splitDigits'), ctx);
  return ctx;
}

test('the renderer turns the forecast board into real Even, Odd, Matches and Differs cows', () => {
  const ctx = harness([
    forecast('even', null, .53),
    forecast('odd', null, .47),
    forecast('matches', 7, .12),
    forecast('differs', 7, .88),
    forecast('over', 2, .74, { edge: .04, expectedROI: .06, payoutSource: 'estimate' }),
  ]);
  vm.runInContext("applyMarkets([{symbol:'R_100',display:'Volatility 100',fresh:true,recentDigits:[1,2,3]},{symbol:'R_10',display:'Volatility 10',fresh:true,recentDigits:[4,5,6]}],[],[],[],[])", ctx);
  const contracts = ctx.contracts as Array<Record<string, unknown>>;
  const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
  // Without an actionable candidate the best Over/Under forecast is shown too.
  assert.deepEqual(plain(contracts.map(c => c.kind)), ['OVER', 'EVEN', 'ODD', 'MATCHES', 'DIFFERS']);
  assert.deepEqual(plain(contracts.map(c => c.displayLabel)), ['Over 2', 'Even', 'Odd', 'Matches 7', 'Differs 7']);
  assert.equal(contracts[1].p, .53);
  assert.equal(contracts[3].barrier, 7);
  assert.equal(contracts[1].edge, null, 'an unpriced contract exposes no edge');
  assert.equal(contracts[1].fresh, true);
  assert.equal(contracts[1].engineVersion, 'core-v1');
  // Each cow in the herd is bound to a shown contract.
  const assigned = (ctx.cows as Array<{ contract: Record<string, unknown> | null }>).map(cow => cow.contract?.kind);
  assert.deepEqual(plain(assigned), ['OVER', 'EVEN', 'ODD', 'MATCHES', 'DIFFERS']);
});

test('a forecast cow submits its own contract family and digit, not an Over/Under label', () => {
  assert.match(source, /direction:String\(contract\.kind\|\|''\)\.toLowerCase\(\)/,
    'the renderer forwards the actual contract family to the trading route');
  assert.match(source, /const parity=strongest\(f=>f\.kind==='even'\|\|f\.kind==='odd'\)/, 'parity is shown as an either/or pair');
  assert.match(source, /for\(const kind of \['even','odd'\]\)/);
  assert.match(source, /forecastBoard:\(\)=>/,
    'the Brain bridge exposes the forecast board to the panel');
  assert.match(source, /edge>0/, 'Auto still requires a positive edge, so an unpriced forecast never trades automatically');
});

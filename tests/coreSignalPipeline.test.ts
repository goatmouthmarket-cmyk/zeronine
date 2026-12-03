import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { MarketRegistry } from '../src/core/marketState.ts';
import { buildCoreSignal } from '../src/core/coreSignal.ts';

const renderer = readFileSync(new URL('../web/public/trading-room-core.js', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const signalModule = readFileSync(new URL('../src/core/coreSignal.ts', import.meta.url), 'utf8');
const store = readFileSync(new URL('../web/src/store.ts', import.meta.url), 'utf8');
const app = readFileSync(new URL('../web/src/App.tsx', import.meta.url), 'utf8');

function between(name: string, next: string): string {
  const start = renderer.indexOf('function ' + name + '(');
  const end = renderer.indexOf('function ' + next + '(', start);
  assert.ok(start >= 0 && end > start, 'renderer function boundaries exist: ' + name);
  return renderer.slice(start, end);
}

/** A real feed: 80 sequenced live arrivals with one digit over-represented. */
function liveRegistry(): MarketRegistry {
  const registry = new MarketRegistry({ onTick: () => {} });
  registry.ensure('R_100');
  registry.setDisplay('R_100', 'Volatility 100');
  const now = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 80; i++) {
    const digit = i % 3 === 0 ? 7 : i % 10;
    registry.push('R_100', 1000 + i / 100, now - 79 + i, digit);
  }
  return registry;
}

test('a live tick produces the complete 40-contract publication', () => {
  const signal = buildCoreSignal(liveRegistry());
  assert.equal(signal.engineVersion, 'core-v1');
  assert.equal(signal.policy, 'digit-forecast-v3');
  assert.equal(signal.forecasts.length, 40);
  assert.equal(signal.coreForecasts.length, 40);
  assert.equal(signal.forecastBoard.total, 40);
  assert.equal(signal.ranking.green + signal.ranking.red + signal.ranking.flat, 40);
  assert.equal(signal.markets.length, 1);
  assert.equal(signal.markets[0].symbol, 'R_100');
  assert.equal(signal.feed.connected, true);
  assert.equal(signal.feed.markets, 1);
  assert.equal(signal.feed.fresh, 1);
  assert.ok(signal.feed.latestTickEpoch! > 0);
  assert.ok(signal.feed.tickAgeMs !== null && signal.feed.tickAgeMs < 10_000, 'the publication reports the real tick age');
  assert.ok(signal.forecasts.every(forecast => ['green', 'red', 'flat'].includes(forecast.verdict)));
  assert.ok(signal.forecasts.some(forecast => forecast.verdict === 'green'), 'a skewed feed favours some contracts');
  assert.ok(signal.forecasts.some(forecast => forecast.verdict === 'red'), 'and is against others');
  assert.equal(typeof signal.reason, 'string');
  assert.ok(signal.reason.length > 0, 'the publication carries a stated reason');
  assert.ok(Array.isArray(signal.candidates));
});

test('the wire payload stays lean enough for one websocket frame', () => {
  const registry = new MarketRegistry({ onTick: () => {} });
  const now = Math.floor(Date.now() / 1000);
  for (let market = 0; market < 12; market++) {
    const symbol = 'R_' + (market + 1) * 10;
    registry.ensure(symbol);
    registry.setDisplay(symbol, 'Volatility ' + (market + 1) * 10);
    for (let i = 0; i < 80; i++) registry.push(symbol, 1000 + market + i / 100, now - 79 + i, (i + market) % 10);
  }
  const signal = buildCoreSignal(registry);
  assert.equal(signal.forecasts.length, 480, '12 markets x 40 contracts');
  assert.equal((signal.forecasts[0] as unknown as { decision?: unknown }).decision, undefined, 'the nested decision does not travel');
  const size = JSON.stringify(signal).length;
  assert.ok(size < 600_000, 'payload is ' + size + ' bytes');
});

test('market indicators render from the publication without an actionable candidate', () => {
  const signal = buildCoreSignal(liveRegistry());
  const cows = Array.from({ length: 5 }, () => ({ alive: true, contract: null }));
  const ctx = vm.createContext({
    liveMarkets: [], contracts: [], cows, target: null, marketTickSequences: new Map(),
    observeMarketFreshness: () => {}, updateMarketTickSequences: () => {},
    quoteFreshness: () => ({ fresh: true }), rank: () => {}, updatePastureHighlightTargets: () => {},
    performance: { now: () => 100 },
    lastRoomState: { feedConnected: signal.feed.connected, coreForecasts: signal.coreForecasts },
    Math, Number, String, Array, JSON, Date,
  });
  vm.runInContext(between('applyMarkets', 'splitDigits'), ctx);
  vm.runInContext("applyMarkets([{symbol:'R_100',display:'Volatility 100',fresh:true,recentDigits:[7,7,1,2,7]}],[],[],[],[])", ctx);

  const contracts = vm.runInContext('contracts', ctx) as Array<Record<string, unknown>>;
  const labels = contracts.map(contract => [contract.kind, contract.setup as { state: string; label: string }]);
  const kinds = JSON.parse(JSON.stringify(contracts.map(contract => contract.kind))) as string[];
  for (const kind of ['OVER', 'UNDER', 'EVEN', 'ODD', 'MATCHES', 'DIFFERS']) {
    if (kind === 'OVER' || kind === 'UNDER') continue; // one O/U fallback is expected below
    assert.ok(kinds.includes(kind), kind + ' has a cow even with no actionable candidate');
  }
  assert.ok(kinds.some(kind => kind === 'OVER' || kind === 'UNDER'), 'an Over/Under forecast is shown without an actionable candidate');
  for (const [kind, setup] of labels) {
    const state = (setup as { state: string }).state;
    const label = (setup as { label: string }).label;
    assert.ok(['check_quote', 'quoted_edge', 'wait'].includes(state), String(kind) + ' has a real setup state, not waiting_prices');
    assert.match(label, /STRONG|WEAK|WATCH|ANALYSING|STALE|BET NOW/, String(kind) + ' shows the shared signal tone');
    assert.doesNotMatch(label, /GREEN|RED|FLAT/, String(kind) + ' never labels a probability as green or red');
    assert.doesNotMatch(label, /Waiting for prices/, String(kind) + ' is not stuck on WAIT');
  }
  // No payout quote exists in this publication, so every contract is WATCH:
  // a favourite reading of the digits is not a verified green signal.
  const labelOf = (kind: string) => labels.find(([name]) => name === kind)![1] as { state: string; label: string };
  for (const kind of ['MATCHES', 'ODD', 'EVEN']) {
    assert.match(labelOf(kind).label, /WATCH/, kind + ' waits for a verified payout');
    assert.equal(labelOf(kind).state, 'check_quote', kind + ' is offered for a quote check, not a bet');
  }
  // Only the server's strong tone produces an executable label.
  const quoted = signal.forecasts.map(forecast => forecast.kind === 'odd' ? { ...forecast, quality: 'strong' } : forecast);
  const quotedCtx = vm.createContext({
    liveMarkets: [], contracts: [], cows: Array.from({ length: 5 }, () => ({ alive: true, contract: null })),
    target: null, marketTickSequences: new Map(), observeMarketFreshness: () => {}, updateMarketTickSequences: () => {},
    quoteFreshness: () => ({ fresh: true }), rank: () => {}, updatePastureHighlightTargets: () => {},
    performance: { now: () => 100 },
    lastRoomState: { feedConnected: signal.feed.connected, coreForecasts: quoted },
    Math, Number, String, Array, JSON, Date,
  });
  vm.runInContext(between('applyMarkets', 'splitDigits'), quotedCtx);
  vm.runInContext("applyMarkets([{symbol:'R_100',display:'Volatility 100',fresh:true,recentDigits:[7,7,1,2,7]}],[],[],[],[])", quotedCtx);
  const quotedLabels = (vm.runInContext('contracts', quotedCtx) as Array<Record<string, unknown>>)
    .map(contract => [contract.kind, contract.setup as { state: string; label: string }]);
  const strong = quotedLabels.find(([kind]) => kind === 'ODD')![1] as { state: string; label: string };
  assert.equal(strong.state, 'quoted_edge', 'a strong tone is the only executable state');
  assert.match(strong.label, /BET NOW · STRONG/);
  // The herd is bound to the published contracts, so the indicators are visible.
  const assigned = (ctx.cows as Array<{ contract: { kind?: string } | null }>).map(cow => cow.contract?.kind);
  assert.ok(assigned.filter(Boolean).length >= 4);
});

test('forecast publishing is independent of multiplayer and reaches the browser', () => {
  // The signal is built from the market feed only.
  assert.doesNotMatch(signalModule, /multiplayerStore|MultiplayerStore|multiplayerConnectionString|registerPlayerTrading/);
  // main publishes it unconditionally, not inside the multiplayer branch.
  assert.match(main, /hub\.emit\(\{ type: 'signal', ts: Date\.now\(\), phase: 'core', signal: buildCoreSignal\(registry\) \}\)/);
  assert.doesNotMatch(main, /if \(multiplayerStore\) \{\s*const publishCore/);
  assert.match(main, /publishCore\(\);\s*\n\s*coreSignalTimer = setInterval\(publishCore, 1000\);/);
  assert.match(main, /if \(!multiplayerStore\) automation\.watch\(\);/);
  // The browser copies the websocket board into room state.
  assert.match(store, /patch\.coreForecasts = published/);
  assert.match(store, /patch\.coreForecastBoard = signal\.forecastBoard \?\? null/);
  assert.match(app, /coreForecasts: s\.coreForecasts\.map\(leanCoreForecast\)/);
  assert.match(app, /forecastPublishedAt: s\.signal\?\.signal\.publishedAt \?\? null/);
  // Diagnostics are mounted where the operator can see them.
  assert.match(renderer, /forecastBoard:\(\)=>/);
  const panel = readFileSync(new URL('../web/public/pasture-brain-refine.js', import.meta.url), 'utf8');
  assert.match(panel, /brainPipelineDiag/);
  assert.match(panel, /WAIT: ' \+ reason/);
  // /health reports the deployed commit and the live board, so a Render deploy
  // can be verified from a single request instead of guessed.
  const routes = readFileSync(new URL('../src/api/routes.ts', import.meta.url), 'utf8');
  assert.match(routes, /RENDER_GIT_COMMIT/);
  assert.match(routes, /forecasts: core\.forecasts\.length/);
  assert.match(routes, /green: core\.ranking\.green/);
});

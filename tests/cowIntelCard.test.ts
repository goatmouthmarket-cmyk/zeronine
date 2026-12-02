import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync('web/public/trading-room-core.js', 'utf8');

function intelHarness() {
  const start = source.indexOf('// --- Cow intelligence cards');
  const end = source.indexOf('function drawCowIntelCard(');
  assert.ok(start > 0 && end > start, 'the intelligence helpers are present');
  const ctx = vm.createContext({
    pastureSetup: (tag: { setup?: { state?: string } }) => ({
      state: tag?.setup?.state ?? 'wait',
      label: 'Wait',
      reason: 'Waiting',
      lesson: 'none',
      probabilityKind: 'estimate',
    }),
    Number, String, Math, Array, Object, Map, performance,
  });
  vm.runInContext(source.slice(start, end), ctx);
  return ctx;
}

const forecast = (overrides: Record<string, unknown> = {}) => ({
  symbol: 'R_100', market: 'Volatility 100', kind: 'OVER', barrier: 4,
  p: .74, base: .7, edge: .06, roi: .08, digitSamples: 480, sampleQuality: .9,
  fresh: true, payoutSource: 'live_quote', edgeVerified: true, setup: { state: 'quoted_edge' },
  ...overrides,
});

test('card status follows opportunity quality, not raw probability', () => {
  const ctx = intelHarness();
  const status = (tag: unknown) => vm.runInContext('cowIntelStatus', ctx)(tag, { feedConnected: true }).key;

  assert.equal(status(forecast()), 'strong');
  // A high win chance with a negative expected value is still weak.
  assert.equal(status(forecast({ p: .92, edge: -.03, roi: -.04 })), 'weak');
  // A positive but unverified edge is watch, never strong.
  assert.equal(status(forecast({ payoutSource: 'estimate', edgeVerified: false })), 'watch');
  // No payout evidence at all is watch.
  assert.equal(status(forecast({ edge: null, roi: null, payoutSource: 'none', edgeVerified: false })), 'watch');
  // Too few samples is analysing, even with a probability.
  assert.equal(status(forecast({ digitSamples: 12 })), 'analysing');
  assert.equal(status(forecast({ digitSamples: 0, p: null })), 'analysing');
  // A stale market never presents its prediction as current.
  assert.equal(status(forecast({ fresh: false })), 'stale');
  assert.equal(vm.runInContext('cowIntelStatus', ctx)(forecast(), { feedConnected: false }).key, 'stale');
});

test('TOP PICK requires a qualified opportunity and ranks by expected value', () => {
  const ctx = intelHarness();
  const pick = (list: unknown[], feedConnected = true) => vm.runInContext('cowIntelPick', ctx)(list, { feedConnected });

  assert.equal(pick([]), null);
  assert.equal(pick([forecast({ p: .9, edge: null, payoutSource: 'none', edgeVerified: false })]), null, 'high probability alone never wins TOP PICK');
  assert.equal(pick([forecast({ edge: -.02 })]), null, 'negative value is never TOP PICK');

  const weaker = forecast({ kind: 'EVEN', barrier: 0, roi: .03, edge: .02, p: .55 });
  const stronger = forecast({ kind: 'ODD', barrier: 0, roi: .11, edge: .09, p: .62 });
  const chosen = pick([weaker, stronger, forecast({ kind: 'MATCHES', barrier: 7, roi: null, edge: .04, sampleQuality: .4 })]);
  assert.equal(chosen?.kind, 'ODD');

  const both = [forecast({ kind: 'EVEN', barrier: 0, roi: .09, sampleQuality: .5 }), forecast({ kind: 'ODD', barrier: 0, roi: .09, sampleQuality: .95 })];
  assert.equal(pick(both)?.kind, 'ODD', 'sample quality breaks a value tie');
});

test('contract labels come from the forecast family and selected digit', () => {
  const ctx = intelHarness();
  const label = (kind: string, barrier: number | null) => vm.runInContext('cowIntelContractLabel', ctx)({ kind, barrier });
  assert.equal(label('OVER', 4), 'OVER 4');
  assert.equal(label('UNDER', 6), 'UNDER 6');
  assert.equal(label('MATCHES', 7), 'MATCH 7');
  assert.equal(label('DIFFERS', 7), 'DIFFERS 7');
  assert.equal(label('EVEN', 0), 'EVEN');
  assert.equal(label('ODD', 0), 'ODD');
});

test('the card renders published forecast fields instead of hardcoded numbers', () => {
  const card = source.slice(source.indexOf('function drawCowIntelCard('), source.indexOf('function cowIntelRow('));
  assert.match(card, /Number\(tag\.p\)/);
  assert.match(card, /cowIntelSigned\(edge\)/);
  assert.match(card, /cowIntelSigned\(roi\)/);
  assert.match(card, /cowIntelContractLabel\(tag\)/);
  assert.ok(!/Math\.random/.test(card), 'the card never invents data');
  assert.match(card, /cowIntelIsTopPick\(tag\)/);
});

test('the published wire carries the expanded statistics', () => {
  const wire = readFileSync('src/core/coreSignal.ts', 'utf8');
  for (const field of ['sampleQuality', 'recentSamples', 'historicalFrequency', 'recentFrequency', 'volatility', 'confidence', 'edgeVerified']) {
    assert.match(wire, new RegExp(field), `wire exposes ${field}`);
  }
  const html = readFileSync('web/public/trading-room.html', 'utf8');
  assert.match(html, /id="cowIntelPanel"/);
  assert.match(html, /id="cowIntelBody"/);
});

test('every helper the animation loop calls is defined in the renderer', () => {
  const start = source.indexOf('function frame(now)');
  const end = source.indexOf('requestAnimationFrame(frame)', start);
  assert.ok(start > 0 && end > start, 'the animation loop is present');
  const body = source.slice(start, end);
  const called = new Set([...body.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)].map(match => match[1]));
  const keywords = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'new', 'else', 'Math', 'Number', 'String', 'Array', 'Object', 'JSON', 'Date', 'Set', 'Map', 'performance', 'requestAnimationFrame', 'parseInt', 'parseFloat', 'Boolean', '$']);
  const defined = (name: string) => new RegExp(`function\\s+${name}\\s*\\(`).test(source)
    || new RegExp(`(?:const|let|var)\\s+${name}\\s*=`).test(source)
    || new RegExp(`[,{]\\s*${name}\\s*[,:}=]`).test(source);
  const missing = [...called].filter(name => !keywords.has(name) && !defined(name));
  assert.deepEqual(missing, [], 'the loop cannot call an undefined renderer helper');
});

test('the level card live stats survive a room that has no feed yet', () => {
  const start = source.indexOf('let hudLiveAt');
  const end = source.indexOf('function pastureLessonAtClientPoint', start);
  assert.ok(start > 0 && end > start, 'the live stats helper is present');
  const nodes = new Map<string, {textContent: string}>();
  const ctx = vm.createContext({
    $: (id: string) => { if (!nodes.has(id)) nodes.set(id, {textContent: ''}); return nodes.get(id); },
    performance: {now: () => 5000},
    lastRoomState: {coreForecasts: [], candidates: [], feed: null, trades: []},
  });
  vm.runInContext(source.slice(start, end) + '\nrenderHudLiveStats(true)', ctx);
  assert.equal(nodes.get('hudFeed')?.textContent, '--', 'no feed reads as unknown, not a thrown frame');
  assert.equal(nodes.get('hudForecasts')?.textContent, '--');
  assert.equal(nodes.get('hudTrades')?.textContent, '--');
  (ctx as {lastRoomState: unknown}).lastRoomState = {
    coreForecasts: [{}, {}], candidates: [{}],
    feed: {tickAgeMs: 800}, trades: [{status: 'won'}, {status: 'lost'}],
  };
  vm.runInContext('renderHudLiveStats(true)', ctx);
  assert.equal(nodes.get('hudFeed')?.textContent, 'live · 0.8s');
  assert.equal(nodes.get('hudForecasts')?.textContent, '2');
  assert.equal(nodes.get('hudActionable')?.textContent, '1');
  assert.equal(nodes.get('hudTrades')?.textContent, '2 · 50% won');
});

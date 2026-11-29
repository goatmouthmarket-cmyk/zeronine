import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const core = readFileSync(new URL('../web/public/trading-room-core.js', import.meta.url), 'utf8');
const journal = readFileSync(new URL('../web/public/pasture-brain-refine.js', import.meta.url), 'utf8');

function between(startMarker: string, endMarker: string): string {
  const start = core.indexOf(startMarker);
  const end = core.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `${startMarker} .. ${endMarker}`);
  return core.slice(start, end);
}

test('a target only qualifies with fresh data, a real edge and ranked evidence', () => {
  const eligible = runInNewContext(
    `${between('function brainCandidateEligible(', 'function brainScan(')}; brainCandidateEligible`,
    { brainPreferences: { minConfidence: 55, requireSignal: false }, pastureSetup: () => ({ lesson: 'supports' }) },
  ) as (tag: unknown, opts?: unknown) => { ok: boolean; code?: string; reason?: string };
  const good = { symbol: 'R_100', market: 'Vol 100', kind: 'OVER', barrier: 2, fresh: true, edge: 0.04, p: 0.61, payout: 1.92, score: 2.4 };
  assert.equal(eligible(good, { feedConnected: true, quoteFresh: true }).ok, true);
  assert.equal(eligible({ ...good, fresh: false }, { feedConnected: true, quoteFresh: true }).code, 'stale');
  assert.equal(eligible({ ...good, fresh: true }, { feedConnected: true, quoteFresh: false }).code, 'stale');
  assert.equal(eligible(good, { feedConnected: false, quoteFresh: true }).code, 'feed');
  assert.equal(eligible({ ...good, edge: -0.01 }, {}).code, 'no_edge');
  assert.equal(eligible({ ...good, p: 0.42 }, {}).code, 'low_chance');
  assert.equal(eligible({ ...good, payout: 1 }, {}).code, 'no_payout');
  // No ranked evidence means no positive recommendation.
  assert.equal(eligible({ ...good, score: undefined }, {}).code, 'no_evidence');
  assert.equal(eligible(null, {}).code, 'no_herd');
});

function scanContext(tag: Record<string, unknown> | null) {
  return {
    lastRoomState: { feedConnected: true },
    cows: tag ? [{ alive: true, contract: tag }] : [],
    ghostCow: null,
    brainCowScore: () => 1,
    quoteFreshness: () => ({ fresh: true }),
    brainFactorList: () => [],
    brainPreferences: { minConfidence: 55, requireSignal: false },
    pastureSetup: () => ({ lesson: 'supports', state: 'ready' }),
    activeAccountId: '',
    marketTickSequences: new Map(),
    contracts: [],
    brainScanCacheResult: null,
    brainScanCacheKey: '',
    brainScanCacheAt: 0,
    performance: { now: () => 1000 },
    globalThis: undefined,
  } as Record<string, unknown>;
}

function makeScan(tag: Record<string, unknown> | null) {
  const eligibleSrc = between('function brainCandidateEligible(', 'function brainScan(');
  const scanSrc = between('function brainScan(', 'function brainSniperCandidate(');
  const context = scanContext(tag);
  const scan = runInNewContext(`${eligibleSrc}${scanSrc}; brainScan`, context) as () => {
    pick: { cow?: unknown; tag?: unknown } | null; watch?: boolean; code: string; reason: string; ranked: unknown[];
  };
  return { scan, context };
}

test('the scanner names the closest setup to watch instead of dropping the suggestion', () => {
  const tag = { symbol: 'R_100', market: 'Vol 100', kind: 'OVER', barrier: 2, fresh: true, edge: -0.02, p: 0.6, payout: 1.9, score: 1 };

  const watching = makeScan(tag).scan();
  assert.equal(watching.code, 'watch');
  assert.equal(watching.watch, true);
  assert.ok(watching.pick, 'a watch scan keeps the closest setup so the caller can name it');
  assert.match(watching.reason, /Watching only; no entry without a positive edge\./);
  assert.equal(watching.ranked.length, 1);

  const target = makeScan({ ...tag, edge: 0.05 }).scan();
  assert.equal(target.code, 'ok');
  assert.equal(target.watch, undefined);

  const herdless = makeScan(null).scan();
  assert.equal(herdless.pick, null);
  assert.equal(herdless.code, 'no_herd');
});

test('a watch pick is never executable', () => {
  const snipeSrc = between('function brainSnipeStillValid(', 'function brainClearSnipe(');
  const context: Record<string, unknown> = {
    brainSnipe: { status: 'watch', watch: true, cowId: 0, sig: 'sig', symbol: 'R_100', until: 1e12, accountId: 'a' },
    cows: [{ contract: { symbol: 'R_100', kind: 'OVER', barrier: 2 } }],
    activeAccountId: 'a',
    performance: { now: () => 1000 },
    quoteFreshness: () => ({ fresh: true }),
    brainSnipeFor: () => context.brainSnipe,
    brainSetupSig: (tag: { symbol?: string; kind?: string; barrier?: unknown }) => `${tag?.symbol}|${tag?.kind}|${tag?.barrier}`,
    brainScan: () => ({ pick: { cow: { contract: { symbol: 'R_100', kind: 'OVER', barrier: 2 } } } }),
  };
  const stillValid = runInNewContext(`${snipeSrc}; brainSnipeStillValid`, context) as (cow: unknown) => unknown;
  assert.equal(stillValid(context.cows instanceof Array ? (context.cows as unknown[])[0] : null), null);
  assert.equal(context.brainSnipe, null, 'the watch pick is cleared instead of being armed');

  context.brainSnipe = { status: 'target', cowId: 0, sig: 'R_100|OVER|2', symbol: 'R_100', until: 1e12, accountId: 'a' };
  context.brainScan = () => ({ watch: true, pick: { cow: { contract: { symbol: 'R_100', kind: 'OVER', barrier: 2 } } } });
  assert.equal(stillValid((context.cows as unknown[])[0]), null, 'a downgrade to watch invalidates a live target');
});

test('a suggestion expires at the countdown, stale feed and account change', () => {
  const alive = runInNewContext(
    `${between('function brainSnipeAlive(', 'function brainSnipeFor(')}; brainSnipeAlive`,
    {
      performance: { now: () => 1000 },
      activeAccountId: 'acct-a',
      quoteFreshness: () => ({ fresh: true }),
    },
  ) as (snipe: unknown) => boolean;
  const snipe = { until: 2000, accountId: 'acct-a', symbol: 'R_100' };
  assert.equal(alive(snipe), true);
  assert.equal(alive({ ...snipe, until: 900 }), false);
  assert.equal(alive({ ...snipe, accountId: 'acct-b' }), false);
  assert.equal(alive(null), false);
});

test('a stale feed invalidates a live suggestion', () => {
  const alive = runInNewContext(
    `${between('function brainSnipeAlive(', 'function brainSnipeFor(')}; brainSnipeAlive`,
    {
      performance: { now: () => 1000 },
      activeAccountId: 'acct-a',
      quoteFreshness: () => ({ fresh: false }),
    },
  ) as (snipe: unknown) => boolean;
  assert.equal(alive({ until: 2000, accountId: 'acct-a', symbol: 'R_100' }), false);
});

test('brain-assisted Auto keeps the three fresh-tick sequence instead of prefilling it', () => {
  // The branch used to force confirmations immediately, firing without the
  // normal tick sequence.
  assert.equal(/confirmations\s*:\s*3/.test(core), false);
  assert.ok(core.includes("brainWait?'Brain is waiting: '+brainWait"));
  assert.ok(core.includes('brainAutoSnipe&&!brainPick?(brainScanResult?.reason'));
  // With no executable setup, Auto names the closest one instead of a bare wait.
  assert.ok(core.includes('brainClosestWatchStatus()'));
});

test('settled trades are reviewed once, per account, and never announced as "+1 learned"', () => {
  const start = journal.indexOf('function noteLearning(');
  const end = journal.indexOf('function pulseLearned(', start);
  assert.ok(start >= 0 && end > start);
  const note = journal.slice(start, end);
  assert.ok(note.includes('seenTrades.has(id)'));
  assert.ok(note.includes('account: currentAccount()'));
  assert.ok(note.includes("kind: 'trade_review'"));
  assert.ok(journal.includes('trade reviewed'));
  assert.equal(journal.includes('+1 learned'), false);
  // Lesson changes use the shared notice lane rather than a floating popover.
  const lesson = journal.slice(journal.indexOf('function noteLessonChange('), journal.indexOf('function renderLearnedCards('));
  const notifications: string[] = [];
  const noteLesson = runInNewContext(`let lessonSig = ''; ${lesson}; noteLessonChange`, {
    window: { notify: (message: string) => notifications.push(message) },
    reportMarket: () => 'Vol 100',
  }) as (signature: string, lesson?: unknown) => boolean;
  noteLesson('lesson:1');
  noteLesson('lesson:1');
  assert.deepEqual(notifications, [], 'the first and unchanged reports should not notify');
  noteLesson('lesson:2', { finding: 'Around 6:00 PM your local time has stood out', outcomes: 30 });
  assert.equal(notifications.length, 1);
  assert.match(notifications[0], /^Practice insight: around 6:00 PM/);
  assert.match(notifications[0], /not a live signal/);
});

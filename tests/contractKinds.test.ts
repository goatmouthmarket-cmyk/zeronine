import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the room submits the contract the cow shows, not Over/Under', () => {
  const room = read('web/public/trading-room-core.js');
  assert.match(room, /function tradeKind\(kind\)\{/, 'one place decides the contract family');
  assert.match(room, /k==='over'\|\|k==='under'\|\|k==='even'\|\|k==='odd'\|\|k==='matches'\|\|k==='differs'/, 'all six families are accepted');
  assert.doesNotMatch(room, /direction:contract\.kind==='OVER'\?'over':'under'/, 'the confirm button no longer forces Over/Under');
  assert.match(room, /payload:\{direction:tradeKind\(contract\.kind\),barrier:tradeParity\(contract\.kind\)\?0:Number\(contract\.barrier\),stake,market:contract\.symbol\}/, 'the confirm button posts the shown family and a parity barrier of 0');
  assert.match(room, /direction:tradeKind\(contract\.kind\),barrier:tradeParity\(contract\.kind\)\?0:/, 'the shot path posts the shown family too');
});

test('a placed Odd/Differ bet is still matched when the trade comes back', () => {
  const room = read('web/public/trading-room-core.js');
  assert.match(room, /const sameSetup=t=>String\(t\.market\)===String\(rangerBet\.symbol\)&&tradeKind\(t\.direction\)===tradeKind\(rangerBet\.direction\)/, 'directions compare as families, so the bubble leaves SENDING');
  assert.match(room, /\(tradeParity\(rangerBet\.direction\)\|\|Number\(t\.barrier\)===Number\(rangerBet\.barrier\)\)/, 'parity trades ignore the unused barrier');
  assert.match(room, /tradeContractLabel\(b\.direction,b\.barrier\)/, 'the bubble names the family');
  assert.match(room, /tradeContractLabel\(open\.direction,open\.barrier\)/, 'the active-bet row names the family');
});

test('player trades keep their digit family in the dashboard store', () => {
  const store = read('web/src/store.ts');
  assert.match(store, /DIGITEVEN: 'DIGITEVEN'|even: 'DIGITEVEN'/, 'Even is mapped');
  assert.match(store, /odd: 'DIGITODD'/, 'Odd is mapped');
  assert.match(store, /matches: 'DIGITMATCH'/, 'Matches is mapped');
  assert.match(store, /differs: 'DIGITDIFF'/, 'Differs is mapped');
  assert.doesNotMatch(store, /function playerTradeRow\(raw: Record<string, unknown>\): TradeRow \{\s*const direction = raw\.direction === 'under'/, 'player trades no longer flatten to Over/Under');
});

test('the room state reports the stored digit direction', () => {
  const app = read('web/src/App.tsx');
  assert.match(app, /DIGITOVER: 'over', DIGITUNDER: 'under', DIGITEVEN: 'even', DIGITODD: 'odd', DIGITMATCH: 'matches', DIGITDIFF: 'differs'/, 'contract types map to direction names');
  assert.match(app, /direction: digitDirection\(trade\.contract_type\)/, 'room trades use the stored direction');
  assert.match(app, /function isDigitTrade\(trade: TradeRow\): boolean \{\s*return String\(trade\.contract_type\)\.startsWith\('DIGIT'\)/, 'every digit contract counts as a digit trade');
  assert.match(app, /if \(trade\.contract_type === 'DIGITEVEN'\) return 'Even';/, 'trade labels name Even');
  assert.match(app, /if \(trade\.contract_type === 'DIGITDIFF'\) return `Differ \$\{trade\.barrier\}`;/, 'trade labels name Differ');
});

test('the research scout lists every family it paper trades', () => {
  const scout = read('web/public/core-research-hud.js');
  assert.match(scout, /const contractLabel = \(direction, barrier\) =>/, 'one label helper');
  assert.match(scout, /kind === 'even' \|\| kind === 'odd'/, 'parity is labelled');
  assert.match(scout, /kind === 'matches' \|\| kind === 'differs'/, 'matched digits are labelled');
  assert.doesNotMatch(scout, /trade\.direction === 'under' \? 'Under ' : 'Over '/, 'no Over/Under-only label remains');
});

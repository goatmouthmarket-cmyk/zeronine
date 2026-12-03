import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('web/public/trading-room.html', 'utf8');
const core = fs.readFileSync('web/public/trading-room-core.js', 'utf8');
const scout = fs.readFileSync('web/public/core-research-hud.js', 'utf8');

test('the level icon and research scout share one right-hand action column', () => {
  const anchors = html.slice(html.indexOf('<style id="hud-action-anchors">'));
  assert.ok(anchors.length > 0, 'the anchor style block is present');
  const playerHud = anchors.slice(0, anchors.indexOf('</style>'));
  assert.match(playerHud, /#playerHud\{[^}]*right:max\(8px,env\(safe-area-inset-right\)\)!important/, 'HUD group anchors to the right edge');
  assert.match(playerHud, /#playerHud\{[^}]*left:auto!important/, 'no left anchor remains');
  assert.match(playerHud, /top:clamp\([^}]*--player-hud-top[^}]*!important/, 'the top stays inside a band');
  assert.match(playerHud, /#coreResearchHud\{[^}]*right:max\(8px,env\(safe-area-inset-right\)\)!important/, 'the scout is right aligned too');
  assert.match(playerHud, /#coreResearchHud\{[^}]*left:auto!important/);
  assert.doesNotMatch(playerHud, /left:(?!auto)/, 'no fixed left offset in the action column');
});

test('the action column never derives its position from the tall markets panel', () => {
  const body = core.slice(core.indexOf('function syncPlayerBelowMarkets'), core.indexOf('function placeHud'));
  assert.ok(body.length > 0);
  assert.doesNotMatch(body, /innerHeight-hudRect\.height/, 'the old bottom-of-screen clamp is gone');
  assert.match(body, /const ceil=innerWidth<=700\?104/, 'a viewport-aware ceiling replaces it');
  assert.match(body, /Math\.max\(58,Math\.min\(ceil,rect\.bottom\+8\)\)/, 'the position is clamped to the top band');
});

test('the scout stacks under the level icon instead of chasing it down the page', () => {
  assert.match(scout, /const bandCeiling = Math\.max\(floor \+ 58/, 'a band ceiling is computed');
  assert.match(scout, /host\.style\.left = 'auto'/, 'the scout is right anchored');
  assert.match(scout, /host\.style\.right = right \+ 'px'/, 'the scout aligns to the action column');
  assert.match(scout, /Math\.min\(anchorBottom, bandCeiling\)/, 'its top never runs past the band');
  assert.match(scout, /document\.getElementById\('playerHud'\) \|\| hud/, 'the anchor is the whole HUD group, not just the round icon');
});

test('the level chip and research count sit inline in the markets row', () => {
  assert.match(html, /<style id="hud-inline-row-css">/, 'the inline row has its own styles');
  assert.match(html, /<script id="hud-inline-row">/, 'the pasture moves the chips into the row on load');
  assert.match(html, /summary\.insertBefore\(level, title\)/, 'the LV chip is placed before the markets title');
  assert.match(html, /scout\.dataset\.inline = 'true'; summary\.insertBefore\(scout, title\)/, 'the research launcher sits beside it');
  assert.match(html, /#inspector \.target-menu>summary #coreResearchHud\{position:static!important/, 'the launcher stops floating');
  assert.match(html, /#hud\.hud-inline-level \.level-details\{position:absolute!important/, 'the level list opens as a popover');
  assert.doesNotMatch(html, /#playerHud\{[^}]*pointer-events:auto/, 'the emptied level shell stops catching taps');
});

test('the research launcher renders a count and leaves the markets row alone', () => {
  assert.match(scout, /<b class="crh-count" aria-hidden="true">0\/200<\/b>/, 'the launcher carries a count');
  assert.match(scout, /\$\('\.crh-count'\)\.textContent = settled \+ '\/' \+ target;/, 'the count follows the saved result target');
  assert.match(scout, /const inline = host\.dataset\.inline === 'true';/, 'placement knows when it is inline');
  assert.match(scout, /event\.preventDefault\(\); event\.stopPropagation\(\);/, 'opening research does not toggle the markets panel');
});

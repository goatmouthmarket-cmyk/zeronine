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

test('the level chip and research scout sit on the HUD inline with the market icon', () => {
  assert.match(html, /<style id="hud-inline-row-css">/, 'the HUD row has its own styles');
  assert.match(html, /<script id="hud-inline-row">/, 'the pasture anchors the row on load');
  assert.doesNotMatch(html, /summary\.insertBefore\(level, title\)/, 'the chips are not nested in the markets summary');
  assert.doesNotMatch(html, /#inspector \.target-menu>summary #coreResearchHud\{position:static!important/, 'the launcher no longer lives inside the panel');
  assert.match(html, /if \(scout\.parentElement !== hud\) hud\.appendChild\(scout\)/, 'the scout moves into the HUD group');
  assert.match(html, /const icon = menu && menu\.querySelector\('\.target-icon'\)/, 'the row follows the market icon');
  assert.match(html, /iconRect\.top \+ iconRect\.height \/ 2/, 'the row is vertically inline with that icon');
  assert.match(html, /innerWidth - iconRect\.left \+ gap/, 'it sits beside the icon, outside the panel');
  assert.match(html, /#playerHud>#coreResearchHud\{position:static!important/, 'the launcher is part of the HUD row');
  assert.match(html, /#playerHud>#hud \.level-details\{position:absolute!important/, 'the level list opens as a popover');
});

test('the research launcher renders a count and leaves the markets row alone', () => {
  assert.match(scout, /<b class="crh-count" aria-hidden="true">0\/320<\/b>/, 'the launcher carries a count');
  assert.match(scout, /\$\('\.crh-count'\)\.textContent = settled \+ '\/' \+ target;/, 'the count follows the saved result target');
  assert.match(scout, /const inline = host\.dataset\.inline === 'true';/, 'placement knows when it is inline');
  assert.match(scout, /event\.preventDefault\(\); event\.stopPropagation\(\);/, 'opening research does not toggle the markets panel');
});

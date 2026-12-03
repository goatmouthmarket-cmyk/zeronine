import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync('web/public/trading-room.html', 'utf8');
const core = fs.readFileSync('web/public/trading-room-core.js', 'utf8');
const scout = fs.readFileSync('web/public/core-research-hud.js', 'utf8');

test('the level icon and research scout keep a right-hand fallback before the script runs', () => {
  const anchors = html.slice(html.indexOf('<style id="hud-action-anchors">'));
  assert.ok(anchors.length > 0, 'the anchor style block is present');
  const playerHud = anchors.slice(0, anchors.indexOf('</style>'));
  assert.match(playerHud, /#playerHud\{left:auto!important;right:max\(8px,env\(safe-area-inset-right\)\)!important/, 'HUD group falls back to the right edge');
  assert.doesNotMatch(playerHud, /width:min\(240px/, 'the old fixed-width column is gone');
});

test('the HUD row is placed after the markets icon and clamped inside the pasture', () => {
  const body = core.length ? html.slice(html.indexOf('<script id="hud-inline-row">'), html.indexOf('<style id="hud-icon-launchers">')) : '';
  assert.ok(body.length > 0, 'the inline row script is present');
  assert.match(body, /const left = Math\.max\(margin, Math\.min\(iconRect\.right \+ gap, innerWidth - rowWidth - margin\)\)/, 'the row starts after the icon and never leaves the right edge');
  assert.match(body, /const top = Math\.max\(margin, Math\.min\(iconRect\.top \+ iconRect\.height \/ 2 - rowHeight \/ 2, innerHeight - rowHeight - margin\)\)/, 'its top follows the icon and stays on screen');
  assert.match(body, /pin\('right', 'auto'\)/, 'the old right anchor is released');
  assert.doesNotMatch(body, /innerWidth - iconRect\.left/, 'no coordinate derived from the icon left edge');
  assert.match(html, /#playerHud\{[^}]*transition:left \.18s ease,top \.18s ease/, 'the row moves with the panel instead of jumping');
  assert.doesNotMatch(html, /:has\(#inspector \.target-menu\[open\]\) #playerHud\{visibility:hidden/, 'the row stays visible while the submitted bet shows');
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
  assert.match(html, /iconRect\.right \+ gap/, 'it sits after the icon');
  assert.match(html, /#playerHud>#coreResearchHud\{position:static!important/, 'the launcher is part of the HUD row');
  assert.match(html, /#playerHud>#hud \.level-details\{position:absolute!important/, 'the level list opens as a popover');
});

test('the research launcher renders a count and leaves the markets row alone', () => {
  assert.match(scout, /<b class="crh-count" aria-hidden="true">0\/320<\/b>/, 'the launcher carries a count');
  assert.match(scout, /\$\('\.crh-count'\)\.textContent = settled \+ '\/' \+ target;/, 'the count follows the saved result target');
  assert.match(scout, /const inline = host\.dataset\.inline === 'true';/, 'placement knows when it is inline');
  assert.match(scout, /event\.preventDefault\(\); event\.stopPropagation\(\);/, 'opening research does not toggle the markets panel');
});

test('the cow detail card can always be dismissed', () => {
  assert.match(core, /window\.addEventListener\('pointerdown',event=>\{const panel=\$\('cowIntelPanel'\);if\(panel&&cowIntelOpenTag&&!panel\.contains\(event\.target\)\)closeCowIntel\(\)\},true\)/, 'a tap outside closes it');
  assert.match(core, /canvas\.addEventListener\('pointercancel',\(\)=>\{cowIntelGesture=null\}\)/, 'a cancelled tap cannot reopen it later');
  assert.match(core, /if\(Date\.now\(\)-\(gesture\.at\|\|0\)>700\)return;/, 'only a short tap opens it');
  assert.match(core, /if\(!current\)\{cowIntelOpenTag=null;panel\.hidden=true;return\}/, 'a vanished contract clears the open card');
  assert.match(html, /#cowIntelPanel\{position:fixed;z-index:95;/, 'the card paints above the HUD and markets panel');
});

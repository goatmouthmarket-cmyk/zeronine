/*
 * Deriv Cows game presentation layer.
 *
 * Adds the illustrated Command Camp, Hunt Tracker, Expedition Plan,
 * Scout's Field Station, Target Board and Quest Journal around the
 * existing pasture controls. It never changes trade maths, risk gates or
 * the protected Ranger trade/brain bubbles.
 */
(() => {
  'use strict';
  if (window.__pastureGameOverhaul) return;
  window.__pastureGameOverhaul = { version: 1 };

  const $ = (id) => document.getElementById(id);
  const mediaReduce = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const PALETTE = {
    parchment: '#FFF9E9',
    surface: '#FFFDF4',
    forest: '#21583A',
    forestDeep: '#173E28',
    grass: '#6EAD68',
    wood: '#B98B55',
    gold: '#C9973F',
    brown: '#3B2A18',
  };

  const ICONS = {
    stake: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 9c0-3.2 1.8-5.5 4-5.5S16 5.8 16 9v7c0 3-1.8 5-4 5s-4-2-4-5V9Z"/><path d="M9 10h6M9 14h6"/><path d="M12 3v2"/></svg>',
    goal: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V4M6 5h11l-2.4 3.6L17 13H6"/></svg>',
    shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 5 6v5.5c0 4.2 2.8 7.6 7 9.5 4.2-1.9 7-5.3 7-9.5V6l-7-3Z"/><path d="M9 12l2 2 4-4"/></svg>',
    hourglass: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10M7 21h10M7 3c0 4 5 5 5 9s-5 5-5 9M17 3c0 4-5 5-5 9s5 5 5 9"/></svg>',
    boundary: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19h16M6 19V9m12 10V9M6 9h12M9 5h6"/><path d="M12 5v4"/><circle cx="12" cy="12" r="1"/></svg>',
    coin: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 7v10M9.5 9.2c0-1.2 1-2 2.5-2s2.5.8 2.5 2-1 1.7-2.5 2-2.5.8-2.5 2 1 2 2.5 2 2.5-.8 2.5-2"/></svg>',
    compass: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/></svg>',
  };

  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  function icon(name) {
    const span = document.createElement('span');
    span.className = 'game-object-icon';
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = ICONS[name] || ICONS.compass;
    return span;
  }

  function attachIcon(label, name) {
    if (!label || label.querySelector('.game-object-icon')) return;
    const target = label.querySelector('.ranger-auto-field-label') || label.querySelector('span');
    if (!target) return;
    target.prepend(icon(name));
  }

  function byFor(id) {
    return document.querySelector(`label[for="${id}"]`);
  }

  /* ------------------------------------------------------------ scenes */

  const scenePainters = new Map();
  const sceneState = { scout: 'observing', replaying: false };

  function registerScene(id, painter) {
    const canvas = $(id);
    if (!canvas) return;
    scenePainters.set(canvas, painter);
  }

  function paintScene(canvas, painter, time) {
    if (!canvas.isConnected || canvas.getClientRects().length === 0) return;
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pixelWidth = Math.round(width * dpr);
    const pixelHeight = Math.round(height * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const scale = Math.min(width / 320, height / 120);
    ctx.save();
    ctx.translate((width - 320 * scale) / 2, (height - 120 * scale) / 2);
    ctx.scale(scale, scale);
    painter(ctx, time, scale);
    ctx.restore();
  }

  let frameRequested = false;
  function frame(time) {
    frameRequested = false;
    if (!document.hidden) {
      for (const [canvas, painter] of scenePainters) {
        try { paintScene(canvas, painter, time); } catch { /* A scene must never break the pasture. */ }
      }
    }
    if (!mediaReduce()) requestFrame();
  }
  function requestFrame() {
    if (frameRequested) return;
    frameRequested = true;
    requestAnimationFrame(frame);
  }

  function hills(ctx, color, y, amplitude) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.quadraticCurveTo(55, y - amplitude, 110, y);
    ctx.quadraticCurveTo(170, y + amplitude * .4, 220, y - amplitude * .6);
    ctx.quadraticCurveTo(275, y - amplitude, 320, y);
    ctx.lineTo(320, 120);
    ctx.lineTo(0, 120);
    ctx.closePath();
    ctx.fill();
  }

  function fence(ctx, x, y, posts) {
    ctx.strokeStyle = '#8A6136';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x, y + 20);
    ctx.lineTo(x + posts * 15, y + 20);
    ctx.stroke();
    ctx.fillStyle = '#B98B55';
    for (let i = 0; i < posts; i += 1) {
      const px = x + i * 15;
      ctx.fillRect(px, y, 3.4, 25);
      ctx.fillStyle = '#8A6136';
      ctx.fillRect(px, y - 2, 3.4, 2.4);
      ctx.fillStyle = '#B98B55';
    }
    ctx.strokeStyle = '#D6B487';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y + 10);
    ctx.lineTo(x + posts * 15, y + 10);
    ctx.stroke();
  }

  function campScene(ctx, time) {
    const t = mediaReduce() ? 0 : time;
    const sky = ctx.createLinearGradient(0, 0, 0, 82);
    sky.addColorStop(0, '#D8EBC1');
    sky.addColorStop(.62, '#F4E4B9');
    sky.addColorStop(1, '#E7C48F');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 320, 120);

    ctx.fillStyle = 'rgba(255, 249, 220, .8)';
    ctx.beginPath();
    ctx.arc(258, 25, 12, 0, Math.PI * 2);
    ctx.fill();

    hills(ctx, '#94B872', 67, 12);
    hills(ctx, '#6EAD68', 82, 9);
    ctx.fillStyle = '#5A9657';
    ctx.fillRect(0, 94, 320, 26);

    fence(ctx, 214, 48, 6);
    fence(ctx, 20, 55, 4);

    /* Tent */
    ctx.fillStyle = '#F7E8C9';
    ctx.beginPath();
    ctx.moveTo(42, 94);
    ctx.lineTo(73, 38);
    ctx.lineTo(104, 94);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#8B5E36';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.fillStyle = '#B98B55';
    ctx.beginPath();
    ctx.moveTo(73, 38);
    ctx.lineTo(84, 94);
    ctx.lineTo(73, 94);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#7D512E';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(73, 38);
    ctx.lineTo(73, 94);
    ctx.stroke();

    /* Campfire */
    const flicker = Math.sin(t / 130) * 2 + Math.sin(t / 57) * 1.1;
    ctx.strokeStyle = '#6B4425';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(140, 102);
    ctx.lineTo(160, 102);
    ctx.moveTo(144, 106);
    ctx.lineTo(157, 98);
    ctx.stroke();
    ctx.fillStyle = '#E3A23A';
    ctx.beginPath();
    ctx.moveTo(150, 103);
    ctx.quadraticCurveTo(142, 96, 148, 87 + flicker);
    ctx.quadraticCurveTo(151, 93, 152, 84 + flicker * .6);
    ctx.quadraticCurveTo(160, 94, 154, 103);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#FFE08A';
    ctx.beginPath();
    ctx.moveTo(151, 102);
    ctx.quadraticCurveTo(148, 97, 151, 92 + flicker * .5);
    ctx.quadraticCurveTo(156, 97, 154, 102);
    ctx.closePath();
    ctx.fill();

    if (!mediaReduce()) {
      ctx.fillStyle = 'rgba(255, 226, 150, .8)';
      for (let i = 0; i < 3; i += 1) {
        const rise = ((t / 18 + i * 24) % 36);
        ctx.globalAlpha = Math.max(0, 1 - rise / 36) * .7;
        ctx.beginPath();
        ctx.arc(151 + Math.sin((t + i * 90) / 340) * 4, 88 - rise, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    /* Ranger silhouette with bow */
    ctx.fillStyle = '#2C4E36';
    ctx.beginPath();
    ctx.arc(186, 66, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(182, 71, 8, 18);
    ctx.fillRect(181, 88, 3.5, 14);
    ctx.fillRect(187, 88, 3.5, 14);
    ctx.strokeStyle = '#2C4E36';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(190, 74);
    ctx.lineTo(202, 70);
    ctx.stroke();
    ctx.strokeStyle = '#C9973F';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(203, 70, 10, -1.2, 1.2);
    ctx.stroke();
    ctx.strokeStyle = '#F5E8C8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(203, 60);
    ctx.lineTo(203, 80);
    ctx.stroke();
    ctx.fillStyle = '#7C4934';
    ctx.fillRect(180, 63, 11, 4);

    /* Planning board */
    ctx.fillStyle = '#B98B55';
    ctx.fillRect(112, 55, 2, 38);
    ctx.fillStyle = '#FFF9E9';
    ctx.fillRect(96, 58, 28, 19);
    ctx.strokeStyle = '#8B6139';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(96, 58, 28, 19);
    ctx.strokeStyle = '#C9973F';
    ctx.beginPath();
    ctx.arc(110, 67, 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#C9973F';
    ctx.beginPath();
    ctx.arc(110, 67, 1.4, 0, Math.PI * 2);
    ctx.fill();

    /* Grass tufts */
    ctx.strokeStyle = '#3F7D45';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 14; i += 1) {
      const x = (i * 47 + 13) % 312;
      const y = 100 + (i % 4) * 4;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 2, y - 5);
      ctx.moveTo(x, y);
      ctx.lineTo(x + 2.4, y - 4);
      ctx.stroke();
    }
  }

  function scoutScene(ctx, time) {
    const t = mediaReduce() ? 0 : time;
    const sky = ctx.createLinearGradient(0, 0, 0, 90);
    sky.addColorStop(0, '#CDE3C1');
    sky.addColorStop(.55, '#A9CBA4');
    sky.addColorStop(1, '#7FAF7F');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 320, 120);

    ctx.fillStyle = 'rgba(255, 250, 225, .78)';
    ctx.beginPath();
    ctx.arc(48, 25, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 250, 225, .28)';
    ctx.beginPath();
    ctx.arc(48, 25, 20, 0, Math.PI * 2);
    ctx.fill();

    hills(ctx, '#5F9566', 70, 11);
    hills(ctx, '#477B55', 86, 8);
    ctx.fillStyle = '#3E6D4A';
    ctx.fillRect(0, 98, 320, 22);

    /* Target lane */
    ctx.strokeStyle = 'rgba(255, 249, 233, .35)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 4; i += 1) {
      ctx.beginPath();
      ctx.ellipse(252, 89, 22 + i * 15, 6 + i * 4, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#C9973F';
    ctx.beginPath();
    ctx.arc(252, 86, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFF9E9';
    ctx.beginPath();
    ctx.arc(252, 86, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#B84E43';
    ctx.beginPath();
    ctx.arc(252, 86, 5.5, 0, Math.PI * 2);
    ctx.fill();

    /* Cow silhouette */
    ctx.fillStyle = '#F1E2C8';
    ctx.beginPath();
    ctx.ellipse(281, 87, 20, 11, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(297, 79, 8, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8B5E3C';
    ctx.beginPath();
    ctx.ellipse(283, 84, 6, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#F1E2C8';
    ctx.fillRect(272, 94, 3, 9);
    ctx.fillRect(285, 94, 3, 9);
    ctx.fillRect(290, 94, 3, 9);
    ctx.strokeStyle = '#6B4425';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(294, 74);
    ctx.lineTo(291, 69);
    ctx.moveTo(300, 74);
    ctx.lineTo(303, 69);
    ctx.stroke();

    /* Ghost scout */
    const bob = mediaReduce() ? 0 : Math.sin(t / 620) * 2.2;
    const pulse = sceneState.replaying ? Math.sin(t / 180) : Math.sin(t / 780);
    ctx.save();
    ctx.translate(0, bob);
    ctx.fillStyle = 'rgba(228, 247, 218, .3)';
    ctx.beginPath();
    ctx.arc(150, 59, 30 + pulse * 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(232, 248, 223, .92)';
    ctx.beginPath();
    ctx.moveTo(136, 82);
    ctx.quadraticCurveTo(128, 62, 139, 51);
    ctx.quadraticCurveTo(150, 42, 161, 51);
    ctx.quadraticCurveTo(172, 63, 165, 82);
    ctx.quadraticCurveTo(161, 90, 157, 84);
    ctx.quadraticCurveTo(153, 91, 150, 84);
    ctx.quadraticCurveTo(146, 91, 142, 84);
    ctx.quadraticCurveTo(138, 90, 136, 82);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(118, 159, 130, .7)';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = '#315747';
    ctx.beginPath();
    ctx.arc(145, 61, 1.7, 0, Math.PI * 2);
    ctx.arc(155, 61, 1.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#315747';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(150, 66, 3, .2, Math.PI - .2);
    ctx.stroke();
    ctx.strokeStyle = '#E9D9A7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(168, 67, 9, -1.1, 1.1);
    ctx.stroke();
    ctx.strokeStyle = '#FFF9E9';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(168, 58);
    ctx.lineTo(168, 76);
    ctx.stroke();
    ctx.restore();

    /* Paper mark travelling to the target while replaying */
    if (!mediaReduce() && sceneState.replaying) {
      const flight = (t / 900) % 1;
      const x = 172 + flight * 74;
      const y = 72 - Math.sin(flight * Math.PI) * 13;
      ctx.fillStyle = '#FFF9E9';
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 249, 233, .5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(172, 72);
      ctx.quadraticCurveTo(206, 48, x, y);
      ctx.stroke();
    }

    /* Field notes pinned to the scene */
    ctx.fillStyle = 'rgba(255, 249, 233, .92)';
    ctx.fillRect(22, 91, 76, 17);
    ctx.strokeStyle = 'rgba(139, 94, 54, .55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(22, 91, 76, 17);
    ctx.fillStyle = '#4C6B4F';
    ctx.font = '700 6.5px system-ui, sans-serif';
    ctx.fillText('PAPER MARKS ONLY', 28, 102);
    ctx.fillStyle = '#B84E43';
    ctx.beginPath();
    ctx.arc(26, 95, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  /* ------------------------------------------------------- command camp */

  function sceneCard({ canvasId, kicker, title, copy, tone }) {
    const card = node('div', `game-scene-card${tone ? ` ${tone}` : ''}`);
    const canvas = document.createElement('canvas');
    canvas.className = 'game-scene-canvas';
    canvas.id = canvasId;
    canvas.setAttribute('aria-hidden', 'true');
    const text = node('div', 'game-scene-copy');
    text.append(
      node('span', 'game-kicker', kicker),
      node('strong', 'game-scene-title', title),
      node('p', 'game-scene-sub', copy),
    );
    card.append(canvas, text);
    return card;
  }

  function decorateAuto() {
    const hud = $('rangerAutoHud');
    if (!hud || hud.dataset.gameCamp === 'true') return;
    hud.dataset.gameCamp = 'true';
    hud.classList.add('game-command-camp');

    hud.prepend(sceneCard({
      canvasId: 'gameCampScene',
      kicker: "RANGER'S COMMAND CAMP",
      title: 'Plan the next hunt',
      copy: 'Pick a hunting plan, set the limits, then walk the route before Auto starts.',
      tone: 'camp',
    }));

    const plans = {
      base: 'Steady Hunt',
      martingale: 'Full Recovery',
      boosted: 'Extra Recovery',
      chase: 'Gradual Recovery',
    };
    hud.querySelectorAll('.ranger-style-choice').forEach((choice) => {
      if (choice.querySelector('.game-plan-sub')) return;
      const name = plans[choice.dataset.style] || '';
      if (name) {
        const sub = node('small', 'game-plan-sub', name);
        choice.append(sub);
      }
    });

    attachIcon(byFor('rangerAutoStake'), 'stake');
    attachIcon(byFor('rangerAutoTakeProfit'), 'goal');
    attachIcon(byFor('rangerAutoLossLimit'), 'shield');
    attachIcon(byFor('rangerAutoCooldownSeconds'), 'hourglass');
    attachIcon(byFor('rangerAutoMaxRunLoss'), 'boundary');

    registerScene('gameCampScene', campScene);
    requestFrame();
  }

  /* -------------------------------------------------------- hunt tracker */

  let trackerQueued = false;
  function syncTracker() {
    trackerQueued = false;
    const activity = $('rangerAutoActivity');
    if (!activity) return;
    const pnlText = ($('rangerAutoPnl')?.textContent || '').trim();
    const pnl = Number.parseFloat(pnlText.replace(/[^0-9.-]/g, ''));
    const takeProfit = Number.parseFloat($('rangerAutoTakeProfit')?.value || '0');
    const bar = $('gameHuntProgress');
    const label = $('gameHuntGoalLabel');

    if (bar && label) {
      if (Number.isFinite(takeProfit) && takeProfit > 0 && Number.isFinite(pnl)) {
        const pct = pnl >= 0 ? Math.min(100, (pnl / takeProfit) * 100) : 0;
        bar.style.width = `${pct.toFixed(1)}%`;
        bar.dataset.zone = pnl < 0 ? 'behind' : pct >= 100 ? 'reached' : 'ahead';
        label.textContent = pnl >= 0
          ? `Take-profit route · ${pnlText} of ${takeProfit.toFixed(2)}`
          : `Behind the start · ${pnlText}`;
      } else {
        bar.style.width = '0%';
        bar.dataset.zone = 'off';
        label.textContent = 'Take profit is off · the hunt has no profit goal';
      }
    }

    const timer = $('breakTimer');
    const cooling = !!timer && timer.classList.contains('visible') && !timer.hidden;
    const autoState = ($('rangerAutoState')?.textContent || '').trim();
    const state = cooling ? 'COOLDOWN' : /on|run|active|hunt/i.test(autoState) ? 'HUNTING' : 'IDLE';
    const stateNode = $('gameHuntState');
    if (stateNode) {
      stateNode.textContent = state;
      stateNode.dataset.state = state.toLowerCase();
    }
    activity.dataset.state = state.toLowerCase();
  }

  function queueTracker() {
    if (trackerQueued) return;
    trackerQueued = true;
    requestAnimationFrame(syncTracker);
  }

  function decorateTracker() {
    const activity = $('rangerAutoActivity');
    if (!activity || activity.dataset.gameTracker === 'true') return;
    activity.dataset.gameTracker = 'true';
    activity.classList.add('game-hunt-tracker');

    const head = node('div', 'tracker-head');
    head.innerHTML = '<span class="tracker-compass" aria-hidden="true">' + ICONS.compass + '</span>';
    const copy = node('div', 'tracker-head-copy');
    copy.append(node('strong', '', 'HUNT TRACKER'), node('small', 'tracker-state', 'IDLE'));
    copy.lastChild.id = 'gameHuntState';
    head.append(copy, node('span', 'tracker-live', ''));
    head.lastChild.setAttribute('aria-hidden', 'true');
    activity.prepend(head);

    const pnl = activity.querySelector('.ranger-auto-pnl');
    if (pnl) {
      const goal = node('div', 'tracker-goal');
      const track = node('div', 'tracker-goal-track');
      track.setAttribute('aria-hidden', 'true');
      const fill = document.createElement('i');
      fill.id = 'gameHuntProgress';
      track.append(fill);
      const label = node('small', 'tracker-goal-label', 'Take profit is off · the hunt has no profit goal');
      label.id = 'gameHuntGoalLabel';
      goal.append(track, label);
      pnl.after(goal);
    }

    ['rangerAutoPnl', 'rangerAutoState', 'rangerAutoElapsed', 'rangerAutoToTarget'].forEach((id) => {
      const el = $(id);
      if (el) new MutationObserver(queueTracker).observe(el, { childList: true, characterData: true, subtree: true });
    });
    const tp = $('rangerAutoTakeProfit');
    if (tp) tp.addEventListener('input', queueTracker);
    const timer = $('breakTimer');
    if (timer) new MutationObserver(queueTracker).observe(timer, { attributes: true, attributeFilter: ['class', 'hidden'] });
    new MutationObserver(queueTracker).observe(activity, { attributes: true, attributeFilter: ['hidden'] });
    queueTracker();
  }

  /* ------------------------------------------------------ expedition plan */

  function syncExpedition() {
    const preview = $('rangerAutoRiskPreview');
    if (!preview) return;
    const confirm = $('rangerRiskPreviewConfirm');
    const blocked = !!confirm && confirm.disabled;
    preview.classList.toggle('is-blocked', blocked);
    const note = $('gameExpeditionNote');
    if (note) {
      const warning = preview.querySelector('#rangerRiskPreviewBody .risk-warn');
      if (blocked && warning) note.textContent = warning.textContent || 'This expedition is blocked until the risk checks pass.';
      else note.textContent = 'Route values come from the current settings. A losing streak can run further than this plan shows.';
    }

    const tiles = [...preview.querySelectorAll('.risk-hero-card')];
    const tileValue = (pattern) => {
      const tile = tiles.find((item) => pattern.test((item.querySelector('span')?.textContent || '').trim()));
      return tile ? (tile.querySelector('strong')?.textContent || '').trim() : '';
    };
    const currency = ($('rangerAutoCurrency')?.textContent || 'USD').trim();
    const num = (id) => Number.parseFloat($(id)?.value || '0');
    const money = (value) => Number.isFinite(value) && value > 0 ? `${value.toFixed(2)} ${currency}` : '';
    const stake = money(num('rangerAutoStake'));
    const win = tileValue(/^1 win/i);
    const pause = tileValue(/^pause at/i);
    const boundary = tileValue(/^risk to (stop|pause)/i);
    const target = num('rangerAutoTakeProfit');
    const maxLoss = num('rangerAutoMaxRunLoss');
    const set = (key, value) => {
      const valueNode = preview.querySelector(`[data-expedition="${key}"] strong`);
      if (valueNode) valueNode.textContent = blocked ? '—' : (value || '—');
    };
    set('stake', stake);
    set('win', win);
    set('pause', pause);
    set('boundary', boundary);
    set('target', target > 0 ? money(target) : 'Off');
    set('maxloss', maxLoss > 0 ? money(maxLoss) : 'Off');
  }

  function decorateExpedition() {
    const preview = $('rangerAutoRiskPreview');
    if (!preview || preview.dataset.gameExpedition === 'true') return;
    preview.dataset.gameExpedition = 'true';
    preview.classList.add('game-expedition');

    const head = preview.querySelector('.risk-preview-head');
    if (head) {
      const strong = head.querySelector('strong');
      if (strong) strong.textContent = 'EXPEDITION PLAN';
      if (!head.querySelector('.game-expedition-sub')) {
        const sub = node('small', 'game-expedition-sub', 'Ranger Auto · risk route');
        if (strong) strong.after(sub);
      }
    }

    const scene = node('div', 'expedition-scene');
    scene.innerHTML = `
      <div class="expedition-map" aria-hidden="true">
        <svg viewBox="0 0 320 92" preserveAspectRatio="none">
          <path class="expedition-ground" d="M0 72Q60 58 120 70T240 64T320 72V92H0Z"/>
          <path class="expedition-road" d="M24 74C54 74 52 36 96 38S148 78 190 62S248 30 296 36"/>
          <circle class="expedition-stop" cx="24" cy="74" r="5"/>
          <circle class="expedition-stop" cx="96" cy="38" r="5"/>
          <circle class="expedition-stop" cx="170" cy="64" r="5"/>
          <circle class="expedition-stop" cx="238" cy="46" r="5"/>
          <circle class="expedition-stop expedition-stop-end" cx="296" cy="36" r="6"/>
          <path class="expedition-flag" d="M296 36V16l13 4-13 4"/>
          <path class="expedition-tent" d="M12 82l12-18 12 18Z"/>
        </svg>
      </div>
      <ol class="expedition-stops">
        <li data-expedition="stake"><span>Start stake</span><strong>—</strong></li>
        <li data-expedition="win"><span>One win</span><strong>—</strong></li>
        <li data-expedition="pause"><span>Pause point</span><strong>—</strong></li>
        <li data-expedition="boundary"><span>Risk boundary</span><strong>—</strong></li>
        <li data-expedition="target"><span>Goal marker</span><strong>—</strong></li>
        <li data-expedition="maxloss"><span>Hard stop</span><strong>—</strong></li>
      </ol>
      <p class="expedition-note" id="gameExpeditionNote">Route values come from the current settings. A losing streak can run further than this plan shows.</p>
    `;
    if (head) head.after(scene); else preview.prepend(scene);

    const body = $('rangerRiskPreviewBody');
    if (body) new MutationObserver(syncExpedition).observe(body, { childList: true, subtree: true });
    ['rangerAutoStake', 'rangerAutoTakeProfit', 'rangerAutoMaxRunLoss'].forEach((id) => {
      const input = $(id);
      if (input) input.addEventListener('input', syncExpedition);
    });
    syncExpedition();
  }

  /* ------------------------------------------------------ scout station */

  function syncScout() {
    const panel = $('ghostTraderPanel');
    if (!panel) return;
    const replaying = panel.classList.contains('is-replaying');
    const status = ($('ghostPanelStatus')?.textContent || '').trim();
    const state = replaying ? 'REPLAYING' : /^open:/i.test(status) ? 'PAPER OPEN' : 'OBSERVING';
    sceneState.replaying = replaying;
    sceneState.scout = state.toLowerCase();
    const badge = $('gameScoutState');
    if (badge) {
      badge.textContent = state;
      badge.dataset.state = state.toLowerCase().replace(' ', '-');
    }
    panel.dataset.scoutState = state.toLowerCase().replace(' ', '-');
  }

  function decorateScout() {
    const panel = $('ghostTraderPanel');
    if (!panel || panel.dataset.gameScout === 'true') return;
    panel.dataset.gameScout = 'true';
    panel.classList.add('game-scout-station');

    const header = panel.querySelector('header');
    const title = $('ghostPanelTitle');
    if (title) title.textContent = "SCOUT'S FIELD STATION";
    const headerSmall = header?.querySelector('small');
    if (headerSmall) headerSmall.textContent = 'GHOST SCOUT · VIRTUAL RESEARCH';

    const card = sceneCard({
      canvasId: 'gameScoutScene',
      kicker: 'FIELD STATION',
      title: 'Eyes on the herd',
      copy: 'The Scout studies paper marks from cover. Virtual results never touch account funds.',
      tone: 'scout',
    });
    const copy = card.querySelector('.game-scene-copy');
    const badge = node('span', 'scout-state-badge', 'OBSERVING');
    badge.id = 'gameScoutState';
    badge.dataset.state = 'observing';
    copy?.append(badge);
    if (header) header.after(card); else panel.prepend(card);

    const stats = panel.querySelector('.ghost-panel-stats');
    if (stats) stats.classList.add('game-scout-stats');

    const notes = panel.querySelector('.ghost-panel-verbose summary');
    if (notes) notes.textContent = 'Field notes · latest signal details';

    const status = $('ghostPanelStatus');
    if (status) new MutationObserver(syncScout).observe(status, { childList: true, characterData: true, subtree: true });
    new MutationObserver(syncScout).observe(panel, { attributes: true, attributeFilter: ['class', 'hidden'] });

    registerScene('gameScoutScene', scoutScene);
    requestAnimationFrame(syncScout);
    requestFrame();
  }

  /* -------------------------------------------------------- target board */

  function inspectTarget(row) {
    const board = $('inspector');
    if (!board) return;
    board.querySelectorAll('#rankings .row.is-inspected').forEach((item) => item.classList.remove('is-inspected'));
    row.classList.add('is-inspected');
    const name = (row.querySelector('.market-rank-title')?.textContent || 'Target').trim();
    const status = $('gameTargetStatus');
    if (status) status.textContent = `Inspecting ${name}. Choose this cow in the pasture to trade — nothing on this board submits a trade.`;
  }

  function enhanceTargetRows() {
    const rankings = $('rankings');
    if (!rankings) return;
    rankings.querySelectorAll('.row').forEach((row) => {
      if (row.dataset.gameTarget === 'true') return;
      row.dataset.gameTarget = 'true';
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      const name = (row.querySelector('.market-rank-title')?.textContent || 'Market target').trim();
      row.setAttribute('aria-label', `Inspect ${name}. This does not place a trade.`);
    });
  }

  function decorateTargetBoard() {
    const inspector = $('inspector');
    if (!inspector || inspector.dataset.gameBoard === 'true') return;
    inspector.dataset.gameBoard = 'true';
    inspector.classList.add('game-target-board');

    const summary = inspector.querySelector('.target-menu summary');
    const title = summary?.querySelector('.menu-title');
    if (title) title.innerHTML = 'Target Board <small>Pinned markets &amp; history</small>';

    const banner = node('div', 'target-board-banner');
    banner.innerHTML = `
      <div class="target-board-art" aria-hidden="true">
        <svg viewBox="0 0 88 72">
          <rect x="6" y="8" width="76" height="52" rx="5" fill="#B98B55" stroke="#7D512E" stroke-width="2.5"/>
          <path d="M14 18h60M14 30h60M14 42h60M26 8v52M44 8v52M62 8v52" stroke="#A17643" stroke-width="1.2" opacity=".55"/>
          <circle cx="44" cy="34" r="17" fill="#FFF9E9" stroke="#8B5E36" stroke-width="2"/>
          <circle cx="44" cy="34" r="11" fill="#C9973F"/>
          <circle cx="44" cy="34" r="5.5" fill="#B84E43"/>
          <path d="M44 12v7M44 49v7M22 34h7M59 34h7" stroke="#8B5E36" stroke-width="2"/>
          <path d="M36 66l8-6 8 6" fill="#7D512E"/>
        </svg>
      </div>
      <div class="target-board-copy">
        <span class="game-kicker">TARGET BOARD</span>
        <strong>Pinned field targets</strong>
        <p>Inspect a target, then choose its cow in the pasture. This board never submits a trade.</p>
        <small id="gameTargetStatus" role="status" aria-live="polite">No target inspected.</small>
      </div>
    `;
    if (summary) summary.after(banner); else inspector.prepend(banner);

    const rankings = $('rankings');
    if (rankings) {
      new MutationObserver(enhanceTargetRows).observe(rankings, { childList: true });
      rankings.addEventListener('click', (event) => {
        const row = event.target instanceof Element ? event.target.closest('.row') : null;
        if (row) inspectTarget(row);
      });
      rankings.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const row = event.target instanceof Element ? event.target.closest('.row') : null;
        if (!row) return;
        event.preventDefault();
        inspectTarget(row);
      });
      enhanceTargetRows();
    }
  }

  /* --------------------------------------------------------- quest journal */

  const quest = { ratio: -1, xp: null, level: null, stampTimer: null, levelTimer: null };

  function parseNumber(text, fallback = 0) {
    const value = Number.parseFloat(String(text || '').replace(/[^0-9.-]/g, ''));
    return Number.isFinite(value) ? value : fallback;
  }

  function showQuestStamp(xpDelta) {
    const stamp = $('gameQuestStamp');
    if (!stamp) return;
    stamp.replaceChildren();
    stamp.append(node('b', '', 'QUEST COMPLETE'));
    if (xpDelta > 0) stamp.append(node('small', '', `+${Math.round(xpDelta)} XP`));
    stamp.hidden = false;
    stamp.classList.add('is-visible');
    if (quest.stampTimer) clearTimeout(quest.stampTimer);
    quest.stampTimer = setTimeout(() => {
      stamp.classList.remove('is-visible');
      stamp.hidden = true;
    }, 2800);
  }

  function updateQuest() {
    const mission = $('missionHud');
    const progress = $('missionProgress');
    if (!mission || !progress) return;
    const text = (progress.textContent || '').trim();
    const match = text.match(/(\d+)\s*\/\s*(\d+)/);
    const current = match ? Number(match[1]) : 0;
    const total = match ? Number(match[2]) : 0;
    const ratio = total > 0 ? Math.min(1, current / total) : 0;
    const meter = $('gameQuestMeter');
    if (meter) meter.style.width = `${(ratio * 100).toFixed(1)}%`;

    const xp = parseNumber($('xptext')?.textContent, 0);
    const xpDelta = quest.xp == null ? 0 : xp - quest.xp;
    if (quest.ratio >= 0 && quest.ratio < 1 && ratio >= 1) {
      setTimeout(() => showQuestStamp(parseNumber($('xptext')?.textContent, 0) - (quest.xp ?? 0)), 80);
    }
    quest.ratio = ratio;
    quest.xp = xp;

    const level = parseNumber($('lvl')?.textContent, 1);
    if (quest.level != null && level > quest.level) {
      const burst = $('gameLevelBurst');
      if (burst) {
        burst.textContent = `LEVEL ${level}`;
        burst.hidden = false;
        burst.classList.remove('is-visible');
        requestAnimationFrame(() => burst.classList.add('is-visible'));
        if (quest.levelTimer) clearTimeout(quest.levelTimer);
        quest.levelTimer = setTimeout(() => {
          burst.classList.remove('is-visible');
          burst.hidden = true;
        }, 2200);
      }
    }
    quest.level = level;
    mission.dataset.questState = ratio >= 1 ? 'complete' : ratio > 0 ? 'progress' : 'open';
  }

  function decorateQuest() {
    const player = $('playerHud');
    const mission = $('missionHud');
    if (!player || !mission || mission.dataset.gameQuest === 'true') return;
    mission.dataset.gameQuest = 'true';
    player.classList.add('game-quest-journal');
    mission.classList.add('game-quest-card');

    const kicker = mission.querySelector('.mission-copy small');
    if (kicker) kicker.textContent = 'QUEST';

    const meter = node('span', 'game-quest-meter');
    meter.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('i');
    fill.id = 'gameQuestMeter';
    meter.append(fill);
    mission.append(meter);

    const stamp = node('span', 'game-quest-stamp', 'QUEST COMPLETE');
    stamp.id = 'gameQuestStamp';
    stamp.hidden = true;
    stamp.setAttribute('aria-live', 'polite');
    mission.append(stamp);

    const burst = node('span', 'game-level-burst', '');
    burst.id = 'gameLevelBurst';
    burst.hidden = true;
    burst.setAttribute('aria-hidden', 'true');
    player.append(burst);

    const progress = $('missionProgress');
    if (progress) new MutationObserver(updateQuest).observe(progress, { childList: true, characterData: true, subtree: true });
    const level = $('lvl');
    if (level) new MutationObserver(updateQuest).observe(level, { childList: true, characterData: true, subtree: true });
    const xp = $('xptext');
    if (xp) new MutationObserver(updateQuest).observe(xp, { childList: true, characterData: true, subtree: true });
    updateQuest();
  }

  /* ------------------------------------------------------------- startup */

  function boot() {
    decorateAuto();
    decorateTracker();
    decorateExpedition();
    decorateScout();
    decorateTargetBoard();
    decorateQuest();
  }

  boot();
  window.addEventListener('resize', () => {
    syncTracker();
    syncExpedition();
  }, { passive: true });
  if (window.matchMedia) {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => { frameRequested = false; requestFrame(); };
    if (media.addEventListener) media.addEventListener('change', update);
  }

  window.__pastureGameOverhaul = { boot, syncScout, syncTracker };
})();

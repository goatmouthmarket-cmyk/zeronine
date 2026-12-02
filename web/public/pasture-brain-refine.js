(() => {
  if (window.__pastureBrainRefineV2) return;
  window.__pastureBrainRefineV2 = true;
  const $ = (id) => document.getElementById(id);
  const reduce = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const LEARNING_KEY = 'ranger-brain-learning-v1';
  const bridge = () => window.__zeronineBrainBridge || null;

  function pct(v) { return Number.isFinite(v) ? (v * 100).toFixed(1) + '%' : '--'; }
  function plainVerdict(v) {
    if (v === 'favorable') return 'good in practice games';
    if (v === 'unfavorable') return 'not working in practice games';
    if (v === 'mixed') return 'sometimes good, sometimes not';
    return 'not enough practice games yet';
  }
  function friendlyMind(report) {
    if (!report) return 'I can’t read my notes right now.';
    if (report.mind === 'paper_hunting') return 'A practice time stands out; watching for a fresh setup';
    if (report.mind === 'waiting') return 'Practice has not shown a reliable edge';
    if (report.mind === 'offline' || !report.outcomes) return 'Watching and collecting practice games';
    return 'Studying my practice games and learning from them';
  }

  /* ---------- learning log: one entry per settled bet ---------- */
  let lastCall = null;
  let learned = [];
  try {
    const saved = JSON.parse(localStorage.getItem(LEARNING_KEY) || '[]');
    if (Array.isArray(saved)) learned = saved.slice(0, 40);
  } catch {}
  const seenTrades = new Set(learned.map((row) => String(row.id)).filter(Boolean));
  let learnCount = 0;

  function saveLearned() {
    try { localStorage.setItem(LEARNING_KEY, JSON.stringify(learned.slice(0, 40))); } catch {}
  }

  function verdictFor(trade, won) {
    if (!lastCall || Date.now() - lastCall.at > 10 * 60 * 1000) return null;
    const market = String(trade.market || trade.symbol || '');
    const direction = String(trade.direction || trade.contract_type || '').toUpperCase();
    const barrier = String(trade.barrier ?? trade.targetDigit ?? '');
    const sameMarket = !lastCall.market || market === lastCall.market;
    const sameDirection = !lastCall.kind || direction.includes(lastCall.kind);
    const sameBarrier = lastCall.barrier === '' || barrier === lastCall.barrier;
    return sameMarket && sameDirection && sameBarrier ? (won ? 'right' : 'wrong') : null;
  }

  function noteLearning(trade) {
    const id = trade && trade.id != null ? String(trade.id) : '';
    if (!id || seenTrades.has(id)) return false;
    seenTrades.add(id);
    const won = String(trade.status).toLowerCase() === 'won';
    const profit = Number(trade.profit);
    const verdict = verdictFor(trade, won);
    learned.unshift({
      id,
      account: currentAccount(),
      kind: 'trade_review',
      market: trade.market || trade.symbol || 'Market',
      direction: String(trade.direction || trade.contract_type || '').toUpperCase(),
      barrier: trade.barrier ?? trade.targetDigit ?? '',
      status: won ? 'won' : 'lost',
      verdict,
      profit: Number.isFinite(profit) ? profit : null,
      ts: Date.now(),
    });
    learned = learned.slice(0, 40);
    saveLearned();
    learnCount += 1;
    pulseLearned(won, verdict);
    return true;
  }

  function pulseLearned(won, verdict) {
    const glyph = $('rangerBrainGlyph');
    if (glyph) {
      glyph.classList.remove('called-right', 'called-wrong');
      if (verdict === 'right') glyph.classList.add('called-right');
      if (verdict === 'wrong') glyph.classList.add('called-wrong');
      setTimeout(() => glyph.classList.remove('called-right', 'called-wrong'), 1900);
    }
    renderLearnedCards();
  }

  let lessonSig = '';
  function noteLessonChange(signature, lesson) {
    const sig = typeof signature === 'string' ? signature : '';
    if (!sig || sig === lessonSig) return false;
    const first = !lessonSig;
    lessonSig = sig;
    if (first) return true;
    if (typeof window.notify === 'function') {
      const finding = String(lesson?.finding || '').replace(/\s+/g, ' ').trim();
      const time = finding.match(/around (.+?) your local time/i)?.[1];
      const market = String(reportMarket(lesson) || '');
      const count = Number(lesson?.outcomes) || 0;
      const message = time
        ? 'Practice insight: around ' + time + ' your time has stood out on ' + market + ' (' + count + ' results). Watch for a fresh setup; this is not a live signal.'
        : 'Practice insight: ' + (finding.length > 145 ? finding.slice(0, 142).trimEnd() + '...' : finding);
      window.notify(message);
    }
    return true;
  }

  function reportMarket(lesson) {
    const text = String(lesson?.finding || '');
    return text.match(/for ([^,]+), around /i)?.[1] || 'this market';
  }

  let learnedSig = '';
  function renderLearnedCards(force) {
    const host = $('brainTradeReviewHost') || $('brainLearnHost');
    if (!host) return;
    const account = currentAccount();
    const rows = learned.filter((row) => !account || !row.account || String(row.account) === account).slice(0, 4);
    const sig = rows.map((row) => row.id + ':' + row.status).join('|');
    if (!force && sig === learnedSig) return;
    learnedSig = sig;
    const box = document.createElement('div');
    box.className = 'brain-learn-strip';
    box.setAttribute('aria-label', 'Newest reviewed trades');
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.className = 'brain-friendly-note';
      empty.textContent = 'No reviewed trades yet. Each settled trade is checked here once.';
      box.appendChild(empty);
    } else {
      for (const row of rows) {
        const cardEl = document.createElement('article');
        cardEl.className = 'brain-learn-card ' + (row.status === 'won' ? 'is-win' : 'is-loss');
        const state = document.createElement('b');
        state.textContent = row.status === 'won' ? 'WIN' : 'LOSS';
        cardEl.appendChild(state);
        if (row.verdict === 'right' || row.verdict === 'wrong') {
          const chip = document.createElement('em');
          chip.className = 'brain-call-chip ' + (row.verdict === 'right' ? 'is-right' : 'is-wrong');
          chip.textContent = row.verdict === 'right' ? 'Called it' : 'Missed';
          cardEl.appendChild(chip);
        }
        const name = document.createElement('span');
        name.textContent = [row.market, row.direction, row.barrier].filter((part) => part !== '' && part != null).join(' ');
        cardEl.appendChild(name);
        const money = Number.isFinite(row.profit) ? (row.profit >= 0 ? '+' : '') + row.profit.toFixed(2) : '--';
        const meta = document.createElement('small');
        meta.textContent = money + ' · trade reviewed';
        cardEl.appendChild(meta);
        box.appendChild(cardEl);
      }
    }
    host.replaceChildren(box);
  }

  /* ---------- report / thinking text ---------- */
  function brainReportQuery() {
    const params = new URLSearchParams();
    try {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (zone) params.set('timeZone', zone);
    } catch {}
    try {
      const room = typeof lastRoomState === 'undefined' ? null : lastRoomState;
      if (room && typeof room.selected === 'string' && room.selected) params.set('market', room.selected);
    } catch {}
    return '?' + params.toString();
  }

  async function fetchReport() {
    try {
      const r = await fetch('/api/ranger-brain/status' + brainReportQuery(), { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } });
      if (!r.ok) return null;
      const p = await r.json();
      return p && p.report ? p.report : null;
    } catch { return null; }
  }

  function renderThinking(report) {
    const state = $('brainSuggestionState');
    const why = $('brainSuggestionWhy');
    const ev = $('brainSuggestionEvidence');
    const card = $('brainSuggestionCard');
    if (!state || !why) return;
    if (!report) {
      state.textContent = 'Still learning from practice';
      why.textContent = 'I cannot name a useful time yet. I will explain what I learn and how many finished practice results support it.';
      if (ev) ev.textContent = 'This Brain reads shared site practice results. It does not read your Deriv account history or predict the next trade.';
      card?.setAttribute('data-state', 'learning');
      return;
    }
    const best = report.bestHour;
    const current = report.currentHour;
    const outcomes = Number(report.outcomes) || 0;
    const target = Number(report.evidenceTarget) || 100;
    const sample = best ? (report.hours || []).find((hour) => hour.key === best.key) : null;
    const happeningNow = !!(best && current && best.key === current.key && current.verdict === 'favorable');
    if (happeningNow) state.textContent = 'BEST TIME TO WATCH · ' + best.label + ' YOUR TIME';
    else if (best && best.verdict === 'favorable') state.textContent = 'BEST-SUPPORTED PRACTICE TIME · ' + best.label + ' YOUR TIME';
    else if (current && current.verdict === 'unfavorable') state.textContent = 'PRACTICE HAS BEEN WEAK AROUND THIS TIME';
    else state.textContent = 'STILL LEARNING · NO RELIABLE BEST TIME YET';
    if (best && sample) {
      why.textContent = 'For ' + (report.market || 'this market') + ', shared site practice had ' + sample.wins + ' wins from ' + sample.outcomes + ' settled results around ' + best.label + ' your local time. That is a time to watch for a fresh setup, not a promise or a live signal.';
    } else if (current && current.verdict === 'unfavorable') {
      why.textContent = 'Past site practice around ' + current.label + ' your local time has been weaker for ' + (report.market || 'this market') + '. This describes the practice record; it does not predict the next result.';
    } else {
      why.textContent = 'I have reviewed ' + outcomes + ' of ' + target + ' settled site practice results for ' + (report.market || 'this market') + '. There is not enough reliable evidence to name a best time yet.';
    }
    if (ev) ev.textContent = 'Shared site practice data · ' + (report.lookbackDays || 30) + ' days · separate from your Deriv account history.';
    card?.setAttribute('data-state', happeningNow || (best && best.verdict === 'favorable') ? 'watch' : current?.verdict === 'unfavorable' ? 'wait' : 'learning');
  }

  /* ---------- animated card scenes (game assets, drawn) ---------- */
  const scenes = [];
  function drawCowScene(ctx, w, h, t, kind, data) {
    // Warm daylight pasture in the same hand as the game art.
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#F8E8C6');
    sky.addColorStop(0.5, '#F1DCAE');
    sky.addColorStop(0.51, '#CFDFA9');
    sky.addColorStop(1, '#8FBF7C');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
    // low sun
    const sunX = w * 0.82, sunY = h * 0.22;
    const halo = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, Math.max(30, w * 0.22));
    halo.addColorStop(0, 'rgba(255, 246, 214, .95)');
    halo.addColorStop(1, 'rgba(255, 246, 214, 0)');
    ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(sunX, sunY, Math.max(30, w * 0.22), 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#F4D287'; ctx.beginPath(); ctx.arc(sunX, sunY, Math.max(8, w * 0.036), 0, Math.PI * 2); ctx.fill();
    // hedge line
    ctx.fillStyle = '#A6CC92';
    ctx.beginPath(); ctx.moveTo(0, h * 0.55);
    for (let x = 0; x <= w; x += 12) ctx.lineTo(x, h * 0.55 - Math.abs(Math.sin(x / 44)) * h * 0.035);
    ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fill();
    // field
    const field = ctx.createLinearGradient(0, h * 0.6, 0, h);
    field.addColorStop(0, '#8FBF7C');
    field.addColorStop(1, '#6EAD68');
    ctx.fillStyle = field; ctx.fillRect(0, h * 0.6, w, h * 0.4);
    // fence
    ctx.strokeStyle = '#B98B55'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, h * 0.66); ctx.lineTo(w, h * 0.66); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, h * 0.6); ctx.lineTo(w, h * 0.6); ctx.stroke();
    ctx.strokeStyle = '#A7784A'; ctx.lineWidth = 2.6;
    for (let x = 7; x < w; x += 32) { ctx.beginPath(); ctx.moveTo(x, h * 0.575); ctx.lineTo(x, h * 0.715); ctx.stroke(); }
    // grass tufts
    ctx.strokeStyle = 'rgba(33, 88, 58, .38)'; ctx.lineWidth = 1;
    for (let i = 0; i < 18; i += 1) {
      const gx = (((i * 67) % 100) / 100) * w, gy = h * 0.71 + (((i * 29) % 24) / 100) * h;
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + 1.6, gy - 4.5); ctx.stroke();
    }
    if (kind === 'mind') {
      ctx.fillStyle = '#8FBF7C';
      ctx.beginPath(); ctx.ellipse(w * 0.5, h * 0.41, w * 0.52, h * 0.13, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(90, 67, 38, .18)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(0, h * 0.41); ctx.lineTo(w, h * 0.41); ctx.stroke();
    }
    if (kind === 'timing') {
      const hours = data && Array.isArray(data.hours) ? data.hours : [];
      const pad = 5;
      ctx.fillStyle = 'rgba(255, 253, 244, .88)';
      ctx.beginPath(); ctx.roundRect(pad, pad, w - pad * 2, h - pad * 2, 8); ctx.fill();
      ctx.strokeStyle = 'rgba(185, 139, 85, .45)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(pad, pad, w - pad * 2, h - pad * 2, 8); ctx.stroke();
      const left = pad + 8, bottom = h - pad - 8, chartW = Math.max(10, w - pad * 2 - 16), chartH = Math.max(8, bottom - pad - 12);
      ctx.strokeStyle = 'rgba(33, 88, 58, .12)'; ctx.lineWidth = 1;
      for (let line = 0; line < 3; line += 1) {
        const y = pad + 8 + line * chartH / 2;
        ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + chartW, y); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(90, 67, 38, .28)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(left, bottom + 1); ctx.lineTo(left + chartW, bottom + 1); ctx.stroke();
      const count = hours.length || 12;
      const step = chartW / count;
      for (let i = 0; i < count; i += 1) {
        const hour = hours[i] || { key: i, winRate: 0.5, verdict: 'insufficient_evidence' };
        const rate = Number.isFinite(hour.winRate) ? hour.winRate : 0.5;
        const bh = Math.max(4, chartH * Math.max(0.08, Math.min(1, (rate - 0.25) / 0.55)));
        const x = left + i * step;
        ctx.fillStyle = hour.verdict === 'favorable' ? '#5C9B58' : hour.verdict === 'unfavorable' ? '#B3684D' : '#B98B55';
        ctx.globalAlpha = hour.key === (data && data.currentHour && data.currentHour.key) ? 1 : 0.66;
        ctx.beginPath(); ctx.roundRect(x + Math.max(1, step * 0.12), bottom - bh, Math.max(2, step * 0.68), bh, 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      return;
    }
    const bob = reduce() ? 0 : Math.sin(t / 760) * 1.4;
    if (kind === 'learned') {
      // Collected knowledge: an open field journal with pressed finds.
      const bw = Math.min(w * 0.42, 190), bh = Math.min(h * 0.74, 92);
      const bx = Math.min(w * 0.46, w - bw - 10), by = h * 0.13;
      ctx.save(); ctx.translate(bx, by); ctx.rotate(-0.03);
      ctx.fillStyle = 'rgba(48, 30, 10, .16)'; ctx.beginPath(); ctx.roundRect(4, 5, bw, bh, 6); ctx.fill();
      ctx.fillStyle = '#FFFDF4'; ctx.beginPath(); ctx.roundRect(0, 0, bw, bh, 6); ctx.fill();
      ctx.strokeStyle = 'rgba(90, 67, 38, .3)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.roundRect(0, 0, bw, bh, 6); ctx.stroke();
      ctx.strokeStyle = 'rgba(33, 88, 58, .28)'; ctx.lineWidth = 1;
      for (let line = 0; line < 4; line += 1) {
        const y = 20 + line * ((bh - 30) / 4);
        ctx.beginPath(); ctx.moveTo(14, y); ctx.lineTo(bw - 16, y); ctx.stroke();
      }
      ctx.fillStyle = '#6EAD68';
      for (let line = 0; line < 3; line += 1) { ctx.beginPath(); ctx.arc(9, 20 + line * ((bh - 30) / 4), 2, 0, Math.PI * 2); ctx.fill(); }
      // pressed leaf tucked into the page
      ctx.fillStyle = '#6EAD68';
      ctx.beginPath(); ctx.ellipse(bw - 34, bh - 24, 8, 4.5, -0.5, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#21583A'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(bw - 41, bh - 19); ctx.lineTo(bw - 27, bh - 29); ctx.stroke();
      ctx.restore();
      // ranger reading at the left
      ctx.save(); ctx.translate(w * 0.15, h * 0.74 + bob);
      ctx.fillStyle = 'rgba(33, 88, 58, .18)'; ctx.beginPath(); ctx.ellipse(0, 5, 12, 3.6, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#393a3d'; ctx.fillRect(-6.5, -2, 4.6, 11); ctx.fillRect(2, -2, 4.6, 11);
      ctx.fillStyle = '#21583A'; ctx.beginPath(); ctx.roundRect(-8, -15, 16, 14, 3); ctx.fill();
      ctx.fillStyle = '#D8A87E'; ctx.beginPath(); ctx.arc(0, -21, 6.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#8C6636'; ctx.beginPath(); ctx.arc(0, -23, 6.6, Math.PI, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#B98B55'; ctx.beginPath(); ctx.ellipse(0, -25, 9, 1.8, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      return;
    }
    if (kind === 'memory') {
      // A framed recap of a finished paper result.
      const fw = Math.min(w * 0.4, 180), fh = Math.min(h * 0.78, 100);
      const fx = Math.min(w * 0.44, w - fw - 12), fy = h * 0.1;
      ctx.save(); ctx.translate(fx, fy);
      ctx.fillStyle = 'rgba(48, 30, 10, .16)'; ctx.beginPath(); ctx.roundRect(4, 5, fw, fh, 8); ctx.fill();
      ctx.fillStyle = '#FFFDF4'; ctx.beginPath(); ctx.roundRect(0, 0, fw, fh, 8); ctx.fill();
      ctx.strokeStyle = '#B98B55'; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(0, 0, fw, fh, 8); ctx.stroke();
      ctx.save(); ctx.beginPath(); ctx.roundRect(6, 6, fw - 12, fh - 12, 5); ctx.clip();
      ctx.fillStyle = '#CFDFA9'; ctx.fillRect(6, 6, fw - 12, fh - 12);
      ctx.fillStyle = '#8FBF7C'; ctx.fillRect(6, fh * 0.56, fw - 12, fh);
      ctx.strokeStyle = '#B98B55'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(6, fh * 0.64); ctx.lineTo(fw - 6, fh * 0.64); ctx.stroke();
      // cow inside the frame
      ctx.save(); ctx.translate(fw * 0.6, fh * 0.58);
      ctx.fillStyle = '#FFF9E9'; ctx.beginPath(); ctx.ellipse(0, 0, 12, 7.5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#B98B55'; ctx.beginPath(); ctx.ellipse(-4, -4, 5.5, 3, -0.3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#EADFC5'; ctx.beginPath(); ctx.ellipse(10, -3, 5.4, 4.6, -0.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#393a3d'; ctx.fillRect(-7, 4, 3, 6.5); ctx.fillRect(4, 4, 3, 6.5);
      ctx.restore();
      ctx.restore();
      // replay stamp stays inside the frame's coordinate space
      ctx.fillStyle = 'rgba(33, 88, 58, .92)';
      ctx.beginPath(); ctx.roundRect(fw - 52, fh - 24, 44, 16, 4); ctx.fill();
      ctx.fillStyle = '#FFF9E9'; ctx.font = '700 8px Inter, system-ui, sans-serif'; ctx.textBaseline = 'middle'; ctx.fillText('REPLAY', fw - 45, fh - 16);
      ctx.restore();
      // ranger watching the old result
      ctx.save(); ctx.translate(w * 0.16, h * 0.75 + bob);
      ctx.fillStyle = '#393a3d'; ctx.fillRect(-6.5, -2, 4.6, 11); ctx.fillRect(2, -2, 4.6, 11);
      ctx.fillStyle = '#21583A'; ctx.beginPath(); ctx.roundRect(-8, -15, 16, 14, 3); ctx.fill();
      ctx.fillStyle = '#D8A87E'; ctx.beginPath(); ctx.arc(0, -21, 6.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#8C6636'; ctx.beginPath(); ctx.arc(0, -23, 6.6, Math.PI, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#B98B55'; ctx.beginPath(); ctx.ellipse(0, -25, 9, 1.8, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      return;
    }
    // ---------- observation scene: ranger + cow ----------
    // cow
    ctx.save();
    ctx.translate(w * (kind === 'mind' ? 0.74 : 0.66), h * (kind === 'mind' ? 0.24 : 0.62) + bob);
    if (kind === 'mind') ctx.scale(2, 2);
    ctx.fillStyle = 'rgba(48, 30, 10, .2)'; ctx.beginPath(); ctx.ellipse(0, 12, 22, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#FFF9E9'; ctx.beginPath(); ctx.ellipse(0, -8, 21, 12, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#B98B55'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(0, -8, 21, 12, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#B98B55'; ctx.beginPath(); ctx.ellipse(-7, -14, 9, 5, -0.3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#F3E8CF'; ctx.beginPath(); ctx.ellipse(17, -12, 9, 8, -0.2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#B98B55'; ctx.beginPath(); ctx.ellipse(17, -12, 9, 8, -0.2, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#D9C9A6'; ctx.fillRect(-13, 1, 5, 12); ctx.fillRect(8, 1, 5, 12);
    ctx.fillStyle = '#3B2A18'; ctx.beginPath(); ctx.arc(15, -15, 1.5, 0, Math.PI * 2); ctx.arc(20, -15, 1.5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    // ranger with a notebook
    ctx.save();
    ctx.translate(w * (kind === 'mind' ? 0.14 : kind === 'memory' ? 0.2 : 0.18), h * (kind === 'mind' ? 0.27 : 0.7) + bob);
    if (kind === 'mind') ctx.scale(2, 2);
    ctx.fillStyle = 'rgba(33, 88, 58, .22)'; ctx.beginPath(); ctx.ellipse(0, 8, 13, 4, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#393a3d'; ctx.fillRect(-7, -1, 5, 12); ctx.fillRect(2, -1, 5, 12);
    ctx.fillStyle = '#21583A'; ctx.beginPath(); ctx.roundRect(-9, -15, 18, 16, 3); ctx.fill();
    ctx.fillStyle = '#D8A87E'; ctx.beginPath(); ctx.arc(0, -22, 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#8C6636'; ctx.beginPath(); ctx.arc(0, -24, 7.2, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#B98B55'; ctx.beginPath(); ctx.ellipse(0, -27, 10, 2, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#B3684D'; ctx.beginPath(); ctx.roundRect(-6, -18, 12, 3, 1.5); ctx.fill();
    // notebook in hand
    ctx.save(); ctx.translate(11, -12); ctx.rotate(-0.22);
    ctx.fillStyle = '#FFFDF4'; ctx.beginPath(); ctx.roundRect(0, 0, 13, 10, 2); ctx.fill();
    ctx.strokeStyle = '#B98B55'; ctx.lineWidth = 1; ctx.beginPath(); ctx.roundRect(0, 0, 13, 10, 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(33, 88, 58, .55)'; ctx.beginPath(); ctx.moveTo(2.5, 3.5); ctx.lineTo(10.5, 3.5); ctx.moveTo(2.5, 6.5); ctx.lineTo(8.5, 6.5); ctx.stroke();
    ctx.restore();
    ctx.restore();
    if (kind === 'mind' && !reduce()) {
      const cx = w * 0.74, cy = h * 0.22;
      const half = Math.min(w, h) * 0.18;
      ctx.strokeStyle = 'rgba(201, 151, 63, .85)';
      ctx.lineWidth = 1.4;
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const x = cx + sx * half, y = cy + sy * half * 0.75;
        ctx.beginPath();
        ctx.moveTo(x, y + sy * -6);
        ctx.lineTo(x, y);
        ctx.lineTo(x + sx * -6, y);
        ctx.stroke();
      }
      const sweep = ((t / 1400) % 1);
      ctx.strokeStyle = 'rgba(110, 173, 104, .45)';
      ctx.beginPath();
      ctx.moveTo(cx - half, cy - half * 0.75 + sweep * half * 1.5);
      ctx.lineTo(cx + half, cy - half * 0.75 + sweep * half * 1.5);
      ctx.stroke();
      ctx.fillStyle = 'rgba(33, 88, 58, .9)';
      ctx.beginPath(); ctx.arc(cx + half - 2, cy - half * 0.75 + 2, 2.2, 0, Math.PI * 2); ctx.fill();
    }
    // soft attention sparks between ranger and cow
    if (!reduce() && kind === 'mind') {
      for (let i = 0; i < 2; i += 1) {
        const p = ((t / 1600) + i / 2) % 1;
        ctx.globalAlpha = (1 - p) * 0.7;
        ctx.fillStyle = '#C9973F';
        ctx.beginPath(); ctx.arc(w * 0.44 + p * w * 0.1, h * 0.5 - Math.sin(p * Math.PI) * 8, 1.8, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  /* Close-up portrait so the ranger is part of the menu, not the page behind it. */
  function drawPortrait(ctx, size, t) {
    const c = size / 2;
    ctx.clearRect(0, 0, size, size);
    const bg = ctx.createLinearGradient(0, 0, 0, size);
    bg.addColorStop(0, '#151827');
    bg.addColorStop(1, '#0B0D14');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, size, size);
    // shoulders
    ctx.fillStyle = '#2F6FB0';
    ctx.beginPath(); ctx.ellipse(c, size * 1.02, size * 0.42, size * 0.30, 0, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#255B93';
    ctx.beginPath(); ctx.ellipse(c, size * 1.02, size * 0.16, size * 0.20, 0, Math.PI, Math.PI * 2); ctx.fill();
    // neck
    ctx.fillStyle = '#B98A64';
    ctx.fillRect(c - size * 0.07, size * 0.60, size * 0.14, size * 0.14);
    // head
    ctx.fillStyle = '#D8A87E';
    ctx.beginPath(); ctx.arc(c, size * 0.47, size * 0.21, 0, Math.PI * 2); ctx.fill();
    // hair + hat
    ctx.fillStyle = '#3A2A1E';
    ctx.beginPath(); ctx.arc(c, size * 0.44, size * 0.215, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
    ctx.fillStyle = '#4A3524';
    ctx.beginPath(); ctx.ellipse(c, size * 0.31, size * 0.27, size * 0.055, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(c, size * 0.25, size * 0.15, size * 0.10, 0, Math.PI, Math.PI * 2); ctx.fill();
    // bandana
    ctx.fillStyle = '#C0453C';
    ctx.beginPath();
    ctx.moveTo(c - size * 0.20, size * 0.57);
    ctx.quadraticCurveTo(c, size * 0.67, c + size * 0.20, size * 0.57);
    ctx.lineTo(c + size * 0.16, size * 0.63);
    ctx.quadraticCurveTo(c, size * 0.71, c - size * 0.16, size * 0.63);
    ctx.closePath(); ctx.fill();
    // eyes, with a slow blink
    const blink = reduce() ? 1 : (Math.sin(t / 1600) > 0.985 ? 0.15 : 1);
    ctx.fillStyle = '#241A12';
    for (const dx of [-0.075, 0.075]) {
      ctx.beginPath(); ctx.ellipse(c + size * dx, size * 0.475, size * 0.022, size * 0.028 * blink, 0, 0, Math.PI * 2); ctx.fill();
    }
    // smile
    ctx.strokeStyle = '#8A5B3F'; ctx.lineWidth = Math.max(1, size * 0.014); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(c, size * 0.51, size * 0.07, 0.3, Math.PI - 0.3); ctx.stroke();
    // thinking glow above the hat
    const glow = reduce() ? 0.5 : 0.32 + Math.sin(t / 520) * 0.2;
    ctx.strokeStyle = `rgba(167,139,250,${glow})`; ctx.lineWidth = Math.max(1.2, size * 0.022);
    ctx.beginPath(); ctx.arc(c, size * 0.13, size * 0.075, 0, Math.PI * 2); ctx.stroke();
    // vignette
    const vig = ctx.createRadialGradient(c, size * 0.5, size * 0.2, c, size * 0.5, size * 0.72);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,.5)');
    ctx.fillStyle = vig; ctx.fillRect(0, 0, size, size);
  }

  let portrait = null;
  function mountPortrait() {
    const panel = $('rangerBrainPanel');
    if (!panel || panel.querySelector('.brain-portrait')) return;
    const header = panel.querySelector('header');
    if (!header) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'brain-portrait';
    canvas.setAttribute('aria-hidden', 'true');
    header.insertBefore(canvas, header.firstChild);
    portrait = canvas;
  }

  function paintPortrait(now) {
    if (!portrait) return;
    const size = portrait.clientWidth || 42;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const px = Math.max(42, Math.round(size * dpr));
    if (portrait.width !== px || portrait.height !== px) { portrait.width = px; portrait.height = px; }
    const ctx = portrait.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawPortrait(ctx, size, now);
  }

  const TAB_LABELS = { mind: 'My Brain', learned: 'Lessons', memory: 'Memories' };
  function compactTabLabels() {
    const panel = $('rangerBrainPanel');
    if (!panel) return;
    for (const button of panel.querySelectorAll('[data-tab]')) {
      const want = TAB_LABELS[button.dataset.tab];
      if (!want) continue;
      const label = button.querySelector('span:last-child');
      if (!label) continue;
      if (!button.title) button.title = (label.textContent || want).trim();
      if (label.textContent.trim() !== want) label.textContent = want;
    }
  }

  function mountScenes() {
    compactTabLabels();
    scenes.length = 0;
    // The card artwork uses the same ranger and cow as the game tutorial.
    // Keep the legacy canvases inert so their hand-drawn stand-ins cannot
    // reappear or consume animation frames behind the new artwork.
  }

  let sceneRaf = 0, sceneLastPaint = 0, sceneDirty = true;
  const SCENE_FRAME_MS = 50;

  function scenesVisible() {
    const panel = $('rangerBrainPanel');
    if (!panel || panel.hidden || document.hidden) return false;
    return scenes.some((scene) => scene.canvas.isConnected && scene.canvas.getClientRects().length > 0);
  }

  function paintScenes(now) {
    for (const scene of scenes) {
      if (!scene.canvas.isConnected || !scene.canvas.getClientRects().length) continue;
      const rect = scene.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      scene.w = Math.max(1, Math.round(rect.width));
      scene.h = Math.max(1, Math.round(rect.height));
      const w = scene.w, h = scene.h;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (scene.canvas.width !== w * dpr || scene.canvas.height !== h * dpr) {
        scene.canvas.width = w * dpr; scene.canvas.height = h * dpr;
      }
      const ctx = scene.canvas.getContext('2d');
      if (!ctx) continue;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawCowScene(ctx, w, h, now, scene.kind, scene.data);
    }
    paintPortrait(now);
    sceneDirty = false;
  }

  function loopScenes(now) {
    if (!scenesVisible()) { sceneRaf = 0; return; }
    if (!sceneLastPaint || now - sceneLastPaint >= SCENE_FRAME_MS) {
      sceneLastPaint = now;
      paintScenes(now);
    }
    sceneRaf = requestAnimationFrame(loopScenes);
  }

  function startScenes(force) {
    if (force) sceneDirty = true;
    if (!sceneRaf && scenesVisible()) sceneRaf = requestAnimationFrame(loopScenes);
  }

  window.addEventListener('zeronine:brain-report', (event) => {
    const data = (event && event.detail) || {};
    for (const scene of scenes) {
      if (scene.kind === 'timing') scene.data = { hours: data.hours || [], currentHour: data.currentHour || null };
    }
    const lessons = data.lessons || [];
    const signature = lessons.map((lesson) => String(lesson.id || lesson.topic || '') + ':' + String(lesson.validity || '') + ':' + String(lesson.finding || '').replace(/\\d+(?:[.,]\\d+)?%?/g, '#')).join('|');
    const changedLesson = lessons.find((lesson) => String(lesson.topic || '').toLowerCase().includes('time')) || lessons[0];
    noteLessonChange(signature, changedLesson);
    startScenes(true);
  });
  window.addEventListener('resize', () => { sceneDirty = true; startScenes(); }, { passive: true });

  /* ---------- sniper suggestion: tether + countdown + override info ---------- */
  let overlay = null, card = null, tether = null, snipeTimer = 0, snipeRaf = 0;
  let activeSuggestion = null;

  function ensureOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'brainSnipeOverlay';
    overlay.hidden = true;
    overlay.innerHTML = '<svg class="brain-tether" aria-hidden="true"><defs><linearGradient id="brainTetherGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#C9973F"/><stop offset="1" stop-color="#6EAD68"/></linearGradient></defs><path id="brainTetherPath" d="" fill="none" stroke="url(#brainTetherGrad)" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="6 6"/><circle id="brainTetherPulse" r="4.5"/></svg><div class="brain-snipe-card" role="status" aria-live="polite" data-open="false"><b id="brainSnipeTitle">Brain pick</b><span id="brainSnipeLine">Reading the herd...</span><span id="brainSnipeCount" class="brain-snipe-count">Scanning</span><span id="brainSnipeWhy" class="brain-snipe-why"></span><span id="brainSnipeRecord" class="brain-snipe-record"></span><button type="button" id="brainSnipeDetails" class="brain-snipe-details" aria-expanded="false">Why this cow</button><b class="brain-snipe-why-head">Why this cow</b><ul id="brainSnipeFactors" class="brain-snipe-factors" hidden></ul><span id="brainSnipeExec" class="brain-snipe-exec" hidden></span><i class="brain-snipe-bar"><i id="brainSnipeBarFill"></i></i></div>';
    document.body.appendChild(overlay);
    tether = $('brainTetherPath');
    card = overlay.querySelector('.brain-snipe-card');
    const details = $('brainSnipeDetails');
    if (details) {
      details.addEventListener('click', () => {
        const open = !card || card.dataset.open !== 'true';
        if (card) card.dataset.open = String(open);
        details.setAttribute('aria-expanded', String(open));
        details.textContent = open ? 'Hide reasons' : 'Why this cow';
        const host = $('brainSnipeFactors');
        if (host) host.hidden = false;
      });
    }
    return overlay;
  }

  function placeOverlay() {
    const api = bridge();
    if (!api || !activeSuggestion) return;
    const snap = api.snapshot();
    const target = snap.herd.find((cow) => cow.index === activeSuggestion.cowIndex);
    if (!target) { clearSuggestion(); return; }
    const x1 = snap.head.x, y1 = snap.head.y + 4, x2 = target.sx, y2 = target.sy - 28;
    const mid = Math.max(28, Math.min(110, Math.abs(x2 - x1) * 0.3));
    tether?.setAttribute('d', `M ${x1} ${y1} C ${x1 + mid} ${y1 - 40}, ${x2 - mid} ${y2 - 24}, ${x2} ${y2}`);
    const pulse = $('brainTetherPulse');
    if (pulse) { pulse.setAttribute('cx', String(x1)); pulse.setAttribute('cy', String(y1)); }
    if (!card) return;
    const cardW = card.offsetWidth || 224, cardH = card.offsetHeight || 132;
    const margin = 8;
    const clamp = (n, max) => Math.max(margin, Math.min(Math.max(margin, max), n));
    const visible = ['#rangerBrainPanel', '#breakTimer', '#rangerBrainGlyph', '#mobileControls', '#playerHud', '#healthDock']
      .map((selector) => document.querySelector(selector))
      .filter((el) => el && !el.hidden && el.getClientRects().length)
      .map((el) => el.getBoundingClientRect());
    // The selected cow and ranger are canvas drawings, so DOM collision
    // detection cannot see them. Reserve space around both explicitly.
    const radius = Math.max(38, 54 * (snap.zoom || 1));
    visible.push({ left: target.sx - radius, right: target.sx + radius, top: target.sy - radius, bottom: target.sy + radius });
    visible.push({ left: snap.head.x - 36, right: snap.head.x + 36, top: snap.head.y - 36, bottom: snap.feet.y + 28 });
    const positions = [
      [target.sx + radius + 12, target.sy - cardH / 2],
      [target.sx - radius - cardW - 12, target.sy - cardH / 2],
      [target.sx - cardW / 2, target.sy - radius - cardH - 12],
      [target.sx - cardW / 2, target.sy + radius + 12],
      [margin, margin], [innerWidth - cardW - margin, margin],
      [margin, innerHeight - cardH - margin], [innerWidth - cardW - margin, innerHeight - cardH - margin],
    ];
    let best = null;
    for (const [x, y] of positions) {
      const left = clamp(x, innerWidth - cardW - margin), top = clamp(y, innerHeight - cardH - margin);
      const overlap = visible.reduce((sum, box) => sum + Math.max(0, Math.min(left + cardW, box.right) - Math.max(left, box.left)) * Math.max(0, Math.min(top + cardH, box.bottom) - Math.max(top, box.top)), 0);
      const score = overlap * 100 + Math.hypot(left + cardW / 2 - target.sx, top + cardH / 2 - target.sy);
      if (!best || score < best.score) best = { left, top, score };
    }
    if (best) {
      card.style.left = best.left + 'px';
      card.style.top = best.top + 'px';
      card.style.transform = 'none';
    }
  }

  function suggestionReason(snipe) {
    const parts = [];
    if (snipe.reason) parts.push(String(snipe.reason));
    else if (snipe.limited) parts.push('Stake capped by your account limits.');
    if (Number(snipe.edge) > 0) parts.push('Fresh price and positive estimated edge.');
    else parts.push('Selected from the current live setups.');
    if (snipe.lessonIds?.length) parts.push('A checked lesson helped shape this suggestion.');
    return parts.join(' ');
  }

  // A matching note is shown only if its exact digit condition is visible now.
  // Core supplies the ranking and applied lesson IDs; this legacy detail is display only.
  function lessonContextForPick(pick, insights) {
    if (!pick || pick.status !== 'target' || !Array.isArray(insights)) return '';
    const digits = bridge()?.recentDigits?.(pick.symbol);
    if (!Array.isArray(digits)) return '';
    const direction = String(pick.kind || '').toLowerCase();
    const match = insights.find((lesson) => {
      const rule = lesson?.confirmedPattern, evidence = lesson?.patternEvidence;
      if (!rule || !evidence?.supported || ![2, 3].includes(Number(rule.count))) return false;
      if (lesson.marketSymbol !== pick.symbol || String(lesson.expectedDirection || '').toLowerCase() !== direction
          || Number(lesson.barrier) !== Number(pick.barrier)) return false;
      const recent = digits.slice(-Number(rule.count));
      return recent.length === Number(rule.count) && recent.every(digit => Number.isInteger(digit)
        && (rule.side === 'high' ? digit >= 5 && digit <= 9 : rule.side === 'low' && digit >= 0 && digit <= 4));
    });
    if (!match) return '';
    const count = Number(match.patternEvidence?.matched?.trades) || 0;
    return count ? 'Your ' + match.confirmedPattern.side + '-digit lesson matches now (' + count + ' past matches). It did not change this pick.'
      : 'Your ' + match.confirmedPattern.side + '-digit lesson matches now. Still learning from past trades; it did not change this pick.';
  }
  function renderSuggestion(snipe) {
    const left = Math.max(0, Math.ceil((snipe.until - performance.now()) / 1000));
    const watch = snipe.watch === true || snipe.status === 'watch';
    const title = $('brainSnipeTitle'), line = $('brainSnipeLine'), meta = $('brainSnipeCount'), why = $('brainSnipeWhy'), record = $('brainSnipeRecord'), fill = $('brainSnipeBarFill'), exec = $('brainSnipeExec');
    if (title) title.textContent = (watch ? 'WATCH ' : '') + String(snipe.kind || '') + ' ' + String(snipe.barrier ?? '');
    if (line) line.textContent = String(snipe.market || snipe.symbol || 'Market');
    const stake = Number(snipe.stake);
    const edge = Number(snipe.edge);
    if (meta) meta.textContent = watch
      ? 'No entry · edge ' + (Number.isFinite(edge) ? (edge >= 0 ? '+' : '') + (edge * 100).toFixed(1) + '%' : 'unavailable')
      : (stake > 0 ? 'Stake ' + stake.toFixed(2) : 'Stake blocked') + ' · ' + left + 's left';
    if (why) why.textContent = watch ? (snipe.reason || 'No positive edge yet; watching the closest setup.') : suggestionReason(snipe);
    if (record) {
      const row = snipe.record && typeof snipe.record === 'object' ? snipe.record : null;
      const total = Number(row && row.total) || 0;
      record.dataset.tone = total ? (Number(row.w) >= Number(row.l) ? 'good' : 'bad') : 'new';
      record.textContent = 'Modeled ' + (Number(snipe.p) * 100).toFixed(0) + '% · ' + (total
        ? 'observed ' + row.w + 'W/' + row.l + 'L here'
        : 'no finished games here yet');
    }
    if (exec) { exec.hidden = true; exec.textContent = ''; }
    if (fill) fill.style.width = watch ? '0%' : Math.max(0, Math.min(100, (left / 12) * 100)) + '%';
    card?.classList.toggle('is-watch', watch);
    card?.classList.toggle('is-blocked', watch ? false : !(stake > 0));
    renderFactors(snipe);
    placeOverlay();
  }

  function renderFactors(snipe) {
    const host = $('brainSnipeFactors');
    if (!host) return;
    const rows = Array.isArray(snipe.factors) ? snipe.factors : [];
    const shown = rows.slice(0, 4);
    const key = shown.map((f) => String(f.key) + ':' + String(f.value)).join('|');
    if (host.dataset.key === key) return;
    host.dataset.key = key;
    host.replaceChildren();
    if (!shown.length) { host.hidden = true; return; }
    host.hidden = false;
    for (const factor of shown) {
      const row = document.createElement('li');
      row.className = 'brain-snipe-factor';
      row.dataset.key = String(factor.key || '');
      if (factor.detail) row.title = String(factor.detail);
      const label = document.createElement('span');
      label.className = 'brain-snipe-factor-label';
      label.textContent = String(factor.label || '');
      const value = document.createElement('b');
      value.textContent = String(factor.value || '');
      row.append(label, value);
      host.appendChild(row);
    }
  }

  function clearSuggestion() {
    activeSuggestion = null;
    clearTimeout(snipeTimer);
    cancelAnimationFrame(snipeRaf);
    if (overlay) overlay.hidden = true;
    try { bridge()?.clearSnipe?.(); } catch {}
    const glyph = $('rangerBrainGlyph');
    glyph?.classList.remove('is-sniping');
  }

  function showSuggestion(snipe) {
    if (!snipe) return;
    ensureOverlay();
    const api = bridge();
    const snap = api?.snapshot?.();
    const cow = snap?.herd?.find((row) => row.index === snipe.cowId);
    const watch = snipe.watch === true || snipe.status === 'watch';
    activeSuggestion = { cowIndex: snipe.cowId, snipe, until: snipe.until };
    if (!watch) lastCall = { market: String(snipe.market || ''), kind: String(snipe.kind || '').toUpperCase(), barrier: String(snipe.barrier ?? ''), at: Date.now() };
    if (overlay) overlay.hidden = false;
    $('rangerBrainGlyph')?.classList.toggle('is-watching', watch);
    if (watch) $('rangerBrainGlyph')?.classList.remove('is-sniping');
    else $('rangerBrainGlyph')?.classList.add('is-sniping');
    renderSuggestion(snipe);
    const tick = () => {
      if (!activeSuggestion) return;
      const live = bridge()?.activeSnipe?.();
      if (!live) { clearSuggestion(); return; }
      renderSuggestion(live);
      snipeRaf = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(snipeRaf);
    snipeRaf = requestAnimationFrame(tick);
    clearTimeout(snipeTimer);
    snipeTimer = setTimeout(clearSuggestion, Math.max(0, snipe.until - performance.now()));
    try {
      const glyph = $('rangerBrainGlyph');
      glyph?.classList.remove('sniped');
      void glyph?.offsetWidth;
      glyph?.classList.add('sniped');
    } catch {}
  }

  let trainingCheckPending = false;
  function suggestionMode() { return 'normal'; }
  async function suggest() {
    if (suggestionMode() === 'normal') {
      const result = bridge()?.suggest?.();
      runCapture(result);
      return result;
    }
    if (trainingCheckPending) return;
    const account = currentAccount();
    if (!account) {
      runCapture({ status: 'none', reason: 'Connect your account and teach the Brain first.' });
      return;
    }
    trainingCheckPending = true;
    try {
      const response = await fetch('/api/ranger-brain/contributions', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) throw new Error('Training unavailable');
      const body = await response.json();
      // A response for a previous account must never unlock the current one.
      if (account !== currentAccount() || suggestionMode() !== 'training') return;
      if (body?.training?.unlocked !== true) {
        runCapture({ status: 'none', reason: 'Complete your Brain training goals to unlock suggestions.' });
        return;
      }
      const result = bridge()?.suggest?.();
      if (result && result.status === 'target') result.lessonContext = lessonContextForPick(result, body?.insights);
      runCapture(result);
      return result;
    } catch {
      if (account === currentAccount()) runCapture({ status: 'none', reason: 'Could not check your Brain goals. Try again.' });
    } finally {
      trainingCheckPending = false;
    }
  }

  window.__zeronineBrainSuggest = suggest;

  /* ---------- room state: learning + replay ---------- */
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.source !== parent) return;
    const m = e.data || {};
    if (m.type !== 'zeronine:room-state') return;
    syncAccount();
    const s = m.state || {};
    const trades = Array.isArray(s.trades) ? s.trades : [];
    for (const trade of trades) {
      if (!trade || !['won', 'lost'].includes(String(trade.status))) continue;
      noteLearning(trade);
    }

  });

  async function refreshThinking() {
    if ($('brainPaneThinking')?.hidden === false || ($('rangerBrainPanel') && !$('rangerBrainPanel').hidden)) {
      const report = await fetchReport();
      renderThinking(report);
    }
  }

  /* ---------- brain snipe automation toggle ---------- */
  function wireAutoSnipe() {
    const box = $('rangerBrainAutoSnipe');
    if (!box) return;
    try {
      box.checked = localStorage.getItem('ranger-brain-auto-snipe') === '1';
      bridge()?.setAutoSnipe?.(box.checked);
    } catch {}
    box.addEventListener('change', () => {
      try { localStorage.setItem('ranger-brain-auto-snipe', box.checked ? '1' : '0'); } catch {}
      bridge()?.setAutoSnipe?.(box.checked);
      if (box.checked) {
        $('rangerBrainGlyph')?.classList.add('is-sniping');
      } else {
        $('rangerBrainGlyph')?.classList.remove('is-sniping');
      }
    });
  }

  function trimDuplicateNotes() {
    const panel = $('rangerBrainPanel');
    if (!panel) return;
    let seen = false;
    for (const note of panel.querySelectorAll('p')) {
      const text = (note.textContent || '').trim().toLowerCase();
      if (!/not (a )?(permission|trade permission|financial advice)|not permission to trade/.test(text)) continue;
      if (seen) { note.hidden = true; continue; }
      seen = true;
    }
  }

  function hideLearningBubble() {
    const bubble = $('rangerBrainBubble');
    if (!bubble) return;
    const text = (bubble.textContent || '').trim().toLowerCase();
    if (/still learning|collecting paper|not loaded|watching and learning/.test(text)) {
      bubble.hidden = true;
      bubble.dataset.visible = 'false';
    }
  }

  function wakeGlyph() {
    const glyph = $('rangerBrainGlyph');
    if (!glyph) return;
    glyph.classList.add('brain-waking');
    setTimeout(() => glyph.classList.remove('brain-waking'), 2600);
  }

  window.addEventListener('zeronine:brain-connection', (event) => {
    const connected = Boolean(event && event.detail && event.detail.connected);
    const glyph = $('rangerBrainGlyph');
    if (glyph) glyph.classList.toggle('is-live', connected);
    if (!connected) hideLearningBubble();
  });

  /* ---------- late entry: a game beat instead of an error ---------- */
  const REFLEX_KEY = 'ranger-brain-reflex-v1';
  function reflexRead() {
    try {
      const raw = JSON.parse(localStorage.getItem(REFLEX_KEY) || '{}');
      return { saves: Number(raw.saves) || 0, streak: Number(raw.streak) || 0, best: Number(raw.best) || 0, points: Number(raw.points) || 0 };
    } catch { return { saves: 0, streak: 0, best: 0, points: 0 }; }
  }
  function reflexWrite(state) {
    try { localStorage.setItem(REFLEX_KEY, JSON.stringify(state)); } catch {}
  }
  function reflexGrade(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return { key: 'save', label: 'SAVED' };
    if (ms <= 2500) return { key: 'snap', label: 'SNAP' };
    if (ms <= 5500) return { key: 'quick', label: 'QUICK' };
    if (ms <= 9500) return { key: 'late', label: 'LATE' };
    return { key: 'slow', label: 'TOO SLOW' };
  }
  function showReflex(detail) {
    const code = String((detail && detail.code) || 'changed');
    const saved = code !== 'held';
    const grade = reflexGrade(Number(detail && detail.reactionMs));
    const state = reflexRead();
    let gain = 0;
    if (saved) {
      gain = 10 + (grade.key === 'snap' ? 5 : grade.key === 'quick' ? 3 : 0);
      state.saves += 1;
      state.streak += 1;
      state.points += gain;
      state.best = Math.max(state.best, state.streak);
      reflexWrite(state);
    }
    // Visual entry status and its accessible explanation are rendered by the
    // shared status indicator; a held setup is not a confirmed order.
  }
  window.addEventListener('zeronine:brain-late-entry', (event) => {
    try { showReflex((event && event.detail) || {}); } catch {}
  });

  /* ---------- capture scan ---------- */
  let scanEl = null, scanNote = null;
  const scanTimers = new Set();
  function scanLater(fn, ms) { const id = setTimeout(() => { scanTimers.delete(id); try { fn(); } catch {} }, ms); scanTimers.add(id); return id; }
  function clearScanTimers() { for (const id of scanTimers) clearTimeout(id); scanTimers.clear(); }
  function ensureScan() {
    if (scanEl && scanEl.isConnected) return scanEl;
    scanEl = document.createElement('div');
    scanEl.className = 'brain-scan';
    scanEl.hidden = true;
    scanEl.setAttribute('aria-hidden', 'true');
    scanEl.innerHTML = '<span class="scan-frame"></span><span class="scan-ring"></span><span class="scan-line"></span><span class="scan-dot"></span><span class="scan-corner tl"></span><span class="scan-corner tr"></span><span class="scan-corner bl"></span><span class="scan-corner br"></span>';
    document.body.appendChild(scanEl);
    scanNote = document.createElement('div');
    scanNote.id = 'brainScanNote';
    scanNote.hidden = true;
    scanNote.setAttribute('role', 'status');
    const title = document.createElement('b');
    const body = document.createElement('span');
    scanNote.append(title, body);
    document.body.appendChild(scanNote);
    return scanEl;
  }
  function glyphPoint() {
    const glyph = $('rangerBrainGlyph');
    const rect = glyph ? glyph.getBoundingClientRect() : null;
    if (rect && rect.width) return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    return { x: innerWidth / 2, y: innerHeight * 0.6 };
  }
  function scanOrigin() {
    const panel = $('rangerBrainPanel');
    const rect = panel && !panel.hidden ? panel.getBoundingClientRect() : null;
    if (!rect) return glyphPoint();
    if (innerWidth > 900) {
      // Sideways journal: sweep the open pasture beside it.
      return { x: Math.min(innerWidth - 70, Math.max(rect.right + 60, innerWidth * 0.68)), y: innerHeight * 0.42 };
    }
    // Phone sheet: sweep the sky above the sheet.
    return { x: innerWidth / 2, y: Math.max(56, Math.min(rect.top - 58, innerHeight * 0.28)) };
  }
  function placeScan(point, size) {
    const el = ensureScan();
    el.style.left = point.x + 'px';
    el.style.top = point.y + 'px';
    if (Number.isFinite(size)) { el.style.width = size + 'px'; el.style.height = size + 'px'; }
    return el;
  }
  function showScanNote(title, text) {
    if (typeof window.notify !== 'function') return;
    if (typeof window.notify.event === 'function') window.notify.event({ type: 'research', title, message: text, ms: 5200 });
    else window.notify(title + ': ' + text);
  }
  function hideScan(delay) {
    const el = ensureScan();
    scanLater(() => { el.classList.remove('show'); el.hidden = true; el.dataset.phase = ''; }, delay || 380);
  }
  function runCapture(result) {
    const api = bridge();
    const el = ensureScan();
    clearScanTimers();
    const find = $('brainFindCow');
    if (find) find.dataset.scanning = 'true';
    if (scanNote) { scanNote.classList.remove('show'); scanNote.hidden = true; }
    el.style.width = '56px';
    el.style.height = '56px';
    el.dataset.phase = 'sweep';
    placeScan(scanOrigin());
    el.hidden = false;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    scanLater(() => {
      if (find) delete find.dataset.scanning;
      if (result && (result.status === 'target' || result.status === 'watch')) {
        const snap = api?.snapshot?.() || { herd: [] };
        const target = (snap.herd || []).find((cow) => cow.index === result.cowId);
        if (target) placeScan({ x: target.sx, y: target.sy - 16 }, 104);
        el.dataset.phase = 'lock';
        showSuggestion(result);
        hideScan(1100);
      } else {
        // A fresh scan that finds nothing must not leave the old pick on screen.
        clearSuggestion();
        el.dataset.phase = 'empty';
        showScanNote('No qualifying cow', (result && result.reason) || 'The brain has no defensible pick right now.');
        const glyph = $('rangerBrainGlyph');
        if (glyph) { glyph.classList.remove('no-pick'); void glyph.offsetWidth; glyph.classList.add('no-pick'); }
        hideScan(1200);
      }
    }, reduce() ? 0 : 420);
  }

  /* ---------- overview card interactions ---------- */
  function setSuggestionOpen(open) {
    const cardEl = $('brainSuggestionCard');
    const button = $('brainHeroWhyToggle');
    if (!cardEl || !button) return;
    cardEl.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    button.textContent = open ? 'Hide reason' : 'Why this state?';
  }

  function toggleLessonCard(cardEl, force) {
    if (!cardEl) return;
    const button = cardEl.querySelector('.brain-lesson-summary');
    const body = cardEl.querySelector('.brain-lesson-body');
    if (!button || !body) return;
    const open = typeof force === 'boolean' ? force : body.hidden;
    body.hidden = !open;
    cardEl.dataset.open = String(open);
    button.setAttribute('aria-expanded', String(open));
    const see = button.querySelector('.brain-lesson-see');
    if (see) see.textContent = open ? 'Hide why' : 'See why';
  }

  function openLessons(lessonIndex) {
    $('brainTabLearned')?.click();
    if (lessonIndex == null || lessonIndex === '') return;
    requestAnimationFrame(() => {
      const cardEl = document.querySelector('.brain-lesson-card[data-lesson-index="' + String(lessonIndex) + '"]');
      if (!cardEl) return;
      toggleLessonCard(cardEl, true);
      cardEl.scrollIntoView({ block: 'nearest', behavior: reduce() ? 'auto' : 'smooth' });
    });
  }

  function showHourDetail(barEl) {
    const host = $('brainHourDetail');
    if (!host || !barEl) return;
    const outcomes = Number(barEl.dataset.outcomes) || 0;
    const rate = barEl.dataset.winRate === '' ? null : Number(barEl.dataset.winRate);
    const heading = document.createElement('b');
    heading.textContent = (barEl.dataset.label || 'This hour') + ' · ' + outcomes + ' settled paper result' + (outcomes === 1 ? '' : 's');
    const line = document.createElement('span');
    if (!outcomes) {
      line.textContent = ' No finished practice games in this hour yet.';
    } else {
      const verdict = plainVerdict(barEl.dataset.verdict);
      line.textContent = ' ' + (Number.isFinite(rate) ? pct(rate) + ' paper wins. ' : '') + verdict + '. ' + (barEl.dataset.reason || 'Each hour is judged only on its own results.');
    }
    host.replaceChildren(heading, line);
    host.hidden = false;
    for (const button of document.querySelectorAll('#brainWindowHours .brain-hour-bar')) {
      button.setAttribute('aria-pressed', 'false');
    }
    barEl.setAttribute('aria-pressed', 'true');
  }

  function wireOverviewInteractions() {
    $('brainHeroWhyToggle')?.addEventListener('click', () => {
      setSuggestionOpen($('brainSuggestionCard')?.hidden !== false);
    });
    $('brainLearningCard')?.addEventListener('click', () => openLessons(null));
    $('brainLearningCard')?.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      openLessons(null);
    });
    $('brainDiscoveryCard')?.addEventListener('click', () => {
      const index = $('brainDiscoveryCard')?.dataset.lessonIndex;
      openLessons(index === '' ? null : index);
    });
    $('brainDiscoveryCard')?.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      const index = $('brainDiscoveryCard')?.dataset.lessonIndex;
      openLessons(index === '' ? null : index);
    });
    $('brainPatternsMore')?.addEventListener('click', () => openLessons(null));
    $('brainWindowHours')?.addEventListener('click', (event) => {
      const barEl = event.target.closest && event.target.closest('.brain-hour-bar');
      if (barEl) showHourDetail(barEl);
    });
    $('brainLessons')?.addEventListener('click', (event) => {
      const button = event.target.closest && event.target.closest('.brain-lesson-summary');
      if (!button) return;
      toggleLessonCard(button.closest('.brain-lesson-card'));
    });
  }

  function currentAccount() {
    try { return String(bridge()?.account?.() ?? ''); } catch { return ''; }
  }
  let learnedAccount = null;
  function syncAccount() {
    const account = currentAccount();
    if (account === learnedAccount) return;
    learnedAccount = account;
    renderLearnedCards(true);
  }
  function wireFindCow() {
    $('brainFindCow')?.addEventListener('click', () => { suggest(); });
  }

  function init() {
    mountScenes();
    wireFindCow();
    wireOverviewInteractions();
    syncAccount();
    renderLearnedCards(true);
    compactTabLabels();
    wakeGlyph();
    hideLearningBubble();
    const bubble = $('rangerBrainBubble');
    if (bubble) new MutationObserver(hideLearningBubble).observe(bubble, { childList: true, characterData: true, subtree: true });
    refreshThinking();
    wireAutoSnipe();
    trimDuplicateNotes();
    try { startForecastBoard(); } catch (err) { console.warn('Forecast board unavailable', err); }
    document.addEventListener('click', (e) => {
      const t = e.target;
      if (t && t.closest && (t.closest('#rangerBrainGlyph') || t.closest('#brainTabThinking') || t.closest('[data-tab="thinking"]'))) {
        setTimeout(refreshThinking, 120);
      }
    }, true);
    // A right-click anywhere else on the brain glyph opens the menu; the
    // runtime handles that, so only keep the menu state in sync here.
    const panel = $('rangerBrainPanel');
    if (panel) {
      for (const button of panel.querySelectorAll('[data-tab]')) {
        button.addEventListener('click', () => {
          const bodyEl = panel.querySelector('.ranger-brain-body');
          if (bodyEl) bodyEl.scrollTop = 0;
          startScenes(true);
        });
      }
      new MutationObserver(() => {
        const open = !panel.hidden;
        document.body?.classList?.toggle('brain-zoomed', open);
        if (open) {
          startScenes(true);
          syncAccount();
          try { startForecastBoard(); } catch {}
        } else {
          clearSuggestion();
        }
      }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    }
  }

  /* ---------- 40-contract forecast board (shared Core engine) ---------- */
  let forecastTimer = 0;

  function forecastRow(label, forecast) {
    const row = document.createElement('div');
    row.className = 'brain-forecast-row';
    const name = document.createElement('span');
    name.className = 'brain-forecast-name';
    name.textContent = label;
    const probability = document.createElement('b');
    probability.textContent = forecast ? (Number(forecast.probability) * 100).toFixed(1) + '%' : '--';
    const edge = document.createElement('small');
    if (!forecast) {
      row.dataset.verdict = 'flat';
      edge.textContent = 'no forecast';
      edge.dataset.tone = 'new';
    } else {
      // Colour and wording come from the server's one classification; the
      // probability is shown separately and never decides the tone.
      const tone = String(forecast.quality || 'analysing');
      const fair = Number(forecast.baseProbability);
      const prefix = tone === 'strong' ? 'STRONG' : tone === 'weak' ? 'WEAK' : tone === 'watch' ? 'WATCH' : tone === 'stale' ? 'STALE' : 'ANALYSING';
      const parts = [prefix];
      if (Number.isFinite(fair)) parts.push('fair ' + (fair * 100).toFixed(0) + '%');
      if (Number.isFinite(forecast.edge)) parts.push((forecast.payoutSource === 'live_quote' ? 'verified edge ' : 'est. edge ') + (forecast.edge >= 0 ? '+' : '') + (forecast.edge * 100).toFixed(1) + '%');
      else if (forecast.payoutSource === 'none') parts.push('quote needed');
      edge.textContent = parts.join(' · ');
      edge.dataset.tone = tone === 'strong' ? 'bet' : tone === 'weak' ? 'bad' : tone === 'watch' ? 'good' : 'new';
      row.dataset.verdict = tone === 'strong' ? 'green' : tone === 'weak' ? 'red' : 'flat';
    }
    row.title = forecast ? String(forecast.reason || '') : 'Waiting for enough market data.';
    row.append(name, probability, edge);
    return row;
  }

  /* Last 20 digits: what actually keeps repeating right now, and by how much
     it beats the 10% fair share. Read-only, straight from the live feed. */
  function renderRecentEdge(forecasts) {
    const node = $('brainRecentEdge');
    if (!node) return;
    const api = bridge();
    if (!api || typeof api.recentWindow !== 'function') { node.hidden = true; return; }
    const market = String((forecasts[0] && forecasts[0].market) || '');
    const window = api.recentWindow(market, 20);
    const digits = window && Array.isArray(window.digits) ? window.digits : [];
    if (!market || digits.length < 5) { node.hidden = true; return; }
    node.hidden = false;
    const counts = Array.from({ length: 10 }, () => 0);
    for (const digit of digits) counts[digit]++;
    const hottest = counts.reduce((best, count, digit) => count > counts[best] ? digit : best, 0);
    const cold = counts.reduce((best, count, digit) => count < counts[best] ? digit : best, 0);
    const even = digits.reduce((sum, digit) => sum + (digit % 2 === 0 ? 1 : 0), 0);
    const share = counts[hottest] / digits.length;
    const gap = share - .1;
    node.dataset.verdict = gap >= .05 ? 'green' : gap <= -.05 ? 'red' : 'flat';
    const head = document.createElement('b');
    head.textContent = 'LAST 20 · ' + market;
    const line = document.createElement('span');
    line.textContent = 'hottest ' + hottest + ' ×' + counts[hottest] + ' (' + (share * 100).toFixed(0) + '%' +
      ', ' + (gap >= 0 ? '+' : '') + (gap * 100).toFixed(0) + ' pts vs 10%) · coldest ' + cold + ' ×' + counts[cold] +
      ' · even ' + even + '/' + digits.length + ' · ' + (even >= digits.length - even ? 'Even leads' : 'Odd leads');
    const hint = document.createElement('small');
    hint.textContent = gap >= .05
      ? 'Digits repeat more than fair odds: Matches ' + hottest + ' is the favoured repeat, Differs ' + hottest + ' the fade.'
      : gap <= -.05
        ? 'Digits repeat less than fair odds: Differs ' + hottest + ' is favoured, Matches ' + hottest + ' is the fade.'
        : 'The last 20 digits are close to fair; no digit stands out yet.';
    node.replaceChildren(head, line, hint);
  }

  function renderForecastBoard() {
    const board = $('brainForecastBoard');
    if (!board) return;
    const api = bridge();
    if (!api || typeof api.forecastBoard !== 'function') return;
    const data = api.forecastBoard();
    if (!data) return;
    const ranking = data.ranking || {};
    const statusText = String(data.status || 'analysing').replace(/_/g, ' ').toUpperCase();
    const status = $('brainForecastStatus'), reason = $('brainForecastReason');
    // A priced opportunity is named as one; otherwise the board reports the
    // live green/red split so it never reads as a bare hold.
    const tones = ranking.tones || {};
    const strong = Number(tones.strong || 0), weak = Number(tones.weak || 0), watch = Number(tones.watch || 0);
    const live = strong + weak + watch > 0;
    const statusLabel = live ? strong + ' STRONG · ' + weak + ' WEAK · ' + watch + ' WATCH' : statusText;
    if (status) { status.textContent = statusLabel; status.dataset.state = String(data.status || ''); }
    if (reason) reason.textContent = String(data.reason || ranking.reason || 'Waiting for the first ticks.');
    const best = $('brainForecastBest');
    if (best) {
      best.replaceChildren();
      const contractName = (pick) => {
        const kind = String(pick.kind || '');
        if (kind === 'matches') return 'Matches ' + pick.barrier;
        if (kind === 'differs') return 'Differs ' + pick.barrier;
        if (kind === 'over' || kind === 'under') return (kind === 'over' ? 'Over ' : 'Under ') + pick.barrier;
        return kind === 'even' ? 'Even' : 'Odd';
      };
      const picks = [
        ['BEST OVERALL', ranking.bestOverall || ranking.best],
        ['BEST EVEN', ranking.bestEven],
        ['BEST ODD', ranking.bestOdd],
        ['BEST MATCH', ranking.bestMatch || ranking.bestMatches],
        ['BEST DIFFER', ranking.bestDiffer || ranking.bestDiffers],
        ['BEST OVER', ranking.bestOver],
        ['BEST UNDER', ranking.bestUnder],
      ];
      const head = document.createElement('b');
      head.textContent = picks.some(([, pick]) => pick) ? 'Best across every market' : 'No qualified opportunity yet';
      best.dataset.state = picks.some(([, pick]) => pick) ? 'opportunity' : 'none';
      best.append(head);
      for (const [label, pick] of picks) {
        const line = document.createElement('span');
        line.dataset.tone = pick ? String(pick.quality || 'watch') : 'analysing';
        line.textContent = pick
          ? label + ' · ' + (pick.display || pick.market) + ' · ' + contractName(pick) + ' · ' +
            (Number(pick.probability) * 100).toFixed(1) + '% · ' +
            (pick.payoutSource === 'live_quote' && Number.isFinite(pick.edge)
              ? 'verified edge ' + (Number(pick.edge) * 100).toFixed(1) + '%'
              : 'edge unverified')
          : label + ' · no qualified market';
        line.title = pick ? String(pick.reason || '') : 'No market currently meets the signal requirements.';
        best.append(line);
      }
      if (!picks.some(([, pick]) => pick)) {
        const note = document.createElement('span');
        note.textContent = String(ranking.reason || data.reason || 'Forecasts are still building.');
        best.append(note);
      }
    }
    const forecasts = Array.isArray(data.forecasts) ? data.forecasts : [];
    renderRecentEdge(forecasts);
    renderPipelineDiag(data);
    const groups = $('brainForecastGroups');
    if (!groups) return;
    const families = [
      ['overUnder', 'Over / Under', ['over', 'under']],
      ['parity', 'Even / Odd', ['even', 'odd']],
      ['matches', 'Matches', ['matches']],
      ['differs', 'Differs', ['differs']],
    ];
    const bestOf = (kinds) => (Array.isArray(ranking.ranked) ? ranking.ranked : forecasts)
      .filter((f) => kinds.includes(f.kind) && f.status !== 'stale_market' && f.status !== 'insufficient_data' &&
        (f.quality === 'strong' || f.quality === 'watch'))
      [0] || null;
    const calibration = ranking.calibration || null;
    const key = [statusText, String(ranking.reason || ''), String(ranking.total || 0), String(ranking.actionable || 0), String(strong) + '/' + String(weak) + '/' + String(watch),
      String(calibration?.settled ?? ''), String(calibration?.wins ?? '')].join('|');
    if (groups.dataset.key === key) return;
    groups.dataset.key = key;
    groups.replaceChildren();
    for (const [id, label, kinds] of families) {
      const group = document.createElement('div');
      group.className = 'brain-forecast-group';
      group.dataset.family = id;
      const title = document.createElement('b');
      title.textContent = label;
      const count = document.createElement('small');
      count.textContent = forecasts.filter((f) => kinds.includes(f.kind)).length + ' forecasts';
      group.append(title, count);
      const rankingPick = id === 'overUnder' ? ranking.bestOverUnder : id === 'parity' ? ranking.bestEvenOdd : id === 'matches' ? ranking.bestMatches : ranking.bestDiffers;
      const pick = rankingPick || bestOf(kinds);
      group.append(forecastRow(pick ? 'Best ' + pick.label : 'No priced contract', pick));
      const opportunity = forecasts.filter((f) => kinds.includes(f.kind) && f.actionable)[0];
      if (opportunity) group.append(forecastRow('Actionable ' + opportunity.label + ' · ' + opportunity.display, opportunity));
      groups.append(group);
    }
    if (calibration && Number(calibration.settled) > 0) {
      const note = document.createElement('p');
      note.className = 'brain-forecast-calibration';
      note.textContent = 'Scored ' + calibration.settled + ' finished forecasts · hit rate ' +
        (Number(calibration.accuracy) * 100).toFixed(1) + '% vs ' + (Number(calibration.expectedAccuracy) * 100).toFixed(1) +
        '% expected · Brier ' + Number(calibration.brier).toFixed(3);
      groups.append(note);
    }
  }

  /* Visible pipeline evidence: feed, tick age, snapshots, forecasts,
     actionable count, engine version, last publication and the exact reason a
     contract is not tradeable. */
  function renderPipelineDiag(data) {
    const node = $('brainPipelineDiag');
    if (!node) return;
    const ranking = data.ranking || {};
    const forecasts = Array.isArray(data.forecasts) ? data.forecasts : [];
    const feed = data.feed || null;
    const tickAge = feed && Number.isFinite(Number(feed.tickAgeMs)) ? Number(feed.tickAgeMs) : null;
    const published = Number.isFinite(Number(data.publishedAt)) ? Math.max(0, Date.now() - Number(data.publishedAt)) : null;
    const markets = feed && Number.isFinite(Number(feed.markets)) ? Number(feed.markets) : (Number.isFinite(Number(data.markets)) ? Number(data.markets) : 0);
    const actionable = Number.isFinite(Number(ranking.actionable)) ? Number(ranking.actionable) : 0;
    const reason = forecasts.length
      ? String(data.reason || ranking.reason || 'forecasts published; no priced edge yet')
      : 'no sequenced market tick has arrived yet, so there is nothing to forecast';
    node.textContent = [
      'feed ' + (feed ? (feed.connected ? 'live' : 'no fresh tick') : 'waiting for the first publication') +
        (tickAge !== null ? ' · latest tick ' + (tickAge / 1000).toFixed(1) + 's ago' : ''),
      markets + ' markets · ' + forecasts.length + ' forecasts · ' + actionable + ' actionable',
      'engine ' + (data.engineVersion || data.policy || 'unknown') +
        (published !== null ? ' · published ' + (published / 1000).toFixed(1) + 's ago' : ' · not published yet'),
      'tones: ' + Number(ranking.tones?.strong || 0) + ' strong · ' + Number(ranking.tones?.weak || 0) + ' weak · ' +
        Number(ranking.tones?.watch || 0) + ' watch · ' + Number(ranking.tones?.analysing || 0) + ' analysing · ' +
        Number(ranking.tones?.stale || 0) + ' stale',
      'WAIT: ' + reason,
    ].join('\n');
  }

  function mountForecastBoard() {
    const mind = $('brainPaneMind');
    if (!mind || $('brainForecastBoard')) return;
    const section = document.createElement('section');
    section.id = 'brainForecastBoard';
    section.className = 'brain-forecast-board';
    section.setAttribute('aria-label', 'Contract forecasts');
    const head = document.createElement('header');
    head.className = 'brain-forecast-head';
    const title = document.createElement('strong');
    title.textContent = '40 CONTRACT FORECASTS';
    const status = document.createElement('span');
    status.id = 'brainForecastStatus';
    status.className = 'brain-forecast-status';
    status.textContent = 'ANALYSING';
    head.append(title, status);
    const reason = document.createElement('p');
    reason.id = 'brainForecastReason';
    reason.className = 'brain-forecast-reason';
    reason.textContent = 'Waiting for the Core forecast board.';
    const diag = document.createElement('pre');
    diag.id = 'brainPipelineDiag';
    diag.className = 'brain-pipeline-diag';
    diag.textContent = 'Waiting for the first Core publication.';
    const best = document.createElement('div');
    best.id = 'brainForecastBest';
    best.className = 'brain-forecast-best';
    best.dataset.state = 'none';
    const groups = document.createElement('div');
    groups.id = 'brainForecastGroups';
    groups.className = 'brain-forecast-groups';
    const recent = document.createElement('div');
    recent.id = 'brainRecentEdge';
    recent.className = 'brain-recent-edge';
    recent.hidden = true;
    section.append(head, reason, diag, best, recent, groups);
    mind.insertBefore(section, mind.firstChild);
    renderForecastBoard();
  }

  function startForecastBoard() {
    mountForecastBoard();
    renderForecastBoard();
    clearInterval(forecastTimer);
    forecastTimer = setInterval(() => {
      const panel = $('rangerBrainPanel');
      if (!panel || panel.hidden) return;
      renderForecastBoard();
    }, 2000);
  }

  function boot() {
    try { init(); } catch (err) { console.warn('Ranger Brain visuals unavailable', err); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();



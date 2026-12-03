import { CoreRuntime } from '../core/coreRuntime.ts';
import { CORE_MIN_FORECAST_SAMPLES, evaluateCoreQuote, type CoreDecision } from '../core/predictionEngine.ts';
import { classifyCoreForecast } from '../core/signalQuality.ts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { WebSocket } from 'ws';
import type { DerivPrivateClient } from '../deriv/privateClient.ts';
import { PlayerClients } from '../execution/playerClients.ts';
import { MultiplayerStore } from '../execution/multiplayerStore.ts';
import type { MarketRegistry } from '../core/marketState.ts';
import { buildRecoveryContext, riskCheck } from '../strategy/risk.ts';
import { getSettings } from '../db/store.ts';
import { estimateWinRate, winDigits, getPrecision } from '../core/digitMath.ts';
import { isOwner } from './access.ts';
import { getSession } from '../db/store.ts';
import { resolveStoredToken } from '../deriv/oauth.ts';

type Direction = 'over' | 'under';
type DigitKind = Direction | 'even' | 'odd' | 'matches' | 'differs';
type CowDisplay = { edge: number | null; confidence: number | null; shownAt: number; brainPick: boolean; shotTick: { quote: number; digit: number; epoch: number } | null };
type Order = { market: string; direction: DigitKind; barrier: number; stake: number; minEdge: number; minProbability: number; cowDisplay?: CowDisplay | null; source?: 'manual' | 'auto' | 'brain'; coreDecision?: CoreDecision | null; forecastProbability?: number | null };
/** Every rejection names the real reason so the room never shows a bare WAIT. */
type TradeFailureCode = 'insufficient_balance' | 'broker_rejection' | 'invalid_parameters' | 'market_unavailable' |
  'connection_failure' | 'quote_unavailable' | 'application_restriction' | 'automation_disabled' |
  'stale_market' | 'insufficient_data' | 'no_forecast' | 'below_min_edge' | 'below_min_probability' |
  'quote_changed' | 'risk_blocked' | 'open_contract' | 'account_unavailable' | 'quote_expired';
type Preview = { accountId: string; order: Order; ask: number; payout: number; edge: number; expiresAt: number; mode: 'demo' | 'real' };
type Event = { type: 'balance' | 'trade'; accountId: string; [key: string]: unknown };

export function registerPlayerTrading(app: FastifyInstance, store: MultiplayerStore, registry: MarketRegistry): void {
  const core = new CoreRuntime(registry, store.coreEvidence);
  app.addHook('onClose', async () => core.close());
  const previews = new Map<string, Preview>();
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const publish = (event: Event): void => { for (const send of listeners.get(event.accountId) ?? []) send(event); };
  const clients = new PlayerClients((accountId, balance) => publish({ type: 'balance', accountId, balance }));
  const monitors = new Map<string, NodeJS.Timeout>();
  const rangerArms = new Map<string, number>();
  const rangerRuns = new Map<string, RangerRun>();
  app.addHook('onClose', async () => {
    for (const timer of monitors.values()) clearInterval(timer);
    for (const run of rangerRuns.values()) if (run.timer) clearInterval(run.timer);
    rangerRuns.clear();
    rangerArms.clear();
    clients.disconnectAll();
  });
  const validOrigin = (req: FastifyRequest): boolean => {
    const origin = req.headers.origin;
    if (!origin) return true;
    try { return new URL(origin).host === req.headers.host; } catch { return false; }
  };

  const secretFor = (req: FastifyRequest): string | null => {
    const signed = req.cookies?.deriv_cows_session;
    if (!signed) return null;
    const value = req.unsignCookie(signed);
    return value.valid ? value.value : null;
  };
  const principal = async (req: FastifyRequest) => {
    if (isOwner(req)) {
      const ownerSession = getSession();
      if (ownerSession) return { accountId: ownerSession.loginid, token: await resolveStoredToken(), source: 'owner' as const };
    }
    const player = await store.resolveSession(secretFor(req));
    return player ? { ...player, source: 'player' as const } : null;
  };
  const account = async (accountId: string, token: string, purpose: 'state' | 'trade' = 'trade') => {
    // Reuse the authenticated private socket session. Its balance subscription
    // keeps this snapshot current, avoiding a second REST /accounts request for
    // every preview and purchase.
    const { session } = await clients.connectWithSession(accountId, token);
    const balance = Number(session.balance);
    if (!Number.isFinite(balance) || balance < 0 || (purpose === 'trade' && balance === 0)) throw new Error('Deriv balance unavailable');
    return { balance, currency: session.currency || 'USD', mode: session.mode };
  };
  const parseOrder = (input: unknown): Order => {
    const body = input && typeof input === 'object' ? input as Record<string, unknown> : {};
    const market = typeof body.market === 'string' ? body.market : '';
    const rawKind = body.direction ?? body.kind;
    const direction: DigitKind | null = rawKind === 'over' || rawKind === 'under' || rawKind === 'even' ||
      rawKind === 'odd' || rawKind === 'matches' || rawKind === 'differs' ? rawKind : null;
    const rawBarrier = Number(body.barrier ?? body.digit);
    const parity = direction === 'even' || direction === 'odd';
    const barrier = parity ? 0 : Number.isInteger(rawBarrier) ? rawBarrier : NaN;
    const stake = Number(body.stake);
    const minEdge = body.minEdge === undefined ? 0 : Number(body.minEdge);
    const minProbability = body.minProbability === undefined ? 0 : Number(body.minProbability);
    if (!direction || !registry.has(market)) throw new Error('invalid market or contract');
    if (direction === 'over' && (barrier < 0 || barrier > 8)) throw new Error('invalid Over barrier');
    if (direction === 'under' && (barrier < 1 || barrier > 9)) throw new Error('invalid Under barrier');
    if ((direction === 'matches' || direction === 'differs') && (!Number.isInteger(barrier) || barrier < 0 || barrier > 9)) throw new Error('invalid matched digit');
    if (!Number.isFinite(stake) || stake <= 0 || !Number.isFinite(minEdge) || minEdge < 0 || minEdge > 1) throw new Error('invalid stake or minimum edge');
    if (!Number.isFinite(minProbability) || minProbability < 0 || minProbability > 1) throw new Error('invalid minimum probability');
    // Client metadata is optional and never influences pricing or risk checks.
    const raw = body.cowDisplay && typeof body.cowDisplay === 'object' ? body.cowDisplay as Record<string, unknown> : null;
    const bounded = (value: unknown, min: number, max: number): number | null => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
    const shownAt = bounded(raw?.shownAt, Date.now() - 120_000, Date.now() + 5_000);
    const tick = raw?.shotTick && typeof raw.shotTick === 'object' ? raw.shotTick as Record<string, unknown> : null;
    const tickQuote = bounded(tick?.quote, 0, 1e15), tickEpoch = bounded(tick?.epoch, Math.floor(Date.now()/1000)-135, Math.floor(Date.now()/1000)+5), tickDigit = bounded(tick?.digit, 0, 9);
    const shotTick = tickQuote !== null && tickEpoch !== null && tickDigit !== null && Number.isInteger(tickDigit) ? { quote: tickQuote, epoch: tickEpoch, digit: tickDigit } : null;
    const cowDisplay = raw && shownAt !== null ? { edge: bounded(raw.edge, -1, 1), confidence: bounded(raw.confidence, 0, 1), shownAt, brainPick: raw.brainPick === true, shotTick } : null;
    return { market, direction, barrier, stake, minEdge, minProbability, cowDisplay, source:body.rangerAutomation===true?'auto':cowDisplay?.brainPick?'brain':'manual' };
  };
  const modelEdge = (order: Order, ask: number, payout: number): number => {
    if (order.coreDecision) {
      order.coreDecision = evaluateCoreQuote(order.coreDecision, ask, payout);
      return order.coreDecision.edge;
    }
    // Other contract families use their own forecast probability; the live
    // quote supplies the payout, so no edge is claimed without both.
    return Number.isFinite(order.forecastProbability) ? order.forecastProbability! - ask / payout : NaN;
  };
  /**
   * The single forecast gate for all six digit families. It always re-reads the
   * shared Core forecast for the exact market, family and barrier, so a quote is
   * never priced against another contract's probability or a stale snapshot.
   */
  const refreshForecast = (accountId: string, order: Order): { code: TradeFailureCode | null; reason: string } => {
    const forecast = core.forecast(accountId, order.market, order.direction, order.barrier);
    order.forecastProbability = forecast?.probability ?? null;
    order.coreDecision = order.direction === 'over' || order.direction === 'under'
      ? core.decision(accountId, order.market, order.direction, order.barrier) : null;
    if (!forecast) return { code: 'no_forecast', reason: 'no forecast is available for that contract yet' };
    if (forecast.status === 'stale_market') return { code: 'stale_market', reason: 'market feed is stale' };
    if (!(forecast.samples >= CORE_MIN_FORECAST_SAMPLES)) return { code: 'insufficient_data', reason: 'not enough digits for that contract yet' };
    if ((order.direction === 'over' || order.direction === 'under') && !order.coreDecision) return { code: 'stale_market', reason: 'market feed is stale' };
    return { code: null, reason: '' };
  };
  const auditCoreAttempt = (accountId:string,order:Order,status:string,contractId:string|null=null,providerContractId:string|null=null,reason:string|null=null):void => {
    const decision=order.coreDecision,decisionId=decision?accountId+':'+decision.decisionId+':'+decision.probability:null;
    const saved=decision?store.coreEvidence.saveDecision(accountId,{...decision,id:decisionId!}):Promise.resolve();
    void saved.then(()=>store.coreEvidence.recordAttempt(accountId,{decisionId,contractId,providerContractId,source:order.source||'manual',status,ask:decision?.quote?.ask??null,payout:decision?.quote?.payout??null,reason})).catch(()=>{});
  };
  const quote = async (client: DerivPrivateClient, order: Order, currency: string) => client.getQuote({
    direction: order.direction, barrier: order.barrier, amount: order.stake,
    currency, duration: 1, durationUnit: 't', symbol: order.market,
  });
  // Collect evidence after purchase without delaying or affecting execution.
  // Match both Deriv's entry epoch and entry quote; ambiguous matches stay unavailable.
  const captureTradeContext = (accountId: string, contractId: string, order: Order, edge: number, client: DerivPrivateClient): void => {
    void (async () => {
      // Persist an incomplete snapshot immediately in the background. If the
      // process stops while waiting for Deriv or later ticks, the card can
      // still show the captured quote estimate and the cow's displayed values.
      const pending: Record<string, unknown> = {
        entryQuote: null, entryDigit: null, entryEpoch: null, before: [], after: [],
        edge: Number.isFinite(edge) ? edge : null, confidence: null,
        cowEdge: order.cowDisplay?.edge ?? null, cowConfidence: order.cowDisplay?.confidence ?? null,
        cowShownAt: order.cowDisplay?.shownAt ?? null, brainPick: order.cowDisplay?.brainPick === true, shotTick: order.cowDisplay?.shotTick ?? null, complete: false, source:order.source||'manual', engineVersion:'core-v1', decisionId:order.coreDecision?.decisionId??null,
        coreDecision:order.coreDecision??null, coreProbability:order.coreDecision?.probability??null, coreCutoff:order.coreDecision?.cutoff??null, lessonIds:order.coreDecision?.lessonIds??[],
      };
      const initialWrite = store.saveTradeContext(accountId, contractId, pending)
        .catch(error => { console.warn('[brain] initial trade context unavailable:', error instanceof Error ? error.message : String(error)); });
      let provider: Awaited<ReturnType<DerivPrivateClient['getContractSnapshot']>> | null = null;
      let context: Record<string, unknown> | null = null;
      for (let attempt = 0; attempt < 20; attempt++) {
        if (attempt) await new Promise(resolve => setTimeout(resolve, 1000));
        try { provider = provider ?? await client.getContractSnapshot(contractId); } catch { continue; }
        // Market precision can arrive after purchase when the public feed reconnects.
        // Read it on every attempt instead of freezing an unavailable value.
        const precision = getPrecision(order.market);
        if (!Number.isInteger(precision) || precision! < 0 || precision! > 12 ||
            !Number.isFinite(provider.entrySpot) || !Number.isFinite(provider.entryTickTime)) {
          if (!Number.isFinite(provider.entrySpot) || !Number.isFinite(provider.entryTickTime)) provider = null;
          continue;
        }
        const entryEpoch = Number(provider.entryTickTime), entrySpot = Number(provider.entrySpot);
        const ticks = registry.captureTicks(order.market);
        const matches = ticks.flatMap((tick, index) => tick.epoch === entryEpoch && tick.quote.toFixed(precision!) === entrySpot.toFixed(precision!) ? [index] : []);
        const format = (tick: { quote: number; digit: number; epoch: number; sequence?: number; segment?: string }) => ({ quote: tick.quote.toFixed(precision!), digit: tick.digit, epoch: tick.epoch, sequence:tick.sequence??null, segment:tick.segment??null });
        const index = matches.length === 1 ? matches[0] : -1;
        const before = index >= 0 ? ticks.slice(Math.max(0, index - 3), index).map(format) : [];
        const after = index >= 0 ? ticks.slice(index + 1, index + 4).map(format) : [];
        context = { entryQuote: entrySpot.toFixed(precision!), entryDigit: Number.isInteger(provider.entryDigit) ? provider.entryDigit : null,
          entryEpoch, before, after, edge: Number.isFinite(edge) ? edge : null, confidence: null,
          cowEdge: order.cowDisplay?.edge ?? null, cowConfidence: order.cowDisplay?.confidence ?? null, cowShownAt: order.cowDisplay?.shownAt ?? null, brainPick: order.cowDisplay?.brainPick === true, shotTick: order.cowDisplay?.shotTick ?? null,
          complete: index >= 3 && after.length === 3 };
        if (context.complete) break;
      }
      if (!context) context = { entryQuote: null, entryDigit: null, entryEpoch: null, before: [], after: [], edge: Number.isFinite(edge) ? edge : null, confidence: null, cowEdge: order.cowDisplay?.edge ?? null, cowConfidence: order.cowDisplay?.confidence ?? null, cowShownAt: order.cowDisplay?.shownAt ?? null, brainPick: order.cowDisplay?.brainPick === true, shotTick: order.cowDisplay?.shotTick ?? null, complete: false };
      const shot = order.cowDisplay?.shotTick;
      const precision = getPrecision(order.market);
      if (shot && Number.isInteger(precision) && precision! >= 0 && precision! <= 12) {
        const feed = registry.captureTicks(order.market);
        const indices = feed.flatMap((tick, index) => tick.epoch === shot.epoch && tick.quote.toFixed(precision!) === shot.quote.toFixed(precision!) ? [index] : []);
        const formatShot = (tick: {quote: number; digit: number; epoch: number}) => ({quote: tick.quote.toFixed(precision!), digit: tick.digit, epoch: tick.epoch});
        const index = indices.length === 1 ? indices[0] : -1;
        context.shot = {quote: shot.quote.toFixed(precision!), digit: shot.digit, epoch: shot.epoch,
          before: index >= 0 ? feed.slice(Math.max(0,index-3),index).map(formatShot) : [],
          after: index >= 0 ? feed.slice(index+1,index+4).map(formatShot) : [], complete: index >= 3 && feed.length-index-1 >= 3};
      }
      // Serialize writes so a slow initial save cannot overwrite the completed
      // sequence. The runner is detached from trade submission throughout.
      await initialWrite;
      await store.saveTradeContext(accountId, contractId, {...pending,...context});
    })().catch(error => { console.warn('[brain] trade context unavailable:', error instanceof Error ? error.message : String(error)); });
  };
  // This runs after settlement and never blocks a purchase or the settlement
  // response. Only an unambiguous Deriv exit quote/time match can anchor ticks.
  const captureExitContext = (
    accountId: string, contractId: string, market: string,
    settled: Awaited<ReturnType<DerivPrivateClient['getContractSnapshot']>>,
    client: DerivPrivateClient,
  ): void => {
    void (async () => {
      let provider = settled;
      let initialWrite: Promise<void> | null = null;
      let exit: Record<string, unknown> = { quote: null, digit: null, epoch: null, before: [], after: [], complete: false };
      for (let attempt = 0; attempt < 30; attempt++) {
        if (attempt) await new Promise(resolve => setTimeout(resolve, 1000));
        if (!Number.isFinite(provider.exitSpot) || !Number.isFinite(provider.exitTickTime)) {
          try { provider = await client.getContractSnapshot(contractId); } catch { continue; }
        }
        const precision = getPrecision(market);
        if (!Number.isInteger(precision) || precision! < 0 || precision! > 12 ||
            !Number.isFinite(provider.exitSpot) || !Number.isFinite(provider.exitTickTime)) continue;
        const epoch = Number(provider.exitTickTime), spot = Number(provider.exitSpot);
        const ticks = registry.captureTicks(market);
        const matches = ticks.flatMap((tick, index) =>
          tick.epoch === epoch && tick.quote.toFixed(precision!) === spot.toFixed(precision!) ? [index] : []);
        const index = matches.length === 1 ? matches[0] : -1;
        const format = (tick: { quote: number; digit: number; epoch: number }) =>
          ({ quote: tick.quote.toFixed(precision!), digit: tick.digit, epoch: tick.epoch });
        const before = index >= 0 ? ticks.slice(Math.max(0, index - 3), index).map(format) : [];
        const after = index >= 0 ? ticks.slice(index + 1, index + 4).map(format) : [];
        exit = { quote: spot.toFixed(precision!), digit: Number.isInteger(provider.exitDigit) ? provider.exitDigit : null,
          epoch, before, after, complete: index >= 3 && after.length === 3 };
        if (!initialWrite) initialWrite = store.saveTradeContext(accountId, contractId, { exit })
          .catch(error => { console.warn('[brain] initial exit context unavailable:', error instanceof Error ? error.message : String(error)); });
        if (exit.complete) break;
      }
      // Merge the exit key into the existing context without overwriting the
      // concurrently collected entry, cow display, or Brain attribution.
      if (initialWrite) await initialWrite;
      await store.saveTradeContext(accountId, contractId, { exit });
    })().catch(error => console.warn('[brain] exit context unavailable:', error instanceof Error ? error.message : String(error)));
  };
  const reconcile = async (accountId: string, client: DerivPrivateClient) => {
    const active = await store.activeContract(accountId);
    if (!active?.provider_contract_id || (active.status !== 'open' && active.status !== 'unknown')) return active;
    try {
      const result = await client.getContractSnapshot(active.provider_contract_id);
      if (result.settled && (result.status === 'won' || result.status === 'lost')) {
        await store.recordSettlement(accountId, active.provider_contract_id, result.status, result.profit);
        // Score the pending forecasts for this market against the real settled
        // digit. Only observed outcomes are recorded; nothing is fabricated.
        if (Number.isInteger(result.exitDigit)) core.settleDigit(active.market, Number(result.exitDigit));
        captureExitContext(accountId, active.provider_contract_id, active.market, result, client);
        void store.coreEvidence.requestEvaluation(accountId).then(()=>core.refresh(accountId)).catch(()=>{});
        publish({ type: 'trade', accountId, contractId: active.provider_contract_id, status: result.status, profit: result.profit });
        const rangerRun = rangerRuns.get(accountId);
        if (rangerRun?.pendingContractId === active.provider_contract_id) settleRangerRun(rangerRun, result.status, result.profit);
        return null;
      }
    } catch { /* Keep the reservation until the broker can be checked. */ }
    return active;
  };
  const monitor = (accountId: string, client: DerivPrivateClient) => {
    if (monitors.has(accountId)) return;
    let running = false;
    const timer = setInterval(() => { void (async () => {
      if (running) return;
      running = true;
      try {
        const active = await reconcile(accountId, client);
        if (!active || (active.status !== 'open' && !(active.status === 'unknown' && active.provider_contract_id))) { clearInterval(timer); monitors.delete(accountId); }
      } finally { running = false; }
    })().catch(() => { running = false; }); }, 1_000);
    timer.unref();
    monitors.set(accountId, timer);
  };

  type RangerRunConfig = {
    stake: number;
    maxStake: number;
    minEdge: number;
    minWin: number;
    maxTrades: number;
    maxRunLoss: number;
    takeProfit: number;
    lossLimit: number;
    cooldownSeconds: number;
    shots: number;
    direction: Direction | null;
    barrier: number | null;
    market: string | null;
    pastureContracts: Array<{ market: string; direction: Direction; barrier: number }>;
    green: boolean;
    gold: boolean;
    red: boolean;
  };
  type RangerRun = {
    accountId: string;
    mode: 'demo' | 'real';
    armedUntil: number;
    source: 'owner' | 'player';
    sessionSecret: string | null;
    ownerAuthorized: () => boolean;
    token: string;
    config: RangerRunConfig;
    running: boolean;
    phase: string;
    reason: string | null;
    startedAt: number;
    updatedAt: number;
    tradesDone: number;
    wins: number;
    losses: number;
    lossStreak: number;
    runProfit: number;
    candidate: { market: string; direction: Direction; barrier: number } | null;
    lastSubmittedTrade: { contractId: string; market: string; direction: Direction; barrier: number } | null;
    confirmKey: string;
    confirmEpoch: number;
    confirmations: number;
    lastAttemptEpoch: number;
    cooldownUntil: number;
    pendingContractId: string | null;
    waitingForExternalContract: boolean;
    timer: NodeJS.Timeout | null;
    busy: boolean;
  };
  const RANGER_ARM_MS = 10 * 60 * 1000;

  function rangerRunState(run: RangerRun | undefined, accountId: string, armedUntil = 0): Record<string, unknown> {
    if (!run) return { running: false, phase: 'idle', startedAt: null, tradesDone: 0, wins: 0, losses: 0, runProfit: 0, reason: null, candidate: null, lastSubmittedTrade: null, account: { loginid: accountId }, armedUntil: armedUntil || null };
    return {
      running: run.running, phase: run.phase, startedAt: run.startedAt, updatedAt: run.updatedAt,
      tradesDone: run.tradesDone, wins: run.wins, losses: run.losses, runProfit: run.runProfit,
      reason: run.reason, candidate: run.candidate, lastSubmittedTrade: run.lastSubmittedTrade, config: run.config,
      account: { loginid: run.accountId, mode: run.mode },
      armedUntil: run.mode === 'real' ? rangerArms.get(run.accountId) ?? null : null,
      cooldownUntil: run.cooldownUntil || null,
    };
  }

  function stopRangerRun(run: RangerRun, reason: string): void {
    if (!run.running) return;
    run.running = false;
    run.phase = 'stopped';
    run.reason = reason;
    run.updatedAt = Date.now();
    if (run.timer) clearInterval(run.timer);
    run.timer = null;
  }

  function settleRangerRun(run: RangerRun, status: 'won' | 'lost', profit: number): void {
    if (!run.running || !Number.isFinite(profit)) return;
    run.pendingContractId = null;
    run.tradesDone += 1;
    run.runProfit += profit;
    if (status === 'won') { run.wins += 1; run.lossStreak = 0; }
    else { run.losses += 1; run.lossStreak += 1; }
    run.updatedAt = Date.now();
    if (run.config.maxTrades > 0 && run.tradesDone >= run.config.maxTrades) { stopRangerRun(run, 'Maximum trade count reached.'); return; }
    if (run.config.takeProfit > 0 && run.runProfit >= run.config.takeProfit) { stopRangerRun(run, 'Take-profit limit reached.'); return; }
    if (run.config.maxRunLoss > 0 && run.runProfit <= -run.config.maxRunLoss) { stopRangerRun(run, 'Maximum run loss reached.'); return; }
    if (run.config.lossLimit > 0 && run.lossStreak >= run.config.lossLimit) {
      run.lossStreak = 0;
      run.cooldownUntil = Date.now() + run.config.cooldownSeconds * 1000;
      run.phase = 'cooldown';
    } else run.phase = 'scanning';
  }

  const fail = (reply: { code: (code: number) => unknown }, status: number, message: string, extra?: Record<string, unknown>) => { reply.code(status); return { error: message, ...extra }; };

  app.get('/api/core/candidates', async (req, reply) => {
    reply.header('cache-control','private, no-store');
    const user=await principal(req);
    if(user){void core.refresh(user.accountId);void core.research.restore(user.accountId).catch(()=>{});}
    const board=core.board(user?.accountId);
    return {engineVersion:'core-v1',accountId:user?.accountId??null,candidates:core.candidates(user?.accountId),autoEnabled:user?core.research.snapshot(user.accountId).autoEnabled:false,
      forecast:{policy:board.policy,status:board.ranking.status,reason:board.ranking.reason,total:board.ranking.total,actionable:board.ranking.actionable,priced:board.ranking.priced,verified:board.ranking.verified,green:board.ranking.green,red:board.ranking.red,flat:board.ranking.flat,counts:board.ranking.counts,bestOverUnder:board.ranking.bestOverUnder,bestEvenOdd:board.ranking.bestEvenOdd,bestMatches:board.ranking.bestMatches,bestDiffers:board.ranking.bestDiffers,bestOpportunity:board.ranking.bestOpportunity,bestOverall:board.ranking.bestOverall,bestEven:board.ranking.bestEven,bestOdd:board.ranking.bestOdd,bestMatch:board.ranking.bestMatch,bestDiffer:board.ranking.bestDiffer,bestOver:board.ranking.bestOver,bestUnder:board.ranking.bestUnder,tones:board.ranking.tones,ranked:board.ranking.ranked.slice(0,12),calibration:board.calibration}};
  });
  // The full 40-contract board. Forecasts are produced even when no contract
  // is actionable, and every comparison uses one snapshot per market.
  app.get('/api/core/forecasts', async (req, reply) => {
    reply.header('cache-control','private, no-store');
    const user=await principal(req);
    if(user)void core.refresh(user.accountId);
    const board=core.board(user?.accountId);
    return {engineVersion:'core-v1',policy:board.policy,accountId:user?.accountId??null,
      forecasts:board.forecasts.map((forecast) => ({ ...forecast, quality: classifyCoreForecast(forecast).tone })),ranking:board.ranking,calibration:board.calibration,
      feed:registry.allSnapshots().map(m=>({symbol:m.symbol,fresh:m.fresh,liveSamples:m.liveSamples,historicalSamples:m.historicalSamples,transitionSamples:m.transitionSamples,volatility:m.volatility,segment:m.segment,interrupted:m.feedInterrupted}))};
  });
  app.get('/api/core/research', async (req, reply) => {
    reply.header('cache-control','private, no-store');
    const user=await principal(req);if(!user)return fail(reply,401,'Connect Deriv to keep your research.');
    if(!await store.coreEvidence.health().catch(()=>false))return {available:false,running:false,engineVersion:'core-v1',reason:'Core storage needs its database update.',run:null,recent:[],coverage:{complete:0,missing:0}};
    await core.research.restore(user.accountId);
    return core.research.snapshot(user.accountId);
  });
  app.post('/api/core/research/start', async (req, reply) => {
    if(!validOrigin(req))return fail(reply,403,'origin rejected');
    const user=await principal(req);if(!user)return fail(reply,401,'Connect Deriv to keep your research.');
    if(!await store.coreEvidence.health().catch(()=>false))return fail(reply,503,'Core storage needs its database update.');
    const body=(req.body||{}) as Record<string,unknown>;
    try{
      await core.refresh(user.accountId);
      const secret=secretFor(req);
      const authorized=async()=>user.source==='owner'?isOwner(req)&&getSession()?.loginid===user.accountId:(await store.resolveSession(secret))?.accountId===user.accountId;
      return core.research.start(user.accountId,{stake:Number(body.stake),startingBalance:Number(body.startingBalance),takeProfit:Number(body.takeProfit??0),maxLoss:Number(body.maxLoss??0)},
        async(decision,stake)=>{const info=await account(user.accountId,user.token,'state');const client=await clients.connect(user.accountId,user.token);
          return client.getQuote({direction:decision.direction,barrier:decision.barrier,amount:stake,currency:info.currency,duration:1,durationUnit:'t',symbol:decision.market});},
        ()=>core.lessons(user.accountId),authorized);
    }catch(error){return fail(reply,400,error instanceof Error?error.message:'Research could not start.');}
  });
  app.post('/api/core/research/stop', async (req, reply) => {
    if(!validOrigin(req))return fail(reply,403,'origin rejected');
    const user=await principal(req);if(!user)return fail(reply,401,'player session required');
    return core.research.stop(user.accountId);
  });
  app.post('/api/core/research/activate', async (req, reply) => {
    if(!validOrigin(req))return fail(reply,403,'origin rejected');
    const user=await principal(req);if(!user)return fail(reply,401,'player session required');
    try{await core.research.restore(user.accountId);return await core.research.activate(user.accountId);}
    catch(error){return fail(reply,409,error instanceof Error?error.message:'Collect research results first.');}
  });
  app.post('/api/player/automation/arm', async (req, reply) => {
    if (!validOrigin(req)) return fail(reply, 403, 'origin rejected');
    const user = await principal(req);
    if (!user) return fail(reply, 401, 'player session required');
    // Arming is optional now: it only refreshes a 10-minute marker for the UI.
    // Automation itself is controlled from the Auto interface and keeps the
    // real-money confirmation on the order that is actually submitted.
    try {
      const info = await account(user.accountId, user.token, 'state');
      if (info.mode !== 'real') return fail(reply, 409, 'real-money arm is only available for a real account');
      const armedUntil = Date.now() + RANGER_ARM_MS;
      rangerArms.set(user.accountId, armedUntil);
      const run = rangerRuns.get(user.accountId);
      if (run?.running) run.armedUntil = armedUntil;
      return { ok: true, armedUntil, account: { loginid: user.accountId, mode: info.mode } };
    } catch { return fail(reply, 503, 'Deriv account could not be verified'); }
  });

  app.post('/api/player/automation/disarm', async (req, reply) => {
    if (!validOrigin(req)) return fail(reply, 403, 'origin rejected');
    const user = await principal(req);
    if (!user) return fail(reply, 401, 'player session required');
    rangerArms.delete(user.accountId);
    const run = rangerRuns.get(user.accountId);
    if (run?.running && run.mode === 'real') stopRangerRun(run, 'Real-money automation disarmed.');
    return { ok: true, state: rangerRunState(run, user.accountId) };
  });

  app.post('/api/player/automation/start', async (req, reply) => {
    if (!validOrigin(req)) return fail(reply, 403, 'origin rejected');
    const user = await principal(req);
    if (!user) return fail(reply, 401, 'player session required');
    // The archived runner cannot be revived by an old environment variable.
    return fail(reply, 410, 'Railway Ranger Auto is archived; use pasture Ranger Auto.');
  });

  app.post('/api/player/automation/stop', async (req, reply) => {
    if (!validOrigin(req)) return fail(reply, 403, 'origin rejected');
    const user = await principal(req);
    if (!user) return fail(reply, 401, 'player session required');
    const run = rangerRuns.get(user.accountId);
    if (run) stopRangerRun(run, 'Stopped by user.');
    return { ok: true, state: rangerRunState(run, user.accountId, rangerArms.get(user.accountId) ?? 0) };
  });

  app.get('/api/player/automation/state', async (req, reply) => {
    const user = await principal(req);
    if (!user) return fail(reply, 401, 'player session required');
    return { state: rangerRunState(rangerRuns.get(user.accountId), user.accountId, rangerArms.get(user.accountId) ?? 0) };
  });

  app.get('/api/player/trading/state', async (req, reply) => {
    const user = await principal(req);
    if (!user) return fail(reply, 401, 'player session required');
    try {
      const info = await account(user.accountId, user.token, 'state');
      const risk = await store.riskSnapshot(user.accountId, info.balance);
      const client = await clients.connect(user.accountId, user.token);
      const active = await reconcile(user.accountId, client);
      if (active?.status === 'open' || (active?.status === 'unknown' && active.provider_contract_id)) monitor(user.accountId, client);
      return { session: { loginid: user.accountId, ...info }, risk, active, trades: await store.listTrades(user.accountId), rangerAutomation: rangerRunState(rangerRuns.get(user.accountId), user.accountId, rangerArms.get(user.accountId) ?? 0) };
    } catch {
      // The player session itself is still valid; only the Deriv/account services
      // are unavailable. Report that distinctly so the browser shows
      // "reconnecting" instead of signing the player out.
      return fail(reply, 503, 'account or trading state unavailable', { code: 'trading_state_unavailable', retryable: true });
    }
  });

  app.post('/api/player/rooms', async (req, reply) => {
    if (!validOrigin(req)) return fail(reply, 403, 'origin rejected');
    const user = await principal(req);
    if (!user) return fail(reply, 401, 'player session required');
    try { return { roomId: await store.createRoom(user.accountId) }; }
    catch { return fail(reply, 503, 'room unavailable'); }
  });

  app.post('/api/player/rooms/join', async (req, reply) => {
    if (!validOrigin(req)) return fail(reply, 403, 'origin rejected');
    const user = await principal(req);
    if (!user) return fail(reply, 401, 'player session required');
    const roomId = (req.body as { roomId?: unknown } | undefined)?.roomId;
    if (typeof roomId !== 'string' || !await store.joinRoom(user.accountId, roomId)) return fail(reply, 404, 'room not found');
    return { roomId: roomId.toLowerCase() };
  });

  app.get('/api/player/rooms/:roomId', async (req, reply) => {
    const user = await principal(req);
    if (!user) return fail(reply, 401, 'player session required');
    const roomId = (req.params as { roomId: string }).roomId;
    if (!await store.isRoomMember(user.accountId, roomId)) return fail(reply, 403, 'room access required');
    return { roomId };
  });

  app.post('/api/player/trade/preview', async (req, reply) => {
    if (!validOrigin(req)) return fail(reply, 403, 'origin rejected');
    const user = await principal(req);
    if (!user) return fail(reply, 401, 'player session required');
    let order: Order;
    try { order = parseOrder(req.body); } catch (error) { return fail(reply, 400, error instanceof Error ? error.message : 'invalid order'); }
    const rejectPreview = (code: TradeFailureCode | string, reason: string) => {
      console.warn('[player trading] preview rejected (' + code + '): ' + reason);
      auditCoreAttempt(user.accountId,order,'preview_rejected',null,null,reason);
      return fail(reply, 409, reason, { code });
    };
    let stage = 'Deriv account';
    try {
      const info = await account(user.accountId, user.token);
      const settings = getSettings();
      // The operator picks the stake on an explicit order; the balance rail in
      // riskCheck below is the sizing limit here, not the bot's MAX_STAKE cap.
      if (!registry.snapshot(order.market).fresh) return rejectPreview('stale_market', 'market feed is stale');
      stage = 'account risk';
      const riskState = await store.riskSnapshot(user.accountId, info.balance);
      const risk = riskCheck({ stake: order.stake, settings, balance: info.balance,
        context: buildRecoveryContext(settings, undefined, riskState), lastTradeAt: 0,
        tradeGapMs: 0, now: Date.now(), accountId: `deriv:${user.accountId}`,
        skipStrategyCaps: true,
        lane: 'digit' });
      if (!risk.ok) return rejectPreview('risk_blocked', `trade blocked: ${risk.reason}`);
      stage = 'Deriv connection';
      const client = await clients.connect(user.accountId, user.token);
      if (await reconcile(user.accountId, client)) return rejectPreview('open_contract', 'account has an open or uncertain contract');
      if ((await client.getOpenContractIds()).size > 0) return rejectPreview('open_contract', 'Deriv account already has an open contract');
      // Auto is controlled by its own probability and edge settings. It no
      // longer needs a separate research activation before it may price a
      // contract: the quote recheck, the single-open guard and the risk rail
      // remain the execution gates.
      stage = 'Core forecast';
      const model = refreshForecast(user.accountId, order);
      if (model.code) return rejectPreview(model.code, model.reason);
      stage = 'Deriv quote';
      const offered = await quote(client, order, info.currency);
      // The forecast is refreshed against the same contract after the quote, so
      // the edge always pairs one forecast with one price.
      const rechecked = refreshForecast(user.accountId, order);
      if (rechecked.code) return rejectPreview(rechecked.code, rechecked.reason);
      if (!Number.isFinite(offered.askPrice) || offered.askPrice <= 0 || !Number.isFinite(offered.payout) || offered.payout <= offered.askPrice) {
        return rejectPreview('quote_unavailable', 'Deriv did not return a usable quote');
      }
      if (offered.askPrice > info.balance) {
        return rejectPreview('insufficient_balance', `stake ${offered.askPrice.toFixed(2)} exceeds available balance ${info.balance.toFixed(2)}`);
      }
      const probability = order.coreDecision?.probability ?? order.forecastProbability ?? NaN;
      const edge = modelEdge(order, offered.askPrice, offered.payout);
      if (!Number.isFinite(edge)) return rejectPreview('quote_unavailable', 'the quote could not be priced against the forecast');
      // Zero means the operator asked for no filter; otherwise the settings decide.
      if (order.minProbability > 0 && probability < order.minProbability) {
        return rejectPreview('below_min_probability', `forecast ${(probability * 100).toFixed(1)}% is below your ${(order.minProbability * 100).toFixed(0)}% minimum`);
      }
      if (order.minEdge > 0 && edge < order.minEdge) {
        return rejectPreview('below_min_edge', `quote edge ${(edge * 100).toFixed(1)}% is below your ${(order.minEdge * 100).toFixed(1)}% minimum`);
      }
      // Automated purchases are never allowed to take a negative expected value,
      // whatever minimum the room's settings ask for.
      if (order.source === 'auto' && !(edge > 0)) {
        return rejectPreview('below_min_edge', 'Core Auto only buys a verified positive expected value; this quote has none');
      }
      auditCoreAttempt(user.accountId,order,'quoted');
      const previewId = randomUUID();
      const expiresAt = Date.now() + 30_000;
      for (const [id, preview] of previews) if (preview.expiresAt <= Date.now()) previews.delete(id);
      previews.set(previewId, { accountId: user.accountId, order, ask: offered.askPrice, payout: offered.payout, edge, expiresAt, mode: info.mode });
      return { previewId, expiresAt, order, quote: { ask: offered.askPrice, payout: offered.payout }, edge, probability, kind: order.direction, minEdge: order.minEdge, minProbability: order.minProbability, account: { balance: info.balance, currency: info.currency, mode: info.mode } };
    } catch (error) {
      const providerCode = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'unknown';
      console.error(`[player trading] preview failed at ${stage} (${providerCode})`);
      const failure: Record<string, TradeFailureCode> = { 'Deriv account': 'account_unavailable', 'account risk': 'risk_blocked', 'Deriv connection': 'connection_failure', 'Deriv quote': 'quote_unavailable' };
      return fail(reply, 503, `${stage} unavailable; no trade was submitted`, { code: failure[stage] ?? 'application_restriction', providerCode });
    }
  });

  app.post('/api/player/trade/confirm', async (req, reply) => {
    if (!validOrigin(req)) return fail(reply, 403, 'origin rejected');
    const user = await principal(req);
    if (!user) return fail(reply, 401, 'player session required');
    const body = (req.body ?? {}) as { previewId?: unknown; idempotencyKey?: unknown; confirmRealFunds?: unknown };
    const preview = typeof body.previewId === 'string' ? previews.get(body.previewId) : undefined;
    if (!preview || preview.expiresAt <= Date.now()) return fail(reply, 409, 'quote review expired; preview the trade again', { code: 'quote_expired' });
    if (preview.accountId !== user.accountId) return fail(reply, 403, 'quote belongs to another account', { code: 'application_restriction' });
    if (preview.mode === 'real' && body.confirmRealFunds !== true) return fail(reply, 403, 'real-money confirmation required', { code: 'application_restriction' });
    if (typeof body.idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(body.idempotencyKey)) return fail(reply, 400, 'valid idempotency key required');
    previews.delete(body.previewId as string);
    const order = preview.order;
    let reservation: string | null = null;
    let buyAttempted = false;
    let boughtContractId: string | null = null;
    try {
      const info = await account(user.accountId, user.token);
      if (info.mode !== preview.mode || !registry.snapshot(order.market).fresh) return fail(reply, 409, 'account or market changed', { code: 'market_unavailable' });
      const settings = getSettings();
      const riskState = await store.riskSnapshot(user.accountId, info.balance);
      const risk = riskCheck({ stake: order.stake, settings, balance: info.balance,
        context: buildRecoveryContext(settings, undefined, riskState), lastTradeAt: 0,
        tradeGapMs: 0, now: Date.now(), accountId: `deriv:${user.accountId}`,
        skipStrategyCaps: true,
        lane: 'digit' });
      if (!risk.ok) return fail(reply, 409, `trade blocked: ${risk.reason}`, { code: 'risk_blocked' });
      const client = await clients.connect(user.accountId, user.token);
      if (await reconcile(user.accountId, client)) return fail(reply, 409, 'account has an open or uncertain contract', { code: 'open_contract' });
      const offered = await quote(client, order, info.currency);
      if (!Number.isFinite(offered.askPrice) || offered.askPrice <= 0 || !Number.isFinite(offered.payout) || offered.payout <= offered.askPrice) {
        return fail(reply, 409, 'Deriv did not return a usable quote', { code: 'quote_unavailable' });
      }
      if (offered.askPrice > info.balance) {
        return fail(reply, 409, `stake ${offered.askPrice.toFixed(2)} exceeds available balance ${info.balance.toFixed(2)}`, { code: 'insufficient_balance' });
      }
      if (offered.askPrice > preview.ask * 1.02 || offered.payout < preview.payout * .98) {
        return fail(reply, 409, 'quote changed; review again', { code: 'quote_changed' });
      }
      const model = refreshForecast(user.accountId, order);
      if (model.code) return fail(reply, 409, model.reason, { code: model.code });
      const entryProbability = order.coreDecision?.probability ?? order.forecastProbability ?? NaN;
      const entryEdge = modelEdge(order, offered.askPrice, offered.payout);
      if (!registry.snapshot(order.market).fresh) return fail(reply, 409, 'market feed is stale', { code: 'stale_market' });
      if (!Number.isFinite(entryEdge)) return fail(reply, 409, 'the quote could not be priced against the forecast', { code: 'quote_unavailable' });
      if (order.minProbability > 0 && entryProbability < order.minProbability) {
        return fail(reply, 409, `forecast ${(entryProbability * 100).toFixed(1)}% is below your ${(order.minProbability * 100).toFixed(0)}% minimum`, { code: 'below_min_probability' });
      }
      if (order.minEdge > 0 && entryEdge < order.minEdge) {
        return fail(reply, 409, `quote edge ${(entryEdge * 100).toFixed(1)}% is below your ${(order.minEdge * 100).toFixed(1)}% minimum`, { code: 'below_min_edge' });
      }
      if (order.source === 'auto' && !(entryEdge > 0)) {
        return fail(reply, 409, 'Core Auto only buys a verified positive expected value; this quote has none', { code: 'below_min_edge' });
      }
      try { reservation = await store.reserve(user.accountId, body.idempotencyKey, { ...order, mode: info.mode }); }
      catch (error) {
        // Only the single-active-contract unique index means "already open".
        // Any other database refusal names itself instead of blaming a contract.
        if ((error as { code?: string }).code === '23505') return fail(reply, 409, 'account has an open or uncertain contract', { code: 'open_contract' });
        const detail = error instanceof Error && error.message ? error.message : 'reservation unavailable';
        console.warn('[player trading] reservation failed:', detail);
        return fail(reply, 503, `trade could not be reserved: ${detail}`, { code: 'application_restriction' });
      }
      if (client.connectedAccountId !== user.accountId) throw new Error('connected account changed');
      if ((await client.getOpenContractIds()).size > 0) throw new Error('Deriv account already has an open contract');
      buyAttempted = true;
      const bought = await client.placeBuy(offered.id, offered.askPrice);
      boughtContractId = bought.contractId;
      await store.markPurchased(user.accountId, reservation, bought.contractId, bought.buyPrice, bought.payout);
      publish({ type: 'trade', accountId: user.accountId, contractId: bought.contractId, status: 'open' });
      captureTradeContext(user.accountId, bought.contractId, order, entryEdge, client);
      auditCoreAttempt(user.accountId,order,'purchased',reservation,bought.contractId);

      monitor(user.accountId, client);
      return { ok: true, reservationId: reservation, contractId: bought.contractId, ask: bought.buyPrice, payout: bought.payout };
    } catch (error) {
      if (reservation) {
        if (buyAttempted) { try { await store.markUnknown(user.accountId, reservation, boughtContractId); } catch { /* retain the active reservation */ } }
        else await store.cancelBeforeBuy(user.accountId, reservation);
      }
      auditCoreAttempt(user.accountId,order,buyAttempted?'uncertain':'confirm_rejected',reservation,boughtContractId);
      if (buyAttempted) return fail(reply, 502, 'purchase outcome uncertain; account remains locked for reconciliation', { code: 'broker_rejection' });
      const reason = error instanceof Error && error.message ? `trade was not submitted: ${error.message}` : 'trade was not submitted';
      // Name the broker/connection failure instead of a generic hold-back.
      const code = error instanceof Error && /open contract/i.test(error.message) ? 'open_contract' : 'connection_failure';
      return fail(reply, 409, reason, { code });
    }
  });

  app.get('/player-ws', { websocket: true }, (socket: WebSocket, req) => {
    if (!validOrigin(req)) { socket.close(1008, 'origin rejected'); return; }
    void (async () => {
      const user = await principal(req);
      if (!user) { socket.close(1008, 'session required'); return; }
      if (socket.readyState !== socket.OPEN) return;
      const accountId = user.accountId;
      const secret = secretFor(req);
      const stillAuthorized = async () => user.source === 'owner'
        ? isOwner(req) && getSession()?.loginid === accountId
        : (await store.resolveSession(secret))?.accountId === accountId;
      const send = (event: Event) => { void (async () => {
        if (!await stillAuthorized()) { socket.close(1008, 'session expired'); return; }
        if (socket.readyState === socket.OPEN && socket.bufferedAmount < 65536) socket.send(JSON.stringify(event));
      })().catch(() => socket.close(1011, 'session unavailable')); };
      let bucket = listeners.get(accountId);
      if (!bucket) { bucket = new Set(); listeners.set(accountId, bucket); }
      bucket.add(send);
      const heartbeat = setInterval(() => { void stillAuthorized().then(ok => { if (!ok) socket.close(1008, 'session expired'); }).catch(() => socket.close(1011, 'session unavailable')); }, 15_000);
      const cleanup = () => { clearInterval(heartbeat); bucket!.delete(send); if (bucket!.size === 0) listeners.delete(accountId); };
      socket.on('close', cleanup); socket.on('error', cleanup);
      socket.send(JSON.stringify({ type: 'hello', accountId }));
    })().catch(() => socket.close(1011, 'session unavailable'));
  });
}


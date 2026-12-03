import { useSyncExternalStore } from 'preact/compat';
import { SignalStabilizer } from './signalStability';
import { ApiError, errorMessage } from './http';
import { classifyPlayerStateFailure, type PlayerAuthStatus } from './authState';

export interface Market {
  symbol: string;
  display: string;
  lastQuote: number;
  lastEpoch: number;
  lastDigit: number;
  fresh: boolean;
  ticksPerMin: number;
  recentDigits: number[];
  recentQuotes: number[];
  recentTicks: Array<{ epoch: number; quote: number; digit: number }>;
  dist: number[];
  health?: MarketHealth;
  regime?: RegimeAssessment;
}

export interface MarketHealth {
  score: number;
  label: 'excellent' | 'healthy' | 'weak' | 'avoid';
  trend: 'improving' | 'stable' | 'deteriorating';
  reasons: string[];
}

export interface RegimeAssessment {
  regime: 'stable' | 'favorable' | 'transitioning' | 'volatile' | 'loss_cluster' | 'uncertain';
  confidence: number;
  since: number;
  reasons: string[];
}

export interface SessionInfo {
  loginid: string;
  balance: number;
  currency: string;
  mode: 'demo' | 'real';
  auth_kind?: string;
}

export interface DerivAccountInfo {
  accountId: string;
  mode: 'demo' | 'real';
  currency: string;
  balance: number;
  status: string;
}

export interface Recovery {
  mode: 'base' | 'recovering';
  streak: number;
  debt: number;
  attempts: number;
  cycleStake: number;
  peakBalance: number;
  last_win_epoch: number;
  updated_at: number;
}

export interface Settings {
  base_stake: number;
  max_stake: number;
  martingale_steps: number;
  max_consecutive_losses: number;
  min_edge: number;
  min_recovery_win: number;
  barrier_preference: string;
  barrier_number: number;
  strategy_mode: 'conservative' | 'martingale' | 'boosted_martingale' | 'chase';
  bot_mode: 'rapid' | 'balanced' | 'strict';
  entry_mode: 'model' | 'digit_trigger' | 'digit_trigger_confirmed' | 'proven_best';
  strategy_multiplier: number;
  recovery_buffer: number;
  chase_amortize: number;
  max_recovery_debt: number;
  max_recovery_exposure: number;
  max_drawdown_pct: number;
  pattern_weight: number;
  pattern_weight_conservative: number | null;
  pattern_weight_martingale: number | null;
  pattern_weight_boosted_martingale: number | null;
  pattern_weight_chase: number | null;
}

export interface TradeRow {
  id: number;
  canonical_id?: string;
  engine_version?: string;
  decision_id?: string;
  account_id?: string;
  ts: number;
  market: string;
  contract_type: 'DIGITOVER' | 'DIGITUNDER' | 'DIGITEVEN' | 'DIGITODD' | 'DIGITMATCH' | 'DIGITDIFF' | 'MULTUP' | 'MULTDOWN';
  barrier: number;
  duration: number;
  duration_unit: string;
  stake: number;
  ask_price: number;
  payout: number;
  est_win: number;
  profit: number;
  status: 'purchasing' | 'pending' | 'won' | 'lost' | 'push' | 'expired' | 'timeout' | 'error';
  contract_id: string;
  purchase_id: string;
  reason: string;
  origin?: 'manual' | 'bot' | 'paper';
  resolved_at: number;
  entry_spot?: number;
  entry_digit?: number;
  entry_captured_at?: number | null;
  exit_spot?: number;
  exit_digit?: number;
}

/** Immutable lifecycle record. Paper rows are virtual research, never account money. */
export interface LedgerEntry {
  id: number;
  entry_key: string;
  ts: number;
  book: 'account' | 'paper';
  account_id: string | null;
  account_mode: 'demo' | 'real' | 'unknown' | 'not_applicable';
  event: 'requested' | 'purchased' | 'settled' | 'cancelled';
  source: 'manual' | 'bot' | 'paper';
  trade_id: number | null;
  contract_ref: string;
  market: string;
  contract_type: 'DIGITOVER' | 'DIGITUNDER' | 'DIGITEVEN' | 'DIGITODD' | 'DIGITMATCH' | 'DIGITDIFF' | 'MULTUP' | 'MULTDOWN';
  barrier: number;
  stake: number;
  payout: number;
  profit: number;
  status: string;
  reason: string;
  entry_spot: number | null;
  exit_spot: number | null;
  exit_digit: number | null;
}

export interface PerformanceSummary {
  wins: number;
  losses: number;
  pushes: number;
  profit: number;
  reset_at: number;
}

export interface FeedStatus {
  connected: boolean;
  markets?: number;
  error?: string;
  lastActivity?: number;
}

export interface SignalCandidate {
  engineVersion?: string;
  payoutSource?: 'estimate' | 'live_quote';
  setup?: Readonly<{
    state: 'waiting_prices' | 'wait' | 'check_quote' | 'quoted_edge';
    label: string; reason: string;
    lesson: 'supports' | 'caution' | 'none';
    probabilityKind: 'estimate';
  }>;
  lessonMatches?: ReadonlyArray<{ id: string; state: 'matched' | 'applied' | 'caution' }>;
  lessonIds?: readonly string[];
  market: string;
  direction: 'over' | 'under';
  barrier: number;
  estWin: number;
  estPayout: number;
  edge: number;
  expectedROI: number;
  consistency: number;
  entropy: number;
  momentum: number;
  shortLongDeviation: number;
  transitionProb: number;
  transitionSamples: number;
  learnedWin: number | null;
}

export interface CoreSignalFeed {
  connected: boolean;
  markets: number;
  fresh: number;
  latestTickEpoch: number | null;
  tickAgeMs: number | null;
}

export interface SignalPick {
  candidates: SignalCandidate[];
  holds: boolean;
  reason: string;
  /** Public Core publication: the complete forecast board arrives over the
   * websocket, so no account-scoped route is required to display it. */
  engineVersion?: string;
  policy?: string;
  publishedAt?: number;
  status?: string;
  forecasts?: CoreForecastLite[];
  coreForecasts?: CoreForecastLite[];
  forecastBoard?: CoreForecastBoardState | null;
  feed?: CoreSignalFeed | null;
}

export interface Decision {
  market: string;
  direction: 'over' | 'under';
  barrier: number;
  stake: number;
  estWin: number;
  payout?: number;
  reason: string;
}

export interface AutomationState {
  running: boolean;
  phase: string;
  lastCompletedAt: number;
  runTarget?: number;
  runTrades?: number;
  reason?: string;
  observation?: {
    phase: 'observing' | 'watching' | 'confirmed';
    key: string | null;
    confirmations: number;
    required: number;
    lastTickEpoch: number | null;
  };
}

export interface QuoteEvt {
  market?: string;
  direction?: string;
  barrier?: number;
  ask?: number;
  payout?: number;
  estWin?: number;
  realEdge?: number;
}

export interface ContractEvt {
  contractId?: string;
  tradeId?: number;
  result?: string;
  profit?: number;
  sellPrice?: number;
  buyPrice?: number;
  currentSpot?: number;
  currentSpotTime?: number;
  entrySpot?: number;
  entryDigit?: number;
  exitSpot?: number;
  exitDigit?: number;
  dateStart?: number;
  dateExpiry?: number;
  entryTickTime?: number;
  exitTickTime?: number;
  status?: string;
  settled?: boolean;
  sold?: boolean;
  isValidToSell?: boolean;
  phase?: string;
  error?: string;
  update?: {
    profit?: number;
    sellPrice?: number;
    buyPrice?: number;
    currentSpot?: number;
    currentSpotTime?: number;
    entrySpot?: number;
    entryDigit?: number;
    exitSpot?: number;
    exitDigit?: number;
    dateStart?: number;
    dateExpiry?: number;
    entryTickTime?: number;
    exitTickTime?: number;
    settled?: boolean;
    status?: string;
  };
}

export interface TestRunRow {
  id: number;
  kind: 'backtest' | 'paper';
  source: 'manual' | 'auto';
  strategy_mode: string;
  bot_mode: string;
  entry_mode: 'model' | 'digit_trigger' | 'digit_trigger_confirmed';
  base_stake: number;
  target: number;
  trades: number;
  wins: number;
  losses: number;
  net_pnl: number;
  win_rate: number | null;
  avg_stake: number | null;
  max_drawdown_pct: number | null;
  best_streak: number | null;
  worst_streak: number | null;
  final_balance: number | null;
  started_at: number;
  finished_at: number;
}

export interface PatternRow {
  market: string;
  prev_digit: number;
  next_digit: number;
  count: number;
  frequency: number;
  expected: number;
  lift: number;
  window: number;
}

export interface CalibrationBucket {
  bucket: string;
  lo: number;
  hi: number;
  n: number;
  wins: number;
  rate: number | null;
}

export interface CalibrationReport {
  buckets: CalibrationBucket[];
  total: number;
  byBarrier: Array<{ market: string; direction: 'over' | 'under'; barrier: number; trades: number; wins: number; win_rate: number | null }>;
  byStrategy: Array<{ strategy: string; mode: string; kind: string; trades: number; wins: number; win_rate: number | null }>;
}

export interface TestLabActive {
  kind: 'backtest' | 'paper' | 'patterns';
  phase: string;
  configIndex?: number;
  totalConfigs?: number;
  config?: string;
  tradesDone?: number;
  tradesTarget?: number;
  done?: number;
  total?: number;
  message: string;
}

/** Lightweight entry-method research payload. The server may omit any field while
 * its continuous runner is warming up, so the dashboard can always remain live. */
export interface EntryLabMethod {
  id: string;
  label: string;
  status?: 'testing' | 'waiting' | 'promoted' | 'paused' | 'rejected';
  samples?: number;
  wins?: number;
  netPnl?: number;
  drawdownPct?: number;
  confidence?: number;
  equity?: number[];
  reason?: string;
}

export interface EntryLabProduct {
  product: 'digits' | 'multipliers' | 'gold';
  enabled?: boolean;
  state?: 'testing' | 'waiting' | 'paused' | 'unavailable';
  updatedAt?: number;
  provenMethodId?: string | null;
  methods?: EntryLabMethod[];
  liveValue?: number;
  liveValues?: number[];
  note?: string;
}

export interface EntryLabState {
  enabled?: boolean;
  products?: EntryLabProduct[];
  updatedAt?: number;
}

export interface PaperSimulationContract {
  id: number;
  runId?: string;
  market: string;
  direction: 'over' | 'under';
  barrier: number;
  stake: number;
  payoutRatio: number;
  entryEpoch: number;
  entryQuote: number;
  entryDigit: number;
  estWin?: number;
  edge?: number;
  candidateReason?: string;
  status: 'open' | 'won' | 'lost' | 'cancelled';
  exitEpoch?: number;
  exitQuote?: number;
  exitDigit?: number;
  profit?: number;
}

export interface PaperSimulationState {
  phase: 'idle' | 'running' | 'stopped' | 'completed';
  reason: string | null;
  initialBalance: number;
  balance: number;
  availableBalance: number;
  reservedStake: number;
  netPnl: number;
  wins: number;
  losses: number;
  totalTrades: number;
  equity: number[];
  openContract: PaperSimulationContract | null;
  lastSettled: PaperSimulationContract | null;
  recentTrades?: Array<Pick<PaperSimulationContract, 'id' | 'runId' | 'market' | 'direction' | 'barrier' | 'entryDigit' | 'exitDigit' | 'exitEpoch' | 'status' | 'profit'>>;
  lastTick: { market: string; quote: number; digit: number; epoch: number } | null;
}

export interface MarketScoutSample {
  market: string;
  direction: 'over' | 'under';
  barrier: number;
  wins: number;
  losses: number;
  samples: number;
}

/** A contract-level virtual-paper record. It never represents Deriv account funds. */
export interface PaperTrade {
  contractRef: string;
  market: string;
  direction: 'over' | 'under';
  barrier: number;
  stake: number;
  payout: number;
  status: 'open' | 'won' | 'lost' | 'cancelled';
  profit: number | null;
  entryEpoch: number | null;
  exitEpoch: number | null;
  entryQuote: number | null;
  exitQuote: number | null;
  entryDigit: number | null;
  exitDigit: number | null;
  estimatedWin: number | null;
  edge: number | null;
  strategy: string | null;
  strategySnapshot: string | null;
  reason: string | null;
  evidence: string | null;
  lifecycle?: Array<{ event: string; ts: number; status: string; profit: number | null; reason: string | null }>;
}

export interface PaperPortfolio {
  initialBalance: number;
  balance: number;
  availableBalance: number;
  reservedStake: number;
  netPnl: number;
  wins: number;
  losses: number;
  totalTrades: number;
  openTrades: number;
}

export interface MomentumState {
  phase: 'connecting' | 'scanning' | 'idle' | 'observing' | 'stopped' | 'error';
  running: boolean;
  markets: Array<{ symbol: string; display: string; market: string }>;
  config: { symbol: string; multiplier: number; stake: number; commissionRate: number } | null;
  window: {
    startedAt: number; endsAt: number; openPrice: number; currentPrice: number; changePct: number;
    decisionAt: number | null; decisionPrice: number | null; direction: 'up' | 'down' | null;
    signal: { direction: 'up' | 'down' | 'wait'; confidence: number; score: number; reason: string; return15s: number | null; return30s: number | null; return60s: number | null };
    decisionSignal: { direction: 'up' | 'down' | 'wait'; confidence: number; score: number; reason: string; return15s: number | null; return30s: number | null; return60s: number | null } | null;
    estimatedGross: number; estimatedCommission: number; estimatedNet: number;
    samples?: MomentumScanSample[];
    candles?: MomentumCandle[];
  } | null;
  completedWindows: number; signalledWindows: number; wins: number; losses: number; estimatedNet: number;
  lastOutcome: { direction: 'up' | 'down'; openPrice: number; decisionPrice: number; exitPrice: number; won: boolean; estimatedNet: number } | null;
  reason: string | null;
  scan: {
    candidates: number;
    startedAt: number;
    endsAt: number;
    markets?: MomentumScanMarket[];
  } | null;
  research: {
    windows: number;
    wins: number;
    losses: number;
    win_rate: number | null;
    estimated_net: number;
    maturity_target: number;
    samples_remaining: number;
    ready_for_virtual_paper: boolean;
    recent?: MomentumResearchRow[];
  };
}

export interface MomentumScanSample {
  epoch: number;
  quote: number;
}

export interface MomentumCandle {
  epoch: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface MomentumScanMarket {
  symbol: string;
  display: string;
  market: string;
  sampleCount: number;
  progress: number;
  opportunityScore?: number;
  historicalWinRate?: number | null;
  historicalWindows?: number;
  historicalAdjustment?: number;
  rugPullRisk?: number;
  entryRisk?: string | null;
  signal: {
    direction?: 'up' | 'down' | 'wait';
    confidence?: number;
    score?: number;
    reason?: string;
    return15s?: number | null;
    return30s?: number | null;
    return60s?: number | null;
  } | null;
  samples: MomentumScanSample[];
}

export interface MomentumResearchRow {
  id?: number;
  symbol?: string;
  market?: string;
  display?: string;
  direction?: 'up' | 'down';
  open_price?: number;
  decision_price?: number;
  exit_price?: number;
  estimated_net?: number;
  won?: number | boolean;
  created_at?: number;
  ended_at?: number;
}

/** Server-confirmed outcome of a Momentum demo purchase. */
export interface MomentumTradePurchase {
  id?: number;
  contractId?: string;
  contract_id?: string;
  market?: string;
  contractType?: string;
  ask?: number | null;
  payout?: number | null;
  duration?: string;
  multiplier?: number | null;
  status?: 'open' | 'pending' | 'won' | 'lost' | 'cancelled' | 'error';
  profit?: number | null;
  pnl?: number | null;
  entryPrice?: number | null;
  exitPrice?: number | null;
  balance?: number | null;
  currency?: string;
}

export interface MomentumTradeClose {
  contractId?: string;
  soldFor?: number;
  profit?: number;
  balanceAfter?: number | null;
  transactionId?: string;
  referenceId?: string;
}

/**
 * Non-secret readiness information from the isolated Gold module. This is
 * deliberately diagnostic only: it is never a broker account or price feed.
 */
export interface GoldDiagnostics {
  provider: 'ctrader' | 'deriv';
  status: 'disabled' | 'invalid_configuration' | 'unconfigured' | 'read_only_stub' | 'market_data_connecting' | 'market_data_active' | 'market_unavailable';
  symbol: string;
  requestedAccountMode: 'demo' | 'live';
  liveEnabled: boolean;
  marketDataCapable: boolean;
  executionCapable: boolean;
  configured: boolean;
  missing: string[];
  validationErrors: string[];
  reason: string;
}

/**
 * Gold's API shape is intentionally partitioned by capability. Until adapters
 * are installed every section is readiness information, never fabricated
 * account, quote, or performance data.
 */
export interface GoldRuntimeReadiness {
  ready: boolean;
  reason: string | null;
}

/**
 * Safe per-user authorization state for Gold. It deliberately excludes broker
 * account identifiers and all OAuth credentials.
 */
export interface GoldConnectionState {
  status: 'unconfigured' | 'ready' | 'authorizing' | 'authorized_demo_pending_account_discovery' | 'connected_demo' | 'error';
  mode: 'demo';
  configured: boolean;
  canDisconnect: boolean;
  /** Safe human-readable status from the server; never a broker token or account id. */
  message: string | null;
  authorizedAt: number | null;
  accountLabel?: string;
}

/** Safe fields from the broker-verified demo account discovery response. */
export interface GoldDemoAccount {
  id: string;
  broker: string | null;
}

export type GoldSide = 'BUY' | 'SELL';
export type GoldTimeframe = '1m' | '5m' | '15m' | '1h';

export interface GoldSymbolState {
  id: string;
  name: string;
  displayName: string;
  digits: number;
  pointSize: number;
  pipSize: number;
  minVolume: number;
  maxVolume: number;
  volumeStep: number;
  minStopDistance: number;
  marginRate: number | null;
  tradingStatus: 'open' | 'closed' | 'suspended' | 'unavailable';
}

export interface GoldQuoteState {
  symbolId: string;
  bid: number;
  ask: number;
  mid: number;
  spread: number;
  timestamp: number;
  receivedAt: number;
  sequence?: number;
}

export interface GoldCandleState {
  symbolId: string;
  timeframe: GoldTimeframe;
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  tickVolume: number | null;
  complete: boolean;
}

export interface GoldBacktestTrade {
  id: string;
  side: GoldSide;
  volume: number;
  reason: string | null;
  openedAt: number;
  closedAt: number;
  barsHeld: number;
  entryMid: number;
  entryFill: number;
  stopLoss: number;
  takeProfit: number;
  exitMid: number;
  exitFill: number;
  exitReason: 'STOP_LOSS' | 'TAKE_PROFIT' | 'END_OF_DATA';
  grossPnl: number;
  netPnl: number;
  spreadCost: number;
  slippageCost: number;
  commission: number;
  totalCost: number;
}

export interface GoldBacktestResult {
  modelVersion: string;
  symbolId: string;
  timeframe: GoldTimeframe;
  candlesProcessed: number;
  trades: GoldBacktestTrade[];
  metrics: {
    modelVersion: string;
    initialBalance: number;
    finalBalance: number;
    grossPnl: number;
    netPnl: number;
    totalCost: number;
    spreadCost: number;
    slippageCost: number;
    commission: number;
    tradeCount: number;
    wins: number;
    losses: number;
    winRate: number | null;
    averageWin: number;
    averageLoss: number;
    profitFactor: number | null;
    expectancy: number;
    maxDrawdown: number;
    maxDrawdownPercent: number;
    exposurePercent: number;
    maxConsecutiveWins: number;
    maxConsecutiveLosses: number;
  };
}

export interface GoldSignalState {
  id: string;
  modelVersion: string;
  symbol: string;
  symbolId: string;
  timeframe: GoldTimeframe;
  direction: GoldSide | 'WAIT';
  actionable: boolean;
  confirmationCount: number;
  confirmationRequired: number;
  confidence: number;
  score: number;
  entryReference: number;
  proposedStopLoss: number | null;
  proposedTakeProfit: number | null;
  atr: number;
  spread: number;
  spreadToAtr: number;
  regime: 'TRENDING' | 'RANGING' | 'HIGH_VOLATILITY' | 'INSUFFICIENT_DATA';
  reasons: string[];
  blockers: string[];
  sentiment: GoldSignalSentimentState | null;
  generatedAt: number;
  expiresAt: number;
  forecastHorizonMs: number;
}

export interface GoldSignalSentimentState {
  newsScore: number;
  socialScore: number;
  combinedScore: number;
  newsCount: number;
  socialCount: number;
  alignment: 'ALIGNED' | 'CONFLICTING' | 'NEUTRAL';
  perfectSetup: boolean;
  drivers: string[];
  generatedAt: number;
}

export interface GoldSentimentItemState {
  id: string;
  kind: 'news' | 'social';
  source: string;
  title: string;
  url: string | null;
  publishedAt: number;
  score: number;
  drivers: string[];
  fetchedAt: number;
}

export interface GoldSentimentSourceState {
  kind: 'news' | 'social';
  source: string;
  ok: boolean;
  items: number;
  lastFetchAt: number;
  error: string | null;
}

export interface GoldSentimentSnapshotState {
  newsScore: number;
  socialScore: number;
  combinedScore: number;
  rawCount?: number;
  duplicateCount?: number;
  sourceCount?: number;
  newsCount: number;
  socialCount: number;
  newsFreshnessMs: number;
  socialFreshnessMs: number;
  drivers: string[];
  topItems: GoldSentimentItemState[];
  sources: GoldSentimentSourceState[];
  generatedAt: number;
}

export interface GoldSentimentWorkerState {
  running: boolean;
  intervalMs: number;
  lastPollAt: number;
  nextPollAt: number;
  sources: GoldSentimentSourceState[];
  snapshot: GoldSentimentSnapshotState | null;
}

export interface GoldResearchState {
  mode: 'research';
  symbol: GoldSymbolState | null;
  timeframe: GoldTimeframe;
  quote: GoldQuoteState | null;
  candles: Partial<Record<GoldTimeframe, GoldCandleState[]>>;
  signal: GoldSignalState | null;
  recentSignals: GoldSignalState[];
  lastRejectedTick: string | null;
  sentiment: GoldSentimentSnapshotState | null;
  updatedAt: number;
}

export interface GoldPaperPosition {
  id: string;
  symbolId: string;
  symbol: string;
  side: GoldSide;
  volume: number;
  entryPrice: number;
  stopLoss: number | null;
  takeProfit: number | null;
  entryCommission: number;
  marginUsed: number;
  openedAt: number;
  updatedAt: number;
  markPrice: number | null;
  unrealizedPnl: number;
  origin: 'manual' | 'automatic_research';
  researchSignalId: string | null;
}

export interface GoldPaperTrade extends GoldPaperPosition {
  exitPrice: number;
  closedAt: number;
  exitCommission: number;
  grossPnl: number;
  netPnl: number;
  closeReason: 'manual' | 'stop_loss' | 'take_profit';
}

export interface GoldPaperState {
  currency: string;
  initialBalance: number;
  balance: number;
  equity: number;
  realizedPnl: number;
  unrealizedPnl: number;
  marginUsed: number;
  freeMargin: number;
  peakEquity: number;
  drawdown: number;
  positions: GoldPaperPosition[];
  closedTrades: GoldPaperTrade[];
}

export type GoldPaperOpenResult =
  | { accepted: true; position: GoldPaperPosition; state: GoldPaperState }
  | { accepted: false; reason: string; state: GoldPaperState };

export type GoldPaperCloseResult =
  | { closed: true; trade: GoldPaperTrade; state: GoldPaperState }
  | { closed: false; reason: string; state: GoldPaperState };

export interface GoldDerivTradePurchase {
  id: number;
  contractId?: string;
  contract_id?: string;
  market?: string;
  contractType?: 'MULTUP' | 'MULTDOWN';
  ask?: number;
  payout?: number;
  multiplier?: number;
  entryPrice?: number | null;
  profit?: number | null;
  pnl?: number | null;
  currency?: string;
}

export interface GoldDerivTradeClose {
  contractId?: string;
  soldFor?: number;
  profit?: number;
  balanceAfter?: number | null;
  transactionId?: string;
  referenceId?: string;
}

export interface MultiplierOptionsResult {
  symbol: string;
  direction: 'up' | 'down';
  stake: number;
  currency: string;
  options: number[];
  max: number | null;
  checkedAt: number;
  rejected?: Array<{ multiplier: number; reason: string }>;
}

export interface GoldDerivState {
  provider: 'deriv';
  symbol: string;
  display: string;
  connected: boolean;
  demoConnected: boolean;
  accountMode: 'demo' | 'real' | null;
  accountId: string | null;
  multiplierOptions: number[];
  defaultMultiplier: number;
  maxStake: number;
  openTrades: TradeRow[];
  blockedByOpenTrade: TradeRow | null;
  message: string;
}

export interface GoldModuleState {
  diagnostics: GoldDiagnostics;
  connection?: GoldConnectionState;
  deriv?: GoldDerivState;
  research: GoldRuntimeReadiness & { state: GoldResearchState };
  paper: GoldRuntimeReadiness & { state: GoldPaperState };
  backtest: GoldRuntimeReadiness & { result: GoldBacktestResult | null };
  sentiment: GoldSentimentWorkerState | null;
  predictionEvaluation?: {
    total: number;
    pending: number;
    resolved: number;
    correct: number;
    incorrect: number;
    flat: number;
    accuracy: number | null;
    latest: { signal_id: string; direction: 'BUY' | 'SELL'; status: 'pending' | 'correct' | 'incorrect' | 'flat'; generated_at: number; evaluated_at: number | null } | null;
    recent: Array<{ signal_id: string; direction: 'BUY' | 'SELL'; confidence: number; status: 'pending' | 'correct' | 'incorrect' | 'flat'; generated_at: number; evaluated_at: number | null; entry_price: number; exit_price: number | null }>;
    tradeOutcomes: { total: number; pending: number; won: number; lost: number };
  };
  paperAutomation: {
    enabled: true;
    status: 'collecting' | 'waiting' | 'open' | 'cooldown';
    reason: string;
    attempts: number;
    opened: number;
    lastSignalId: string | null;
    lastAttemptAt: number;
    nextEligibleAt: number;
  };
}

export interface State {
  coreCandidates: SignalCandidate[];
  coreAutoEnabled: boolean;
  /** All 40 digit forecasts from the shared Core engine. */
  coreForecasts: CoreForecastLite[];
  coreForecastBoard: CoreForecastBoardState | null;
  publicDashboard?: boolean;
  publicDerivLogin?: boolean;
  multiplayerEnabled?: boolean;
  owner?: boolean;
  ws: 'connecting' | 'open' | 'closed';
  feed: FeedStatus | null;
  markets: Market[];
  session: SessionInfo | null;
  playerSession: SessionInfo | null;
  playerConnectionOpen: boolean;
  playerRecovery: Recovery | null;
  playerTrades: TradeRow[];
  /** Session health for the Derby player login, separate from the owner session. */
  playerAuthStatus: PlayerAuthStatus;
  playerAuthMessage: string;
  /** Set while an account switch is confirmed by the backend. */
  playerAccountSwitch: { accountId: string; status: 'switching' | 'verified' | 'failed' } | null;
  recovery: Recovery | null;
  settings: Settings | null;
  automation: AutomationState | null;
  trades: TradeRow[];
  digitTradeEvidence: Array<{ market: string; contract_type: string; barrier: number; wins: number; losses: number }>;
  digitRemainingLoss: { amount: number; lastSettledTradeId: number | null } | null;
  ledgerEntries: LedgerEntry[];
  paperLedgerEntries: LedgerEntry[];
  paperTrades: PaperTrade[];
  paperPortfolio: PaperPortfolio | null;
  performance: PerformanceSummary | null;
  selected: string | null;
  signal: { signal: SignalPick; phase: string } | null;
  displaySignal: SignalPick | null;
  quotes: Record<string, QuoteEvt>;
  quote: QuoteEvt | null;
  digits: Record<string, number[]>;
  decision: { decision: Decision; streak: number; debt: number; attempts: number; cycleStake: number } | null;
  hold: { reason: string } | null;
  contract: ContractEvt | null;
  contracts: Record<string, ContractEvt>;
  botCooldownUntil: number;
  testlab: TestLabActive | null;
  testRuns: TestRunRow[];
  testEquity: Record<string, number[]>;
  autoBacktest: { intervalMs: number; lastRunAt: number; nextRunAt: number; lastFingerprint: number; minNewDigits: number } | null;
  autoPaper: { enabled: boolean; intervalMs: number; lastRunAt: number; nextRunAt: number | null } | null;
  paperSimulation: PaperSimulationState | null;
  marketScout: MarketScoutSample[];
  patterns: { patterns: PatternRow[]; calibration: CalibrationReport | null } | null;
  entryLab: EntryLabState | null;
  momentum: MomentumState | null;
  gold: GoldModuleState | null;
}

const initial: State = {
  coreCandidates: [],
  coreAutoEnabled: false,
  coreForecasts: [],
  coreForecastBoard: null,
  ws: 'connecting',
  feed: null,
  markets: [],
  session: null,
  playerSession: null,
  playerConnectionOpen: false,
  playerRecovery: null,
  playerTrades: [],
  playerAuthStatus: 'idle',
  playerAuthMessage: '',
  playerAccountSwitch: null,
  recovery: null,
  settings: null,
  automation: null,
  trades: [],
  digitTradeEvidence: [],
  digitRemainingLoss: null,
  ledgerEntries: [],
  paperLedgerEntries: [],
  paperTrades: [],
  paperPortfolio: null,
  performance: null,
  selected: null,
  signal: null,
  displaySignal: null,
  quotes: {},
  quote: null,
  digits: {},
  decision: null,
  hold: null,
  contract: null,
  contracts: {},
  botCooldownUntil: 0,
  testlab: null,
  testRuns: [],
  testEquity: {},
  autoBacktest: null,
  autoPaper: null,
  paperSimulation: null,
  marketScout: [],
  patterns: null,
  entryLab: null,
  momentum: null,
  gold: null,
};

let state: State = initial;
const signalStabilizer = new SignalStabilizer<SignalCandidate>();
const listeners = new Set<() => void>();
const PUBLIC_MARKET_CACHE_KEY = 'zeronine:public-markets:v1';
const PUBLIC_MARKET_CACHE_MAX_AGE_MS = 2 * 60_000;

function cachePublicMarkets(markets: Market[]): void {
  try {
    sessionStorage.setItem(PUBLIC_MARKET_CACHE_KEY, JSON.stringify({ ts: Date.now(), markets }));
  } catch {
    // Storage is an optional warm-start optimization.
  }
}

function readCachedPublicMarkets(): Market[] {
  try {
    const cached = JSON.parse(sessionStorage.getItem(PUBLIC_MARKET_CACHE_KEY) ?? 'null') as { ts?: number; markets?: Market[] } | null;
    if (!cached?.ts || Date.now() - cached.ts > PUBLIC_MARKET_CACHE_MAX_AGE_MS || !Array.isArray(cached.markets)) return [];
    return cached.markets;
  } catch {
    return [];
  }
}

function notifyListeners(): void {
  for (const cb of listeners) cb();
}

function set(patch: Partial<State>, notify = true): void {
  let changed = false;
  const next = { ...state };
  for (const [key, value] of Object.entries(patch) as Array<[keyof State, State[keyof State]]>) {
    if (state[key] !== value) changed = true;
    (next as Record<keyof State, State[keyof State]>)[key] = value;
  }
  if (!changed) return;
  const previousAccount = state.owner ? state.session?.loginid : state.playerSession?.loginid;
  const nextAccount = next.owner ? next.session?.loginid : next.playerSession?.loginid;
  if (previousAccount !== nextAccount) {
    next.coreCandidates = [];
    next.coreAutoEnabled = false;
    next.coreForecasts = [];
    next.coreForecastBoard = null;
  }
  state = next;
  if (notify) notifyListeners();
}

export function useStore(): State {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

export async function api<T = unknown>(path: string, init?: RequestInit, timeoutMs = 15_000): Promise<T> {
  const headers: Record<string, string> = { ...((init?.headers as Record<string, string>) ?? {}) };
  if (init?.body != null) headers['Content-Type'] = 'application/json';
  const timeoutController = init?.signal ? null : new AbortController();
  const timeout = timeoutController ? window.setTimeout(() => timeoutController.abort(), timeoutMs) : null;
  let res: Response;
  try {
    res = await fetch(path, { ...init, cache: 'no-store', headers, signal: init?.signal ?? timeoutController?.signal });
  } catch (error) {
    if (timeout) window.clearTimeout(timeout);
    if (error instanceof DOMException && error.name === 'AbortError' && !init?.signal) {
      throw new ApiError('request timed out', { status: 0, code: 'timeout', kind: 'timeout' });
    }
    if (error instanceof ApiError) throw error;
    throw new ApiError(errorMessage(error), { status: 0, code: 'network_error', kind: 'network' });
  }
  if (timeout) window.clearTimeout(timeout);
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // non-json response
  }
  if (!res.ok) {
    const payload = body as { error?: string; code?: string } | null;
    throw new ApiError(payload?.error ?? `HTTP ${res.status}`, { status: res.status, code: payload?.code ?? `http_${res.status}`, kind: 'http' });
  }
  return body as T;
}

function applyEvent(evt: Record<string, unknown>, notify = true): void {
  const type = String(evt.type ?? '');

  const seedDigits = (markets: Market[]): Record<string, number[]> => {
    const out: Record<string, number[]> = {};
    for (const m of markets) {
      if (m.recentDigits.length) out[m.symbol] = m.recentDigits.slice(-1000);
    }
    return out;
  };

  const patch: Partial<State> = {};
  switch (type) {
    case 'hello': {
      const markets = (evt.markets as Market[]) ?? [];
      cachePublicMarkets(markets);
      patch.markets = markets;
      patch.digits = seedDigits(markets);
      if (!state.selected && markets.length) patch.selected = markets[0]?.symbol ?? null;
      break;
    }
    case 'feed':
      patch.feed = evt.status as FeedStatus;
      break;
    case 'tick': {
      const symbol = String(evt.symbol ?? '');
      const m: Market = {
        symbol,
        display: String(evt.display ?? symbol),
        lastQuote: Number(evt.quote ?? 0),
        lastEpoch: Number(evt.epoch ?? 0),
        lastDigit: Number(evt.digit ?? -1),
        fresh: Boolean(evt.fresh),
        ticksPerMin: 0,
        recentDigits: (evt.recentDigits as number[]) ?? [],
        recentQuotes: (evt.recentQuotes as number[]) ?? [],
        recentTicks: (evt.recentTicks as Array<{ epoch: number; quote: number; digit: number }>) ?? [],
        dist: [],
      };
      const idx = state.markets.findIndex((x) => x.symbol === symbol);
      const markets = state.markets.slice();
      if (idx >= 0) {
        const prev = markets[idx];
        markets[idx] = {
          ...prev,
          ...m,
          ticksPerMin: m.recentDigits.length >= 2 ? m.recentDigits.length : prev.ticksPerMin,
          recentDigits: m.recentDigits.length ? m.recentDigits : prev.recentDigits,
          recentQuotes: m.recentQuotes.length ? m.recentQuotes : prev.recentQuotes,
          recentTicks: m.recentTicks.length ? m.recentTicks : prev.recentTicks,
        };
      } else {
        markets.push(m);
      }
      patch.markets = markets;
      // A tick must never replace the market explicitly selected by the
      // operator. Only seed a selection while the store has none.
      if (!state.selected) patch.selected = symbol;
      const nd = m.lastDigit;
      const hist = state.digits[symbol] ?? [];
      if (nd >= 0 && m.recentDigits.length && hist.length === 0) {
        patch.digits = { ...state.digits, [symbol]: m.recentDigits.slice(-1000) };
      } else if (nd >= 0 && hist.length > 0 && hist[hist.length - 1] !== nd) {
        patch.digits = { ...state.digits, [symbol]: [...hist, nd].slice(-1000) };
      }
      break;
    }
    case 'session': {
      const nextSession = evt.session ? (evt.session as SessionInfo) : null;
      if (state.session?.loginid !== nextSession?.loginid) {
        patch.trades = [];
        patch.digitTradeEvidence = [];
        patch.digitRemainingLoss = null;
        patch.performance = null;
        patch.recovery = null;
        patch.contract = null;
        patch.contracts = {};
      }
      patch.session = nextSession;
      break;
    }
    case 'balance':
      patch.session = state.session ? { ...state.session, balance: Number(evt.balance ?? 0) } : state.session;
      break;
    case 'status':
      patch.automation = evt.state as AutomationState;
      if (evt.state && (evt.state as AutomationState).running === false) {
        patch.decision = null;
      }
      break;
    case 'signal': {
      const raw = evt.signal as Partial<SignalPick> | null | undefined;
      // The watch scanner publishes candidates-only signals on the same channel,
      // so the previous Core publication is carried forward instead of dropped.
      const prior = state.signal?.signal;
      const signal: SignalPick = {
        candidates: Array.isArray(raw?.candidates) ? (raw.candidates as SignalCandidate[]) : [],
        holds: Boolean(raw?.holds),
        reason: String(raw?.reason ?? ''),
        engineVersion: raw?.engineVersion ? String(raw.engineVersion) : prior?.engineVersion,
        policy: raw?.policy ? String(raw.policy) : prior?.policy,
        publishedAt: Number.isFinite(Number(raw?.publishedAt)) ? Number(raw?.publishedAt) : prior?.publishedAt,
        status: raw?.status ? String(raw.status) : prior?.status,
        forecasts: Array.isArray(raw?.forecasts) ? (raw.forecasts as CoreForecastLite[]) : undefined,
        coreForecasts: Array.isArray(raw?.coreForecasts) ? (raw.coreForecasts as CoreForecastLite[]) : undefined,
        forecastBoard: raw?.forecastBoard ?? prior?.forecastBoard ?? null,
        feed: raw?.feed ?? prior?.feed ?? null,
      };
      // The websocket board is the primary forecast source; the account-scoped
      // poll only refines it while multiplayer is available.
      const published = signal.forecasts ?? signal.coreForecasts;
      if (Array.isArray(published)) {
        patch.coreForecasts = published;
        patch.coreForecastBoard = signal.forecastBoard ?? null;
      }
      patch.signal = {
        signal,
        phase: String(evt.phase ?? ''),
      };
      patch.displaySignal = signalStabilizer.update(signal);
      patch.quotes = {};
      patch.hold = null;
      break;
    }
    case 'intelligence': {
      const assessments = new Map(
        ((evt.markets as Array<{ symbol?: string; health?: MarketHealth; regime?: RegimeAssessment }>) ?? [])
          .filter((item) => item.symbol)
          .map((item) => [String(item.symbol), item]),
      );
      patch.markets = state.markets.map((market) => {
        const assessment = assessments.get(market.symbol);
        return assessment ? { ...market, health: assessment.health, regime: assessment.regime } : market;
      });
      break;
    }
    case 'quote': {
      const q = evt as QuoteEvt;
      patch.quote = q;
      const key = [q.market, q.direction, q.barrier].join('|');
      if (key && !key.includes('|undefined')) patch.quotes = { ...state.quotes, [key]: q };
      break;
    }
    case 'quote_error':
      patch.quote = null;
      patch.quotes = {};
      break;
    case 'decision':
      patch.decision = {
        decision: evt.decision as Decision,
        streak: Number(evt.streak ?? 0),
        debt: Number(evt.debt ?? 0),
        attempts: Number(evt.attempts ?? 0),
        cycleStake: Number(evt.cycleStake ?? 0),
      };
      patch.hold = null;
      break;
    case 'hold':
      patch.hold = { reason: String(evt.reason ?? '') };
      break;
    case 'cooldown':
      patch.botCooldownUntil = Date.now() + Number(evt.seconds ?? 60) * 1000;
      break;
    case 'trade': {
      const t = evt.trade as TradeRow;
      if (t?.account_id && (!state.session || t.account_id !== `deriv:${state.session.loginid}`)) break;
      if (t) patch.trades = [t, ...state.trades.filter((x) => x.id !== t.id)].slice(0, 50);
      if (t && String(t.contract_type).startsWith('DIGIT') && (t.status === 'won' || t.status === 'lost')) {
        patch.digitRemainingLoss = null;
        // A prior history request may have started before settlement. Follow it
        // with a fresh read so an old response cannot leave the counter stale.
        queueMicrotask(() => { void refreshTrades().then(() => refreshTrades()); });
      }
      const performance = evt.performance as PerformanceSummary | undefined;
      if (performance && typeof performance.profit === 'number') patch.performance = performance;
      break;
    }
    case 'contract': {
      const update = (evt.update ?? {}) as Record<string, unknown>;
      const contractId = evt.contractId as string | undefined;
      const previous = contractId ? state.contracts[contractId] ?? state.contract : state.contract;
      const sameContract = Boolean(contractId && previous?.contractId === contractId);
      const eventSettled = typeof evt.settled === 'boolean' ? evt.settled : typeof update.settled === 'boolean' ? update.settled : undefined;
      const isValidToSell = typeof evt.isValidToSell === 'boolean'
        ? evt.isValidToSell
        : typeof update.isValidToSell === 'boolean'
          ? update.isValidToSell
          : undefined;
      const eventResult = evt.result as string | undefined;
      const liveProfit = Number(evt.profit ?? update.profit);
      const sellPrice = Number.isFinite(Number(evt.sellPrice)) ? Number(evt.sellPrice) : Number.isFinite(Number(update.sellPrice)) ? Number(update.sellPrice) : undefined;
      const buyPrice = Number.isFinite(Number(evt.buyPrice)) ? Number(evt.buyPrice) : Number.isFinite(Number(update.buyPrice)) ? Number(update.buyPrice) : undefined;
      const currentSpot = Number.isFinite(Number(evt.currentSpot)) ? Number(evt.currentSpot) : Number.isFinite(Number(update.currentSpot)) ? Number(update.currentSpot) : undefined;
      const currentSpotTime = Number.isFinite(Number(evt.currentSpotTime)) ? Number(evt.currentSpotTime) : Number.isFinite(Number(update.currentSpotTime)) ? Number(update.currentSpotTime) : undefined;
      const entrySpot = Number.isFinite(Number(evt.entrySpot)) ? Number(evt.entrySpot) : Number.isFinite(Number(update.entrySpot)) ? Number(update.entrySpot) : undefined;
      const entryDigit = Number.isFinite(Number(evt.entryDigit)) ? Number(evt.entryDigit) : Number.isFinite(Number(update.entryDigit)) ? Number(update.entryDigit) : undefined;
      const exitSpot = Number.isFinite(Number(evt.exitSpot)) ? Number(evt.exitSpot) : Number.isFinite(Number(update.exitSpot)) ? Number(update.exitSpot) : undefined;
      const exitDigit = Number.isFinite(Number(evt.exitDigit)) ? Number(evt.exitDigit) : Number.isFinite(Number(update.exitDigit)) ? Number(update.exitDigit) : undefined;
      const dateStart = Number.isFinite(Number(evt.dateStart)) ? Number(evt.dateStart) : Number.isFinite(Number(update.dateStart)) ? Number(update.dateStart) : undefined;
      const dateExpiry = Number.isFinite(Number(evt.dateExpiry)) ? Number(evt.dateExpiry) : Number.isFinite(Number(update.dateExpiry)) ? Number(update.dateExpiry) : undefined;
      const entryTickTime = Number.isFinite(Number(evt.entryTickTime)) ? Number(evt.entryTickTime) : Number.isFinite(Number(update.entryTickTime)) ? Number(update.entryTickTime) : undefined;
      const exitTickTime = Number.isFinite(Number(evt.exitTickTime)) ? Number(evt.exitTickTime) : Number.isFinite(Number(update.exitTickTime)) ? Number(update.exitTickTime) : undefined;
      const informativeProfit = Number.isFinite(liveProfit)
        && (liveProfit !== 0 || eventSettled === true || Boolean(eventResult) || (sellPrice != null && sellPrice > 0) || (buyPrice != null && buyPrice > 0));
      const c: ContractEvt = {
        contractId,
        tradeId: Number.isFinite(Number(evt.tradeId)) ? Number(evt.tradeId) : undefined,
        result: eventResult,
        profit: informativeProfit ? liveProfit : sameContract ? previous?.profit : undefined,
        sellPrice: sellPrice ?? (sameContract ? previous?.sellPrice : undefined),
        buyPrice: buyPrice ?? (sameContract ? previous?.buyPrice : undefined),
        currentSpot: currentSpot ?? (sameContract ? previous?.currentSpot : undefined),
        currentSpotTime: currentSpotTime ?? (sameContract ? previous?.currentSpotTime : undefined),
        entrySpot: entrySpot ?? (sameContract ? previous?.entrySpot : undefined),
        entryDigit: entryDigit ?? (sameContract ? previous?.entryDigit : undefined),
        exitSpot: exitSpot ?? (sameContract ? previous?.exitSpot : undefined),
        exitDigit: exitDigit ?? (sameContract ? previous?.exitDigit : undefined),
        dateStart: dateStart ?? (sameContract ? previous?.dateStart : undefined),
        dateExpiry: dateExpiry ?? (sameContract ? previous?.dateExpiry : undefined),
        entryTickTime: entryTickTime ?? (sameContract ? previous?.entryTickTime : undefined),
        exitTickTime: exitTickTime ?? (sameContract ? previous?.exitTickTime : undefined),
        status: typeof evt.status === 'string' ? evt.status : typeof update.status === 'string' ? update.status : undefined,
        settled: eventSettled,
        sold: typeof evt.sold === 'boolean' ? evt.sold : undefined,
        isValidToSell: isValidToSell ?? (sameContract ? previous?.isValidToSell : undefined),
        phase: evt.phase as string | undefined,
        error: evt.error as string | undefined,
        update: {
          profit: informativeProfit ? liveProfit : sameContract ? previous?.profit : undefined,
          sellPrice: Number.isFinite(Number(update.sellPrice)) ? Number(update.sellPrice) : undefined,
          buyPrice: Number.isFinite(Number(update.buyPrice)) ? Number(update.buyPrice) : undefined,
          currentSpot: Number.isFinite(Number(update.currentSpot)) ? Number(update.currentSpot) : sameContract ? previous?.update?.currentSpot : undefined,
          currentSpotTime: Number.isFinite(Number(update.currentSpotTime)) ? Number(update.currentSpotTime) : sameContract ? previous?.update?.currentSpotTime : undefined,
          entrySpot: Number.isFinite(Number(update.entrySpot)) ? Number(update.entrySpot) : sameContract ? previous?.update?.entrySpot : undefined,
          entryDigit: Number.isFinite(Number(update.entryDigit)) ? Number(update.entryDigit) : sameContract ? previous?.update?.entryDigit : undefined,
          exitSpot: Number.isFinite(Number(update.exitSpot)) ? Number(update.exitSpot) : sameContract ? previous?.update?.exitSpot : undefined,
          exitDigit: Number.isFinite(Number(update.exitDigit)) ? Number(update.exitDigit) : sameContract ? previous?.update?.exitDigit : undefined,
          dateStart: Number.isFinite(Number(update.dateStart)) ? Number(update.dateStart) : sameContract ? previous?.update?.dateStart : undefined,
          dateExpiry: Number.isFinite(Number(update.dateExpiry)) ? Number(update.dateExpiry) : sameContract ? previous?.update?.dateExpiry : undefined,
          entryTickTime: Number.isFinite(Number(update.entryTickTime)) ? Number(update.entryTickTime) : sameContract ? previous?.update?.entryTickTime : undefined,
          exitTickTime: Number.isFinite(Number(update.exitTickTime)) ? Number(update.exitTickTime) : sameContract ? previous?.update?.exitTickTime : undefined,
          settled: typeof update.settled === 'boolean' ? update.settled : undefined,
          status: typeof update.status === 'string' ? update.status : undefined,
        },
      };
      patch.contract = c;
      if (contractId) {
        const retained = [...Object.entries(state.contracts).filter(([id]) => id !== contractId), [contractId, c] as const].slice(-12);
        patch.contracts = Object.fromEntries(retained);
      }
      if (c.result) {
        const contractId = String(evt.contractId ?? '');
        const tradeId = Number(evt.tradeId ?? 0);
        patch.trades = state.trades.map((trade) => {
          if (!(tradeId > 0 ? trade.id === tradeId : contractId && trade.contract_id === contractId)) return trade;
          return {
            ...trade,
            status: c.result as TradeRow['status'],
            profit: Number(c.profit ?? trade.profit ?? 0),
            resolved_at: Date.now(),
            entry_spot: Number.isFinite(Number(c.entrySpot)) ? Number(c.entrySpot) : trade.entry_spot,
            entry_digit: Number.isFinite(Number(c.entryDigit)) ? Number(c.entryDigit) : trade.entry_digit,
            exit_spot: Number.isFinite(Number(c.exitSpot)) ? Number(c.exitSpot) : trade.exit_spot,
            exit_digit: Number.isFinite(Number(c.exitDigit)) ? Number(c.exitDigit) : trade.exit_digit,
          };
        });
        if (c.phase !== 'purchased') {
          void refreshTrades();
        }
      }
      break;
    }
    case 'recovery': {
      patch.recovery = evt.recovery as Recovery;
      if (evt.reset) patch.contract = null;
      break;
    }
    case 'testlab': {
      const kind = evt.kind as TestLabActive['kind'];
      if (!kind) break;
      patch.testlab = {
        kind,
        phase: String(evt.phase ?? 'running'),
        configIndex: evt.configIndex !== undefined ? Number(evt.configIndex) : undefined,
        totalConfigs: evt.totalConfigs !== undefined ? Number(evt.totalConfigs) : undefined,
        config: evt.config ? String(evt.config) : undefined,
        tradesDone: evt.tradesDone !== undefined ? Number(evt.tradesDone) : undefined,
        tradesTarget: evt.tradesTarget !== undefined ? Number(evt.tradesTarget) : undefined,
        done: evt.done !== undefined ? Number(evt.done) : undefined,
        total: evt.total !== undefined ? Number(evt.total) : undefined,
        message: String(evt.message ?? ''),
      };
      break;
    }
    case 'entry_lab':
    case 'entrylab':
      patch.entryLab = (evt.state as EntryLabState | null) ?? (evt as unknown as EntryLabState);
      break;
    case 'paper_simulation':
      patch.paperSimulation = (evt.state as PaperSimulationState | null) ?? null;
      break;
    case 'market_scout':
      patch.marketScout = Array.isArray(evt.samples) ? evt.samples as MarketScoutSample[] : [];
      break;
    case 'momentum':
      patch.momentum = (evt.state as MomentumState | null) ?? null;
      break;
    case 'error':
      break;
    default:
      return;
  }
  set(patch, notify);
}

// Market feeds can deliver several symbols in the same paint interval. Retain
// the newest tick for every symbol, then publish the combined result once so a
// burst cannot force the entire dashboard to render for every WebSocket frame.
const pendingTicks = new Map<string, Record<string, unknown>>();
let tickFrame: number | null = null;

function flushPendingTicks(): void {
  if (tickFrame !== null) {
    window.cancelAnimationFrame(tickFrame);
    tickFrame = null;
  }
  if (pendingTicks.size === 0) return;
  const ticks = [...pendingTicks.values()];
  pendingTicks.clear();
  for (const tick of ticks) applyEvent(tick, false);
  notifyListeners();
}

function dispatchEvent(evt: Record<string, unknown>): void {
  if (String(evt.type ?? '') === 'tick') {
    const symbol = String(evt.symbol ?? '');
    if (!symbol) return;
    pendingTicks.set(symbol, evt);
    if (tickFrame === null) {
      tickFrame = window.requestAnimationFrame(() => {
        tickFrame = null;
        flushPendingTicks();
      });
    }
    return;
  }

  // A control/trade event must observe every tick that arrived before it and
  // must remain immediately visible to subscribers.
  flushPendingTicks();
  applyEvent(evt);
}

let ws: WebSocket | null = null;
let wsTimer: number | null = null;
let retry = 0;
let wsGeneration = 0;
let lastWsMessageAt = 0;
let lastStateSyncAt = 0;
let stateRefresh: Promise<void> | null = null;
let stateRefreshController: AbortController | null = null;

function resetWsConnection(): void {
  wsGeneration += 1;
  if (wsTimer) window.clearTimeout(wsTimer);
  wsTimer = null;
  if (ws) {
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try { ws.close(); } catch { /* already closing */ }
  }
  ws = null;
  retry = 0;
  stateRefreshController?.abort();
  stateRefreshController = null;
  stateRefresh = null;
  connectWs();
}

export function connectWs(): void {
  if (ws && (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN)) return;
  if (wsTimer) {
    window.clearTimeout(wsTimer);
    wsTimer = null;
  }
  wsGeneration += 1;
  const generation = wsGeneration;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const socket = new WebSocket(`${proto}://${location.host}/ws`);
  ws = socket;
  set({ ws: 'connecting' });

  socket.onopen = () => {
    if (generation !== wsGeneration || ws !== socket) return;
    retry = 0;
    lastWsMessageAt = Date.now();
    set({ ws: 'open' });
  };

  socket.onmessage = (msg) => {
    if (generation !== wsGeneration || ws !== socket) return;
    lastWsMessageAt = Date.now();
    try {
      dispatchEvent(JSON.parse(String(msg.data)));
    } catch {
      // ignore malformed frames
    }
  };

  socket.onclose = () => {
    if (generation !== wsGeneration || ws !== socket) return;
    ws = null;
    set({ ws: 'closed' });
    const delay = Math.min(15000, 1000 * 2 ** retry) + Math.floor(Math.random() * 350);
    retry += 1;
    if (wsTimer) window.clearTimeout(wsTimer);
    wsTimer = window.setTimeout(connectWs, delay);
  };

  socket.onerror = () => {
    if (generation !== wsGeneration || ws !== socket) return;
    try {
      socket.close();
    } catch {
      // ignore
    }
  };
}

window.addEventListener('pageshow', (ev) => {
  if (ev.persisted) {
    resetWsConnection();
    void refreshCoreState();
  }
});

function resumeFreshness(): void {
  if (document.visibilityState === 'hidden' || !navigator.onLine) return;
  if (!ws || ws.readyState !== WebSocket.OPEN || Date.now() - lastWsMessageAt > 35_000) resetWsConnection();
  if (Date.now() - lastStateSyncAt > 15_000) void refreshCoreState();
}

window.addEventListener('online', resumeFreshness);
document.addEventListener('visibilitychange', resumeFreshness);
window.setInterval(() => {
  if (document.visibilityState === 'hidden' || !navigator.onLine) return;
  if (ws?.readyState === WebSocket.OPEN && Date.now() - lastWsMessageAt > 35_000) resetWsConnection();
  if (Date.now() - lastStateSyncAt > 60_000) void refreshCoreState();
}, 15_000);

window.setInterval(() => {
  if (document.visibilityState === 'hidden' || !navigator.onLine) return;
  if (state.trades.some((trade) => trade.status === 'pending' || trade.status === 'purchasing')) void refreshTrades();
}, 2_000);

// ---- actions ----

function applyCoreState(s: State & { public_dashboard?: boolean; public_deriv_login?: boolean; multiplayer_enabled?: boolean; owner?: boolean }): void {
  const markets = Array.isArray(s.markets) ? s.markets : [];
  // Owner dashboard identity and the multiplayer player identity are separate.
  // Only reset player state when it is the owner session mirroring this login.
  const playerTracksOwner = Boolean(s.owner) && !s.multiplayer_enabled;
  const accountChanged = playerTracksOwner && state.session?.loginid !== s.session?.loginid;
  cachePublicMarkets(markets);
  set({
      feed: s.feed,
      markets,
      session: s.session,
      ...(accountChanged ? { playerSession: null, playerConnectionOpen: false, playerRecovery: null, playerTrades: [], digitRemainingLoss: null, digitTradeEvidence: [] } : {}),
      recovery: s.recovery,
      settings: s.settings,
      automation: s.automation,
      trades: s.trades,
      performance: s.performance,
      paperSimulation: s.paperSimulation ?? null,
      momentum: s.momentum ?? null,
      gold: s.gold ?? null,
      publicDashboard: Boolean(s.public_dashboard),
      publicDerivLogin: Boolean(s.public_deriv_login),
      multiplayerEnabled: Boolean(s.multiplayer_enabled),
      owner: Boolean(s.owner),
      digits: (() => {
        const out: Record<string, number[]> = {};
        for (const m of markets) {
          if (m.recentDigits.length) out[m.symbol] = m.recentDigits.slice(-1000);
        }
        return out;
      })(),
      selected: state.selected && markets.some((market) => market.symbol === state.selected)
        ? state.selected
        : s.selected ?? markets[0]?.symbol ?? null,
  });
  lastStateSyncAt = Date.now();
}

const playerTradeId = (id: string): number => Number.parseInt(id.replace(/-/g, '').slice(0, 12), 16);
/** Keep every digit family the player can place; only parity/matched kinds exist beyond Over/Under. */
const PLAYER_CONTRACT_TYPES: Record<string, TradeRow['contract_type']> = {
  over: 'DIGITOVER', under: 'DIGITUNDER', even: 'DIGITEVEN', odd: 'DIGITODD', matches: 'DIGITMATCH', differs: 'DIGITDIFF',
};
function playerTradeRow(raw: Record<string, unknown>): TradeRow {
  const contractType = PLAYER_CONTRACT_TYPES[String(raw.direction ?? '').toLowerCase()] ?? 'DIGITOVER';
  const status = raw.status === 'open' ? 'pending' : raw.status === 'unknown' ? 'timeout' : raw.status === 'purchasing' ? 'purchasing' : raw.status;
  return {
    id: playerTradeId(String(raw.id)), canonical_id:String(raw.id), engine_version:raw.engine_version?String(raw.engine_version):undefined, decision_id:raw.decision_id?String(raw.decision_id):undefined, account_id: `deriv:${String(raw.account_id)}`,
    ts: Date.parse(String(raw.created_at)) || 0, market: String(raw.market),
    contract_type: contractType, barrier: Number(raw.barrier),
    duration: 1, duration_unit: 't', stake: Number(raw.stake), ask_price: Number(raw.ask_price),
    payout: Number(raw.payout), est_win: Number(raw.core_probability)||0, profit: Number(raw.profit),
    status: status as TradeRow['status'], contract_id: String(raw.provider_contract_id ?? ''),
    purchase_id: String(raw.id), reason: raw.source === 'auto' ? 'Core Auto trade' : raw.source === 'brain' ? 'Core Brain trade' : 'player manual trade', origin: raw.source === 'auto' ? 'bot' : 'manual',
    resolved_at: raw.settled_at ? Date.parse(String(raw.settled_at)) : 0,
  };
}

let playerStateRequest = 0;
let playerStateRefresh: Promise<void> | null = null;
let playerStateRefreshQueued = false;
export async function refreshPlayerState(refreshAfterPending = false, force = false): Promise<void> {
  // A confirmed 401 means this browser has no player session. Keep the one
  // bootstrap probe, but avoid repeating the same guest request on every sync.
  if (state.playerAuthStatus === 'signed-out' && !force && !refreshAfterPending) return;
  if (playerStateRefresh) {
    if (refreshAfterPending) playerStateRefreshQueued = true;
    await playerStateRefresh;
    if (playerStateRefreshQueued) {
      playerStateRefreshQueued = false;
      await refreshPlayerState(false, force);
    }
    return;
  }
  const request = ++playerStateRequest;
  const refresh = (async () => {
    try {
      const response = await api<{ session: SessionInfo; risk?: Omit<Recovery, 'last_win_epoch' | 'updated_at'>; trades: Array<Record<string, unknown>> }>('/api/player/trading/state');
      // A slower response must never overwrite a newer account snapshot.
      if (request !== playerStateRequest) return;
      if (state.owner && state.multiplayerEnabled && state.session?.loginid !== response.session.loginid) return;
      set({
        playerSession: response.session,
        ...(state.playerSession?.loginid !== response.session.loginid ? { playerConnectionOpen: false } : {}),
        playerRecovery: response.risk ? { ...response.risk, last_win_epoch: 0, updated_at: 0 } : null,
        playerTrades: response.trades.map(playerTradeRow),
        playerAuthStatus: 'live',
        playerAuthMessage: '',
        playerAccountSwitch: state.playerAccountSwitch?.status === 'switching' ? { ...state.playerAccountSwitch, status: 'verified' } : null,
      });
    } catch (error) {
      if (request !== playerStateRequest) return;
      const decision = classifyPlayerStateFailure(error);
      if (decision.clearSession) {
        // Verified 401/revocation: the backend no longer honours this session.
        set({ playerSession: null, playerConnectionOpen: false, playerRecovery: null, playerTrades: [], playerAuthStatus: decision.status, playerAuthMessage: decision.message, playerAccountSwitch: null });
        return;
      }
      // Outage or transport failure: keep the last verified session on screen so a
      // 503 never looks like a logout, and let authorization stay server-side.
      const pendingSwitch = state.playerAccountSwitch;
      set({
        playerSession: state.playerSession,
        playerRecovery: state.playerRecovery,
        playerTrades: state.playerTrades,
        playerAuthStatus: state.playerSession ? decision.status : 'reconnecting',
        playerAuthMessage: decision.message,
        playerAccountSwitch: pendingSwitch?.status === 'switching' ? { ...pendingSwitch, status: 'failed' } : pendingSwitch,
      });
    }
  })();
  playerStateRefresh = refresh;
  try {
    await refresh;
  } finally {
    if (playerStateRefresh === refresh) {
      playerStateRefresh = null;
    }
  }
}

export async function loadPlayerAccounts(): Promise<Array<{ accountId: string; mode: 'demo' | 'real'; currency: string; balance: number }>> {
  const response = await api<{ accounts: Array<{ accountId: string; mode: 'demo' | 'real'; currency: string; balance: number }> }>('/api/player/accounts');
  return response.accounts;
}

export async function selectPlayerAccount(accountId: string): Promise<void> {
  // Switching stays transactional: the previous account's figures stay on
  // screen (marked as switching) until the backend confirms the selection.
  set({ playerAccountSwitch: { accountId, status: 'switching' }, playerAuthMessage: '' });
  try {
    await api('/api/player/accounts/select', { method: 'POST', body: JSON.stringify({ accountId }) });
  } catch (error) {
    set({ playerAccountSwitch: { accountId, status: 'failed' }, playerAuthStatus: state.playerSession ? 'live' : state.playerAuthStatus, playerAuthMessage: errorMessage(error) });
    throw error;
  }
  // Confirmed switch: nothing from the previous account may be shown as the new one.
  playerSocket?.close();
  playerStateRequest++;
  set({ playerSession: null, playerConnectionOpen: false, playerRecovery: null, playerTrades: [], playerAuthStatus: 'reconnecting', playerAuthMessage: '' });
  await refreshPlayerState(true);
  connectPlayerWs();
}

export async function logoutPlayer(): Promise<void> {
  await api('/api/player/logout', { method: 'POST' });
  playerSocket?.close();
  playerStateRequest++;
  playerStateRefreshQueued = false;
  set({ playerSession: null, playerConnectionOpen: false, playerRecovery: null, playerTrades: [], playerAuthStatus: 'signed-out', playerAuthMessage: 'Signed out', playerAccountSwitch: null });
}

let playerSocket: WebSocket | null = null;
function connectPlayerWs(): void {
  if (!state.playerSession || playerSocket || typeof WebSocket !== 'function') return;
  const accountId = state.playerSession.loginid;
  set({ playerConnectionOpen: false });
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/player-ws`);
  playerSocket = socket;
  socket.onmessage = (message) => {
    try {
      const event = JSON.parse(String(message.data));
      if (event.type === 'hello' && event.accountId === accountId && state.playerSession?.loginid === accountId) {
        set({ playerConnectionOpen: true });
      } else if (event.type === 'balance') {
        const balance = Number(event.balance);
        if (state.playerSession && state.playerSession.loginid === event.accountId && Number.isFinite(balance) && balance >= 0) {
          set({ playerSession: { ...state.playerSession, balance } });
        }
      } else if (event.type === 'trade' && state.playerSession?.loginid === event.accountId) {
        void refreshPlayerState(true);
      }
    } catch { /* Ignore malformed events. */ }
  };
  socket.onclose = () => {
    if (playerSocket === socket) { playerSocket = null; set({ playerConnectionOpen: false }); }
    if (state.playerSession) window.setTimeout(connectPlayerWs, 5000);
  };
  socket.onerror = () => socket.close();
}

async function refreshCoreState(): Promise<void> {
  if (stateRefresh) return stateRefresh;
  stateRefreshController?.abort();
  const controller = new AbortController();
  stateRefreshController = controller;
  const refresh = (async () => {
    try {
      const snapshot = (await api('/api/state', { signal: controller.signal })) as State & { public_dashboard?: boolean; multiplayer_enabled?: boolean; owner?: boolean };
      if (controller.signal.aborted || stateRefreshController !== controller) return;
      applyCoreState(snapshot);
      if (!snapshot.owner || snapshot.multiplayer_enabled) void refreshPlayerState();
    } catch {
      // Keep the last good state. WebSocket recovery continues independently.
    }
  })().finally(() => {
    if (stateRefreshController === controller) stateRefreshController = null;
    if (stateRefresh === refresh) stateRefresh = null;
  });
  stateRefresh = refresh;
  return stateRefresh;
}

export async function syncCoreState(): Promise<void> {
  await refreshCoreState();
}


let corePollingStarted=false;
let corePollingBusy=false;
/** The full 40-contract board; forecasts exist even when no trade qualifies. */
async function refreshCoreForecasts(account:string|undefined):Promise<void>{
  try{
    const board=await api<{accountId:string|null;forecasts:CoreForecastLite[];ranking:Omit<CoreForecastBoardState,'policy'>&{policy?:string};calibration?:CoreForecastBoardState['calibration']}>('/api/core/forecasts');
    const current=state.owner?state.session?.loginid:state.playerSession?.loginid;
    if(current!==account||board.accountId!==(current??null))return;
    set({coreForecasts:Array.isArray(board.forecasts)?board.forecasts:[],coreForecastBoard:board.ranking?{policy:String((board.ranking as {policy?:string}).policy??'digit-forecast-v2'),...board.ranking,calibration:board.calibration??board.ranking.calibration}:null});
  }catch{
    // No account-scoped forecast route (multiplayer unavailable). Keep the
    // public websocket board instead of blanking a working forecast display.
    if(!state.coreForecasts.length)set({coreForecasts:[],coreForecastBoard:null});
  }
}
async function refreshCorePredictions():Promise<void>{
  if(corePollingBusy||document.hidden)return;
  corePollingBusy=true;
  const account=state.owner?state.session?.loginid:state.playerSession?.loginid;
  try{
    const response=await api<{accountId:string|null;engineVersion:string;candidates:SignalCandidate[];autoEnabled?:boolean}>('/api/core/candidates');
    const current=state.owner?state.session?.loginid:state.playerSession?.loginid;
    if(current!==account||response.accountId!==(current??null))return;
    set({coreCandidates:Array.isArray(response.candidates)?response.candidates:[],coreAutoEnabled:response.autoEnabled===true});
    await refreshCoreForecasts(account);
  }catch{set({coreCandidates:[],coreAutoEnabled:false,coreForecasts:[],coreForecastBoard:null});}
  finally{corePollingBusy=false;}
}
function startCorePredictions(){
  if(corePollingStarted)return;corePollingStarted=true;
  void refreshCorePredictions();
  window.setInterval(()=>{void refreshCorePredictions();},1000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshCorePredictions();});
}

export async function bootstrap(): Promise<void> {
  startCorePredictions();
  signalStabilizer.reset();
  if (state.markets.length === 0) {
    const cachedMarkets = readCachedPublicMarkets();
    if (cachedMarkets.length > 0) set({ markets: cachedMarkets, selected: cachedMarkets[0]?.symbol ?? null });
  }
  // Start the player/session read alongside the core snapshot so a connected
  // Deriv account is recognised after one round trip instead of two.
  const playerState = refreshPlayerState().catch(() => {});
  try {
    await refreshCoreState();
  } catch (err) {
    // best-effort state load; the ws stream will repopulate
  }
  void playerState.then(() => { if (state.playerSession) connectPlayerWs(); });
  void loadAutoBacktestStatus();
  void loadAutoPaperStatus();
  connectWs();
}

export async function loadAutoBacktestStatus(): Promise<void> {
  try {
    const res = await api<{
      intervalMs: number;
      lastRunAt: number;
      nextRunAt: number;
      lastFingerprint: number;
      minNewDigits: number;
    }>('/api/test/backtest/status');
    set({ autoBacktest: res });
  } catch {
    // server may not support it yet on older builds - ignore
  }
}

export async function loadAutoPaperStatus(): Promise<void> {
  try {
    const res = await api<{ enabled: boolean; intervalMs: number; lastRunAt: number; nextRunAt: number | null }>('/api/test/paper/status');
    set({ autoPaper: res });
  } catch {
    // server may not support it yet on older builds - ignore
  }
}

export async function connectPat(token: string): Promise<SessionInfo> {
  const res = await api<{ ok: boolean; session: SessionInfo }>('/api/auth/pat', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
  set({ session: res.session });
  return res.session;
}

export async function oauthStart(): Promise<string> {
  const res = await api<{ ok: boolean; url: string }>('/api/auth/oauth/start');
  if (!res.url) throw new Error('OAuth not configured');
  return res.url;
}

export async function logout(): Promise<void> {
  await api('/api/auth/logout', { method: 'POST' });
  signalStabilizer.reset();
  set({ session: null, digitTradeEvidence: [], digitRemainingLoss: null, automation: null, signal: null, displaySignal: null, quotes: {}, decision: null, hold: null, contract: null, contracts: {}, ledgerEntries: [] });
}

export async function startAutomation(opts?: {
  strategyMode?: Settings['strategy_mode'];
  entryMode?: Settings['entry_mode'];
  baseStake?: number;
  maxTrades?: number;
}): Promise<void> {
  try {
    const body: Record<string, unknown> = {};
    if (opts?.strategyMode !== undefined) body.strategy_mode = opts.strategyMode;
    if (opts?.entryMode !== undefined) body.entry_mode = opts.entryMode;
    if (opts?.baseStake !== undefined) body.base_stake = opts.baseStake;
    if (opts?.maxTrades !== undefined) body.max_trades = opts.maxTrades;
    const res = await api<{ state: AutomationState }>('/api/automation/start', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    set({ automation: res.state });
    return;
  } catch (err) {
    throw err;
  }
}

export async function stopAutomation(): Promise<void> {
  const res = await api<{ state: AutomationState }>('/api/automation/stop', { method: 'POST' });
  set({ automation: res.state, decision: null });
}

export async function startPaperSimulation(): Promise<PaperSimulationState> {
  const res = await api<{ ok: boolean; state: PaperSimulationState }>('/api/paper/start', { method: 'POST' });
  set({ paperSimulation: res.state });
  return res.state;
}

export async function stopPaperSimulation(): Promise<PaperSimulationState> {
  const res = await api<{ ok: boolean; state: PaperSimulationState }>('/api/paper/stop', { method: 'POST' });
  set({ paperSimulation: res.state });
  return res.state;
}

export async function resetPaperSimulation(): Promise<PaperSimulationState> {
  const res = await api<{ ok: boolean; state: PaperSimulationState }>('/api/paper/reset', { method: 'POST' });
  set({ paperSimulation: res.state });
  return res.state;
}

// ---- multiplier momentum research actions ----

export async function loadMomentumState(): Promise<MomentumState | null> {
  const res = await api<{ state: MomentumState | null }>('/api/momentum/state');
  set({ momentum: res.state });
  return res.state;
}

export async function startMomentumResearch(): Promise<MomentumState> {
  const res = await api<{ state: MomentumState }>('/api/momentum/start', {
    method: 'POST',
  });
  set({ momentum: res.state });
  return res.state;
}

export async function stopMomentumResearch(): Promise<MomentumState | null> {
  const res = await api<{ state: MomentumState | null }>('/api/momentum/stop', { method: 'POST' });
  set({ momentum: res.state });
  return res.state;
}

/** Starts the server-owned cTrader OAuth handoff. No broker credential enters browser state. */
export async function startGoldOAuth(): Promise<string> {
  const res = await api<{ ok: boolean; url: string }>('/api/gold/oauth/start', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  if (!res.url) throw new Error('cTrader authorization is not available');
  return res.url;
}

export async function disconnectGoldOAuth(): Promise<void> {
  const res = await api<{ ok: boolean; connection: GoldConnectionState }>('/api/gold/oauth/disconnect', { method: 'POST' });
  set({ gold: state.gold ? { ...state.gold, connection: res.connection } : state.gold });
}

export async function loadGoldDemoAccounts(): Promise<GoldDemoAccount[]> {
  const res = await api<{ accounts: GoldDemoAccount[] }>('/api/gold/oauth/accounts');
  return Array.isArray(res.accounts) ? res.accounts : [];
}

export async function selectGoldDemoAccount(accountId: string): Promise<void> {
  const res = await api<{ ok: boolean; connection: GoldConnectionState }>('/api/gold/oauth/accounts/select', {
    method: 'POST',
    body: JSON.stringify({ accountId }),
  });
  set({ gold: state.gold ? { ...state.gold, connection: res.connection } : state.gold });
}

function updateGoldPaperState(paperState: GoldPaperState): void {
  set({ gold: state.gold ? { ...state.gold, paper: { ...state.gold.paper, state: paperState } } : state.gold });
}

export async function openGoldPaperTrade(input: {
  side: GoldSide;
  volume: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
}): Promise<GoldPaperOpenResult> {
  const res = await api<GoldPaperOpenResult>('/api/gold/paper/orders', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  updateGoldPaperState(res.state);
  return res;
}

export async function closeGoldPaperTrade(positionId: string): Promise<GoldPaperCloseResult> {
  const res = await api<GoldPaperCloseResult>(`/api/gold/paper/positions/${encodeURIComponent(positionId)}/close`, {
    method: 'POST',
  });
  updateGoldPaperState(res.state);
  return res;
}

export async function resetGoldPaperTrade(): Promise<GoldPaperState> {
  const res = await api<{ state: GoldPaperState }>('/api/gold/paper/reset', { method: 'POST' });
  updateGoldPaperState(res.state);
  return res.state;
}

export async function placeGoldDerivTrade(input: {
  side: GoldSide;
  stake: number;
  multiplier: number;
  takeProfit?: number | null;
  stopLoss?: number | null;
}): Promise<GoldDerivTradePurchase> {
  const res = await api<{ ok: boolean; trade: GoldDerivTradePurchase }>('/api/gold/trade', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  void refreshCoreState();
  return res.trade;
}

export async function closeGoldDerivTrade(target?: { tradeId?: number; contractId?: string }): Promise<GoldDerivTradeClose> {
  const res = await api<{ ok: boolean; sold: GoldDerivTradeClose }>('/api/gold/close', {
    method: 'POST',
    body: JSON.stringify(target ?? {}),
  });
  void refreshCoreState();
  return res.sold;
}

export async function loadMultiplierOptions(input: {
  symbol: string;
  direction: 'up' | 'down' | 'BUY' | 'SELL';
  stake: number;
  signal?: AbortSignal;
}): Promise<MultiplierOptionsResult> {
  return api<MultiplierOptionsResult>('/api/multiplier/options', {
    method: 'POST',
    signal: input.signal,
    body: JSON.stringify({
      symbol: input.symbol,
      direction: input.direction,
      stake: input.stake,
    }),
  });
}

// Gold state is intentionally non-secret. Deriv demo execution still happens
// only through explicit POST actions and never exposes OAuth tokens.
export async function loadGoldState(): Promise<GoldModuleState | null> {
  try {
    const res = await api<{ state: GoldModuleState }>('/api/gold/state');
    set({ gold: res.state });
    return res.state;
  } catch {
    return state.gold;
  }
}

export async function runGoldBacktest(): Promise<GoldBacktestResult> {
  const res = await api<{ result: GoldBacktestResult }>('/api/gold/backtests/run', { method: 'POST' });
  set({ gold: state.gold ? { ...state.gold, backtest: { ...state.gold.backtest, result: res.result } } : state.gold });
  return res.result;
}

export async function focusMomentumMarket(symbol: string): Promise<MomentumState | null> {
  const res = await api<{ state: MomentumState | null }>('/api/momentum/focus', {
    method: 'POST',
    body: JSON.stringify({ symbol }),
  });
  set({ momentum: res.state });
  return res.state;
}

export async function placeMomentumDemoTrade(input: {
  direction: 'up' | 'down';
  stake: number;
  multiplier: number;
  takeProfit?: number;
  stopLoss?: number;
}): Promise<MomentumTradePurchase> {
  const res = await api<{ trade?: MomentumTradePurchase; session?: SessionInfo }>('/api/momentum/trade', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (res.session) set({ session: res.session });
  if (!res.trade) throw new Error('The demo order service did not confirm a purchase.');
  return res.trade;
}

export async function closeMomentumDemoTrade(target?: { tradeId?: number; contractId?: string }): Promise<MomentumTradeClose> {
  const res = await api<{ ok?: boolean; sold?: MomentumTradeClose; trade?: TradeRow; session?: SessionInfo }>('/api/momentum/close', {
    method: 'POST',
    body: JSON.stringify(target ?? {}),
  });
  if (res.trade) set({ trades: [res.trade, ...state.trades.filter((trade) => trade.id !== res.trade!.id)].slice(0, 50) });
  if (res.session) set({ session: res.session });
  if (!res.sold) throw new Error('The demo close service did not confirm a sale.');
  return res.sold;
}

export async function unlockDashboard(token: string): Promise<void> {
  await api('/api/auth/owner', { method: 'POST', body: JSON.stringify({ token }) });
  await bootstrap();
}

export async function arm(): Promise<number> {
  const res = await api<{ armed_until: number }>('/api/automation/arm', { method: 'POST' });
  if (!Number.isFinite(res.armed_until) || res.armed_until <= Date.now()) {
    throw new Error('The server did not confirm owner approval for Ranger Auto.');
  }
  return res.armed_until;
}

export async function disarmRangerAutomation(): Promise<void> {
  await api('/api/automation/disarm', { method: 'POST' });
}

export async function loadDerivAccounts(): Promise<DerivAccountInfo[]> {
  const res = await api<{ accounts: DerivAccountInfo[] }>('/api/auth/accounts');
  return Array.isArray(res.accounts) ? res.accounts : [];
}

export async function switchDerivAccount(accountId: string): Promise<SessionInfo> {
  const res = await api<{ ok: boolean; session: SessionInfo }>('/api/auth/switch-account', {
    method: 'POST',
    body: JSON.stringify({ accountId }),
  });
  signalStabilizer.reset();
  playerStateRequest++;
  set({ session: res.session, trades: [], playerSession: null, playerConnectionOpen: false, playerRecovery: null, playerTrades: [], digitTradeEvidence: [], digitRemainingLoss: null, performance: null, recovery: null, contract: null, contracts: {}, decision: null });
  await refreshTrades();
  if (state.multiplayerEnabled) await refreshPlayerState();
  return res.session;
}

/** Explicit owner action used by Account when Deriv confirms a live contract. */
export async function cashOutAccountOpenContract(): Promise<{ ok: boolean; contractId: string; soldFor: number }> {
  return api('/api/auth/close-open-contract', { method: 'POST' });
}

export interface AccountCashOutAllResult {
  ok: boolean;
  closed: Array<{ tradeId: number | null; contractId: string; soldFor: number }>;
  failed: Array<{ tradeId: number | null; contractId: string; error: string }>;
  message?: string;
}

/** Explicitly cash out every cash-out eligible Deriv contract on this account. */
export async function cashOutAllAccountOpenContracts(): Promise<AccountCashOutAllResult> {
  return api('/api/auth/close-all-open-contracts', { method: 'POST' });
}

export type DigitContractKind = 'over' | 'under' | 'even' | 'odd' | 'matches' | 'differs';
export interface CoreForecastLite {
  forecastId: string;
  market: string;
  display: string;
  kind: DigitContractKind;
  barrier: number | null;
  digit: number | null;
  label: string;
  probability: number;
  baseProbability: number;
  probabilityEdge: number;
  verdict: 'green' | 'red' | 'flat';
  confidence: number;
  samples: number;
  recentSamples: number;
  historicalFrequency: number;
  recentFrequency: number;
  volatility: number;
  regime: string;
  trend: string;
  transitionSamples: number;
  payoutRatio: number | null;
  payoutSource: 'estimate' | 'live_quote' | 'none';
  breakeven: number | null;
  edge: number | null;
  expectedROI: number | null;
  edgeVerified: boolean;
  actionable: boolean;
  quality?: 'strong' | 'weak' | 'watch' | 'analysing' | 'stale';
  status: string;
  reason: string;
  at: number;
  cutoff: { epoch: number; quote: number; digit: number; sequence?: number; segment?: string };
}
export interface CoreForecastBoardState {
  policy: string;
  status: string;
  reason: string;
  total: number;
  actionable: number;
  priced: number;
  verified: number;
  counts: Record<string, number>;
  best: CoreForecastLite | null;
  bestOpportunity: CoreForecastLite | null;
  bestOverall?: CoreForecastLite | null;
  bestEven?: CoreForecastLite | null;
  bestOdd?: CoreForecastLite | null;
  bestMatch?: CoreForecastLite | null;
  bestDiffer?: CoreForecastLite | null;
  bestOver?: CoreForecastLite | null;
  bestUnder?: CoreForecastLite | null;
  bestOverUnder: CoreForecastLite | null;
  bestEvenOdd: CoreForecastLite | null;
  bestMatches: CoreForecastLite | null;
  bestDiffers: CoreForecastLite | null;
  tones?: Record<string, number>;
  ranked?: CoreForecastLite[];
  calibration?: { settled: number; wins: number; accuracy: number | null; expectedAccuracy: number | null; brier: number | null; baselineBrier: number | null; pending: number };
}
export interface ManualOrder {
  expectedAccountId?: string;
  market: string;
  direction: DigitContractKind;
  barrier: number;
  stake: number;
  estWin: number;
  entryMode?: 'instant' | 'model' | 'digit-trigger' | 'digit-trigger-confirmed';
  /** A companion-confirmed order. The API rejects this unless the active account is demo. */
  companionDemo?: boolean;
  /** Automated pasture orders require an active server-side arm on real accounts. */
  rangerAutomation?: boolean;
  /** Optional minimum server-estimated edge, expressed as a fraction. */
  minEdge?: number | null;
  /** Optional minimum forecast probability for Auto, expressed as a fraction. */
  minProbability?: number | null;
  /** Snapshot shown on the cow when submitted; display metadata only, never a risk input. */
  cowDisplay?: { edge: number | null; confidence: number | null; shownAt: number; brainPick?: boolean; shotTick?: { quote: number; digit: number; epoch: number } | null } | null;
  /** Stable for one operator action so retries can never create a second buy. */
  idempotencyKey?: string;
}

export interface ManualTradePreview {
  previewId: string;
  expiresAt: number;
  order: {
    market: string;
    direction: DigitContractKind;
    barrier: number;
    stake: number;
    entryMode: ManualOrder['entryMode'];
  };
  quote: {
    ask: number;
    payout: number;
    potentialProfit: number;
    breakeven: number;
  };
  model: {
    estimatedWin: number;
    edge: number;
  };
  account: {
    mode: 'demo' | 'real';
    currency: string;
    balance: number;
    balanceAfter: number;
  };
  market: {
    display: string;
    lastDigit: number;
    lastEpoch: number;
    fresh: boolean;
  };
  risk: { ok: true; reason: string };
}

export interface ManualTradeResult {
  ok: true;
  reused?: boolean;
  trade: {
    id: number;
    contractId: string;
    ask: number;
    payout: number;
    estimatedWin: number;
    breakeven: number;
    edge: number;
  };
}

function withManualIdempotency(order: ManualOrder): ManualOrder {
  return { ...order, idempotencyKey: order.idempotencyKey ?? crypto.randomUUID() };
}

export async function manualTrade(order: ManualOrder): Promise<ManualTradeResult> {
  return api<ManualTradeResult>('/api/trade/manual', {
    method: 'POST',
    body: JSON.stringify(withManualIdempotency(order)),
  });
}

export async function previewManualTrade(order: ManualOrder): Promise<ManualTradePreview> {
  return api<ManualTradePreview>('/api/trade/manual/preview', {
    method: 'POST',
    body: JSON.stringify(order),
  });
}

export async function confirmManualTrade(previewId: string, idempotencyKey: string): Promise<ManualTradeResult> {
  return api<ManualTradeResult>('/api/trade/manual/confirm', {
    method: 'POST',
    body: JSON.stringify({ previewId, idempotencyKey }),
  }, 20_000);
}

export async function previewPlayerTrade(order: ManualOrder): Promise<ManualTradePreview> {
  const raw = await api<{
    previewId: string; expiresAt: number; order: { market: string; direction: DigitContractKind; barrier: number; stake: number };
    quote: { ask: number; payout: number }; edge: number;
    account: { balance: number; currency: string; mode: 'demo' | 'real' };
  }>('/api/player/trade/preview', { method: 'POST', body: JSON.stringify(order) });
  const market = state.markets.find(item => item.symbol === raw.order.market);
  return {
    previewId: raw.previewId, expiresAt: raw.expiresAt,
    order: { ...raw.order, entryMode: 'instant' },
    quote: { ...raw.quote, potentialProfit: raw.quote.payout - raw.quote.ask, breakeven: raw.quote.ask / raw.quote.payout },
    model: { estimatedWin: raw.edge + raw.quote.ask / raw.quote.payout, edge: raw.edge },
    account: { ...raw.account, balanceAfter: Math.max(0, raw.account.balance - raw.quote.ask) },
    market: { display: market?.display ?? raw.order.market, lastDigit: market?.lastDigit ?? 0, lastEpoch: market?.lastEpoch ?? 0, fresh: market?.fresh ?? false },
    risk: { ok: true, reason: 'Account, balance, feed, open-contract and quote checks passed.' },
  };
}

export async function confirmPlayerTrade(previewId: string, confirmRealFunds: boolean): Promise<ManualTradeResult> {
  const result = await api<{ ok: true; contractId: string; reservationId: string; ask: number; payout: number }>(
    '/api/player/trade/confirm', { method: 'POST', body: JSON.stringify({ previewId, idempotencyKey: crypto.randomUUID(), confirmRealFunds }) }, 45_000);
  // The server emits a trade event after persisting; use it when the socket is
  // live and fall back to an HTTP refresh when it is disconnected.
  if (!playerSocket || typeof WebSocket !== 'function' || playerSocket.readyState !== WebSocket.OPEN) void refreshPlayerState(true);
  return { ok: true, trade: { id: playerTradeId(result.reservationId), contractId: result.contractId, ask: result.ask, payout: result.payout, estimatedWin: 0, breakeven: result.ask / result.payout, edge: 0 } };
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const res = await api<Settings>('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
  set({ settings: res });
  return res;
}

export function selectMarket(symbol: string | null): void {
  set({ selected: symbol });
}

export async function clearStuckTrade(): Promise<void> {
  try {
    const res = await api<{ ok: boolean; message: string }>('/api/trade/clear-stuck', { method: 'POST' });
    return;
  } catch (err) {
    throw err;
  }
}

const tradeRefreshes = new Map<string, Promise<void>>();

function mergeTradeRefreshRows(rows: TradeRow[], requestedLimit: number): TradeRow[] {
  const next = rows.slice(0, requestedLimit);
  const byId = new Set(next.map((trade) => trade.id));
  const keepLimit = Math.max(requestedLimit, state.trades.length);
  for (const existing of state.trades) {
    if (next.length >= keepLimit) break;
    if (!byId.has(existing.id)) next.push(existing);
  }
  return next.sort((a, b) => b.id - a.id).slice(0, keepLimit);
}

export async function refreshTrades(limit = 50): Promise<void> {
  const account = state.session?.loginid ?? '';
  const refreshKey = `${account}:${limit}`;
  const current = tradeRefreshes.get(refreshKey);
  if (current) return current;
  const refresh = (async () => { try {
    const session = state.session;
    const res = await api<{ trades: TradeRow[]; evidence?: State['digitTradeEvidence']; remainingLoss?: State['digitRemainingLoss']; performance?: PerformanceSummary }>(`/api/history?limit=${limit}`);
    if (state.session?.loginid !== session?.loginid) return;
    if (Array.isArray(res.trades)) set({ trades: mergeTradeRefreshRows(res.trades, limit), digitTradeEvidence: Array.isArray(res.evidence) ? res.evidence : [], digitRemainingLoss: res.remainingLoss && Number.isFinite(res.remainingLoss.amount) ? res.remainingLoss : null, performance: res.performance ?? state.performance });
  } catch {
    // best-effort refresh; stale list is fine
  } })().finally(() => tradeRefreshes.delete(refreshKey));
  tradeRefreshes.set(refreshKey, refresh);
  return refresh;
}

/** Fetch one account-scoped page without changing the live trade store. */
export async function fetchTradeHistoryPage(beforeId?: number): Promise<TradeRow[]> {
  const suffix = beforeId === undefined ? '' : `&beforeId=${beforeId}`;
  const result = await api<{ trades: TradeRow[] }>(`/api/history?limit=50${suffix}`);
  return Array.isArray(result.trades) ? result.trades : [];
}

/** Owner-only audit history. The API scopes account rows to the active login. */
export async function loadLedgerEntries(limit = 200): Promise<void> {
  try {
    const res = await api<{ entries: LedgerEntry[] }>(`/api/ledger?limit=${limit}`);
    set({ ledgerEntries: Array.isArray(res.entries) ? res.entries.slice(0, limit) : [] });
  } catch {
    // Keep the audit view empty when the dashboard is locked or an older server is running.
    set({ ledgerEntries: [] });
  }
}

/** Owner-only virtual paper history, intentionally separate from account audit rows. */
export async function loadPaperLedgerEntries(limit = 200): Promise<void> {
  try {
    const res = await api<{ entries: LedgerEntry[] }>(`/api/paper/history?limit=${limit}`);
    set({ paperLedgerEntries: Array.isArray(res.entries) ? res.entries.slice(0, limit) : [] });
  } catch {
    set({ paperLedgerEntries: [] });
  }
}

type PaperTradeApi = {
  contract_ref?: unknown;
  opened_at?: unknown;
  updated_at?: unknown;
  market?: unknown;
  direction?: unknown;
  barrier?: unknown;
  stake?: unknown;
  payout?: unknown;
  est_win?: unknown;
  status?: unknown;
  profit?: unknown;
  entry_spot?: unknown;
  exit_spot?: unknown;
  exit_digit?: unknown;
  strategy?: unknown;
  lifecycle?: unknown;
};

function paperNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function paperText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function paperEvidenceText(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, raw]) => typeof raw === 'number' && Number.isFinite(raw))
    .slice(0, 6)
    .map(([key, raw]) => `${key.replaceAll('_', ' ')} ${(Number(raw) * 100).toFixed(1)}%`);
  return entries.length ? entries.join(' | ') : null;
}

function paperTradeFromApi(raw: PaperTradeApi): PaperTrade | null {
  const contractRef = paperText(raw.contract_ref);
  const market = paperText(raw.market);
  if (!contractRef || !market) return null;
  const strategyRaw = raw.strategy && typeof raw.strategy === 'object' && !Array.isArray(raw.strategy)
    ? raw.strategy as Record<string, unknown>
    : null;
  const direction = raw.direction === 'under' ? 'under' : 'over';
  const statusRaw = String(raw.status ?? 'open');
  const status: PaperTrade['status'] = statusRaw === 'won' || statusRaw === 'lost' || statusRaw === 'cancelled' ? statusRaw : 'open';
  const lifecycle = Array.isArray(raw.lifecycle)
    ? raw.lifecycle.map((entry) => {
      const row = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {};
      return {
        event: String(row.event ?? 'recorded'),
        ts: paperNumber(row.ts) ?? 0,
        status: String(row.status ?? ''),
        profit: paperNumber(row.profit),
        reason: paperText(row.reason),
      };
    })
    : undefined;
  const strategyMode = paperText(strategyRaw?.strategy_mode);
  const botMode = paperText(strategyRaw?.bot_mode);
  return {
    contractRef,
    market,
    direction,
    barrier: paperNumber(raw.barrier) ?? 0,
    stake: paperNumber(raw.stake) ?? 0,
    payout: paperNumber(raw.payout) ?? 0,
    status,
    profit: paperNumber(raw.profit),
    entryEpoch: paperNumber(raw.opened_at),
    exitEpoch: paperNumber(raw.updated_at),
    entryQuote: paperNumber(raw.entry_spot),
    exitQuote: paperNumber(raw.exit_spot),
    entryDigit: null,
    exitDigit: paperNumber(raw.exit_digit),
    estimatedWin: paperNumber(raw.est_win),
    edge: strategyRaw ? paperNumber((strategyRaw.evidence as Record<string, unknown> | undefined)?.edge) : null,
    strategy: strategyMode && botMode ? `${strategyMode.replaceAll('_', ' ')} / ${botMode}` : strategyMode,
    strategySnapshot: strategyMode && botMode ? `Shared configured scanner: ${strategyMode.replaceAll('_', ' ')} strategy in ${botMode} mode.` : null,
    reason: paperText(strategyRaw?.candidate_reason),
    evidence: paperEvidenceText(strategyRaw?.evidence),
    lifecycle,
  };
}

const paperTradeRefreshes = new Map<number, Promise<void>>();

/** Contract-level virtual paper ledger. Older deployments may not expose this API yet. */
export async function loadPaperTrades(limit = 200): Promise<void> {
  const pending = paperTradeRefreshes.get(limit);
  if (pending) return pending;
  const refresh = (async () => { try {
    const res = await api<{ trades?: PaperTradeApi[]; portfolio?: PaperPortfolio }>(`/api/paper/trades?limit=${limit}`);
    set({
      paperTrades: Array.isArray(res.trades) ? res.trades.map(paperTradeFromApi).filter((trade): trade is PaperTrade => trade != null).slice(0, limit) : [],
      paperPortfolio: res.portfolio ?? null,
    });
  } catch {
    // A temporary network failure should not erase the last research snapshot.
  } })().finally(() => paperTradeRefreshes.delete(limit));
  paperTradeRefreshes.set(limit, refresh);
  return refresh;
}

/** Detailed virtual-paper evidence for the selected contract. */
export async function loadPaperTrade(contractRef: string): Promise<PaperTrade | null> {
  try {
    const res = await api<{ trade?: PaperTradeApi }>(`/api/paper/trades/${encodeURIComponent(contractRef)}`);
    return res.trade ? paperTradeFromApi(res.trade) : null;
  } catch {
    return null;
  }
}

export async function resetPerformance(): Promise<void> {
  const performance = await api<PerformanceSummary>('/api/performance/reset', { method: 'POST' });
  set({ performance });
}

// ---- testlab actions ----

export async function loadTestRuns(kind?: 'backtest' | 'paper'): Promise<TestRunRow[]> {
  const qs = kind ? `?kind=${kind}` : '';
  const res = await api<{ runs: TestRunRow[] }>(`/api/test/runs${qs}`);
  const runs = Array.isArray(res.runs) ? res.runs : [];
  set({
    testRuns: kind ? [...runs, ...state.testRuns.filter((r) => r.kind !== kind)].sort((a, b) => b.id - a.id) : runs,
  });
  return runs;
}

export async function loadPatternsData(): Promise<void> {
  try {
    const res = await api<{ patterns: PatternRow[]; calibration: CalibrationReport }>('/api/patterns');
    set({ patterns: { patterns: res.patterns ?? [], calibration: res.calibration ?? null } });
  } catch {
    // best-effort
  }
}

/** Best-effort because older servers do not expose continuous Entry Lab state yet. */
export async function loadEntryLabState(): Promise<void> {
  try {
    const res = await api<{ state?: EntryLabState } | EntryLabState>('/api/entry-lab');
    const candidate: EntryLabState | null = ('state' in res ? res.state : res) as EntryLabState | null;
    if (candidate && Array.isArray(candidate.products)) set({ entryLab: candidate });
  } catch {
    // Keep the Lab useful while the entry-test service is unavailable or warming up.
  }
}

export interface BacktestDetail {
  runs: TestRunRow[];
  results: Array<{ config: { strategyMode: string; botMode: string }; equity: number[] }>;
}

export async function runTestBacktest(opts?: { target?: number; configs?: string[] }): Promise<void> {
  const body: Record<string, unknown> = {};
  if (opts?.target !== undefined) body.target = opts.target;
  if (opts?.configs?.length) body.configs = opts.configs;
  const res = await api<{ ok: boolean } & BacktestDetail>('/api/test/backtest', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (res.ok) {
    const equity: Record<string, number[]> = {};
    for (const r of res.results ?? []) {
      equity[`backtest-${r.config.strategyMode}-${r.config.botMode}`] = r.equity;
    }
    set({
      testRuns: [...(res.runs ?? []), ...state.testRuns.filter((r) => r.kind !== 'backtest')].sort((a, b) => b.id - a.id),
      testEquity: { ...state.testEquity, ...equity },
      testlab: null,
    });
  }
}

export async function runTestPaper(opts?: { tradesPerConfig?: number; configs?: string[] }): Promise<void> {
  const body: Record<string, unknown> = {};
  if (opts?.tradesPerConfig !== undefined) body.trades_per_config = opts.tradesPerConfig;
  if (opts?.configs?.length) body.configs = opts.configs;
  const res = await api<{ ok: boolean; result: { runs: TestRunRow[]; completed: number; failed: number } }>('/api/test/paper', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (res.ok) {
    set({ testRuns: [...(res.result?.runs ?? []), ...state.testRuns.filter((r) => r.kind !== 'paper')].sort((a, b) => b.id - a.id), testlab: null });
  }
}

export async function runPatternScan(): Promise<void> {
  const res = await api<{ ok: boolean; result: { inserted: number; confirmed: number; noise: number } }>('/api/patterns/scan', {
    method: 'POST',
    body: JSON.stringify({}),
  });
  if (res.ok) {
    set({ testlab: null });
    await loadPatternsData();
  }
}


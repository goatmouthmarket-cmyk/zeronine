import {
  CORE_ENGINE_VERSION, CORE_FORECAST_POLICY,
  rankCoreCandidates, rankCoreForecasts, rankCoreForecastBoard, isCorePastureCandidate, coreQualifiedOpportunities,
  type CoreForecast, type CoreForecastBoardSummary,
} from './predictionEngine.ts';
import type { MarketRegistry } from './marketState.ts';
import { classifyCoreForecast, type CoreSignalTone } from './signalQuality.ts';
import {
  analyzeDigitWindows,
  type CoreDigitAnalysis, type CoreDigitTemperature, type CoreDigitTrend,
} from './digitAnalysis.ts';

/**
 * One public Core publication. It is built from the market feed only, so it is
 * identical with or without multiplayer: no account, route or database is
 * consulted. Every payload carries the full 40-contract board and the
 * actionable subset separately, plus the feed evidence that explains them.
 */
export interface CoreSignalMarket {
  symbol: string;
  display: string;
  fresh: boolean;
  lastEpoch: number | null;
  ageMs: number | null;
  liveSamples: number;
  historicalSamples: number;
  transitionSamples: number;
}

export interface CoreSignalFeed {
  /** True when at least one market has a tick inside the freshness window. */
  connected: boolean;
  markets: number;
  fresh: number;
  latestTickEpoch: number | null;
  tickAgeMs: number | null;
}

export interface CoreSignalPayload {
  engineVersion: typeof CORE_ENGINE_VERSION;
  policy: typeof CORE_FORECAST_POLICY;
  /** When this publication was generated. */
  publishedAt: number;
  candidates: ReturnType<typeof rankCoreCandidates>;
  /** Every contract family that passes the shared eligibility rule. */
  opportunities: CoreForecastWire[];
  forecasts: CoreForecastWire[];
  /**
   * Alias of `forecasts` for in-process callers. It is non-enumerable so one
   * publication does not carry the same 40-per-market board twice.
   */
  coreForecasts: CoreForecastWire[];
  ranking: LeanBoard;
  forecastBoard: LeanBoard;
  status: CoreForecastBoardSummary['status'];
  reason: string;
  holds: boolean;
  feed: CoreSignalFeed;
  markets: CoreSignalMarket[];
  /** Independent 10/20/30/50/60-tick readings for every market. */
  digitAnalysis: CoreDigitAnalysisWire[];
}

/** The analysis as it travels: the same readings, rounded for one frame. */
export interface CoreDigitAnalysisWire {
  symbol: string;
  engineVersion: CoreDigitAnalysis['engineVersion'];
  windowSizes: readonly number[];
  samples: number;
  latestDigit: number | null;
  distribution: number[];
  frequency: number[];
  hot: number[];
  cold: number[];
  trend: CoreDigitTrend[];
  parity: CoreDigitAnalysis['parity'];
  over: number[];
  under: number[];
  matches: number[];
  differs: number[];
  volatility: CoreDigitAnalysis['volatility'];
  regime: CoreDigitAnalysis['regime'];
  windows: CoreDigitWindowWire[];
}

export interface CoreDigitWindowWire {
  window: number;
  samples: number;
  counts: number[];
  frequency: number[];
  smoothed: number[];
  entropy: number;
  volatility: number;
  even: number;
  odd: number;
  over: number[];
  under: number[];
  matches: number[];
  differs: number[];
  zScores: number[];
  temperature: CoreDigitTemperature[];
  trend: CoreDigitTrend[];
  evenTrend: CoreDigitTrend;
  hot: number[];
  cold: number[];
}
const round4 = (value: number): number => Math.round(value * 1e4) / 1e4;
const roundAll = (values: readonly number[]): number[] => values.map(round4);
function leanDigitAnalysis(symbol: string, analysis: CoreDigitAnalysis): CoreDigitAnalysisWire {
  return {
    symbol,
    engineVersion: analysis.engineVersion,
    windowSizes: analysis.windowSizes,
    samples: analysis.samples,
    latestDigit: analysis.latestDigit,
    distribution: analysis.distribution.slice(),
    frequency: roundAll(analysis.frequency),
    hot: analysis.hot.slice(),
    cold: analysis.cold.slice(),
    trend: analysis.trend.slice(),
    parity: { ...analysis.parity, even: round4(analysis.parity.even), odd: round4(analysis.parity.odd), recentEven: round4(analysis.parity.recentEven) },
    over: roundAll(analysis.over),
    under: roundAll(analysis.under),
    matches: roundAll(analysis.matches),
    differs: roundAll(analysis.differs),
    volatility: { ...analysis.volatility, overall: round4(analysis.volatility.overall), short: round4(analysis.volatility.short), spread: round4(analysis.volatility.spread) },
    regime: { ...analysis.regime, distance: round4(analysis.regime.distance), historicalEven: round4(analysis.regime.historicalEven), recentEven: round4(analysis.regime.recentEven) },
    windows: analysis.windows.map(window => ({
      window: window.window, samples: window.samples,
      counts: window.counts.slice(), frequency: roundAll(window.frequency), smoothed: roundAll(window.smoothed),
      entropy: round4(window.entropy), volatility: round4(window.volatility),
      even: round4(window.even), odd: round4(window.odd),
      over: roundAll(window.over), under: roundAll(window.under),
      matches: roundAll(window.matches), differs: roundAll(window.differs),
      zScores: roundAll(window.zScores), temperature: window.temperature.slice(), trend: window.trend.slice(),
      evenTrend: window.evenTrend, hot: window.hot.slice(), cold: window.cold.slice(),
    })),
  };
}

/**
 * The wire form: exactly what the room renders. Diagnostics such as entropy,
 * transition matrices and the nested decision stay on the server; publishing
 * them for every market every second would be megabytes per client.
 */
export interface CoreForecastWire {
  forecastId: string;
  market: string;
  display: string;
  kind: CoreForecast['kind'];
  barrier: number | null;
  probability: number;
  baseProbability: number;
  probabilityEdge: number;
  verdict: CoreForecast['verdict'];
  confidence: number;
  sampleQuality: number;
  samples: number;
  recentSamples: number;
  historicalFrequency: number;
  recentFrequency: number;
  volatility: number;
  payoutRatio: number | null;
  payoutSource: CoreForecast['payoutSource'];
  edge: number | null;
  standardError: number;
  edgeLower: number | null;
  edgeUpper: number | null;
  expectedROI: number | null;
  edgeVerified: boolean;
  actionable: boolean;
  /** The shared signal classification; every colour in the room reads this. */
  quality: CoreSignalTone;
  status: CoreForecast['status'];
  reason: string;
}
const round = (value: number | null): number | null => value === null || !Number.isFinite(value) ? null : Math.round(value * 1e4) / 1e4;
function leanForecast(forecast: CoreForecast): CoreForecastWire {
  return {
    forecastId: forecast.forecastId,
    market: forecast.market,
    display: forecast.display,
    kind: forecast.kind,
    barrier: forecast.barrier,
    probability: round(forecast.probability)!,
    baseProbability: round(forecast.baseProbability)!,
    probabilityEdge: round(forecast.probabilityEdge)!,
    verdict: forecast.verdict,
    confidence: round(forecast.confidence)!,
    sampleQuality: round(forecast.sampleQuality)!,
    samples: forecast.samples,
    recentSamples: forecast.recentSamples,
    historicalFrequency: round(forecast.historicalFrequency)!,
    recentFrequency: round(forecast.recentFrequency)!,
    volatility: round(forecast.volatility)!,
    payoutRatio: round(forecast.payoutRatio),
    payoutSource: forecast.payoutSource,
    edge: round(forecast.edge),
    standardError: round(forecast.standardError)!,
    edgeLower: round(forecast.edgeLower),
    edgeUpper: round(forecast.edgeUpper),
    expectedROI: round(forecast.expectedROI),
    edgeVerified: forecast.edgeVerified,
    actionable: forecast.actionable,
    quality: classifyCoreForecast(forecast).tone,
    status: forecast.status,
    reason: forecast.reason.slice(0, 100),
  };
}

type LeanBoard = Omit<CoreForecastBoardSummary,
  'ranked' | 'opportunities' | 'best' | 'bestOpportunity' | 'bestOverall' | 'bestEven' | 'bestOdd' | 'bestMatch' |
  'bestDiffer' | 'bestOver' | 'bestUnder' | 'bestOverUnder' | 'bestEvenOdd' | 'bestMatches' | 'bestDiffers'> & {
  ranked: CoreForecastWire[];
  opportunities: CoreForecastWire[];
  best: CoreForecastWire | null;
  bestOpportunity: CoreForecastWire | null;
  bestOverall: CoreForecastWire | null;
  bestEven: CoreForecastWire | null;
  bestOdd: CoreForecastWire | null;
  bestMatch: CoreForecastWire | null;
  bestDiffer: CoreForecastWire | null;
  bestOver: CoreForecastWire | null;
  bestUnder: CoreForecastWire | null;
  bestOverUnder: CoreForecastWire | null;
  bestEvenOdd: CoreForecastWire | null;
  bestMatches: CoreForecastWire | null;
  bestDiffers: CoreForecastWire | null;
};
function leanBoard(board: CoreForecastBoardSummary): LeanBoard {
  const lean = (forecast: CoreForecast | null) => forecast ? leanForecast(forecast) : null;
  return {
    ...board,
    ranked: board.ranked.slice(0, 12).map(leanForecast),
    opportunities: board.opportunities.slice(0, 12).map(leanForecast),
    best: lean(board.best), bestOpportunity: lean(board.bestOpportunity), bestOverall: lean(board.bestOverall),
    bestEven: lean(board.bestEven), bestOdd: lean(board.bestOdd), bestMatch: lean(board.bestMatch),
    bestDiffer: lean(board.bestDiffer), bestOver: lean(board.bestOver), bestUnder: lean(board.bestUnder),
    bestOverUnder: lean(board.bestOverUnder), bestEvenOdd: lean(board.bestEvenOdd),
    bestMatches: lean(board.bestMatches), bestDiffers: lean(board.bestDiffers),
  };
}

export function buildCoreSignal(registry: MarketRegistry, now = Date.now()): CoreSignalPayload {
  const markets = registry.coreMarkets();
  const snapshots = registry.allSnapshots();
  // The full board is published, but only the renderable fields travel: a
  // nested decision per contract would multiply the websocket payload.
  const full = rankCoreForecasts(markets, [], now);
  const forecasts = full.map(leanForecast);
  const ranking = leanBoard(rankCoreForecastBoard(full, now));
  const candidates = rankCoreCandidates(markets).filter(isCorePastureCandidate);
  // One shared eligibility rule across all six families: fresh data, enough
  // digits, a real quote and a positive edge whose lower bound clears zero.
  const opportunities = coreQualifiedOpportunities(full);
  const tickAge = (epoch: number | null): number | null => epoch === null ? null : Math.max(0, now - epoch * 1000);
  const digitAnalysis = markets.map(market => leanDigitAnalysis(market.symbol, analyzeDigitWindows(market.recentTicks, now)));
  const described: CoreSignalMarket[] = snapshots.map(snapshot => ({
    symbol: snapshot.symbol,
    display: snapshot.display,
    fresh: snapshot.fresh,
    lastEpoch: Number.isFinite(snapshot.lastEpoch) && snapshot.lastEpoch > 0 ? snapshot.lastEpoch : null,
    ageMs: tickAge(Number.isFinite(snapshot.lastEpoch) && snapshot.lastEpoch > 0 ? snapshot.lastEpoch : null),
    liveSamples: snapshot.liveSamples,
    historicalSamples: snapshot.historicalSamples,
    transitionSamples: snapshot.transitionSamples,
  }));
  const latestTickEpoch = described.reduce<number | null>((latest, market) =>
    market.lastEpoch !== null && (latest === null || market.lastEpoch > latest) ? market.lastEpoch : latest, null);
  const fresh = described.filter(market => market.fresh).length;
  const payload: CoreSignalPayload = {
    engineVersion: CORE_ENGINE_VERSION,
    policy: CORE_FORECAST_POLICY,
    publishedAt: now,
    candidates: candidates.slice(0, 8),
    opportunities: opportunities.slice(0, 8).map(leanForecast),
    forecasts,
    coreForecasts: forecasts,
    ranking,
    forecastBoard: ranking,
    status: ranking.status,
    reason: ranking.reason,
    holds: opportunities.length === 0,
    digitAnalysis,
    feed: {
      connected: fresh > 0,
      markets: described.length,
      fresh,
      latestTickEpoch,
      tickAgeMs: tickAge(latestTickEpoch),
    },
    markets: described,
  };
  // Same array, one copy on the wire.
  Object.defineProperty(payload, 'coreForecasts', { value: forecasts, enumerable: false });
  return payload;
}

import {
  CORE_ENGINE_VERSION, CORE_FORECAST_POLICY,
  rankCoreCandidates, rankCoreForecasts, rankCoreForecastBoard, isCorePastureCandidate,
  type CoreForecast, type CoreForecastBoardSummary,
} from './predictionEngine.ts';
import type { MarketRegistry } from './marketState.ts';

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
  forecasts: CoreForecastWire[];
  coreForecasts: CoreForecastWire[];
  ranking: CoreForecastBoardSummary;
  forecastBoard: CoreForecastBoardSummary;
  status: CoreForecastBoardSummary['status'];
  reason: string;
  holds: boolean;
  feed: CoreSignalFeed;
  markets: CoreSignalMarket[];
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
  expectedROI: number | null;
  edgeVerified: boolean;
  actionable: boolean;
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
    expectedROI: round(forecast.expectedROI),
    edgeVerified: forecast.edgeVerified,
    actionable: forecast.actionable,
    status: forecast.status,
    reason: forecast.reason.slice(0, 100),
  };
}

export function buildCoreSignal(registry: MarketRegistry, now = Date.now()): CoreSignalPayload {
  const markets = registry.coreMarkets();
  const snapshots = registry.allSnapshots();
  // The full board is published, but only the renderable fields travel: a
  // nested decision per contract would multiply the websocket payload.
  const full = rankCoreForecasts(markets, [], now);
  const forecasts = full.map(leanForecast);
  const ranking = rankCoreForecastBoard(full, now);
  const candidates = rankCoreCandidates(markets).filter(isCorePastureCandidate);
  const tickAge = (epoch: number | null): number | null => epoch === null ? null : Math.max(0, now - epoch * 1000);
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
  return {
    engineVersion: CORE_ENGINE_VERSION,
    policy: CORE_FORECAST_POLICY,
    publishedAt: now,
    candidates: candidates.slice(0, 8),
    forecasts,
    coreForecasts: forecasts,
    ranking,
    forecastBoard: ranking,
    status: ranking.status,
    reason: ranking.reason,
    holds: !candidates.length || candidates[0].edge <= 0,
    feed: {
      connected: fresh > 0,
      markets: described.length,
      fresh,
      latestTickEpoch,
      tickAgeMs: tickAge(latestTickEpoch),
    },
    markets: described,
  };
}

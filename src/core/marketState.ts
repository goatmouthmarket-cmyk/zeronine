import { randomUUID } from 'node:crypto';
import { getPrecision } from './digitMath.ts';

export interface MarketSnapshot {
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
  /** Live-only arrivals. Seeded history never enters these fields. */
  liveDigits: number[];
  liveDist: number[];
  liveSamples: number;
  historicalSamples: number;
  transitionSamples: number;
  latestLiveAt: number;
  latestLiveDigit: number;
  segment: string | null;
  feedInterrupted: boolean;
  segments: number;
  volatility: number;
  recentVolatility: number;
}

export interface FeedCallbacks {
  onTick: (snapshot: MarketSnapshot) => void;
}

export interface MarketRegistryOptions {
  /** A market is stale once the newest tick is older than this. */
  freshnessMs?: number;
  /** A gap between live arrivals that starts a new feed segment. */
  segmentGapSeconds?: number;
  /** Verified live transitions required before a transition estimate is offered. */
  minTransitionSamples?: number;
}

export interface MarketFeedState {
  current: boolean;
  historicalSamples: number;
  liveSamples: number;
  sufficientTransitions: boolean;
  feedInterrupted: boolean;
  newSegment: boolean;
  segment: string | null;
  lastLiveAt: number;
}

export interface MarketTransitions {
  samples: number;
  matrix: number[][];
  from: number[];
}

const RECENT_WINDOW = 60;
// Additional in-memory history is reserved for trade replay and never enters signal math.
const CAPTURE_WINDOW = 1000;
export const DEFAULT_FRESHNESS_MS = 15_000;
const DEFAULT_SEGMENT_GAP_SECONDS = 15;
const DEFAULT_MIN_TRANSITION_SAMPLES = 20;

type StoredTick = { quote: number; epoch: number; digit: number; sequence?: number; segment?: string };

function digitVolatility(digits: readonly number[]): number {
  if (digits.length < 2) return 0;
  const mean = digits.reduce((sum, digit) => sum + digit, 0) / digits.length;
  const variance = digits.reduce((sum, digit) => sum + (digit - mean) ** 2, 0) / digits.length;
  return Math.min(1, Math.max(0, Math.sqrt(variance) / 2.872));
}

export class MarketRegistry {
  private readonly segment = randomUUID();
  private readonly segments = new Map<string, string>();
  private readonly sequences = new Map<string, number>();
  private buffers = new Map<string, StoredTick[]>();
  private displays = new Map<string, string>();
  /** Seeded history, kept separately from live arrivals. */
  private historyBuffers = new Map<string, StoredTick[]>();
  /** Live-only arrivals; this is the only source for transitions. */
  private liveBuffers = new Map<string, StoredTick[]>();
  private captureBuffers = new Map<string, StoredTick[]>();
  private transitions = new Map<string, { matrix: number[][]; from: number[]; samples: number }>();
  private lastLiveAt = new Map<string, number>();
  private segmentStartedAt = new Map<string, number>();
  private segmentCount = new Map<string, number>();
  private interrupted = new Set<string>();
  private readonly freshnessMs: number;
  private readonly segmentGapSeconds: number;
  private readonly minTransitionSamples: number;
  private cb: FeedCallbacks;

  constructor(cb: FeedCallbacks, options: MarketRegistryOptions = {}) {
    this.cb = cb;
    this.freshnessMs = Number.isFinite(options.freshnessMs) && options.freshnessMs! > 0 ? options.freshnessMs! : DEFAULT_FRESHNESS_MS;
    this.segmentGapSeconds = Number.isFinite(options.segmentGapSeconds) && options.segmentGapSeconds! >= 0 ? options.segmentGapSeconds! : DEFAULT_SEGMENT_GAP_SECONDS;
    this.minTransitionSamples = Number.isFinite(options.minTransitionSamples) && options.minTransitionSamples! >= 0 ? options.minTransitionSamples! : DEFAULT_MIN_TRANSITION_SAMPLES;
  }

  setDisplay(symbol: string, display: string): void {
    this.displays.set(symbol, display);
  }

  has(symbol: string): boolean {
    return this.buffers.has(symbol);
  }

  ensure(symbol: string): void {
    if (!this.buffers.has(symbol)) this.buffers.set(symbol, []);
    if (!this.captureBuffers.has(symbol)) this.captureBuffers.set(symbol, []);
    if (!this.historyBuffers.has(symbol)) this.historyBuffers.set(symbol, []);
    if (!this.liveBuffers.has(symbol)) this.liveBuffers.set(symbol, []);
    if (!this.transitions.has(symbol)) {
      this.transitions.set(symbol, {
        matrix: Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => 0)),
        from: Array.from({ length: 10 }, () => 0),
        samples: 0,
      });
    }
  }

  push(symbol: string, quote: number, epoch: number, digit: number): void {
    const sequence = (this.sequences.get(symbol) ?? 0) + 1;
    this.sequences.set(symbol, sequence);
    const buf = this.buffers.get(symbol);
    if (!buf) return;
    buf.push({ quote, epoch, digit });
    const capture = this.captureBuffers.get(symbol);
    const previous = capture?.[capture.length - 1];
    const gap = !!previous && (epoch < previous.epoch || epoch - previous.epoch > this.segmentGapSeconds);
    if (!this.segments.has(symbol) || gap) {
      this.segments.set(symbol, randomUUID());
      this.segmentStartedAt.set(symbol, epoch * 1000);
      this.segmentCount.set(symbol, (this.segmentCount.get(symbol) ?? 0) + 1);
      if (gap) this.interrupted.add(symbol);
    }
    const segment = this.segments.get(symbol) || this.segment;
    if (capture) {
      capture.push({ quote, epoch, digit, sequence, segment });
      if (capture.length > CAPTURE_WINDOW) capture.shift();
    }
    // Live-only storage: seeded history never reaches this buffer, so a
    // consecutive-digit transition always reflects two observed live arrivals.
    const live = this.liveBuffers.get(symbol) ?? [];
    const livePrevious = live[live.length - 1];
    live.push({ quote, epoch, digit, sequence, segment });
    if (live.length > CAPTURE_WINDOW) live.shift();
    this.liveBuffers.set(symbol, live);
    if (livePrevious && livePrevious.segment === segment && livePrevious.sequence !== undefined &&
        sequence === livePrevious.sequence + 1) {
      const bucket = this.transitions.get(symbol);
      if (bucket) {
        bucket.matrix[livePrevious.digit][digit]++;
        bucket.from[livePrevious.digit]++;
        bucket.samples++;
      }
    }
    this.lastLiveAt.set(symbol, epoch * 1000);
    // A contiguous arrival clears the interruption flag; the tick that closed
    // the gap still reports it, so a reconnect cannot look continuous.
    if (!gap) this.interrupted.delete(symbol);
    if (buf.length > RECENT_WINDOW) buf.shift();
    this.cb.onTick(this.snapshot(symbol));
  }

  /** Seeded history is labelled historical and never becomes a live arrival. */
  seed(symbol: string, ticks: Array<{ quote: number; epoch: number; digit: number }>): void {
    if (!this.buffers.has(symbol) || ticks.length === 0) return;
    const clean = ticks.filter((tick) => Number.isFinite(tick.quote) && Number.isFinite(tick.epoch)).sort((a, b) => a.epoch - b.epoch);
    this.buffers.set(symbol, clean.slice(-RECENT_WINDOW));
    this.historyBuffers.set(symbol, clean.slice(-CAPTURE_WINDOW));
    // Preserve live ticks that arrived while history was being requested.
    // Same-second history is excluded because arrival ordering is ambiguous.
    const live = this.captureBuffers.get(symbol) ?? [];
    const older = live.length ? clean.filter(tick => tick.epoch < live[0].epoch) : clean;
    this.captureBuffers.set(symbol, [...older, ...live].slice(-CAPTURE_WINDOW));
    this.cb.onTick(this.snapshot(symbol));
  }

  captureTicks(symbol: string): Array<{ epoch: number; quote: number; digit: number; sequence?: number; segment?: string }> {
    return (this.captureBuffers.get(symbol) ?? []).map(tick => ({ ...tick }));
  }

  /** Live-only arrivals, in arrival order. */
  liveTicks(symbol: string): Array<{ epoch: number; quote: number; digit: number; sequence?: number; segment?: string }> {
    return (this.liveBuffers.get(symbol) ?? []).map(tick => ({ ...tick }));
  }

  historicalTicks(symbol: string): Array<{ epoch: number; quote: number; digit: number }> {
    return (this.historyBuffers.get(symbol) ?? []).map(tick => ({ epoch: tick.epoch, quote: tick.quote, digit: tick.digit }));
  }

  marketTransitions(symbol: string): MarketTransitions {
    const bucket = this.transitions.get(symbol);
    if (!bucket) return { samples: 0, matrix: Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => 0)), from: Array.from({ length: 10 }, () => 0) };
    return { samples: bucket.samples, matrix: bucket.matrix.map(row => row.slice()), from: bucket.from.slice() };
  }

  /** What the prediction layer needs to know about data quality. */
  feedState(symbol: string): MarketFeedState {
    const live = this.liveBuffers.get(symbol) ?? [];
    const history = this.historyBuffers.get(symbol) ?? [];
    const last = live[live.length - 1];
    const lastAt = this.lastLiveAt.get(symbol) ?? 0;
    const current = !!last && (Date.now() - lastAt) <= this.freshnessMs;
    return {
      current,
      historicalSamples: history.length,
      liveSamples: live.length,
      sufficientTransitions: (this.transitions.get(symbol)?.samples ?? 0) >= this.minTransitionSamples,
      feedInterrupted: this.interrupted.has(symbol) || (!!last && !current),
      newSegment: !!last && (this.segmentStartedAt.get(symbol) ?? 0) === lastAt && (this.segmentCount.get(symbol) ?? 0) > 1,
      segment: this.segments.get(symbol) ?? null,
      lastLiveAt: lastAt || 0,
    };
  }

  coreMarkets() {
    return this.allSnapshots().map(market => ({ symbol: market.symbol, display: market.display, fresh: market.fresh, precision: getPrecision(market.symbol), recentTicks: this.captureTicks(market.symbol).filter(tick => tick.sequence !== undefined) }));
  }

  snapshot(symbol: string): MarketSnapshot {
    const buf = this.buffers.get(symbol) ?? [];
    const live = this.liveBuffers.get(symbol) ?? [];
    const last = buf[buf.length - 1];
    const lastLive = live[live.length - 1];
    const now = Date.now() / 1000;
    const fresh = lastLive ? now - lastLive.epoch < this.freshnessMs / 1000 : (last ? now - last.epoch < this.freshnessMs / 1000 : false);
    const windowStart = last ? last.epoch - 60 : 0;
    const recentWindow = buf.filter((t) => t.epoch >= windowStart);
    const dist = Array.from({ length: 10 }, () => 0);
    for (const t of buf) dist[t.digit]++;
    const liveDist = Array.from({ length: 10 }, () => 0);
    for (const t of live) liveDist[t.digit]++;
    return {
      symbol,
      display: this.displays.get(symbol) ?? symbol,
      lastQuote: last?.quote ?? 0,
      lastEpoch: last?.epoch ?? 0,
      lastDigit: last?.digit ?? -1,
      fresh,
      ticksPerMin: recentWindow.length,
      recentDigits: buf.slice(-60).map((t) => t.digit),
      recentQuotes: buf.slice(-40).map((t) => t.quote),
      recentTicks: buf.slice(-60).map((t) => ({ epoch: t.epoch, quote: t.quote, digit: t.digit })),
      dist,
      liveDigits: live.slice(-60).map(t => t.digit),
      liveDist,
      liveSamples: live.length,
      historicalSamples: (this.historyBuffers.get(symbol) ?? []).length,
      transitionSamples: this.transitions.get(symbol)?.samples ?? 0,
      latestLiveAt: lastLive?.epoch ? lastLive.epoch * 1000 : 0,
      latestLiveDigit: lastLive?.digit ?? -1,
      segment: this.segments.get(symbol) ?? null,
      feedInterrupted: this.interrupted.has(symbol) || (!!lastLive && !fresh),
      segments: this.segmentCount.get(symbol) ?? 0,
      volatility: digitVolatility(buf.slice(-60).map(t => t.digit)),
      recentVolatility: digitVolatility(buf.slice(-15).map(t => t.digit)),
    };
  }

  symbols(): string[] {
    return [...this.buffers.keys()];
  }

  allSnapshots(): MarketSnapshot[] {
    return this.symbols().map((s) => this.snapshot(s));
  }
}

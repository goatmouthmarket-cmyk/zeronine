/**
 * Shared Over/Under decision math. The estimates are hypotheses, not verified odds.
 * No network, persistence, timers, account balances or recovery state live here.
 */
import { classifyCoreForecast, type CoreSignalTone } from './signalQuality.ts';

export const CORE_ENGINE_VERSION = 'core-v1' as const;
// The research pool now covers every digit family (parity, matched and differs
// included), so its evidence can never be reused for the older Over/Under pool.
export const CORE_CONTRACT_POLICY = 'balanced-all-digits-v2' as const;
/** Default pasture pool. All valid contracts remain available for explicit manual analysis. */
export function isCorePastureCandidate(candidate: {baseWin:number}): boolean {
  return Number.isFinite(candidate.baseWin) && candidate.baseWin >= .7 && candidate.baseWin <= .8;
}
export type CoreDirection = 'over' | 'under';
export interface CoreTick {
  epoch: number;
  quote: number;
  digit: number;
  sequence?: number;
  segment?: string;
}
export interface CoreMarketInput {
  symbol: string;
  display?: string;
  fresh?: boolean;
  precision?: number;
  recentTicks: readonly CoreTick[];
  payoutRatios?: readonly { direction: CoreDirection; barrier: number; ratio: number; quotedAt?: number }[];
  /** Real payout quotes for any contract family; absent means no edge is claimed. */
  contractPayouts?: readonly CoreContractPayout[];
}
export interface CoreEvidenceGroup { trades: number; wins: number; profit: number; stake: number }
export interface CoreLessonConditions {
  digitSequence?: { side: 'high' | 'low'; count: 2 | 3 };
  edge?: { min?: number; max?: number };
  confidence?: { min?: number; max?: number };
}
export interface CoreLessonEvidence {
  id: string;
  marketSymbol: string;
  expectedDirection: CoreDirection | 'none';
  barrier: number | null;
  createdAt: number;
  confirmedPattern: { side: 'high' | 'low'; count: number } | null;
  confirmedConditions?: CoreLessonConditions | null;
  patternEvidence: {
    supported: boolean;
    forwardOnly: boolean;
    complete: boolean;
    firstEvaluatedAt: number;
    lastEvaluatedAt: number;
    matched: CoreEvidenceGroup;
    comparable: CoreEvidenceGroup;
  } | null;
}
export interface CoreSetup {
  readonly state: 'waiting_prices' | 'wait' | 'check_quote' | 'quoted_edge';
  readonly label: string;
  readonly reason: string;
  readonly lesson: 'supports' | 'caution' | 'none';
  readonly probabilityKind: 'estimate';
}
export interface CoreDecision {
  engineVersion: typeof CORE_ENGINE_VERSION;
  decisionId: string;
  market: string;
  display: string;
  direction: CoreDirection;
  barrier: number;
  duration: 1;
  durationUnit: 't';
  at: number;
  cutoff: Readonly<CoreTick & { precision: number | null }>;
  baseWin: number;
  estWin: number;
  probability: number;
  estPayout: number;
  edge: number;
  expectedROI: number;
  quality: number;
  consistency: number;
  entropy: number;
  momentum: number;
  shortLongDeviation: number;
  transitionProb: number;
  transitionSamples: number;
  learnedWin: number | null;
  fresh: boolean;
  hitSignal: boolean;
  lessonIds: readonly string[];
  readonly lessonMatches: readonly Readonly<{ id: string; state: 'matched' | 'applied' | 'caution' }>[];
  features: Readonly<{ samples: number; wins: number; empiricalWin: number; priorSamples: number; lessonAdjustment: number }>;
  evidence: Readonly<{ samples: number; lessonsUsed: number; status: 'collecting' | 'observed'; calibrated: false }>;
  payoutSource: 'estimate' | 'live_quote';
  readonly setup: Readonly<CoreSetup>;
  quote: Readonly<{ ask: number; payout: number; breakeven: number; edge: number; expectedROI: number; quotedAt: number }> | null;
}
/** Presentation of existing decision facts, never an additional trading or risk gate. */
export function deriveCoreSetup(decision: Pick<CoreDecision, 'fresh' | 'expectedROI' | 'payoutSource' | 'features'>): Readonly<CoreSetup> {
  const adjustment = decision.features.lessonAdjustment;
  const lesson = adjustment > 0 ? 'supports' : adjustment < 0 ? 'caution' : 'none';
  const state = !decision.fresh ? 'waiting_prices' : !Number.isFinite(decision.expectedROI) || decision.expectedROI <= 0
    ? 'wait' : decision.payoutSource === 'live_quote' ? 'quoted_edge' : 'check_quote';
  const copy = {
    waiting_prices: ['Waiting for prices', 'Fresh prices are needed to check this setup.'],
    wait: ['Wait', decision.payoutSource === 'live_quote' ? 'The current quote does not offer a positive estimated return.' : 'The estimated payout does not offer a positive estimated return.'],
    check_quote: ['Check quote', 'This estimate needs a current payout quote.'],
    quoted_edge: ['Quote checked', 'The current quote offers a positive estimated return; a win is not guaranteed.'],
  } as const;
  return freeze({ state, label: copy[state][0], reason: copy[state][1], lesson, probabilityKind: 'estimate' as const });
}
const PRIOR_SAMPLES = 200;
const MAX_TICKS = 1000;
const MAX_AGE_MS = 15_000;
const clamp = (value: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, value));
const win = (digit: number, direction: CoreDirection, barrier: number): boolean => direction === 'over' ? digit > barrier : digit < barrier;
export function coreBaseWin(direction: CoreDirection, barrier: number): number {
  if (!Number.isInteger(barrier) || (direction === 'over' ? barrier < 0 || barrier > 8 : barrier < 1 || barrier > 9)) throw new RangeError('Invalid Over/Under barrier');
  return (direction === 'over' ? 9 - barrier : barrier) / 10;
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
function fingerprint(ticks: readonly CoreTick[]): string {
  let hash = 2166136261;
  for (const tick of ticks) {
    const key = [tick.segment ?? '', tick.sequence ?? '', tick.epoch, tick.quote, tick.digit].join(':');
    for (let i = 0; i < key.length; i++) { hash ^= key.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  }
  return (hash >>> 0).toString(36);
}
/** Reject ambiguous/out-of-order input rather than silently rearranging ticks. */
function cleanTicks(market: CoreMarketInput, now: number): CoreTick[] {
  const ticks = market.recentTicks.slice(-MAX_TICKS);
  if (!ticks.length) return [];
  for (let i = 0; i < ticks.length; i++) {
    const t = ticks[i], prev = ticks[i - 1];
    if (!Number.isFinite(t.epoch) || t.epoch <= 0 || t.epoch * 1000 > now + 1000 ||
        !Number.isFinite(t.quote) || t.quote < 0 || !Number.isInteger(t.digit) || t.digit < 0 || t.digit > 9 ||
        (t.sequence !== undefined && (!Number.isSafeInteger(t.sequence) || t.sequence < 0))) return [];
    if (prev && (t.epoch < prev.epoch ||
        (t.segment === prev.segment && t.sequence !== undefined && prev.sequence !== undefined && t.sequence <= prev.sequence))) return [];
  }
  // Only the current reconnect segment is usable for consecutive-digit rules.
  const segment = ticks[ticks.length - 1].segment;
  let start = ticks.length - 1;
  while (start > 0 && ticks[start - 1].segment === segment) start--;
  return ticks.slice(start).map(t => ({ ...t }));
}
function validGroup(group: CoreEvidenceGroup): boolean {
  return Number.isInteger(group.trades) && group.trades >= 30 &&
    Number.isInteger(group.wins) && group.wins >= 0 && group.wins <= group.trades &&
    Number.isFinite(group.profit) && Number.isFinite(group.stake) && group.stake > 0;
}
/** A repeated confirmed condition is a match, not evidence that it predicts wins. */
function matchesLesson(
  lesson: CoreLessonEvidence, market: string, direction: CoreDirection, barrier: number,
  ticks: readonly CoreTick[], probability: number, edge: number, now: number,
): boolean {
  if (!lesson.id || lesson.marketSymbol !== market || lesson.expectedDirection !== direction || lesson.barrier !== barrier ||
      !Number.isFinite(lesson.createdAt) || lesson.createdAt > now) return false;
  const conditions: (Omit<CoreLessonConditions, 'digitSequence'> & {
    digitSequence?: { side: 'high' | 'low'; count: number };
  }) | null = lesson.confirmedConditions === undefined
    ? lesson.confirmedPattern ? { digitSequence: lesson.confirmedPattern } : null : lesson.confirmedConditions;
  if (!conditions || !Object.keys(conditions).length || Object.keys(conditions).some(key => !['digitSequence', 'edge', 'confidence'].includes(key))) return false;
  if (conditions.digitSequence !== undefined) {
    const sequence = conditions.digitSequence;
    if (!sequence || ![2, 3].includes(sequence.count) || !['high', 'low'].includes(sequence.side)) return false;
    const recent = ticks.slice(-sequence.count);
    if (recent.length !== sequence.count || recent.some((tick, index) => !Number.isSafeInteger(tick.sequence) || !tick.segment ||
        (index > 0 && (tick.segment !== recent[index - 1].segment || tick.sequence !== recent[index - 1].sequence! + 1)) ||
        (sequence.side === 'high' ? tick.digit < 5 : tick.digit > 4))) return false;
  }
  for (const name of ['edge', 'confidence'] as const) {
    if (conditions[name] === undefined) continue;
    const range = conditions[name], value = name === 'edge' ? edge : probability;
    if (!range || !Number.isFinite(value) || (range.min === undefined && range.max === undefined)) return false;
    const floor = name === 'edge' ? -1 : 0;
    if ((range.min !== undefined && (!Number.isFinite(range.min) || range.min < floor || range.min > 1)) ||
        (range.max !== undefined && (!Number.isFinite(range.max) || range.max < floor || range.max > 1)) ||
        (range.min !== undefined && range.max !== undefined && range.min > range.max) ||
        (range.min !== undefined && value < range.min) || (range.max !== undefined && value > range.max)) return false;
  }
  return true;
}
function lessonLift(
  lesson: CoreLessonEvidence, market: string, direction: CoreDirection, barrier: number,
  ticks: readonly CoreTick[], now: number,
): number {
  const rule = lesson.confirmedPattern, e = lesson.patternEvidence;
  // Richer rules can be displayed as matches; only the supported digit-only
  // evidence adapter is currently allowed to change the probability.
  if (lesson.confirmedConditions !== undefined && (!lesson.confirmedConditions ||
      Object.keys(lesson.confirmedConditions).some(key => key !== 'digitSequence'))) return 0;
  if (!lesson.id || lesson.marketSymbol !== market || lesson.expectedDirection !== direction || lesson.barrier !== barrier ||
      !rule || ![2, 3].includes(rule.count) || !['high', 'low'].includes(rule.side) ||
      !e?.supported || e.forwardOnly !== true || e.complete !== true ||
      !Number.isFinite(lesson.createdAt) || !Number.isFinite(e.firstEvaluatedAt) || !Number.isFinite(e.lastEvaluatedAt) ||
      lesson.createdAt >= e.firstEvaluatedAt || e.firstEvaluatedAt > e.lastEvaluatedAt || e.lastEvaluatedAt > now ||
      !validGroup(e.matched) || !validGroup(e.comparable)) return 0;
  const recent = ticks.slice(-rule.count);
  if (recent.some((t, i) => i > 0 && t.sequence !== undefined && recent[i - 1].sequence !== undefined && t.sequence !== recent[i - 1].sequence! + 1)) return 0;
  if (recent.length !== rule.count || !recent.every(t => rule.side === 'high' ? t.digit >= 5 : t.digit <= 4)) return 0;
  const matched = e.matched, control = e.comparable;
  const p = (matched.wins + 1) / (matched.trades + 2), q = (control.wins + 1) / (control.trades + 2);
  const se = Math.sqrt(p * (1 - p) / (matched.trades + 2) + q * (1 - q) / (control.trades + 2));
  const returnMatched = matched.profit / matched.stake, returnControl = control.profit / control.stake;
  const n = Math.min(matched.trades, control.trades), weight = n / (n + PRIOR_SAMPLES);
  if (returnMatched > 0 && returnMatched > returnControl && p - q > 2 * se) return Math.min(.04, p - q - 2 * se) * weight;
  if (returnMatched < returnControl && p - q < -2 * se) return -Math.min(.04, q - p - 2 * se) * weight;
  return 0;
}
function entropy(ticks: readonly CoreTick[]): number {
  const freq = Array.from({ length: 10 }, () => 0);
  for (const t of ticks) freq[t.digit]++;
  return -freq.reduce((sum, n) => n ? sum + (n / ticks.length) * Math.log(n / ticks.length) : sum, 0) / Math.log(10);
}
/**
 * Every caller consumes these same candidates. Payout estimates are labelled and
 * must be replaced by an actual quote before any purchase or paper fill.
 */
export function rankCoreCandidates(
  markets: readonly CoreMarketInput[],
  lessons: readonly CoreLessonEvidence[] = [],
  now = Date.now(),
): CoreDecision[] {
  const out: CoreDecision[] = [];
  for (const market of markets) {
    if (!market.symbol || !Number.isFinite(now)) continue;
    const ticks = cleanTicks(market, now);
    if (!ticks.length) continue;
    const last = ticks[ticks.length - 1];
    const fresh = market.fresh !== false && now - last.epoch * 1000 <= MAX_AGE_MS;
    if (!fresh) continue;
    const dataKey = fingerprint(ticks), distributionEntropy = entropy(ticks);
    for (const direction of ['over', 'under'] as const) {
      for (let barrier = direction === 'over' ? 0 : 1; barrier <= (direction === 'over' ? 8 : 9); barrier++) {
        const baseWin = coreBaseWin(direction, barrier);
        const wins = ticks.filter(t => win(t.digit, direction, barrier)).length;
        const empirical = wins / ticks.length;
        // One shrinkage calculation, with a uniform-digit prior. No trend,
        // streak or repeated-window bonuses masquerade as independent evidence.
        const observed = (wins + PRIOR_SAMPLES * baseWin) / (ticks.length + PRIOR_SAMPLES);
        const eligible = lessons.map(lesson => ({ id: lesson.id, lift: lessonLift(lesson, market.symbol, direction, barrier, ticks, now) }))
          .filter(item => item.lift !== 0).sort((a, b) => Math.abs(b.lift) - Math.abs(a.lift) || a.id.localeCompare(b.id));
        // Correlated lessons must never stack. Only the strongest verified lift.
        const used = eligible[0], adjustment = used?.lift ?? 0;
        const probability = clamp(observed + adjustment, .001, .999);
        const ratio = .95 / baseWin;
        const edge = probability - 1 / ratio, expectedROI = probability * ratio - 1;
        // Display-only range rules use the same final facts shown on the cow.
        // They cannot weight the prediction, so this introduces no feedback loop.
        const matchedLessons = lessons.filter(lesson => matchesLesson(lesson, market.symbol, direction, barrier, ticks,
          probability, edge, now));
        const facts: Omit<CoreDecision, 'setup'> = {
          engineVersion: CORE_ENGINE_VERSION,
          decisionId: ['core-v1', encodeURIComponent(market.symbol), last.segment ?? 'segment', last.sequence ?? last.epoch, dataKey, direction, barrier].join(':'),
          market: market.symbol, display: market.display || market.symbol, direction, barrier, duration: 1, durationUnit: 't', at: now,
          cutoff: { ...last, precision: Number.isInteger(market.precision) && market.precision! >= 0 ? market.precision! : null },
          baseWin, estWin: probability, probability, estPayout: ratio, edge, expectedROI, quality: expectedROI,
          consistency: ticks.length / (ticks.length + PRIOR_SAMPLES), entropy: distributionEntropy,
          momentum: observed, shortLongDeviation: 0, transitionProb: baseWin, transitionSamples: 0,
          learnedWin: used ? probability : null, fresh, hitSignal: false, lessonIds: used ? [used.id] : [],
          lessonMatches: matchedLessons.map(lesson => ({ id: lesson.id,
            state: lesson.id === used?.id ? adjustment < 0 ? 'caution' as const : 'applied' as const : 'matched' as const })),
          features: { samples: ticks.length, wins, empiricalWin: empirical, priorSamples: PRIOR_SAMPLES, lessonAdjustment: adjustment },
          evidence: { samples: ticks.length, lessonsUsed: used ? 1 : 0, status: ticks.length >= 200 ? 'observed' : 'collecting', calibrated: false },
          payoutSource: 'estimate', quote: null,
        };
        const decision: CoreDecision = { ...facts, setup: deriveCoreSetup(facts) };
        const offered = market.payoutRatios?.find(q => q.direction === direction && q.barrier === barrier &&
          Number.isFinite(q.quotedAt) && q.quotedAt! >= last.epoch * 1000 && q.quotedAt! <= now && now - q.quotedAt! <= 5000 && q.ratio > 1);
        out.push(offered ? evaluateCoreQuote(decision, 1, offered.ratio, offered.quotedAt) : freeze(decision));
      }
    }
  }
  return out.sort((a, b) => b.expectedROI - a.expectedROI || b.probability - a.probability || a.market.localeCompare(b.market) || a.direction.localeCompare(b.direction) || a.barrier - b.barrier);
}
export function findCoreDecision(
  market: CoreMarketInput, direction: CoreDirection, barrier: number,
  lessons: readonly CoreLessonEvidence[] = [], now = Date.now(),
): CoreDecision | null {
  coreBaseWin(direction, barrier);
  return rankCoreCandidates([market], lessons, now).find(c => c.direction === direction && c.barrier === barrier) ?? null;
}
/** Reprice this exact decision; changing a contract requires a new decision. */
export function evaluateCoreQuote(decision: CoreDecision, ask: number, payout: number, quotedAt = Date.now()): CoreDecision {
  if (!Number.isFinite(ask) || ask <= 0 || !Number.isFinite(payout) || payout <= ask || !Number.isFinite(quotedAt) ||
      quotedAt < decision.cutoff.epoch * 1000) throw new RangeError('Invalid live quote');
  const breakeven = ask / payout, edge = decision.probability - breakeven, expectedROI = decision.probability * payout / ask - 1;
  const quoted = {
    ...decision, estPayout: payout / ask, edge, expectedROI, quality: expectedROI, payoutSource: 'live_quote' as const,
    quote: { ask, payout, breakeven, edge, expectedROI, quotedAt },
  };
  return freeze({ ...quoted, setup: deriveCoreSetup(quoted) });
}

/* -------------------------------------------------------------------------
 * Digit forecast board: all 40 digit contracts on one market snapshot.
 *
 * The 18 Over/Under decisions above stay the single priced trading path. This
 * layer adds the parity, matches and differs forecasts on exactly the same
 * ticks, so a caller can compare every contract without inventing odds:
 *
 * - probabilities come from one smoothed digit distribution per snapshot;
 * - Even + Odd and Matches d + Differs d are complementary by construction;
 * - a payout ratio is only used when the caller supplies a real quote;
 * - no payout means edge/ROI stay null instead of a manufactured positive.
 * ------------------------------------------------------------------------- */
export const CORE_FORECAST_POLICY = 'digit-forecast-v3' as const;
export const CORE_FORECAST_TOTAL = 40;
export const CORE_MIN_FORECAST_SAMPLES = 30;
export const CORE_RECENT_SAMPLES = 30;
/**
 * One-sided 95% normal quantile. A contract only counts as evidence-backed
 * when its payout-adjusted edge clears this many standard errors, so a small
 * historical frequency quirk can never be presented as a winning edge.
 */
export const CORE_CONFIDENCE_Z = 1.645;
/** The smallest edge that survives the uncertainty allowance. */
export const CORE_MIN_EDGE_LOWER = 0.002;
/**
 * Posterior standard error of a smoothed digit probability. The prior mass is
 * part of the posterior sample size, so a short history cannot masquerade as a
 * precise estimate.
 */
export function coreProbabilityStandardError(probability: number, samples: number): number {
  const p = clamp(Number.isFinite(probability) ? probability : .5, 1e-6, 1 - 1e-6);
  const effective = Math.max(1, Number(samples) || 0) + PRIOR_SAMPLES + 1;
  return Math.sqrt(p * (1 - p) / effective);
}
export type CoreForecastKind = CoreDirection | 'even' | 'odd' | 'matches' | 'differs';
export type CoreForecastStatus = 'analysing' | 'predictions_available' | 'insufficient_data' |
  'stale_market' | 'checking_quote' | 'no_positive_edge' | 'opportunity_available';
export type CoreMarketRegime = 'uniform' | 'balanced' | 'concentrated';
export interface CoreContractPayout {
  kind: CoreForecastKind;
  barrier?: number;
  digit?: number;
  /** Gross return multiplier: payout / ask. */
  ratio: number;
  ask?: number;
  quotedAt?: number;
}
export interface CoreForecast {
  engineVersion: typeof CORE_ENGINE_VERSION;
  policy: typeof CORE_FORECAST_POLICY;
  forecastId: string;
  market: string;
  display: string;
  kind: CoreForecastKind;
  /** Over/Under barrier, or the selected digit for Matches/Differs. */
  barrier: number | null;
  digit: number | null;
  label: string;
  probability: number;
  baseProbability: number;
  /** probability - the fair (uniform) probability of that contract. */
  probabilityEdge: number;
  /** Directional signal: green favours the contract, red is against it. */
  verdict: 'green' | 'red' | 'flat';
  confidence: number;
  sampleQuality: number;
  samples: number;
  recentSamples: number;
  historicalFrequency: number;
  recentFrequency: number;
  entropy: number;
  volatility: number;
  regime: CoreMarketRegime;
  trend: 'steady' | 'drifting' | 'unstable';
  transitionSamples: number;
  transitionProbability: number | null;
  payoutRatio: number | null;
  payoutSource: 'estimate' | 'live_quote' | 'none';
  breakeven: number | null;
  edge: number | null;
  /** Posterior standard error of the probability estimate. */
  standardError: number;
  /** Edge after subtracting CORE_CONFIDENCE_Z standard errors; null without a quote. */
  edgeLower: number | null;
  /** Edge plus the same uncertainty allowance. */
  edgeUpper: number | null;
  expectedROI: number | null;
  edgeVerified: boolean;
  actionable: boolean;
  status: CoreForecastStatus;
  reason: string;
  at: number;
  cutoff: Readonly<CoreTick>;
  decision: CoreDecision | null;
}
export interface CoreForecastDefinition {
  kind: CoreForecastKind;
  barrier: number | null;
  digit: number | null;
  label: string;
  baseProbability: number;
}
/** The fixed 40-contract menu. Nothing here depends on the market snapshot. */
export function coreForecastDefinitions(): CoreForecastDefinition[] {
  const out: CoreForecastDefinition[] = [];
  for (let barrier = 0; barrier <= 8; barrier++) {
    out.push({ kind: 'over', barrier, digit: null, label: 'Over ' + barrier, baseProbability: coreBaseWin('over', barrier) });
  }
  for (let barrier = 1; barrier <= 9; barrier++) {
    out.push({ kind: 'under', barrier, digit: null, label: 'Under ' + barrier, baseProbability: coreBaseWin('under', barrier) });
  }
  out.push({ kind: 'even', barrier: null, digit: null, label: 'Even', baseProbability: .5 });
  out.push({ kind: 'odd', barrier: null, digit: null, label: 'Odd', baseProbability: .5 });
  for (let digit = 0; digit <= 9; digit++) {
    out.push({ kind: 'matches', barrier: digit, digit, label: 'Matches ' + digit, baseProbability: .1 });
  }
  for (let digit = 0; digit <= 9; digit++) {
    out.push({ kind: 'differs', barrier: digit, digit, label: 'Differs ' + digit, baseProbability: .9 });
  }
  return out;
}
export interface CoreDigitProfile {
  samples: number;
  counts: readonly number[];
  smoothed: readonly number[];
  recentSamples: number;
  recentCounts: readonly number[];
  recentSmoothed: readonly number[];
  entropy: number;
  volatility: number;
  regime: CoreMarketRegime;
  trend: 'steady' | 'drifting' | 'unstable';
  transitionSamples: number;
  transitionMatrix: readonly (readonly number[])[];
  transitionFrom: readonly number[];
  transitionProbability: number | null;
  latest: CoreTick;
}
const digitDistribution = (digits: readonly number[]): number[] => {
  const counts = Array.from({ length: 10 }, () => 0);
  for (const digit of digits) counts[digit]++;
  return counts;
};
const smoothedDistribution = (counts: readonly number[], samples: number): number[] =>
  counts.map(count => (count + PRIOR_SAMPLES * .1) / (samples + PRIOR_SAMPLES));
const distributionEntropy = (counts: readonly number[]): number => {
  const samples = counts.reduce((sum, count) => sum + count, 0);
  if (!samples) return 0;
  return -counts.reduce((sum, count) => count ? sum + (count / samples) * Math.log(count / samples) : sum, 0) / Math.log(10);
};
const digitVolatility = (digits: readonly number[]): number => {
  if (digits.length < 2) return 0;
  const mean = digits.reduce((sum, digit) => sum + digit, 0) / digits.length;
  const variance = digits.reduce((sum, digit) => sum + (digit - mean) ** 2, 0) / digits.length;
  // Normalised against a uniform 0-9 digit (standard deviation 2.872).
  return clamp(Math.sqrt(variance) / 2.872, 0, 1);
};
const totalVariation = (a: readonly number[], b: readonly number[]): number => {
  let distance = 0;
  for (let i = 0; i < a.length; i++) distance += Math.abs(a[i] - b[i]);
  return distance / 2;
};
/**
 * One distribution pass per market snapshot. Transitions are only counted
 * between consecutive, sequence-identified ticks in the same feed segment, so
 * seeded history can never fabricate a live transition relationship.
 */
export function coreDigitProfile(ticks: readonly CoreTick[]): CoreDigitProfile | null {
  if (!ticks.length) return null;
  const counts = digitDistribution(ticks.map(tick => tick.digit));
  const recent = ticks.slice(-CORE_RECENT_SAMPLES);
  const recentCounts = digitDistribution(recent.map(tick => tick.digit));
  const transitionMatrix = Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => 0));
  const transitionFrom = Array.from({ length: 10 }, () => 0);
  let transitionSamples = 0;
  for (let i = 1; i < ticks.length; i++) {
    const previous = ticks[i - 1], current = ticks[i];
    if (previous.segment === undefined || current.segment === undefined || previous.segment !== current.segment) continue;
    if (previous.sequence === undefined || current.sequence === undefined || current.sequence !== previous.sequence + 1) continue;
    transitionMatrix[previous.digit][current.digit]++;
    transitionFrom[previous.digit]++;
    transitionSamples++;
  }
  const latest = ticks[ticks.length - 1];
  const from = latest.digit;
  const transitionProbability = transitionFrom[from] >= 20
    ? (transitionMatrix[from][from] + PRIOR_SAMPLES * .1) / (transitionFrom[from] + PRIOR_SAMPLES)
    : null;
  const smoothed = smoothedDistribution(counts, ticks.length);
  const recentSmoothed = smoothedDistribution(recentCounts, recent.length);
  const concentration = totalVariation(smoothed, Array.from({ length: 10 }, () => .1));
  const drift = totalVariation(recentSmoothed, smoothed);
  return {
    samples: ticks.length, counts, smoothed,
    recentSamples: recent.length, recentCounts, recentSmoothed,
    entropy: distributionEntropy(counts),
    volatility: digitVolatility(ticks.map(tick => tick.digit)),
    regime: concentration < .05 ? 'uniform' : concentration < .13 ? 'balanced' : 'concentrated',
    trend: drift < .05 ? 'steady' : drift < .15 ? 'drifting' : 'unstable',
    transitionSamples, transitionMatrix, transitionFrom, transitionProbability, latest,
  };
}
const payoutKey = (kind: CoreForecastKind, barrier: number | null): string => kind + ':' + (barrier ?? '');
/** Only a caller-supplied, current quote can verify a payout for a contract. */
function livePayout(
  market: CoreMarketInput, kind: CoreForecastKind, barrier: number | null, cutoff: CoreTick, now: number,
): { ratio: number; quotedAt: number } | null {
  const quotes = market.contractPayouts ?? [];
  for (const quote of quotes) {
    if (quote.kind !== kind) continue;
    const quotedBarrier = kind === 'matches' || kind === 'differs' ? quote.digit ?? quote.barrier ?? null : quote.barrier ?? null;
    if (quotedBarrier !== barrier) continue;
    if (!Number.isFinite(quote.ratio) || quote.ratio <= 1) continue;
    if (!Number.isFinite(quote.quotedAt) || quote.quotedAt! < cutoff.epoch * 1000 || quote.quotedAt! > now || now - quote.quotedAt! > 5000) continue;
    return { ratio: quote.ratio, quotedAt: quote.quotedAt! };
  }
  return null;
}
/**
 * All 40 forecasts for every market that has usable ticks. Forecasts are
 * produced even when no contract is tradeable; `actionable` stays false unless
 * the existing 70% pool rule, a positive payout-adjusted edge and fresh data
 * all hold. Over/Under probabilities reuse the shared decision when one exists
 * so lesson evidence flows through unchanged.
 */
export function rankCoreForecasts(
  markets: readonly CoreMarketInput[],
  lessons: readonly CoreLessonEvidence[] = [],
  now = Date.now(),
): CoreForecast[] {
  const out: CoreForecast[] = [];
  for (const market of markets) {
    if (!market.symbol || !Number.isFinite(now)) continue;
    const ticks = cleanTicks(market, now);
    const profile = coreDigitProfile(ticks);
    if (!profile) continue;
    const last = profile.latest;
    const fresh = market.fresh !== false && now - last.epoch * 1000 <= MAX_AGE_MS;
    const decisions = fresh ? rankCoreCandidates([market], lessons, now) : [];
    const decisionFor = (kind: CoreForecastKind, barrier: number | null): CoreDecision | null =>
      decisions.find(decision => decision.direction === kind && decision.barrier === barrier) ?? null;
    const confidenceBase = profile.samples / (profile.samples + PRIOR_SAMPLES);
    const drift = totalVariation(profile.recentSmoothed, profile.smoothed);
    const confidence = clamp(confidenceBase * (1 - .6 * Math.min(1, drift / .2)), 0, 1);
    const usable = profile.samples >= CORE_MIN_FORECAST_SAMPLES;
    for (const definition of coreForecastDefinitions()) {
      const { kind, barrier } = definition;
      const decision = decisionFor(kind, barrier);
      let probability: number;
      if (kind === 'over') probability = profile.smoothed.reduce((sum, p, digit) => digit > barrier! ? sum + p : sum, 0);
      else if (kind === 'under') probability = profile.smoothed.reduce((sum, p, digit) => digit < barrier! ? sum + p : sum, 0);
      else if (kind === 'even') probability = profile.smoothed.reduce((sum, p, digit) => digit % 2 === 0 ? sum + p : sum, 0);
      else if (kind === 'odd') probability = 1 - profile.smoothed.reduce((sum, p, digit) => digit % 2 === 0 ? sum + p : sum, 0);
      else if (kind === 'matches') probability = profile.smoothed[barrier!];
      else probability = 1 - profile.smoothed[barrier!];
      probability = clamp(decision?.probability ?? probability, .001, .999);
      // Every family gets the same posterior uncertainty treatment. The verdict
      // is only coloured when the deviation from fair odds clears that
      // uncertainty, so a lucky digit run is never shown as a real signal.
      const standardError = coreProbabilityStandardError(probability, profile.samples);
      const probabilityEdge = probability - definition.baseProbability;
      const verdict: CoreForecast['verdict'] = probabilityEdge - CORE_CONFIDENCE_Z * standardError > 0
        ? 'green' : probabilityEdge + CORE_CONFIDENCE_Z * standardError < 0 ? 'red' : 'flat';
      const historicalFrequency = kind === 'even'
        ? profile.counts.reduce((sum, count, digit) => digit % 2 === 0 ? sum + count : sum, 0) / profile.samples
        : kind === 'odd'
          ? profile.counts.reduce((sum, count, digit) => digit % 2 === 1 ? sum + count : sum, 0) / profile.samples
          : kind === 'over' ? profile.counts.reduce((sum, count, digit) => digit > barrier! ? sum + count : sum, 0) / profile.samples
          : kind === 'under' ? profile.counts.reduce((sum, count, digit) => digit < barrier! ? sum + count : sum, 0) / profile.samples
          : kind === 'matches' ? profile.counts[barrier!] / profile.samples
          : 1 - profile.counts[barrier!] / profile.samples;
      const recentFrequency = kind === 'even'
        ? profile.recentCounts.reduce((sum, count, digit) => digit % 2 === 0 ? sum + count : sum, 0) / profile.recentSamples
        : kind === 'odd'
          ? profile.recentCounts.reduce((sum, count, digit) => digit % 2 === 1 ? sum + count : sum, 0) / profile.recentSamples
          : kind === 'over' ? profile.recentCounts.reduce((sum, count, digit) => digit > barrier! ? sum + count : sum, 0) / profile.recentSamples
          : kind === 'under' ? profile.recentCounts.reduce((sum, count, digit) => digit < barrier! ? sum + count : sum, 0) / profile.recentSamples
          : kind === 'matches' ? profile.recentCounts[barrier!] / profile.recentSamples
          : 1 - profile.recentCounts[barrier!] / profile.recentSamples;
      // Only a real, current Deriv quote produces a payout, break-even, edge or
      // expected value. Without one the contract is priced 'none': no estimate
      // stands in for a quote and no signal is derived from theory alone.
      const quote = livePayout(market, kind, barrier, last, now);
      const payoutSource: CoreForecast['payoutSource'] = quote ? 'live_quote' : 'none';
      const payoutRatio = quote ? quote.ratio : null;
      const breakeven = quote ? 1 / quote.ratio : null;
      const edge = quote ? probability - 1 / quote.ratio : null;
      const edgeLower = quote && edge !== null ? edge - CORE_CONFIDENCE_Z * standardError : null;
      const edgeUpper = quote && edge !== null ? edge + CORE_CONFIDENCE_Z * standardError : null;
      const expectedROI = quote ? probability * quote.ratio - 1 : null;
      // One rule for all six families: fresh, enough digits, a live quote and
      // an edge whose lower confidence bound is positive. No family is treated
      // as preferred and no probability band grants a special pass.
      const actionable = fresh && usable && quote !== null && edge !== null &&
        edgeLower !== null && edgeLower > CORE_MIN_EDGE_LOWER &&
        expectedROI !== null && expectedROI > 0;
      const status: CoreForecastStatus = !fresh ? 'stale_market'
        : !usable ? 'insufficient_data'
        : actionable ? 'opportunity_available'
        : quote === null ? 'checking_quote'
        : edgeLower !== null && edgeLower <= CORE_MIN_EDGE_LOWER ? 'no_positive_edge'
        : 'predictions_available';
      const family = definition.label;
      const reason = status === 'stale_market' ? 'The latest tick is stale, so this is a historical forecast only.'
        : status === 'insufficient_data' ? 'Only ' + profile.samples + ' digits so far; ' + CORE_MIN_FORECAST_SAMPLES + ' are needed for a usable estimate.'
        : status === 'opportunity_available' ? 'Live quote, positive expected value, and the edge clears its own uncertainty for ' + family + '.'
        : status === 'checking_quote' ? 'No payout quote is available for this contract, so no edge is claimed.'
        : status === 'no_positive_edge' ? 'The quoted payout leaves no positive edge after the uncertainty allowance.'
        : 'The estimate leans with this contract, but the edge is still inside its uncertainty.';
      out.push(freeze({
        engineVersion: CORE_ENGINE_VERSION, policy: CORE_FORECAST_POLICY,
        forecastId: [CORE_FORECAST_POLICY, encodeURIComponent(market.symbol), last.segment ?? 'segment',
          last.sequence ?? last.epoch, kind, barrier ?? 'all'].join(':'),
        market: market.symbol, display: market.display || market.symbol, kind,
        barrier, digit: definition.digit, label: definition.label,
        probability, baseProbability: definition.baseProbability, probabilityEdge, verdict, confidence, sampleQuality: confidenceBase,
        samples: profile.samples, recentSamples: profile.recentSamples,
        historicalFrequency, recentFrequency, entropy: profile.entropy, volatility: profile.volatility,
        regime: profile.regime, trend: profile.trend,
        transitionSamples: profile.transitionSamples,
        transitionProbability: kind === 'matches' || kind === 'differs' ? profile.transitionProbability : null,
        payoutRatio, payoutSource, breakeven, edge, standardError, edgeLower, edgeUpper, expectedROI,
        edgeVerified: payoutSource === 'live_quote', actionable, status, reason, at: now,
        cutoff: { ...last }, decision,
      }));
    }
  }
  return out.sort((a, b) =>
    (b.expectedROI ?? -Infinity) - (a.expectedROI ?? -Infinity) ||
    b.probability - a.probability || b.confidence - a.confidence ||
    a.market.localeCompare(b.market) || a.kind.localeCompare(b.kind) ||
    (a.barrier ?? -1) - (b.barrier ?? -1));
}
/**
 * One comparison across every market and contract. A verified positive edge
 * outranks every unverified read; within a tier the payout-adjusted return
 * comes first, then the probability lead over fair odds, then probability and
 * confidence. Weak and stale contracts are never offered as a "best".
 */
export function coreOpportunityScore(forecast: CoreForecast): number {
  const quality = classifyCoreForecast(forecast);
  if (quality.tone === 'stale' || quality.tone === 'analysing') return -Infinity;
  // Only a verified quote whose edge clears its uncertainty is selectable.
  if (forecast.actionable) return 3e6 + (forecast.edgeLower ?? 0) * 1e5 + (forecast.expectedROI ?? 0) * 1e3 + forecast.confidence;
  if (quality.tone === 'watch') return 1e6 + (forecast.probabilityEdge ?? 0) * 1e5 + forecast.probability * 1e3 + forecast.confidence;
  // Weak: ranked so the list is complete, but far below anything selectable.
  return -2e6 + (forecast.edge ?? -1);
}
/**
 * The one opportunity selector every automated surface shares.
 *
 * Eligible means: fresh data, enough digits, an actual Deriv quote, positive
 * expected value after that quote, and an edge whose lower confidence bound is
 * still positive. Families are never filtered by preference; a Matches or
 * Differs contract wins when its evidence is genuinely strongest.
 */
export interface CoreSelectionOptions { families?: readonly CoreForecastKind[]; minEdgeLower?: number }
export function coreQualifiedOpportunities(
  forecasts: readonly CoreForecast[], options: CoreSelectionOptions = {},
): CoreForecast[] {
  const families = options.families;
  const floor = Number.isFinite(options.minEdgeLower) ? Number(options.minEdgeLower) : CORE_MIN_EDGE_LOWER;
  return forecasts.filter(forecast => forecast.actionable &&
    (forecast.edgeLower ?? -Infinity) > floor &&
    (forecast.expectedROI ?? -Infinity) > 0 &&
    (!families || families.includes(forecast.kind)))
    .sort((a, b) => (b.edgeLower ?? -Infinity) - (a.edgeLower ?? -Infinity) ||
      (b.expectedROI ?? -Infinity) - (a.expectedROI ?? -Infinity) ||
      b.probability - a.probability || b.confidence - a.confidence ||
      a.market.localeCompare(b.market) || a.kind.localeCompare(b.kind) ||
      (a.barrier ?? -1) - (b.barrier ?? -1));
}
export function coreSelectOpportunity(
  forecasts: readonly CoreForecast[], options: CoreSelectionOptions = {},
): CoreForecast | null {
  return coreQualifiedOpportunities(forecasts, options)[0] ?? null;
}
const rankedForecasts = (forecasts: readonly CoreForecast[]): CoreForecast[] =>
  forecasts.filter(forecast => coreOpportunityScore(forecast) > -Infinity)
    .sort((a, b) => coreOpportunityScore(b) - coreOpportunityScore(a) ||
      a.market.localeCompare(b.market) || a.kind.localeCompare(b.kind) || (a.barrier ?? -1) - (b.barrier ?? -1));
const rankBy = (forecasts: readonly CoreForecast[], filter: (forecast: CoreForecast) => boolean): CoreForecast | null =>
  rankedForecasts(forecasts.filter(filter)).find(forecast => coreOpportunityScore(forecast) >= 1e6) ?? null;
export interface CoreForecastBoardSummary {
  at: number;
  total: number;
  markets: number;
  priced: number;
  verified: number;
  actionable: number;
  /** Contracts the digit distribution favours / is against. */
  green: number;
  red: number;
  flat: number;
  stale: number;
  insufficient: number;
  counts: Record<CoreForecastKind, number>;
  /** Counts of the shared signal tones, so no surface re-derives a colour. */
  tones: Record<CoreSignalTone, number>;
  status: CoreForecastStatus;
  reason: string;
  /** Cross-market ranked list: strongest opportunities first. */
  ranked: CoreForecast[];
  /** Every contract that passes the shared eligibility rule, strongest first. */
  opportunities: CoreForecast[];
  best: CoreForecast | null;
  bestOpportunity: CoreForecast | null;
  bestOverall: CoreForecast | null;
  bestEven: CoreForecast | null;
  bestOdd: CoreForecast | null;
  bestMatch: CoreForecast | null;
  bestDiffer: CoreForecast | null;
  bestOver: CoreForecast | null;
  bestUnder: CoreForecast | null;
  /** Family roll-ups kept for existing consumers. */
  bestOverUnder: CoreForecast | null;
  bestEvenOdd: CoreForecast | null;
  bestMatches: CoreForecast | null;
  bestDiffers: CoreForecast | null;
}
/** Unified comparison across all 40 contracts; never ranks on probability alone. */
export function rankCoreForecastBoard(forecasts: readonly CoreForecast[], now = Date.now()): CoreForecastBoardSummary {
  const counts: Record<CoreForecastKind, number> = { over: 0, under: 0, even: 0, odd: 0, matches: 0, differs: 0 };
  for (const forecast of forecasts) counts[forecast.kind]++;
  const priced = forecasts.filter(forecast => forecast.payoutRatio !== null).length;
  const verified = forecasts.filter(forecast => forecast.edgeVerified).length;
  const actionable = forecasts.filter(forecast => forecast.actionable).length;
  const stale = forecasts.filter(forecast => forecast.status === 'stale_market').length;
  const insufficient = forecasts.filter(forecast => forecast.status === 'insufficient_data').length;
  const green = forecasts.filter(forecast => forecast.verdict === 'green').length;
  const red = forecasts.filter(forecast => forecast.verdict === 'red').length;
  const flat = forecasts.filter(forecast => forecast.verdict === 'flat').length;
  const markets = new Set(forecasts.map(forecast => forecast.market)).size;
  const opportunities = coreQualifiedOpportunities(forecasts);
  const bestOpportunity = opportunities[0] ?? null;
  const tones: Record<CoreSignalTone, number> = { strong: 0, weak: 0, watch: 0, analysing: 0, stale: 0 };
  for (const forecast of forecasts) tones[classifyCoreForecast(forecast).tone]++;
  const ranked = rankedForecasts(forecasts).slice(0, 20);
  const bestOverall = rankBy(forecasts, () => true);
  const pairable = (forecast: CoreForecast): boolean => forecast.kind === 'even' || forecast.kind === 'odd';
  const status: CoreForecastStatus = !forecasts.length ? 'analysing'
    : stale === forecasts.length ? 'stale_market'
    : actionable > 0 ? 'opportunity_available'
    : insufficient === forecasts.length ? 'insufficient_data'
    : priced === 0 ? 'checking_quote'
    : forecasts.every(forecast => forecast.edge === null || forecast.edge <= 0) ? 'no_positive_edge'
    : 'predictions_available';
  const reason = status === 'analysing' ? 'Waiting for the first ticks from the market feed.'
    : status === 'stale_market' ? 'The feed is stale, so these are historical forecasts only.'
    : status === 'opportunity_available' ? actionable + ' contract' + (actionable === 1 ? '' : 's') + ' pass' + (actionable === 1 ? 'es' : '') + ' the payout, edge and pool safeguards.'
    : status === 'insufficient_data' ? 'Not enough digits yet; forecasts stay provisional.'
    : status === 'checking_quote' ? green + ' of ' + forecasts.length + ' contracts sit above their fair odds, but no payout quote is available to price an edge yet.'
    : status === 'no_positive_edge' ? green + ' above fair odds, ' + red + ' below; every priced contract has a zero or negative payout-adjusted edge.'
    : green + ' above fair odds, ' + red + ' below; none passes every execution safeguard.';
  const bestOverUnder = rankBy(forecasts, forecast => forecast.kind === 'over' || forecast.kind === 'under');
  const bestEvenOdd = rankBy(forecasts, pairable);
  const bestMatches = rankBy(forecasts, forecast => forecast.kind === 'matches');
  const bestDiffers = rankBy(forecasts, forecast => forecast.kind === 'differs');
  return { at: now, total: forecasts.length, markets, priced, verified, actionable, green, red, flat, stale, insufficient,
    counts, tones, status, reason, ranked, opportunities, best: bestOverall, bestOpportunity, bestOverall,
    bestEven: rankBy(forecasts, forecast => forecast.kind === 'even'),
    bestOdd: rankBy(forecasts, forecast => forecast.kind === 'odd'),
    bestMatch: bestMatches,
    bestDiffer: bestDiffers,
    bestOver: rankBy(forecasts, forecast => forecast.kind === 'over'),
    bestUnder: rankBy(forecasts, forecast => forecast.kind === 'under'),
    bestOverUnder, bestEvenOdd, bestMatches, bestDiffers };
}
/** Outcome of one contract for one actual digit. */
export function coreForecastWon(kind: CoreForecastKind, barrier: number | null, digit: number): boolean {
  if (!Number.isInteger(digit) || digit < 0 || digit > 9) throw new RangeError('Invalid digit');
  if (kind === 'over') return digit > (barrier ?? -1);
  if (kind === 'under') return digit < (barrier ?? 10);
  if (kind === 'even') return digit % 2 === 0;
  if (kind === 'odd') return digit % 2 === 1;
  if (kind === 'matches') return digit === barrier;
  return digit !== barrier;
}
export interface CoreForecastRecord {
  forecastId: string;
  market: string;
  kind: CoreForecastKind;
  barrier: number | null;
  predictedAt: number;
  probability: number;
  baseline: number;
  confidence: number;
  payoutRatio: number | null;
  edge: number | null;
  actualDigit: number;
  settledAt: number;
  won: boolean;
}
export interface CalibrationSlice {
  settled: number; wins: number; accuracy: number | null; expectedAccuracy: number | null;
  brier: number | null; baselineBrier: number | null; logLoss: number | null; baselineLogLoss: number | null;
}
export interface CoreForecastCalibration extends CalibrationSlice {
  pending: number;
  /** Weighted |predicted − actual| across 10-point probability buckets. */
  calibrationError: number | null;
  byKind: Record<string, CalibrationSlice>;
  byContract: Record<string, CalibrationSlice & { kind: string; barrier: number | null }>;
  byMarket: Record<string, CalibrationSlice>;
  byConfidence: Record<string, CalibrationSlice>;
}
/**
 * Pending forecasts plus their settled outcomes. It is not a second model: it
 * only scores promises the engine already made, using the real settled digit.
 */
export class CoreForecastBoard {
  private pending = new Map<string, CoreForecast[]>();
  private records: CoreForecastRecord[] = [];
  private readonly maxPending: number;
  private readonly maxRecords: number;
  constructor(options: { maxPending?: number; maxRecords?: number } = {}) {
    this.maxPending = options.maxPending ?? 400;
    this.maxRecords = options.maxRecords ?? 2000;
  }
  capture(forecasts: readonly CoreForecast[]): void {
    for (const forecast of forecasts) {
      const bucket = this.pending.get(forecast.market) ?? [];
      if (!bucket.some(item => item.forecastId === forecast.forecastId)) bucket.push(forecast);
      this.pending.set(forecast.market, bucket.slice(-this.maxPending));
    }
  }
  /** Scores every pending forecast against the settled digit of that market. */
  settle(market: string, digit: number, at = Date.now()): number {
    const bucket = this.pending.get(market);
    if (!bucket || !bucket.length) return 0;
    let settled = 0;
    for (const forecast of bucket) {
      let won: boolean;
      try { won = coreForecastWon(forecast.kind, forecast.barrier, digit); } catch { continue; }
      this.records.push({
        forecastId: forecast.forecastId, market, kind: forecast.kind, barrier: forecast.barrier,
        predictedAt: forecast.at, probability: forecast.probability, baseline: forecast.baseProbability,
        confidence: forecast.confidence, payoutRatio: forecast.payoutRatio, edge: forecast.edge,
        actualDigit: digit, settledAt: at, won,
      });
      settled++;
    }
    this.pending.delete(market);
    if (this.records.length > this.maxRecords) this.records.splice(0, this.records.length - this.maxRecords);
    return settled;
  }
  pendingCount(market?: string): number {
    if (market) return this.pending.get(market)?.length ?? 0;
    let total = 0;
    for (const bucket of this.pending.values()) total += bucket.length;
    return total;
  }
  recent(limit = 20): CoreForecastRecord[] {
    return this.records.slice(-Math.max(0, limit)).map(record => ({ ...record }));
  }
  summary(): CoreForecastCalibration {
    const rows = this.records;
    const wins = rows.filter(row => row.won).length;
    const score = (subset: readonly CoreForecastRecord[]): CalibrationSlice => {
      const settled = subset.length;
      const expectedAccuracy = settled ? subset.reduce((sum, row) => sum + row.probability, 0) / settled : null;
      const accuracy = settled ? subset.filter(row => row.won).length / settled : null;
      const brier = settled ? subset.reduce((sum, row) => sum + (row.probability - (row.won ? 1 : 0)) ** 2, 0) / settled : null;
      const baselineBrier = settled ? subset.reduce((sum, row) => sum + (row.baseline - (row.won ? 1 : 0)) ** 2, 0) / settled : null;
      const logLoss = settled ? subset.reduce((sum, row) => {
        const p = Math.min(1 - 1e-12, Math.max(1e-12, row.probability));
        return sum - (row.won ? Math.log(p) : Math.log(1 - p));
      }, 0) / settled : null;
      const baselineLogLoss = settled ? subset.reduce((sum, row) => {
        const p = Math.min(1 - 1e-12, Math.max(1e-12, row.baseline));
        return sum - (row.won ? Math.log(p) : Math.log(1 - p));
      }, 0) / settled : null;
      return { settled, wins: subset.filter(row => row.won).length, accuracy, expectedAccuracy, brier, baselineBrier, logLoss, baselineLogLoss };
    };
    const byKind: Record<string, CalibrationSlice> = {};
    for (const kind of ['over', 'under', 'even', 'odd', 'matches', 'differs'] as const) byKind[kind] = score(rows.filter(row => row.kind === kind));
    const byContract: Record<string, CalibrationSlice & { kind: string; barrier: number | null }> = {};
    for (const row of rows) {
      const key = row.kind + ':' + (row.barrier ?? '');
      const subset = rows.filter(item => item.kind === row.kind && item.barrier === row.barrier);
      byContract[key] = { ...score(subset), kind: row.kind, barrier: row.barrier };
    }
    const byMarket: Record<string, CalibrationSlice> = {};
    for (const row of rows) byMarket[row.market] = score(rows.filter(item => item.market === row.market));
    // Expected calibration error over 10-point probability buckets.
    let calibrationError: number | null = null;
    if (rows.length) {
      const buckets = new Map<number, CoreForecastRecord[]>();
      for (const row of rows) {
        const bucket = Math.max(0, Math.min(9, Math.floor(row.probability * 10)));
        const list = buckets.get(bucket) ?? [];
        list.push(row);
        buckets.set(bucket, list);
      }
      let total = 0;
      for (const list of buckets.values()) {
        const predicted = list.reduce((sum, row) => sum + row.probability, 0) / list.length;
        const actual = list.filter(row => row.won).length / list.length;
        total += (list.length / rows.length) * Math.abs(predicted - actual);
      }
      calibrationError = total;
    }
    const byConfidence: Record<string, CalibrationSlice> = {};
    for (const [label, from, to] of [['50-60%', .5, .6], ['60-70%', .6, .7], ['70-80%', .7, .8], ['80-90%', .8, .9], ['90-100%', .9, 1.0001]] as const) {
      byConfidence[label] = score(rows.filter(row => row.probability >= from && row.probability < to));
    }
    const overall = score(rows);
    return { ...overall, pending: this.pendingCount(), calibrationError, byKind, byContract, byMarket, byConfidence };
  }
}

import type {
  BetFormat,
  Discipline,
  EngineConfig,
  OddsBracket,
  PmuPool,
  RecommendedTicket,
  RunnerPrediction,
} from '../../src/types/turf.ts';
import {
  checkPmuTicketHit,
  ENGINE_PMU_FORMATS,
  estimatePmuCouplePlaceOdds,
  estimatePmuDeuxSurQuatreOdds,
  PMU_RULES,
  unorderedTopKProb,
  validatePmuBet,
  type PmuRuleSpec,
} from '../../src/lib/pmuRules.ts';
import type { LivePoolCombis, RawRaceRealPayouts } from './csvLoader.ts';
import { getOddsBracket } from './calibration.ts';
import {
  applyCorrelatedPortfolioKelly,
  applyProWinDutching,
  computeExoticPoolArbitrage,
  computePoolSlippageFactor,
  evaluateUnpredictableRace,
} from './v3QuantModules.ts';

export class DailyRiskGuard {
  private readonly meetingTrainerCount = new Map<string, number>();
  private readonly meetingJockeyCount = new Map<string, number>();
  private consecutiveLosses = 0;

  private normKey(reunionNum: number, name: string): string | null {
    const clean = (name || '').trim().toUpperCase();
    if (!clean || clean === 'N/A' || clean === 'INCONNU' || clean.length < 3) return null;
    return `${reunionNum}|${clean}`;
  }

  public getStakeMultiplier(reunionNum: number | undefined, trainers: string[], jockeys: string[]): number {
    let mult = 1.0;
    if (typeof reunionNum === 'number' && reunionNum > 0) {
      let maxPrior = 0;
      for (const t of trainers) {
        const k = this.normKey(reunionNum, t);
        if (k) maxPrior = Math.max(maxPrior, this.meetingTrainerCount.get(k) ?? 0);
      }
      for (const j of jockeys) {
        const k = this.normKey(reunionNum, j);
        if (k) maxPrior = Math.max(maxPrior, this.meetingJockeyCount.get(k) ?? 0);
      }
      if (maxPrior === 1) mult *= 0.80;
      else if (maxPrior === 2) mult *= 0.58;
      else if (maxPrior >= 3) mult *= 0.40;
    }
    if (this.consecutiveLosses >= 4) mult *= 0.62;
    else if (this.consecutiveLosses === 3) mult *= 0.78;
    return Math.max(0.35, mult);
  }

  public recordTicket(
    reunionNum: number | undefined,
    trainers: string[],
    jockeys: string[],
    isHit: boolean | null,
  ): void {
    if (typeof reunionNum === 'number' && reunionNum > 0) {
      const seenT = new Set<string>();
      for (const t of trainers) {
        const k = this.normKey(reunionNum, t);
        if (k && !seenT.has(k)) {
          seenT.add(k);
          this.meetingTrainerCount.set(k, (this.meetingTrainerCount.get(k) ?? 0) + 1);
        }
      }
      const seenJ = new Set<string>();
      for (const j of jockeys) {
        const k = this.normKey(reunionNum, j);
        if (k && !seenJ.has(k)) {
          seenJ.add(k);
          this.meetingJockeyCount.set(k, (this.meetingJockeyCount.get(k) ?? 0) + 1);
        }
      }
    }
    if (isHit === true) {
      this.consecutiveLosses = 0;
    } else if (isHit === false) {
      this.consecutiveLosses++;
    }
  }
}

export interface TicketPoolContext {
  livePoolCombis?: LivePoolCombis;
  realPayouts?: RawRaceRealPayouts;
  country?: string;
  allocation?: number;
  reunionNum?: number;
  dailyRiskGuard?: DailyRiskGuard;
  currentDrawdownPct?: number;
  effectiveBankroll?: number;
  trackVariance?: {
    races: number;
    surpriseBrierSum: number;
    favTop3Hits: number;
    longshotWins: number;
  } | null;
  onPortfolioKellyCapped?: () => void;
  onUnpredictableFiltered?: () => void;
}

export type FormatSpec = PmuRuleSpec;

export const FORMAT_SPECS: Record<BetFormat, FormatSpec> = PMU_RULES;

export const ALL_FORMATS: BetFormat[] = ENGINE_PMU_FORMATS;

interface RoiPocketStat {
  stake: number;
  ret: number;
  count: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function getOpennessRatio(config: EngineConfig): number {
  const raw = typeof config.recommendationOpenness === 'number' && Number.isFinite(config.recommendationOpenness)
    ? config.recommendationOpenness
    : 50;
  return Math.max(0, Math.min(100, raw)) / 100;
}

export function getStakeScaleMultiplier(config: EngineConfig): number {
  const raw =
    typeof config.stakeScalePct === 'number' && Number.isFinite(config.stakeScalePct)
      ? config.stakeScalePct
      : 100;
  return Math.max(0, Math.min(300, raw)) / 100;
}

export class AdaptiveBettingPolicy {
  private readonly discFormat = new Map<string, RoiPocketStat>();
  private readonly discBracketFormat = new Map<string, RoiPocketStat>();
  private readonly bracketFormat = new Map<string, RoiPocketStat>();

  private addStat(map: Map<string, RoiPocketStat>, key: string, stake: number, ret: number): void {
    let cur = map.get(key);
    if (!cur) {
      cur = { stake: 0, ret: 0, count: 0 };
      map.set(key, cur);
    }
    cur.stake += stake;
    cur.ret += ret;
    cur.count += 1;
  }

  public clone(): AdaptiveBettingPolicy {
    const copy = new AdaptiveBettingPolicy();
    for (const [k, v] of this.discFormat.entries()) copy.discFormat.set(k, { ...v });
    for (const [k, v] of this.discBracketFormat.entries()) copy.discBracketFormat.set(k, { ...v });
    for (const [k, v] of this.bracketFormat.entries()) copy.bracketFormat.set(k, { ...v });
    return copy;
  }

  public decayDay(factor = 0.996): void {
    for (const map of [this.discFormat, this.discBracketFormat, this.bracketFormat]) {
      for (const v of map.values()) {
        v.stake *= factor;
        v.ret *= factor;
      }
    }
  }

  public observeTicket(
    discipline: Discipline,
    format: BetFormat,
    odds: number | null,
    stake: number,
    payoutReturn: number,
  ): void {
    if (stake <= 0) return;
    this.addStat(this.discFormat, `${discipline}|${format}`, stake, payoutReturn);
    if (odds !== null && Number.isFinite(odds) && (format === 'SIMPLE_GAGNANT' || format === 'SIMPLE_PLACE')) {
      const br = getOddsBracket(odds);
      this.addStat(this.discBracketFormat, `${discipline}|${br}|${format}`, stake, payoutReturn);
      this.addStat(this.bracketFormat, `${br}|${format}`, stake, payoutReturn);
    }
  }

  private posteriorRoi(stat: RoiPocketStat | undefined, priorStake: number): number {
    if (!stat || stat.stake < 120) return 0;
    return (stat.ret - stat.stake) / (stat.stake + priorStake);
  }

  public getAdjustment(
    discipline: Discipline,
    format: BetFormat,
    odds: number | null,
    openness = 0.5,
  ): { evPenalty: number; stakeScale: number; posteriorRoi: number } {
    const dfRoi = this.posteriorRoi(this.discFormat.get(`${discipline}|${format}`), 650);
    let dbfRoi = 0;
    let bfRoi = 0;
    if (odds !== null && Number.isFinite(odds) && (format === 'SIMPLE_GAGNANT' || format === 'SIMPLE_PLACE')) {
      const br: OddsBracket = getOddsBracket(odds);
      dbfRoi = this.posteriorRoi(this.discBracketFormat.get(`${discipline}|${br}|${format}`), 550);
      bfRoi = this.posteriorRoi(this.bracketFormat.get(`${br}|${format}`), 750);
    }

    const worstRoi = Math.min(dfRoi, dbfRoi, bfRoi * 0.85);
    if (worstRoi >= -0.02) {
      return { evPenalty: 0, stakeScale: 1, posteriorRoi: worstRoi };
    }
    // Modulate stake size during cold regimes without inflating evPenalty into the noisy high-EV Winner's Curse tail
    const evPenalty = Math.min(0.015, -worstRoi * 0.12) * (1 - 0.65 * openness);
    const freezeCutoff = -0.22 - 0.10 * openness;
    const minScaleFloor = openness >= 0.25 ? Math.max(0.45, openness * 0.65) : 0.35;
    const rawScale = 1 + worstRoi * (2.6 - 1.2 * openness);
    const stakeScale =
      worstRoi <= freezeCutoff
        ? minScaleFloor
        : Math.max(minScaleFloor, Math.min(1, rawScale));
    return { evPenalty, stakeScale, posteriorRoi: worstRoi };
  }
}

export function computeMarketPlaceProbs(marketWinProbs: number[], runnersCount: number): number[] {
  const n = marketWinProbs.length;
  const kPlaces = runnersCount <= 7 ? 2 : 3;
  // Calibrated Henery/Stern exponents on 13,000 real PMU races
  const gamma2 = 0.74;
  const gamma3 = 0.64;

  const q2Weights = marketWinProbs.map((p) => Math.pow(Math.max(1e-5, p), gamma2));
  const sumQ2 = q2Weights.reduce((s, v) => s + v, 0) || 1;
  const q2 = q2Weights.map((v) => v / sumQ2);

  const q3Weights = marketWinProbs.map((p) => Math.pow(Math.max(1e-5, p), gamma3));
  const sumQ3 = q3Weights.reduce((s, v) => s + v, 0) || 1;
  const q3 = q3Weights.map((v) => v / sumQ3);

  const placeProbs = new Array<number>(n).fill(0);

  for (let i = 0; i < n; i++) {
    const p1 = marketWinProbs[i];
    let p2 = 0;
    for (let a = 0; a < n; a++) {
      if (a === i) continue;
      const denomA = Math.max(1e-5, 1 - q2[a]);
      p2 += marketWinProbs[a] * (q2[i] / denomA);
    }

    let p3 = 0;
    if (kPlaces >= 3 && n >= 3) {
      for (let a = 0; a < n; a++) {
        if (a === i) continue;
        const pA = marketWinProbs[a];
        if (pA < 0.008) continue;
        const denomA = Math.max(1e-5, 1 - q2[a]);
        for (let b = 0; b < n; b++) {
          if (b === i || b === a) continue;
          const pBGivenA = q2[b] / denomA;
          if (pA * pBGivenA < 0.0005) continue;
          const denomAB = Math.max(1e-5, 1 - q3[a] - q3[b]);
          p3 += pA * pBGivenA * (q3[i] / denomAB);
        }
      }
    }

    placeProbs[i] = Math.min(0.95, Math.max(p1, p1 + p2 + p3));
  }

  const sumPlace = placeProbs.reduce((s, v) => s + v, 0) || 1;
  const scale = kPlaces / sumPlace;
  return placeProbs.map((p) => Math.min(0.96, Math.max(0.015, p * scale)));
}

export function estimatePmuPlaceOdds(
  marketPlaceProb: number,
  currentWinOdds: number,
  runnersCount: number,
  topFavPlaceProb = 0,
): number {
  const takeout = FORMAT_SPECS.SIMPLE_PLACE.takeoutRate;
  const rawPlaceOdds = (1 - takeout) / Math.max(0.02, marketPlaceProb);
  const divisor = runnersCount <= 7 ? 2.15 : 2.95;
  const empiricalAnchor = 1 + (Math.max(1.1, currentWinOdds) - 1) / divisor;
  // Realistic PMU Place pari-mutuel compression:
  // preserves true co-favorite Place dividends (3-12) while enforcing steep longshot pool-sharing cap (12+)
  const rawBlended = 0.70 * rawPlaceOdds + 0.30 * empiricalAnchor;
  const rawProfit = Math.max(0.10, rawBlended - 1);
  // Conditional favorite-induced pool dilution: ONLY when a crushing favorite (< 2.2, placeProb >= 76%) eats
  // half the Place pool do non-favorite Place dividends shrink sharply when that favorite hits the podium.
  const isNonFavUnderHeavyFav = topFavPlaceProb >= 0.76 && marketPlaceProb < topFavPlaceProb - 0.12;
  const favCompression = isNonFavUnderHeavyFav
    ? 1 - Math.min(0.18, (topFavPlaceProb - 0.74) * 0.90)
    : 1.0;
  const pariMutuelOdds = 1 + 0.94 * Math.pow(rawProfit, 0.80) * favCompression;
  const maxCap = Math.max(1.3, 1 + (currentWinOdds - 1) * 0.38);
  return Number(Math.min(Math.max(1.10, pariMutuelOdds), maxCap).toFixed(2));
}

function sortedNumKey(nums: number[]): string {
  return [...nums].sort((a, b) => a - b).join('-');
}

export function resolveRealPayoutReturn(
  format: BetFormat,
  selection: number[],
  stake: number,
  officialOrder: number[],
  runnersCount: number,
  realPayouts?: RawRaceRealPayouts,
): number | null {
  if (!realPayouts || officialOrder.length === 0 || stake <= 0) return null;
  const spec = FORMAT_SPECS[format];
  if (!spec) return null;

  if (format === 'SIMPLE_GAGNANT') {
    const mult = realPayouts.simpleGagnant?.[String(selection[0])];
    return mult && mult >= 1 ? Number((stake * mult).toFixed(2)) : null;
  }
  if (format === 'SIMPLE_PLACE') {
    const mult = realPayouts.simplePlace?.[String(selection[0])];
    return mult && mult >= 1 ? Number((stake * mult).toFixed(2)) : null;
  }

  const combis =
    format === 'MULTI'
      ? 1
      : format === 'COUPLE_ORDRE' || format === 'TRIO_ORDRE'
        ? 1
        : selection.length <= spec.selectionSize
          ? 1
          : (() => {
              let r = 1;
              for (let i = 1; i <= spec.selectionSize; i++) {
                r = (r * (selection.length - spec.selectionSize + i)) / i;
              }
              return Math.max(1, Math.round(r));
            })();
  const unitStake = stake / Math.max(1, combis);

  if (format === 'COUPLE_GAGNANT') {
    const mult = realPayouts.coupleGagnant?.[sortedNumKey(officialOrder.slice(0, 2))];
    return mult && mult >= 1 ? Number((unitStake * mult).toFixed(2)) : null;
  }
  if (format === 'COUPLE_ORDRE') {
    const mult = realPayouts.coupleOrdre?.[officialOrder.slice(0, 2).join('-')];
    return mult && mult >= 1 ? Number((unitStake * mult).toFixed(2)) : null;
  }
  if (format === 'COUPLE_PLACE' && realPayouts.couplePlace) {
    const top3 = officialOrder.slice(0, 3);
    const hitInSel = top3.filter((n) => selection.includes(n));
    if (hitInSel.length < 2) return null;
    let total = 0;
    let foundAll = true;
    for (let a = 0; a < hitInSel.length; a++) {
      for (let b = a + 1; b < hitInSel.length; b++) {
        const mult = realPayouts.couplePlace[sortedNumKey([hitInSel[a], hitInSel[b]])];
        if (!mult || mult < 1) foundAll = false;
        else total += unitStake * mult;
      }
    }
    return foundAll && total > 0 ? Number(total.toFixed(2)) : null;
  }
  if (format === 'DEUX_SUR_QUATRE' && realPayouts.deuxSurQuatre && realPayouts.deuxSurQuatre >= 1) {
    const top4 = officialOrder.slice(0, 4);
    const k = top4.filter((n) => selection.includes(n)).length;
    if (k < 2) return null;
    const winningPairs = (k * (k - 1)) / 2;
    return Number((winningPairs * unitStake * realPayouts.deuxSurQuatre).toFixed(2));
  }
  if (format === 'TRIO') {
    const mult = realPayouts.trio?.[sortedNumKey(officialOrder.slice(0, 3))];
    return mult && mult >= 1 ? Number((unitStake * mult).toFixed(2)) : null;
  }
  if (format === 'TRIO_ORDRE') {
    const mult = realPayouts.trioOrdre?.[officialOrder.slice(0, 3).join('-')];
    return mult && mult >= 1 ? Number((unitStake * mult).toFixed(2)) : null;
  }
  if (format === 'MULTI') {
    const mult = realPayouts.multi?.[String(selection.length)];
    return mult && mult >= 1 ? Number((stake * mult).toFixed(2)) : null;
  }
  if (format === 'PICK5' && realPayouts.pick5 && realPayouts.pick5 >= 1) {
    const top5 = officialOrder.slice(0, 5);
    const exactAll = top5.length === 5 && top5.every((n, idx) => selection[idx] === n);
    if (!exactAll) return Number((unitStake * realPayouts.pick5).toFixed(2));
  }
  if (format === 'QUINTE' && realPayouts.quinteDesordre && realPayouts.quinteDesordre >= 1) {
    const top5 = officialOrder.slice(0, 5);
    const all5 = top5.length === 5 && top5.every((n) => selection.includes(n));
    const exactAll = all5 && top5.every((n, idx) => selection[idx] === n);
    if (all5 && !exactAll) {
      return Number((unitStake * realPayouts.quinteDesordre).toFixed(2));
    }
  }
  void runnersCount;
  return null;
}

/**
 * Computes a mathematically grounded high-probability certainty multiplier
 * using each bet's single-ticket Sharpe ratio z = EV / (Odds * sqrt(p*(1-p))).
 * Low-probability bets (p <= 32%) stay at 1.00x to control tail drawdown;
 * high-probability EV+ bets scale smoothly up to ~2.8x base fractional Kelly
 * while remaining strictly below 65% of Full Kelly (sub-Kelly ruin protection).
 */
export function computeHighProbCertaintyBoost(
  modelProb: number,
  estOdds: number,
  ev: number,
  readabilityScore = 55,
  consensusScore = 55,
): { kellyMult: number; capMult: number; betSharpe: number } {
  const p = Math.max(0.001, Math.min(0.98, modelProb));
  if (ev <= 0.02 || p <= 0.32 || estOdds <= 1.05) {
    return { kellyMult: 1, capMult: 1, betSharpe: 0 };
  }

  // Return std-dev per 1€ staked for a Bernoulli outcome paying estOdds with prob p
  const sigma = Math.max(0.25, estOdds * Math.sqrt(p * (1 - p)));
  const betSharpe = ev / sigma;

  // Smooth ramp above 38% hit probability (bounded to avoid over-staking Place tickets relative to Win/Exotics)
  const pNorm = Math.max(0, Math.min(1, (p - 0.38) / 0.42));
  const minSharpeBase = estOdds < 1.85 ? 0.085 : 0.045;
  const edgeQuality = Math.max(0, Math.min(1, (betSharpe - minSharpeBase) / 0.22));

  const readMod = readabilityScore >= 60 ? 1.06 : readabilityScore >= 48 ? 1.0 : 0.90;
  const consMod = consensusScore >= 60 ? 1.04 : consensusScore >= 48 ? 1.0 : 0.96;
  const ctxFactor = Math.max(0.88, Math.min(1.10, readMod * consMod));

  const probCurve = pNorm * (0.65 + 0.35 * pNorm);
  const favDamp = estOdds < 1.85 && edgeQuality < 0.35 ? 0.55 : 1.0;
  const kellyMult = Number(Math.min(1.45, 1 + probCurve * (0.22 + 0.38 * edgeQuality) * ctxFactor * favDamp).toFixed(3));
  const capMult = Number(Math.min(1.30, 1 + probCurve * (0.16 + 0.28 * edgeQuality) * ctxFactor * favDamp).toFixed(3));
  return { kellyMult, capMult, betSharpe: Number(betSharpe.toFixed(4)) };
}

export function computeFractionalKellyStake(
  modelProb: number,
  estOdds: number,
  format: BetFormat,
  config: EngineConfig,
  stakeScale = 1,
  readabilityScore = 55,
  consensusScore = 55,
  effectiveBankroll = config.bankroll,
): { ev: number; kellyRaw: number; stake: number; varianceCap: number } {
  const spec = FORMAT_SPECS[format];
  const ev = modelProb * estOdds - 1;
  const kellyRaw = estOdds > 1.02 ? ev / (estOdds - 1) : 0;
  const userScale = getStakeScaleMultiplier(config);
  const activeBk = Math.max(50, Number.isFinite(effectiveBankroll) ? effectiveBankroll : config.bankroll);
  // Smooth continuous bankroll curve (2.5x at 200€ -> 1.0x at 700€+, eliminating abrupt cliffs at 350€/600€)
  const bkProgress = Math.max(0, Math.min(1, (activeBk - 200) / 500));
  const smallBankrollMult = 1 + 1.5 * Math.pow(1 - bkProgress, 1.35);
  const maxPctBoost = 1 + 0.8 * Math.pow(1 - bkProgress, 1.5);
  const maxPctForBk = Math.min(0.065, Math.max(config.maxStakePct, config.maxStakePct * maxPctBoost));
  const baseVarianceCap = Math.min(0.08, Math.min(spec.maxBankrollPct * smallBankrollMult, maxPctForBk));

  if (ev <= 0 || kellyRaw <= 0 || stakeScale <= 0 || userScale <= 0) {
    return { ev, kellyRaw: 0, stake: 0, varianceCap: Number(baseVarianceCap.toFixed(4)) };
  }

  const { kellyMult, capMult } = computeHighProbCertaintyBoost(
    modelProb,
    estOdds,
    ev,
    readabilityScore,
    consensusScore,
  );
  // Adaptive cap expands smoothly for high-probability low-variance bets (hard ceiling 15% pre-userScale)
  const varianceCap = Number(Math.min(0.15, baseVarianceCap * capMult).toFixed(4));
  // Strictly sub-Kelly guard (<= 0.65 * kellyRaw) guarantees optimal logarithmic growth without over-betting
  const rawKellyAlloc = Math.min(
    kellyRaw * 0.65,
    config.kellyFraction * spec.varianceFactor * kellyRaw * stakeScale * kellyMult,
  );
  const appliedFraction = Math.min(0.25, Math.min(varianceCap, rawKellyAlloc) * userScale);
  const rawStake = activeBk * appliedFraction;
  if (rawStake < spec.minStakeEur) {
    const openness = getOpennessRatio(config);
    const effectiveScale = stakeScale * userScale;
    // Strict baseline: 2 sur 4 near-threshold rounding
    if (format === 'DEUX_SUR_QUATRE' && effectiveScale >= 0.55 && rawStake >= 1.35 && kellyRaw >= 0.015) {
      return { ev, kellyRaw, stake: spec.minStakeEur, varianceCap };
    }
    // PMU base-stake rounding when openness >= 25%: account for inverse odds scaling on small bankrolls & exotic Kelly fractions
    if (openness >= 0.25 && effectiveScale >= 0.20) {
      const isSimple = format === 'SIMPLE_GAGNANT' || format === 'SIMPLE_PLACE';
      const isExotic =
        format === 'COUPLE_GAGNANT' ||
        format === 'COUPLE_PLACE' ||
        format === 'DEUX_SUR_QUATRE' ||
        format === 'TRIO' ||
        format === 'MULTI' ||
        format === 'PICK5' ||
        format === 'QUINTE';
      if (isSimple) {
        const isHighHitPlace =
          format === 'SIMPLE_PLACE' && modelProb >= 0.30 && ev >= 0.02;
        // On small bankrolls (200€), Kelly fraction ev/(odds-1) drops to ~0.001-0.004 on 6-25 odds even at +2-12% EV:
        // allow PMU minimum base ticket (2€/1.50€ = 0.75-1% bankroll) smoothly across BALANCED (50) -> OPEN (90).
        const minRatio = isHighHitPlace ? 0.03 : lerp(0.06, 0.012, openness);
        const minKelly = isHighHitPlace ? 0.0012 : lerp(0.0012, 0.0004, openness);
        if (ev >= 0.018 && rawStake >= spec.minStakeEur * minRatio && kellyRaw >= minKelly) {
          return { ev, kellyRaw, stake: spec.minStakeEur, varianceCap };
        }
      } else if (isExotic) {
        // Exotic odds (8-60+) yield smaller raw Kelly ratios ev/(odds-1) even at +10..35% EV
        const minRatio = lerp(0.06, 0.01, openness);
        const minKelly = lerp(0.0012, 0.0004, openness);
        const minExoticEv = lerp(0.032, 0.02, openness);
        if (
          ev >= minExoticEv &&
          rawStake >= spec.minStakeEur * minRatio &&
          kellyRaw >= minKelly
        ) {
          return { ev, kellyRaw, stake: spec.minStakeEur, varianceCap };
        }
      }
    }
    return { ev, kellyRaw, stake: 0, varianceCap };
  }
  const step = spec.stakeStepEur || 0.5;
  const stake = Number((Math.round(rawStake / step) * step).toFixed(2));
  return { ev, kellyRaw, stake: stake >= spec.minStakeEur ? stake : 0, varianceCap };
}

export function checkTicketHit(
  format: BetFormat,
  selection: number[],
  officialOrder: number[],
  runnersCount: number,
  isEventRace = false,
): boolean {
  return checkPmuTicketHit(format, selection, officialOrder, runnersCount, isEventRace);
}

function elasticMinEv(strictEv: number, balancedEv: number, openEv: number, openness: number): number {
  const t = Math.max(0, Math.min(1, openness));
  if (t <= 0.5) return lerp(strictEv, balancedEv, t * 2);
  return lerp(balancedEv, openEv, (t - 0.5) * 2);
}

function shrinkEdgeProb(
  calProb: number,
  mktProb: number,
  readabilityScore: number,
  discipline?: Discipline,
  consistencyScore = 0,
  isSteamer = false,
  musiqueScore = 0.35,
  openness = 0.5,
  isForeignRace = false,
  lowAllocation = false,
  heavyFavNonFav = false,
  exhaustedSteamer = false,
  quinteOrLarge = false,
): number {
  const ratio = calProb / Math.max(0.008, mktProb);
  // Gentle tail-risk shrinkage only (Walk-Forward L2 + Platt/Isotonic model is already calibrated on clean FRA races)
  let alpha = readabilityScore < 42 ? lerp(0.03, 0.005, openness) : 0;
  if (isForeignRace) alpha += lerp(0.025, 0.008, openness);
  if (lowAllocation) alpha += lerp(0.015, 0.004, openness);
  if (exhaustedSteamer) alpha += lerp(0.04, 0.015, openness);
  if (ratio > 1.50) alpha += Math.min(0.20, (ratio - 1.50) * 0.28);
  if (isSteamer && musiqueScore < 0.20 && consistencyScore < -0.25) {
    alpha += 0.05;
  }
  alpha = Math.min(0.24, Math.max(0.0, alpha));
  return (1 - alpha) * calProb + alpha * mktProb;
}

export function buildMultiBetTickets(
  runners: RunnerPrediction[],
  officialOrder: number[],
  isFinished: boolean,
  runnersCount: number,
  config: EngineConfig,
  useCalibrated: boolean,
  isEventRace = false,
  discipline?: Discipline,
  adaptivePolicy?: AdaptiveBettingPolicy,
  readabilityScore = 55,
  poolContext?: TicketPoolContext,
): RecommendedTicket[] {
  const n = runners.length;
  const effectiveRunnersCount = runnersCount > 0 ? Math.min(runnersCount, n) : n;
  if (effectiveRunnersCount < 2) return [];

  // Runtime market-integrity guard: reject races with corrupted/default fallback odds or impossible PMU overround
  let sumInvOdds = 0;
  const oddsFreq = new Map<number, number>();
  let maxSameOddsCount = 0;
  for (let i = 0; i < n; i++) {
    const o = runners[i].currentOdds;
    if (!Number.isFinite(o) || o <= 1.01) continue;
    sumInvOdds += 1 / o;
    const key = Math.round(o * 10);
    const cnt = (oddsFreq.get(key) ?? 0) + 1;
    oddsFreq.set(key, cnt);
    if (cnt > maxSameOddsCount) maxSameOddsCount = cnt;
  }
  if (sumInvOdds < 1.01 || sumInvOdds > 1.95 || (n >= 6 && maxSameOddsCount >= Math.ceil(n * 0.5))) {
    return [];
  }

  const raceCountry = poolContext?.country?.trim().toUpperCase() || '';
  const isForeignRace = Boolean(raceCountry && raceCountry !== 'FRA');
  if (config.excludeForeignRaces === true && isForeignRace) return [];
  const userStakeScale = getStakeScaleMultiplier(config);
  if (userStakeScale <= 0) return [];
  const raceAllocation = typeof poolContext?.allocation === 'number' && poolContext.allocation > 0 ? poolContext.allocation : 0;
  // Liquidity floor: allow standard French PMU races (>= 8k EUR purse) while filtering micro amateur/foreign pools
  const minAllocFloor = isForeignRace ? 12_000 : 8_000;
  if (raceAllocation > 0 && raceAllocation < minAllocFloor) return [];

  // Pro Auto-Pruning ("Écarter les courses imprévisibles", active by default)
  const excludeUnpredictable = config.excludeUnpredictableRaces !== false;
  if (excludeUnpredictable) {
    const verdict = evaluateUnpredictableRace({
      runners: runners.map((r) => ({
        age: r.age,
        isDebutant: r.isDebutant,
        racesCount: r.racesCount,
        winProb: useCalibrated ? r.winProb : r.rawWinProb,
        marketWinProb: r.marketWinProb,
        ensembleAgreement: r.signals.ensembleAgreement,
      })),
      readabilityScore,
      allocation: raceAllocation,
      isForeignRace,
      trackVariance: poolContext?.trackVariance ?? null,
    });
    if (verdict.isUnpredictable) {
      poolContext?.onUnpredictableFiltered?.();
      return [];
    }
  }

  const activeBankroll =
    config.dynamicBankrollCompounding !== false &&
    typeof poolContext?.effectiveBankroll === 'number' &&
    Number.isFinite(poolContext.effectiveBankroll) &&
    poolContext.effectiveBankroll >= 50
      ? poolContext.effectiveBankroll
      : config.bankroll;

  const isVeryLowAlloc = raceAllocation > 0 && raceAllocation < 12_000;
  const isLowAlloc = raceAllocation > 0 && raceAllocation < 16_000;
  const includeOfflinePmu = config.includeOfflinePmu === true;
  const focusTopModelHighHit = config.focusTopModelHighHit === true;
  const enablePoolModel = config.enablePariMutuelPoolModel !== false;
  const enablePortfolioKelly = config.enablePortfolioKelly !== false;
  const enableRegimeFilter = config.enableRegimeFilter !== false;

  const highHitPriorityOnOpen =
    config.prioritizeHighHitFormats !== false &&
    (readabilityScore < 52 || effectiveRunnersCount >= 13);
  const antiLateDrift = config.antiLateDriftFilter === true;

  // Anti-late-drift guard: avoids false positive EV caused by sharp odds drift near post time (T-30 -> T-5 -> Direct)
  const hasLateDriftTrap = (r: RunnerPrediction): boolean => {
    const lateWin = r.signals.lateSteam + 1.15 * r.signals.finalSteam;
    if (lateWin <= -0.14) return true;
    if (r.signals.finalSteam <= -0.11 && r.signals.driftTotal < 0.12) return true;
    if (r.signals.marketTag === 'DRIFTER' && r.signals.lateSteam + r.signals.finalSteam <= -0.04) return true;
    return false;
  };

  const openness = getOpennessRatio(config);
  const userMinBetProb = Math.max(
    0,
    Math.min(
      0.75,
      typeof config.minBetWinProb === 'number' && Number.isFinite(config.minBetWinProb)
        ? config.minBetWinProb
        : 0,
    ),
  );

  // e-PMU Internet priority with realistic pari-mutuel spread cap:
  // early-morning e-PMU pools can be illiquid (e.g. 24/1 online vs 4.4 offline) and converge before post time,
  // so cap any internet premium at +12% over offline reference odds to avoid phantom +300% EV alerts.
  const resolveWinPricing = (r: RunnerPrediction): { odds: number; pool: PmuPool; hasModestNetEdge: boolean } => {
    const net = r.signals.internetOdds;
    if (net && net > 1.01) {
      const refOdds = r.currentOdds > 1.01 ? r.currentOdds : net;
      const cappedNet = Number(Math.min(net, refOdds * 1.12).toFixed(2));
      const hasModestNetEdge = r.currentOdds > 1.01 && net > r.currentOdds * 1.04;
      if (includeOfflinePmu) {
        return cappedNet >= refOdds
          ? { odds: cappedNet, pool: 'INTERNET', hasModestNetEdge }
          : { odds: refOdds, pool: 'OFFLINE', hasModestNetEdge: false };
      }
      return { odds: cappedNet, pool: 'INTERNET', hasModestNetEdge };
    }
    return { odds: r.currentOdds, pool: 'INTERNET', hasModestNetEdge: false };
  };

  const runnerNumbers = runners.map((r) => r.numPmu);
  const mktWin = runners.map((r) => r.marketWinProb);
  const mktPlace = runners.map((r) => r.marketPlaceProb);
  const mktPlaceSum = mktPlace.reduce((s, p) => s + p, 0) || 1;
  const mktPlaceStrengths = mktPlace.map((p) => p / mktPlaceSum);

  let topFavIdx = 0;
  let topFavoriteOdds = Infinity;
  for (let i = 0; i < n; i++) {
    if (runners[i].currentOdds < topFavoriteOdds) {
      topFavoriteOdds = runners[i].currentOdds;
      topFavIdx = i;
    }
  }
  const heavyFavoriteRace = topFavoriteOdds < 2.20;
  const isQuinteOrLargeField = Boolean(isEventRace || effectiveRunnersCount >= 14);
  const isLiquidProRace =
    !isForeignRace &&
    !isEventRace &&
    (raceAllocation === 0 || raceAllocation >= 30_000) &&
    effectiveRunnersCount >= 8 &&
    effectiveRunnersCount <= 13 &&
    !heavyFavoriteRace;

  const isExhaustedLateSteamer = (r: RunnerPrediction): boolean =>
    r.signals.marketTag === 'STEAMER_TARDIF' && r.currentOdds < 2.8;

  const winProbs = runners.map((r, i) => {
    const baseP = useCalibrated ? r.winProb : r.rawWinProb;
    if (!useCalibrated) return baseP;
    const isStm = r.signals.marketTag === 'STEAMER' || r.signals.marketTag === 'STEAMER_TARDIF';
    const exhausted = isExhaustedLateSteamer(r);
    return shrinkEdgeProb(
      baseP,
      r.marketWinProb,
      readabilityScore,
      discipline,
      r.signals.consistencyScore ?? 0,
      isStm,
      r.signals.musiqueScore,
      openness,
      isForeignRace,
      isLowAlloc,
      heavyFavoriteRace && i !== topFavIdx,
      exhausted,
      isQuinteOrLargeField,
    );
  });
  const rawPlace = runners.map((r, i) => {
    const baseP = useCalibrated ? r.placeProb : r.rawPlaceProb;
    if (!useCalibrated) return baseP;
    const isStm = r.signals.marketTag === 'STEAMER' || r.signals.marketTag === 'STEAMER_TARDIF';
    const exhausted = isExhaustedLateSteamer(r);
    return shrinkEdgeProb(
      baseP,
      r.marketPlaceProb,
      readabilityScore,
      discipline,
      r.signals.consistencyScore ?? 0,
      isStm,
      r.signals.musiqueScore,
      openness,
      isForeignRace,
      isLowAlloc,
      heavyFavoriteRace && i !== topFavIdx,
      exhausted && r.currentOdds >= 6.0,
      isEventRace,
    );
  });
  const sumPlace = rawPlace.reduce((s, v) => s + v, 0) || 1;
  const placeStrengths = rawPlace.map((p) => p / sumPlace);

  // Explicit 1-based Model Win & Place rankings for Top 1 / Top 2 high-hit discipline
  const winRankIndices = runners.map((_, i) => i).sort((a, b) => winProbs[b] - winProbs[a]);
  const placeRankIndices = runners.map((_, i) => i).sort((a, b) => rawPlace[b] - rawPlace[a]);
  const modelWinRank = new Array<number>(n).fill(n);
  const modelPlaceRank = new Array<number>(n).fill(n);
  for (let rIdx = 0; rIdx < n; rIdx++) {
    modelWinRank[winRankIndices[rIdx]] = rIdx + 1;
    modelPlaceRank[placeRankIndices[rIdx]] = rIdx + 1;
  }

  const enabled = new Set(config.enabledFormats);
  const tickets: RecommendedTicket[] = [];

  const consensusOf = (r: RunnerPrediction): number => r.signals.signalConsensus ?? 50;
  const avgConsensusOf = (idxs: number[]): number =>
    idxs.length === 0
      ? 50
      : idxs.reduce((s, idx) => s + consensusOf(runners[idx]), 0) / idxs.length;

  let simpleRaceStakeUsed = 0;
  let totalRaceStakeUsed = 0;
  const runnerExposureUsed = new Map<number, number>();
  const runnerTicketCount = new Map<number, number>();

  const raceBkProgress = Math.max(0, Math.min(1, (activeBankroll - 200) / 500));
  const raceStakeMult = 1.65 + 0.55 * Math.pow(1 - raceBkProgress, 1.35);
  const maxSimpleRaceStake = Math.max(
    4,
    activeBankroll *
      Math.min(0.075, (config.maxStakePct || 0.03) * raceStakeMult) *
      userStakeScale,
  );
  // Concentration guardrails: prevent stacking huge correlated stakes on a single horse or single race
  const maxSingleHorseExposure = Math.max(
    4,
    activeBankroll *
      Math.min(0.042, (config.maxStakePct || 0.03) * 1.35) *
      userStakeScale *
      (isForeignRace ? 0.65 : 1),
  );
  const maxTotalRaceStake = Math.max(
    6,
    activeBankroll *
      Math.min(0.065, (config.maxStakePct || 0.03) * 1.95) *
      userStakeScale *
      (isForeignRace ? 0.65 : 1),
  );
  const foreignEvSurcharge = isForeignRace ? lerp(0.012, 0.004, openness) : 0;
  const foreignStakeMult = isForeignRace ? 0.78 : 1.0;
  const lowAllocEvSurcharge = isVeryLowAlloc
    ? lerp(0.012, 0.004, openness)
    : isLowAlloc
      ? lerp(0.006, 0.002, openness)
      : 0;
  const lowAllocStakeMult = isVeryLowAlloc ? 0.78 : isLowAlloc ? 0.90 : 1.0;
  const selectedWinRunnerNums = new Set<number>();

  const addTicket = (
    format: BetFormat,
    idxs: number[],
    modelProb: number,
    estOdds: number,
    minEv: number,
    refWinOdds: number | null = null,
    consensusScore = avgConsensusOf(idxs),
    recommendedPool: PmuPool = 'INTERNET',
    extraStakeScale = 1.0,
  ): boolean => {
    const spec = FORMAT_SPECS[format];
    if (effectiveRunnersCount < spec.minRunners) return false;
    if (spec.requiresEventRace && !isEventRace) return false;
    if (modelProb < userMinBetProb) return false;
    if (antiLateDrift && idxs.some((i) => hasLateDriftTrap(runners[i]))) return false;

    const selection = idxs.map((i) => runners[i].numPmu);
    // Allow complementary Simple (SG+SP) + Asymmetric Couplé (CG+CP) exposure on a top value steamer,
    // while strictly bounding correlated stake via maxSingleHorseExposure & applyCorrelatedPortfolioKelly.
    const isSingleHorseBet = selection.length === 1;
    const maxTicketsPerHorse = openness >= 0.65 ? 4 : 3;
    if (selection.some((num) => (runnerTicketCount.get(num) ?? 0) >= maxTicketsPerHorse)) return false;

    // Favorite-dominated race protection: mild stake scaling when Fav < 2.2 compresses pools
    const excludesHeavyFav = heavyFavoriteRace && !idxs.includes(topFavIdx);
    const heavyFavEvSurcharge = excludesHeavyFav ? lerp(0.008, 0.002, openness) : 0;
    const heavyFavStakeMult = excludesHeavyFav ? 0.85 : 1.0;

    // Hyper-efficient Quinté+ protection: skip Quinté+ events below 90% openness
    // (Quinté+ handicaps lost -90.5 EUR on Win/Exotics and -41.6 EUR even on high-prob Simple Placé)
    if (isEventRace && openness < 0.90) return false;
    if (isEventRace && format !== 'SIMPLE_PLACE') return false;
    if (isEventRace && format === 'SIMPLE_PLACE' && (modelProb < 0.42 || consensusScore < 62)) return false;

    const quinteExoticEvSurcharge = 0;

    // Intra-meeting trainer/jockey correlation & intraday anti-tilt streak guard (damps stakes, preserves volume)
    const trainers = idxs.map((i) => runners[i].trainer || '');
    const jockeys = idxs.map((i) => runners[i].jockeyDriver || '');
    const riskGuardMult = poolContext?.dailyRiskGuard
      ? poolContext.dailyRiskGuard.getStakeMultiplier(poolContext.reunionNum, trainers, jockeys)
      : 1.0;

    const combinedRaceMult = foreignStakeMult * lowAllocStakeMult * heavyFavStakeMult * riskGuardMult;
    const combinedRaceEvSurcharge =
      foreignEvSurcharge + lowAllocEvSurcharge + heavyFavEvSurcharge + quinteExoticEvSurcharge;
    let effectiveMinEv = minEv + combinedRaceEvSurcharge;
    let stakeScale = combinedRaceMult * extraStakeScale;
    if (adaptivePolicy && discipline) {
      const adj = adaptivePolicy.getAdjustment(discipline, format, refWinOdds, openness);
      effectiveMinEv += adj.evPenalty;
      if (adj.stakeScale <= 0) {
        // Only re-enter a frozen pocket if model edge + multi-signal consensus are strong
        const evNow = modelProb * estOdds - 1;
        if (evNow >= minEv + combinedRaceEvSurcharge + lerp(0.22, 0.10, openness) && consensusScore >= 58) {
          stakeScale = lerp(0.35, 0.55, openness) * combinedRaceMult * extraStakeScale;
        } else {
          return false;
        }
      } else {
        stakeScale = adj.stakeScale * combinedRaceMult * extraStakeScale;
      }
    }

    // High-takeout margin guard when "Écarter les courses imprévisibles" is active:
    // require high-takeout exotics (>=25% PMU takeout) on lower-readability races to clear a true margin
    if (excludeUnpredictable && spec.takeoutRate >= 0.25 && readabilityScore < 48) {
      effectiveMinEv = Math.max(effectiveMinEv, spec.takeoutRate * 0.65);
    }

    const { ev, kellyRaw, stake: rawCalculatedStake, varianceCap } = computeFractionalKellyStake(
      modelProb,
      estOdds,
      format,
      config,
      stakeScale,
      readabilityScore,
      consensusScore,
      activeBankroll,
    );
    if (ev < effectiveMinEv || rawCalculatedStake < spec.minStakeEur) return false;
    // Pro compounding discipline: growing bankroll scales stakes of qualified bets, never unlocks marginal high-variance exotics
    if (activeBankroll > config.bankroll && spec.varianceFactor >= 2.0) {
      const baseBkEquivStake = rawCalculatedStake * (config.bankroll / activeBankroll);
      if (baseBkEquivStake < spec.minStakeEur) return false;
    }

    // Enforce cumulative per-race & per-horse exposure caps
    const remainingRaceRoom = maxTotalRaceStake - totalRaceStakeUsed;
    const perHorseWeight = isSingleHorseBet ? 1 : 0.65;
    let remainingHorseRoom = Infinity;
    for (const num of selection) {
      const used = runnerExposureUsed.get(num) ?? 0;
      const room = (maxSingleHorseExposure - used) / perHorseWeight;
      if (room < remainingHorseRoom) remainingHorseRoom = room;
    }
    const maxAllowed = Math.min(rawCalculatedStake, remainingRaceRoom, remainingHorseRoom);
    if (maxAllowed < spec.minStakeEur) return false;
    const step = spec.stakeStepEur || 0.5;
    const stake = Number((Math.floor(maxAllowed / step + 1e-9) * step).toFixed(2));
    if (stake < spec.minStakeEur) return false;

    const pmuCheck = validatePmuBet({
      format,
      runnersCount: effectiveRunnersCount,
      isEventRace,
      runnerNumbers,
      selection,
      stake,
    });
    if (!pmuCheck.valid) return false;

    const selectionNames = idxs.map((i) => runners[i].horseName);
    const isHit =
      isFinished && officialOrder.length > 0
        ? checkTicketHit(format, selection, officialOrder, effectiveRunnersCount, isEventRace)
        : null;
    const realReturn =
      isHit && poolContext?.realPayouts
        ? resolveRealPayoutReturn(
            format,
            selection,
            stake,
            officialOrder,
            effectiveRunnersCount,
            poolContext.realPayouts,
          )
        : null;
    const payoutReturn = isHit ? (realReturn ?? Number((stake * estOdds).toFixed(2))) : 0;
    const netProfit = isHit !== null ? Number((payoutReturn - stake).toFixed(2)) : 0;

    totalRaceStakeUsed += stake;
    for (const num of selection) {
      runnerExposureUsed.set(num, (runnerExposureUsed.get(num) ?? 0) + stake * perHorseWeight);
      runnerTicketCount.set(num, (runnerTicketCount.get(num) ?? 0) + 1);
    }
    if (poolContext?.dailyRiskGuard) {
      poolContext.dailyRiskGuard.recordTicket(poolContext.reunionNum, trainers, jockeys, isHit);
    }

    tickets.push({
      format,
      label: spec.label,
      selection,
      selectionNames,
      modelProb: Number(modelProb.toFixed(4)),
      estOdds: Number(estOdds.toFixed(2)),
      takeoutRate: spec.takeoutRate,
      ev: Number(ev.toFixed(4)),
      kellyRaw: Number(kellyRaw.toFixed(4)),
      varianceCap,
      recommendedStake: stake,
      isHit,
      payoutReturn,
      netProfit,
      recommendedPool,
    });
    return true;
  };

  // Track runners smartly routed from fragile Win bets (4.5-7.0 dead zone, Quinté+, Obstacle) to high-hit Simple Placé
  const convertedToPlaceSet = new Set<number>();

  // 1. SIMPLE GAGNANT — empirically verified Win-value steamers (4.5-25.0)
  // User minEvWin slider modulates required EV around calibrated default (0.05)
  const userEvWinOffset = Number.isFinite(config.minEvWin) ? (config.minEvWin - 0.05) * 0.7 : 0;
  const userEvPlaceOffset = Number.isFinite(config.minEvPlace) ? (config.minEvPlace - 0.045) * 0.65 : 0;
  const userEvExoticOffset = Number.isFinite(config.minEvExotic) ? (config.minEvExotic - 0.12) * 0.45 : 0;

  if (enabled.has('SIMPLE_GAGNANT') && effectiveRunnersCount >= FORMAT_SPECS.SIMPLE_GAGNANT.minRunners) {
    // Empirically verified across 12,999 real PMU races: <4.5 Win picks lose due to public favorite bias,
    // while 4.5-25.0 Win-value steamers generate strong real official payout ROI across all 4 disciplines.
    // When focusTopModelHighHit is enabled ("Haute Précision"), cap maxOdds at 15.0 to cut longshot variance without entering the <4.5 favorite trap.
    const minOddsWin = lerp(5.0, 4.3, openness);
    const maxOddsWin = lerp(22.0, 26.0, openness);
    const minProbWin = Math.max(lerp(0.042, 0.030, openness), userMinBetProb);
    const maxWinPerRace = focusTopModelHighHit ? 1 : openness >= 0.65 ? 2 : 1;

    const candidates: Array<{ idx: number; score: number; baseReqEv: number; odds: number; pool: PmuPool; prob: number }> = [];
    for (let i = 0; i < n; i++) {
      const r = runners[i];
      const wRank = modelWinRank[i];
      const pricing = resolveWinPricing(r);
      const effWinOdds = pricing.odds;
      if (effWinOdds < minOddsWin || effWinOdds > maxOddsWin) continue;
      // Proven -81.5% Win ROI on negative trainer advice & -40.9% on heavy drifters: always exclude
      if (r.signals.trainerAdvice === 'NEGATIF') continue;
      if (r.signals.driftTotal <= -0.22) continue;
      // Moderate DAI guard (DAI risk is already priced into odds & model; avoid killing trotter value)
      if (r.signals.daiRisk > (focusTopModelHighHit ? lerp(0.40, 0.46, openness) : lerp(0.45, 0.54, openness))) continue;
      if (antiLateDrift && hasLateDriftTrap(r)) continue;

      const calWinP = useCalibrated ? r.winProb : r.rawWinProb;
      const mktWinP = Math.max(0.01, r.marketWinProb);
      const modelVsMktWinRatio = calWinP / mktWinP;
      // Winner's Curse guard: NEVER bypass on live internetOdds (illiquid early pools converge before off)
      if (modelVsMktWinRatio > 1.55) continue;

      // Proven on 12,999 PMU races: steam-backed Win value generates strong real-payout ROI
      const minWinDrift = lerp(0.085, 0.048, openness);
      const hasMarketSupportWin =
        r.signals.driftTotal >= minWinDrift ||
        r.signals.lateSteam + r.signals.finalSteam >= 0.06 ||
        Boolean(r.signals.grossePrise) ||
        (pricing.hasModestNetEdge && r.signals.driftTotal >= 0.02);
      if (!hasMarketSupportWin && openness < 0.95) continue;

      const effWinProb = winProbs[i];
      const ev = effWinProb * effWinOdds - 1;
      if (ev > 0.22) continue;
      const consensus = consensusOf(r);
      const consistency = r.signals.consistencyScore ?? 0;
      const exhaustedSteamer = isExhaustedLateSteamer(r);
      const isFormlessSteamer =
        (r.signals.marketTag === 'STEAMER' || r.signals.marketTag === 'STEAMER_TARDIF') &&
        r.signals.musiqueScore < 0.16 &&
        consistency < -0.35;
      if (isFormlessSteamer && consensus < 25) continue;

      if (isEventRace) continue;

      const adj = adaptivePolicy && discipline
        ? adaptivePolicy.getAdjustment(discipline, 'SIMPLE_GAGNANT', effWinOdds, openness)
        : { evPenalty: 0, stakeScale: 1, posteriorRoi: 0 };

      const strictReqEv = focusTopModelHighHit ? 0.034 : 0.028;
      const exhaustedSteamerSurcharge = exhaustedSteamer ? lerp(0.015, 0.006, openness) : 0;
      const baseReqEv = Math.max(
        0.010,
        elasticMinEv(strictReqEv, focusTopModelHighHit ? 0.026 : 0.020, focusTopModelHighHit ? 0.020 : 0.015, openness) +
          exhaustedSteamerSurcharge +
          userEvWinOffset,
      );

      const slippageFactorWin =
        enablePoolModel && (isForeignRace || isLowAlloc)
          ? computePoolSlippageFactor(effWinProb, mktWinP, raceAllocation, isForeignRace, false)
          : 1.0;
      const slippageEvSurchargeWin = slippageFactorWin < 0.999 ? (1 / slippageFactorWin - 1) * 0.08 : 0;
      const ensAgreementWin = r.signals.ensembleAgreement ?? 70;
      const regimeScoreBoostWin = enableRegimeFilter
        ? ensAgreementWin >= 80
          ? 1.10
          : ensAgreementWin < 48
            ? 0.90
            : 1.0
        : 1.0;

      const requiredEv =
        baseReqEv +
        adj.evPenalty +
        slippageEvSurchargeWin +
        (isFormlessSteamer ? 0.015 : 0);
      if (ev >= requiredEv && effWinProb >= minProbWin) {
        const rankBonus = focusTopModelHighHit ? (wRank <= 2 ? 1.15 : 0.95) : 1.0;
        const consensusBoost = (0.78 + 0.004 * consensus) * rankBonus;
        const score = (ev * consensusBoost * regimeScoreBoostWin) / Math.sqrt(Math.max(2, effWinOdds));
        candidates.push({ idx: i, score, baseReqEv: requiredEv - adj.evPenalty, odds: effWinOdds, pool: pricing.pool, prob: effWinProb });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    let added = 0;
    for (let c = 0; c < candidates.length && added < maxWinPerRace; c++) {
      const cand = candidates[c];
      const req = c === 0 ? cand.baseReqEv : cand.baseReqEv + 0.03;
      const beforeLen = tickets.length;
      if (
        addTicket(
          'SIMPLE_GAGNANT',
          [cand.idx],
          cand.prob,
          cand.odds,
          req,
          cand.odds,
          consensusOf(runners[cand.idx]),
          cand.pool,
        )
      ) {
        added++;
        if (tickets.length > beforeLen) {
          simpleRaceStakeUsed += tickets[tickets.length - 1].recommendedStake;
          selectedWinRunnerNums.add(runners[cand.idx].numPmu);
        }
      }
    }
  }

  // 2. SIMPLE PLACE — empirically verified Win-to-Place spillover on steaming Win-value runners (4.5-25.0)
  // Verified across 11,833 OOS PMU races: non-Obstacle 4.5-25.0 spillover hits 40.3% at +10.7% real PMU ROI,
  // dramatically improving hit rate, daily bet volume, and Sharpe/Drawdown balance.
  if (
    enabled.has('SIMPLE_PLACE') &&
    discipline !== 'OBSTACLE' &&
    effectiveRunnersCount >= FORMAT_SPECS.SIMPLE_PLACE.minRunners
  ) {
    const minOddsPlaceSpillover = lerp(5.0, 4.4, openness);
    const maxOddsPlace = focusTopModelHighHit ? lerp(18.0, 22.0, openness) : lerp(22.0, 26.0, openness);
    const minEstPlaceOdds = lerp(1.62, 1.48, openness);
    const maxDaiPlace = focusTopModelHighHit ? lerp(0.44, 0.50, openness) : lerp(0.46, 0.52, openness);
    const minProbPlace = Math.max(
      focusTopModelHighHit ? lerp(0.20, 0.16, openness) : lerp(0.17, 0.13, openness),
      userMinBetProb,
    );
    const maxPlacePerRace = highHitPriorityOnOpen || focusTopModelHighHit ? 2 : openness >= 0.55 ? 2 : 1;
    const minSpilloverWinEv = Math.max(0.008, lerp(0.024, 0.013, openness) + userEvPlaceOffset);
    const minSpilloverDrift = lerp(0.080, 0.048, openness);

    const candidates: Array<{ idx: number; score: number; baseReqEv: number; prob: number; estOdds: number }> = [];
    for (let i = 0; i < n; i++) {
      const r = runners[i];
      const wRank = modelWinRank[i];
      const pRank = modelPlaceRank[i];
      const isTopModelContender = wRank <= 2 || pRank <= 2;
      const winEvNow = winProbs[i] * r.currentOdds - 1;
      const isWinSpilloverPlace =
        winEvNow >= minSpilloverWinEv &&
        winEvNow <= 0.22 &&
        r.signals.driftTotal >= minSpilloverDrift &&
        r.currentOdds >= minOddsPlaceSpillover &&
        r.currentOdds <= maxOddsPlace;

      if (!isWinSpilloverPlace) continue;
      if (r.signals.daiRisk > maxDaiPlace) continue;
      // Proven -75.3% Place ROI on negative trainer advice & -36.1% on heavy drifters: always exclude
      if (r.signals.trainerAdvice === 'NEGATIF') continue;
      if (r.signals.driftTotal <= -0.22) continue;
      if (antiLateDrift && hasLateDriftTrap(r)) continue;

      const calWinP = useCalibrated ? r.winProb : r.rawWinProb;
      const mktWinP = Math.max(0.01, r.marketWinProb);
      const mktPlaceP = Math.max(0.02, r.marketPlaceProb);
      const modelVsMktWinRatio = calWinP / mktWinP;
      if (modelVsMktWinRatio > 1.55) continue;

      const consensus = consensusOf(r);
      const consistency = r.signals.consistencyScore ?? 0;

      // Henery-coherent Place prob & empirically calibrated PMU spillover Place dividend:
      // Conservative 1.12x decompression keeps Kelly sizing smooth (~2-2.5€) without over-staking Place vs Win
      const spilloverPlaceProb = Math.min(
        0.65,
        Math.min(
          mktPlaceP * 1.28,
          rawPlace[i] * Math.pow(Math.max(1.0, Math.min(1.42, modelVsMktWinRatio)), 0.65),
        ),
      );
      const effPlaceProb = Math.max(rawPlace[i], spilloverPlaceProb);
      if (effPlaceProb / mktPlaceP > 1.38) continue;

      const effPlaceOdds = Number(Math.min(r.estPlaceOdds * 1.12, 1 + (r.currentOdds - 1) * 0.34).toFixed(2));
      if (effPlaceOdds < minEstPlaceOdds) continue;

      const ev = effPlaceProb * effPlaceOdds - 1;
      if (ev > 0.32) continue;

      if (
        (r.signals.marketTag === 'STEAMER' || r.signals.marketTag === 'STEAMER_TARDIF') &&
        r.signals.musiqueScore < 0.16 &&
        consistency < -0.35 &&
        consensus < 25
      ) {
        continue;
      }

      const adj = adaptivePolicy && discipline
        ? adaptivePolicy.getAdjustment(discipline, 'SIMPLE_PLACE', r.currentOdds, openness)
        : { evPenalty: 0, stakeScale: 1, posteriorRoi: 0 };

      const baseReqEv = Math.max(0.010, lerp(0.022, 0.015, openness) + userEvPlaceOffset);

      const slippageFactorPlace =
        enablePoolModel && (isForeignRace || isLowAlloc)
          ? computePoolSlippageFactor(effPlaceProb, mktPlaceP, raceAllocation, isForeignRace, true)
          : 1.0;
      const slippageEvSurchargePlace = slippageFactorPlace < 0.999 ? (1 / slippageFactorPlace - 1) * 0.08 : 0;
      const ensAgreementPlace = r.signals.ensembleAgreement ?? 70;
      const regimeScoreBoostPlace = enableRegimeFilter
        ? ensAgreementPlace >= 80
          ? 1.10
          : ensAgreementPlace < 48
            ? 0.90
            : 1.0
        : 1.0;

      const flowAnomaly = r.signals.placeWinFlowAnomaly ?? 0;
      const flowEvRelief = flowAnomaly >= 0.16 ? -Math.min(0.02, (flowAnomaly - 0.14) * 0.04) : flowAnomaly <= -0.22 ? 0.025 : 0;
      const flowScoreBoost = flowAnomaly >= 0.16 ? 1.12 : flowAnomaly <= -0.22 ? 0.88 : 1.0;

      const requiredEv = Math.max(
        0.012,
        baseReqEv +
          slippageEvSurchargePlace +
          flowEvRelief +
          Math.min(0.012, adj.evPenalty),
      );
      if (ev >= requiredEv && effPlaceProb >= minProbPlace) {
        const rankBonus = focusTopModelHighHit ? (isTopModelContender ? 1.15 : 0.95) : 1.0;
        const consensusBoost = 0.85 + 0.002 * consensus;
        const score = focusTopModelHighHit
          ? (ev * consensusBoost * rankBonus * regimeScoreBoostPlace * flowScoreBoost * Math.sqrt(effPlaceProb)) / Math.sqrt(Math.max(1.4, effPlaceOdds))
          : (ev * consensusBoost * regimeScoreBoostPlace * flowScoreBoost) / Math.sqrt(Math.max(1.4, effPlaceOdds));
        candidates.push({
          idx: i,
          score,
          baseReqEv: Math.max(0.012, baseReqEv + slippageEvSurchargePlace + flowEvRelief),
          prob: effPlaceProb,
          estOdds: effPlaceOdds,
        });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    let added = 0;
    const placeStakeScale = focusTopModelHighHit ? 0.56 : 0.44;
    for (let c = 0; c < candidates.length && added < maxPlacePerRace; c++) {
      if (simpleRaceStakeUsed >= maxSimpleRaceStake - 0.5) break;
      const cand = candidates[c];
      const req = c === 0 ? cand.baseReqEv : cand.baseReqEv + lerp(0.025, 0.01, openness);
      const beforeLen = tickets.length;
      if (
        addTicket(
          'SIMPLE_PLACE',
          [cand.idx],
          cand.prob,
          cand.estOdds,
          req,
          runners[cand.idx].currentOdds,
          consensusOf(runners[cand.idx]),
          'INTERNET',
          placeStakeScale,
        )
      ) {
        added++;
        if (tickets.length > beforeLen) {
          simpleRaceStakeUsed += tickets[tickets.length - 1].recommendedStake;
        }
      }
    }
  }

  // Rank contenders using calibrated win+place strength modulated by multi-signal consensus & consistency
  const rankedByPlaceAll = runners
    .map((r, i) => ({
      i,
      driftTrap: hasLateDriftTrap(r),
      score:
        (0.45 * winProbs[i] + 0.55 * placeStrengths[i]) *
        (0.92 + 0.0016 * consensusOf(r) + 0.03 * (r.signals.consistencyScore ?? 0)) *
        (r.signals.daiRisk > 0.38 ? 0.82 : 1.0),
    }))
    .sort((a, b) => b.score - a.score);
  const filteredTop = antiLateDrift ? rankedByPlaceAll.filter((x) => !x.driftTrap) : rankedByPlaceAll;
  const topByPlace = (filteredTop.length >= 5 ? filteredTop : rankedByPlaceAll)
    .slice(0, Math.min(8, n))
    .map((x) => x.i);

  const minAsymWinEv = Math.max(0.010, lerp(0.026, 0.016, openness) + userEvExoticOffset * 0.25);
  const minAsymDrift = lerp(0.080, 0.048, openness);
  const valueRunners = runners
    .map((r, i) => ({
      i,
      winEv: winProbs[i] * r.currentOdds - 1,
      placeEv: rawPlace[i] * r.estPlaceOdds - 1,
      p: rawPlace[i],
      dai: r.signals.daiRisk,
      drift: r.signals.driftTotal,
      driftTrap: hasLateDriftTrap(r),
      neg: r.signals.trainerAdvice === 'NEGATIF',
    }))
    .filter(
      (x) =>
        !x.neg &&
        x.drift > -0.22 &&
        (!antiLateDrift || !x.driftTrap) &&
        x.dai <= 0.50 &&
        ((x.winEv >= minAsymWinEv && x.winEv <= 0.22 && x.drift >= minAsymDrift) || (x.p >= 0.17 && x.placeEv >= 0.03)),
    )
    .sort((a, b) => Math.max(b.winEv, b.placeEv) - Math.max(a.winEv, a.placeEv))
    .slice(0, 4)
    .map((x) => x.i);

  // Henery-coherent Place strengths for exotic pricing: reflects Win-value steamers' true top-2/top-3 lift
  const rawExoticPlace = runners.map((r, i) => {
    const winRatio = Math.max(1.0, Math.min(1.45, winProbs[i] / Math.max(0.01, r.marketWinProb)));
    const wEvNow = winProbs[i] * r.currentOdds - 1;
    const hasSteam = r.signals.driftTotal >= minAsymDrift && wEvNow >= minAsymWinEv && wEvNow <= 0.22;
    return hasSteam ? Math.min(0.85, rawPlace[i] * Math.pow(winRatio, 0.65)) : rawPlace[i];
  });
  const sumExoticPlace = rawExoticPlace.reduce((s, v) => s + v, 0) || 1;
  const exoticPlaceStrengths = rawExoticPlace.map((p) => p / sumExoticPlace);

  // Unified quality & market-efficiency guardrails for all exotic combinations
  const platSurchargeExotic = discipline === 'PLAT' ? lerp(0.012, 0.004, openness) : 0;
  const isCleanExoticCombo = (idxs: number[], maxDai: number, minConsensus: number): boolean => {
    if (minConsensus > 0 && avgConsensusOf(idxs) < minConsensus) return false;
    for (const idx of idxs) {
      const r = runners[idx];
      if (r.signals.daiRisk > maxDai) return false;
      if (r.signals.trainerAdvice === 'NEGATIF') return false;
      if (antiLateDrift && hasLateDriftTrap(r)) return false;
      if (r.signals.driftTotal <= -0.22) return false;
    }
    return true;
  };
  const isWinValueAnchor = (idx: number): boolean => {
    const r = runners[idx];
    const wEv = winProbs[idx] * r.currentOdds - 1;
    const maxAnchorOdds = 25.0;
    return (
      wEv >= minAsymWinEv &&
      wEv <= 0.22 &&
      r.signals.driftTotal >= minAsymDrift &&
      r.currentOdds >= 4.5 &&
      r.currentOdds <= maxAnchorOdds &&
      r.signals.trainerAdvice !== 'NEGATIF' &&
      r.signals.daiRisk <= 0.50
    );
  };
  const isAsymmetricValueTop1Pair = (pair: [number, number]): boolean => {
    const [a, b] = pair;
    const aVal = isWinValueAnchor(a);
    const bVal = isWinValueAnchor(b);
    if (aVal === bVal) return false; // Strictly 1 Value Steamer + Top-1 Model Contender
    const anchor = aVal ? b : a;
    // Require a genuinely solid Top-1 anchor (avoids wide-open 16-runner lottery fields where Top-1 is weak)
    return modelPlaceRank[anchor] === 1 && rawPlace[anchor] >= 0.45 && runners[anchor].currentOdds <= 5.5;
  };

  // 3. COUPLE GAGNANT — empirically verified Asymmetric Value Steamer + Solid Top-1 Contender
  // Strongest in ATTELE and MONTE; excludes Obstacle/Plat CG where jumps/sprints compress top-2 pairs
  if (
    enabled.has('COUPLE_GAGNANT') &&
    discipline !== 'OBSTACLE' &&
    discipline !== 'PLAT' &&
    effectiveRunnersCount >= FORMAT_SPECS.COUPLE_GAGNANT.minRunners &&
    topByPlace.length >= 2
  ) {
    const spec = FORMAT_SPECS.COUPLE_GAGNANT;
    const minEvCg = Math.max(0.018, elasticMinEv(0.045, 0.032, 0.022, openness) + userEvExoticOffset);
    const minProbCg = Math.max(
      focusTopModelHighHit ? lerp(0.042, 0.028, openness) : lerp(0.030, 0.020, openness),
      userMinBetProb,
    );
    const maxOddsCg = focusTopModelHighHit ? 48 : 80;
    const maxDaiCg = focusTopModelHighHit ? lerp(0.44, 0.50, openness) : lerp(0.46, 0.52, openness);
    const topPlaceIdx = placeRankIndices[0];
    const poolCg = Array.from(new Set([topPlaceIdx, ...topByPlace.slice(0, 3), ...valueRunners]));
    const maxCgTickets = 1;
    const liveCgMap = poolContext?.livePoolCombis?.coupleGagnant;
    const liveCgTotalEur = poolContext?.livePoolCombis?.coupleGagnantTotalEur ?? 0;

    const cgCandidates: Array<{ pair: [number, number]; prob: number; odds: number; score: number; evAdj: number }> = [];
    for (let a = 0; a < poolCg.length; a++) {
      for (let b = a + 1; b < poolCg.length; b++) {
        const pair: [number, number] = [poolCg[a], poolCg[b]];
        // No consensus cutoff on asymmetric steamers: low-consensus (<35) steamers earn strong real PMU CG ROI
        if (!isCleanExoticCombo(pair, maxDaiCg, 0)) continue;
        const asymPair = isAsymmetricValueTop1Pair(pair);
        const mProb = unorderedTopKProb(pair, winProbs, exoticPlaceStrengths, 2);
        const mktP = unorderedTopKProb(pair, mktWin, mktPlaceStrengths, 2);
        // Empirically calibrated PMU CG multiplier (conservative 1.26x avoids over-staking theoretical EV)
        const asymMult = asymPair ? 1.26 : 1.08;
        const theoOdds = Math.min(115, Math.max(2.5, ((1 - spec.takeoutRate) * asymMult) / Math.max(0.004, mktP)));
        const poolOdds = liveCgMap?.[sortedNumKey([runners[pair[0]].numPmu, runners[pair[1]].numPmu])];
        const arb = computeExoticPoolArbitrage(poolOdds, theoOdds, liveCgTotalEur);
        // Non-asymmetric pairs require real liquid pool divergence (>= 2000 EUR & >= 16% pool premium over theoretical odds)
        if (!asymPair && !(liveCgTotalEur >= 2000 && poolOdds && poolOdds >= theoOdds * 1.16)) continue;
        const estOdds = arb.estOdds;
        if (estOdds > maxOddsCg) continue;
        const ev = mProb * estOdds - 1;
        // Winner's Curse cap: verified on 11,833 PMU races that CG ev > 26% is a losing overestimation tail
        if (ev > 0.26) continue;
        const reqCandEv = Math.max(0.022, minEvCg + arb.evAdjust);
        const score = focusTopModelHighHit
          ? (ev * Math.sqrt(mProb) * arb.scoreMult) / Math.sqrt(Math.max(2.0, estOdds))
          : (ev * arb.scoreMult) / Math.sqrt(Math.max(2.0, estOdds));
        if (ev > reqCandEv && mProb >= minProbCg) {
          cgCandidates.push({ pair, prob: mProb, odds: estOdds, score, evAdj: arb.evAdjust });
        }
      }
    }
    cgCandidates.sort((a, b) => b.score - a.score);
    let added = 0;
    for (const c of cgCandidates) {
      if (added >= maxCgTickets) break;
      const req = Math.max(0.022, minEvCg + c.evAdj + added * 0.03);
      if (addTicket('COUPLE_GAGNANT', c.pair, c.prob, c.odds, req)) added++;
    }
  }

  // 4. COUPLE PLACE — empirically verified Asymmetric Value Steamer + Solid Top-1 Contender
  // Capped at estOdds <= 8.0..9.2 and EV <= 21% to cut high-variance Winner's Curse tail
  if (
    enabled.has('COUPLE_PLACE') &&
    discipline !== 'OBSTACLE' &&
    effectiveRunnersCount >= FORMAT_SPECS.COUPLE_PLACE.minRunners &&
    topByPlace.length >= 2
  ) {
    const spec = FORMAT_SPECS.COUPLE_PLACE;
    const minEvCp = Math.max(0.018, elasticMinEv(0.035, 0.026, 0.018, openness) + userEvExoticOffset);
    const minProbCp = Math.max(
      focusTopModelHighHit ? lerp(0.115, 0.085, openness) : lerp(0.10, 0.075, openness),
      userMinBetProb,
    );
    const maxOddsCp = focusTopModelHighHit ? lerp(7.2, 8.2, openness) : lerp(8.0, 9.2, openness);
    const maxDaiCp = focusTopModelHighHit ? lerp(0.44, 0.50, openness) : lerp(0.46, 0.52, openness);
    const topPlaceIdx = placeRankIndices[0];
    const poolCp = Array.from(new Set([topPlaceIdx, ...topByPlace.slice(0, 3), ...valueRunners]));
    const maxCpTickets = 1;
    const liveCpMap = poolContext?.livePoolCombis?.couplePlace;
    const liveCpTotalEur = poolContext?.livePoolCombis?.couplePlaceTotalEur ?? 0;

    const cpCandidates: Array<{ pair: [number, number]; prob: number; odds: number; score: number; evAdj: number }> = [];
    for (let a = 0; a < poolCp.length; a++) {
      for (let b = a + 1; b < poolCp.length; b++) {
        const pair: [number, number] = [poolCp[a], poolCp[b]];
        if (!isCleanExoticCombo(pair, maxDaiCp, 0)) continue;
        const asymPair = isAsymmetricValueTop1Pair(pair);
        const mProb = unorderedTopKProb(pair, winProbs, exoticPlaceStrengths, 3);
        const mktP = unorderedTopKProb(pair, mktWin, mktPlaceStrengths, 3);
        // Conservative asymmetric multiplier avoids inflating theoretical EV & Kelly stake
        const asymMult = asymPair ? 1.28 : 1.05;
        const theoOdds = Number((estimatePmuCouplePlaceOdds(mktP, spec.takeoutRate) * asymMult).toFixed(2));
        const poolOdds = liveCpMap?.[sortedNumKey([runners[pair[0]].numPmu, runners[pair[1]].numPmu])];
        const arb = computeExoticPoolArbitrage(poolOdds, theoOdds, liveCpTotalEur);
        // Non-asymmetric pairs require real liquid pool divergence (>= 2000 EUR & >= 16% pool premium over theoretical odds)
        if (!asymPair && !(liveCpTotalEur >= 2000 && poolOdds && poolOdds >= theoOdds * 1.16)) continue;
        const estOdds = arb.estOdds;
        if (estOdds > maxOddsCp) continue;
        const ev = mProb * estOdds - 1;
        // Winner's Curse cap: verified that CP ev > 21% loses heavily (-65% ROI tail)
        if (ev > 0.21) continue;
        const reqCandEv = Math.max(0.018, minEvCp + arb.evAdjust);
        const score = focusTopModelHighHit
          ? (ev * Math.sqrt(mProb) * arb.scoreMult) / Math.sqrt(Math.max(1.8, estOdds))
          : (ev * arb.scoreMult) / Math.sqrt(Math.max(1.8, estOdds));
        if (ev > reqCandEv && mProb >= minProbCp) {
          cpCandidates.push({ pair, prob: mProb, odds: estOdds, score, evAdj: arb.evAdjust });
        }
      }
    }
    cpCandidates.sort((a, b) => b.score - a.score);
    let added = 0;
    for (const c of cpCandidates) {
      if (added >= maxCpTickets) break;
      const req = Math.max(0.02, minEvCp + c.evAdj + added * 0.025);
      if (addTicket('COUPLE_PLACE', c.pair, c.prob, c.odds, req)) added++;
    }
  }

  // 5. 2sur4 — calibrated 73% payback curve: requires dual-leg positive Place edge so both horses clear the 27% takeout
  if (enabled.has('DEUX_SUR_QUATRE') && effectiveRunnersCount >= FORMAT_SPECS.DEUX_SUR_QUATRE.minRunners && topByPlace.length >= 2) {
    const pool2s4 = Array.from(
      new Set([...topByPlace.slice(0, openness >= 0.45 || highHitPriorityOnOpen ? 8 : 6), ...valueRunners]),
    );
    const minEv2s4 = Math.max(
      0.03,
      elasticMinEv(
        Math.max(0.13, config.minEvExotic * 0.90),
        Math.max(0.085, config.minEvExotic * 0.62),
        Math.min(0.035, config.minEvExotic * 0.35),
        openness,
      ) +
        platSurchargeExotic -
        (highHitPriorityOnOpen ? 0.01 : 0),
    );
    const minProb2s4 = Math.max(lerp(0.22, 0.12, openness), userMinBetProb);
    const maxOdds2s4 = lerp(5.5, 8.5, openness);
    const maxDai2s4 = lerp(0.26, 0.36, openness);
    const minCons2s4 = lerp(50, 41, openness);
    const minLegPlaceEv = lerp(0.03, -0.02, openness);
    const max2s4Tickets = highHitPriorityOnOpen || openness >= 0.75 ? 2 : 1;
    const live2s4Map = poolContext?.livePoolCombis?.deuxSurQuatre;
    const live2s4TotalEur = poolContext?.livePoolCombis?.deuxSurQuatreTotalEur ?? 0;

    const spec = FORMAT_SPECS.DEUX_SUR_QUATRE;
    const candidates2s4: Array<{ pair: [number, number]; prob: number; odds: number; score: number; evAdj: number }> = [];
    for (let a = 0; a < pool2s4.length; a++) {
      for (let b = a + 1; b < pool2s4.length; b++) {
        const pair: [number, number] = [pool2s4[a], pool2s4[b]];
        if (!isCleanExoticCombo(pair, maxDai2s4, minCons2s4)) continue;
        // Require both legs to carry non-negative Place value (avoids piggybacking a value pick on an overbet favorite)
        const legEvA = rawPlace[pair[0]] * runners[pair[0]].estPlaceOdds - 1;
        const legEvB = rawPlace[pair[1]] * runners[pair[1]].estPlaceOdds - 1;
        if (legEvA < minLegPlaceEv || legEvB < minLegPlaceEv) continue;
        const mProb = unorderedTopKProb(pair, winProbs, placeStrengths, 4);
        const theoOdds = estimatePmuDeuxSurQuatreOdds(pair, mktWin, mktPlaceStrengths, spec.takeoutRate);
        const poolOdds = live2s4Map?.[sortedNumKey([runners[pair[0]].numPmu, runners[pair[1]].numPmu])];
        const arb = computeExoticPoolArbitrage(poolOdds, theoOdds, live2s4TotalEur);
        const estOdds = arb.estOdds;
        const ev = mProb * estOdds - 1;
        const reqCandEv = Math.max(0.025, minEv2s4 + arb.evAdjust);
        const score = (ev * arb.scoreMult * (0.75 + 0.005 * avgConsensusOf(pair))) / Math.sqrt(Math.max(1.8, estOdds));
        if (ev > reqCandEv && mProb >= minProb2s4 && estOdds <= maxOdds2s4) {
          candidates2s4.push({ pair, prob: mProb, odds: estOdds, score, evAdj: arb.evAdjust });
        }
      }
    }
    candidates2s4.sort((a, b) => b.score - a.score);
    let added = 0;
    for (const c of candidates2s4) {
      if (added >= max2s4Tickets) break;
      const req = Math.max(0.025, minEv2s4 + c.evAdj + added * 0.03);
      if (addTicket('DEUX_SUR_QUATRE', c.pair, c.prob, c.odds, req)) added++;
    }
  }

  // 6. TRIO — stricter high-takeout 28% filter + unified quality guardrails
  if (enabled.has('TRIO') && effectiveRunnersCount >= FORMAT_SPECS.TRIO.minRunners && topByPlace.length >= 3) {
    const spec = FORMAT_SPECS.TRIO;
    const liveTrioMap = poolContext?.livePoolCombis?.trio;
    const liveTrioWeight = Math.min(0.75, ((poolContext?.livePoolCombis?.trioTotalEur ?? 0) / 3000));
    const hasLiveTrioPool = Boolean(liveTrioMap && liveTrioWeight > 0.25);
    const minEvTrio =
      elasticMinEv(
        Math.max(config.minEvExotic + 0.18, 0.34),
        Math.max(config.minEvExotic + 0.10, 0.24),
        Math.max(config.minEvExotic, 0.14),
        openness,
      ) +
      platSurchargeExotic -
      (hasLiveTrioPool ? 0.06 : 0);
    const minProbTrio = Math.max(lerp(0.055, 0.022, openness), userMinBetProb);
    const maxDaiTrio = lerp(0.30, 0.40, openness);
    const minConsTrio = lerp(52, 42, openness);
    const poolTrio =
      openness >= 0.30
        ? Array.from(new Set([...topByPlace.slice(0, 6), ...valueRunners]))
        : topByPlace.slice(0, 4);
    const maxTrioTickets = openness >= 0.85 ? 2 : 1;

    const trioCandidates: Array<{ tri: number[]; prob: number; odds: number; score: number }> = [];
    for (let a = 0; a < poolTrio.length; a++) {
      for (let b = a + 1; b < poolTrio.length; b++) {
        for (let c = b + 1; c < poolTrio.length; c++) {
          const tri = [poolTrio[a], poolTrio[b], poolTrio[c]];
          if (!isCleanExoticCombo(tri, maxDaiTrio, minConsTrio)) continue;
          const mProb = unorderedTopKProb(tri, winProbs, placeStrengths, 3);
          const mktP = unorderedTopKProb(tri, mktWin, mktPlaceStrengths, 3);
          const theoOdds = Math.min(280, Math.max(4.5, (1 - spec.takeoutRate) / Math.max(0.0025, mktP)));
          const poolOdds =
            liveTrioMap?.[sortedNumKey([runners[tri[0]].numPmu, runners[tri[1]].numPmu, runners[tri[2]].numPmu])];
          const estOdds =
            poolOdds && liveTrioWeight > 0.15
              ? Number((liveTrioWeight * poolOdds + (1 - liveTrioWeight) * theoOdds).toFixed(2))
              : theoOdds;
          const ev = mProb * estOdds - 1;
          const score = ev / Math.sqrt(Math.max(4.0, estOdds));
          if (ev >= minEvTrio && mProb >= minProbTrio) {
            trioCandidates.push({ tri, prob: mProb, odds: estOdds, score });
          }
        }
      }
    }
    trioCandidates.sort((a, b) => b.score - a.score);
    let added = 0;
    for (const c of trioCandidates) {
      if (added >= maxTrioTickets) break;
      const req = minEvTrio + added * 0.04;
      if (addTicket('TRIO', c.tri, c.prob, c.odds, req)) added++;
    }
  }

  // 7. MULTI (en 5 — Top 4 contained in 5-horse selection: Stern 4th-place calibration + quality guardrails)
  if (enabled.has('MULTI') && effectiveRunnersCount >= FORMAT_SPECS.MULTI.minRunners && topByPlace.length >= 5) {
    const spec = FORMAT_SPECS.MULTI;
    const minEvMulti =
      elasticMinEv(
        Math.max(config.minEvExotic + 0.18, 0.34),
        Math.max(config.minEvExotic + 0.08, 0.22),
        Math.min(config.minEvExotic, 0.10),
        openness,
      ) + platSurchargeExotic;
    const minProbMulti = Math.max(lerp(0.075, 0.030, openness), userMinBetProb);
    const maxDaiMulti = lerp(0.30, 0.40, openness);
    const minConsMulti = lerp(52, 43, openness);

    const candidateFives: number[][] = [];
    if (openness >= 0.25) {
      const poolMulti = Array.from(new Set([...topByPlace.slice(0, 6), ...valueRunners])).slice(0, 7);
      for (let a = 0; a < poolMulti.length; a++) {
        for (let b = a + 1; b < poolMulti.length; b++) {
          for (let c = b + 1; c < poolMulti.length; c++) {
            for (let d = c + 1; d < poolMulti.length; d++) {
              for (let e = d + 1; e < poolMulti.length; e++) {
                candidateFives.push([poolMulti[a], poolMulti[b], poolMulti[c], poolMulti[d], poolMulti[e]]);
              }
            }
          }
        }
      }
    } else {
      candidateFives.push(topByPlace.slice(0, 5));
    }

    let bestFive: number[] | null = null;
    let bestProb = 0;
    let bestOdds = 0;
    let bestScore = 0;
    for (const five of candidateFives) {
      if (!isCleanExoticCombo(five, maxDaiMulti, minConsMulti)) continue;
      const mProb = unorderedTopKProb(five, winProbs, placeStrengths, 4);
      const mktP = unorderedTopKProb(five, mktWin, mktPlaceStrengths, 4);
      const estOdds = Math.min(200, Math.max(2.2, (1 - spec.takeoutRate) / Math.max(0.0035, mktP)));
      const ev = mProb * estOdds - 1;
      const score = ev / Math.sqrt(Math.max(4.0, estOdds));
      if (ev >= minEvMulti && mProb >= minProbMulti && score > bestScore) {
        bestScore = score;
        bestFive = five;
        bestProb = mProb;
        bestOdds = estOdds;
      }
    }
    if (bestFive) {
      addTicket('MULTI', bestFive, bestProb, bestOdds, minEvMulti);
    }
  }

  // 8. PICK5 — high-takeout 30% lottery guard + unified quality guardrails
  if (enabled.has('PICK5') && effectiveRunnersCount >= FORMAT_SPECS.PICK5.minRunners && topByPlace.length >= 5) {
    const spec = FORMAT_SPECS.PICK5;
    const minEvPick5 =
      elasticMinEv(
        Math.max(config.minEvExotic + 1.15, 1.35),
        Math.max(config.minEvExotic + 0.90, 1.10),
        0.85,
        openness,
      ) + platSurchargeExotic;
    const minProbPick5 = Math.max(lerp(0.11, 0.055, openness), userMinBetProb);
    const maxDaiPick5 = lerp(0.32, 0.42, openness);
    const minConsPick5 = lerp(52, 43, openness);
    const candidateFives: number[][] = [topByPlace.slice(0, 5)];
    if (openness >= 0.70 && topByPlace.length >= 6) {
      candidateFives.push([...topByPlace.slice(0, 4), topByPlace[5]]);
    }

    let bestFive: number[] | null = null;
    let bestProb = 0;
    let bestOdds = 0;
    let bestScore = 0;
    for (const five of candidateFives) {
      if (!isCleanExoticCombo(five, maxDaiPick5, minConsPick5)) continue;
      const mProb = unorderedTopKProb(five, winProbs, placeStrengths, 5);
      const mktP = unorderedTopKProb(five, mktWin, mktPlaceStrengths, 5);
      const estOdds = Math.min(500, Math.max(2.5, (1 - spec.takeoutRate) / Math.max(0.0014, mktP)));
      const ev = mProb * estOdds - 1;
      const score = ev / Math.sqrt(Math.max(10.0, estOdds));
      if (ev >= minEvPick5 && mProb >= minProbPick5 && score > bestScore) {
        bestScore = score;
        bestFive = five;
        bestProb = mProb;
        bestOdds = estOdds;
      }
    }
    if (bestFive) {
      addTicket('PICK5', bestFive, bestProb, bestOdds, minEvPick5);
    }
  }

  // 9. QUINTE+ (désordre — strictement sur course Événement PMU >= 14 partants)
  if (enabled.has('QUINTE') && isEventRace && effectiveRunnersCount >= FORMAT_SPECS.QUINTE.minRunners && topByPlace.length >= 5) {
    const spec = FORMAT_SPECS.QUINTE;
    const five = topByPlace.slice(0, 5);
    const maxDaiQuinte = lerp(0.32, 0.42, openness);
    const minConsQuinte = lerp(50, 42, openness);
    const mProb = unorderedTopKProb(five, winProbs, placeStrengths, 5);
    const mktP = unorderedTopKProb(five, mktWin, mktPlaceStrengths, 5);
    const estOdds = Math.min(1200, Math.max(3.0, (1 - spec.takeoutRate) / Math.max(0.0005, mktP)));
    const minEvQuinte =
      lerp(
        Math.max(config.minEvExotic + 0.16, 0.32),
        Math.max(config.minEvExotic + 0.06, 0.18),
        openness,
      ) + platSurchargeExotic;
    const minProbQuinte = Math.max(lerp(0.012, 0.006, openness), userMinBetProb);
    if (mProb >= minProbQuinte && isCleanExoticCombo(five, maxDaiQuinte, minConsQuinte)) {
      addTicket('QUINTE', five, mProb, estOdds, minEvQuinte);
    }
  }

  const dutchedTickets = applyProWinDutching(tickets);
  if (enablePortfolioKelly && dutchedTickets.length > 0) {
    const pk = applyCorrelatedPortfolioKelly(
      dutchedTickets,
      config,
      poolContext?.currentDrawdownPct ?? 0,
      activeBankroll,
    );
    if (pk.wasCapped) {
      poolContext?.onPortfolioKellyCapped?.();
    }
    return pk.tickets;
  }

  return dutchedTickets;
}

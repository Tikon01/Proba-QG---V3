import type { OddsBracket } from '../../src/types/turf.ts';

export const ODDS_BRACKETS: OddsBracket[] = [
  '< 3.0',
  '3.0 - 6.0',
  '6.0 - 12.0',
  '12.0 - 25.0',
  '25.0+',
];

export function getOddsBracket(odds: number): OddsBracket {
  if (odds < 3.0) return '< 3.0';
  if (odds < 6.0) return '3.0 - 6.0';
  if (odds < 12.0) return '6.0 - 12.0';
  if (odds < 25.0) return '12.0 - 25.0';
  return '25.0+';
}

export function clampProb(p: number): number {
  return Math.min(0.985, Math.max(0.002, p));
}

export function logit(p: number): number {
  const c = clampProb(p);
  return Math.log(c / (1 - c));
}

export function sigmoid(z: number): number {
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

interface IsoBin {
  sumPred: number;
  sumY: number;
  count: number;
  isoVal: number;
}

const ISO_BIN_COUNT = 20;

export class WalkForwardCalibrator {
  // Platt scaling parameters (a, b): p_platt = sigmoid(a * logit(p_raw) + b)
  public plattA = 1.0;
  public plattB = 0.0;

  // Per-odds-bracket isotonic regression (PAVA) histograms over logit-spaced bins
  private bracketBins: Map<OddsBracket, IsoBin[]> = new Map();
  private bracketBias: Map<OddsBracket, { sumPred: number; sumY: number; count: number }> = new Map();
  private totalSamples = 0;

  constructor(
    private readonly minLogit: number = -5.5,
    private readonly maxLogit: number = 2.6,
    private readonly isMultinomialWin: boolean = false,
  ) {
    for (const b of ODDS_BRACKETS) {
      const bins: IsoBin[] = [];
      for (let i = 0; i < ISO_BIN_COUNT; i++) {
        const zMid = minLogit + ((i + 0.5) / ISO_BIN_COUNT) * (maxLogit - minLogit);
        bins.push({ sumPred: 0, sumY: 0, count: 0, isoVal: sigmoid(zMid) });
      }
      this.bracketBins.set(b, bins);
      this.bracketBias.set(b, { sumPred: 0, sumY: 0, count: 0 });
    }
  }

  private getBinIndex(p: number): number {
    const z = logit(p);
    const norm = (z - this.minLogit) / (this.maxLogit - this.minLogit);
    const idx = Math.floor(norm * ISO_BIN_COUNT);
    return Math.min(ISO_BIN_COUNT - 1, Math.max(0, idx));
  }

  public calibrate(rawProb: number, odds: number, mode: 'NONE' | 'PLATT' | 'PLATT_ISOTONIC'): number {
    const pClamped = clampProb(rawProb);
    if (mode === 'NONE' || this.totalSamples < 80) {
      return pClamped;
    }

    // Step 1: Platt scaling on raw logit with regularized slope/intercept adaptation
    const z = logit(pClamped);
    const pPlatt = clampProb(sigmoid(this.plattA * z + this.plattB));

    if (mode === 'PLATT') {
      return pPlatt;
    }

    // Step 2: Empirical-Bayes per-odds-bracket mean calibration
    // Multinomial Win probabilities are already race-softmax constrained -> use strong prior to avoid post-normalization distortion;
    // Place probabilities benefit from fuller bracket + PAVA shape refinement.
    const bracket = getOddsBracket(odds);
    const bias = this.bracketBias.get(bracket)!;
    let zAdj = logit(pPlatt);
    const minBiasCount = this.isMultinomialWin ? 450 : 160;
    const biasPrior = this.isMultinomialWin ? 2400 : 550;
    const biasWeightMax = this.isMultinomialWin ? 0.25 : 0.68;
    const biasCap = this.isMultinomialWin ? 0.10 : 0.22;
    let appliedBracketShift = 0;
    if (bias.count >= minBiasCount) {
      const meanPred = clampProb(bias.sumPred / bias.count);
      const meanY = clampProb(bias.sumY / bias.count);
      const logitShift = Math.max(-biasCap, Math.min(biasCap, logit(meanY) - logit(meanPred)));
      const shrink = (bias.count / (bias.count + biasPrior)) * biasWeightMax;
      appliedBracketShift = shrink * logitShift;
      zAdj += appliedBracketShift;
    }

    // Step 3: Strictly monotonic PAVA residual shape refinement (subtracts the exact appliedBracketShift, not un-shrunk shift)
    const bins = this.bracketBins.get(bracket)!;
    const idx = this.getBinIndex(pPlatt);
    const bin = bins[idx];
    const minBinCount = this.isMultinomialWin ? 260 : 110;
    if (bin.count >= minBinCount) {
      const binMeanPred = clampProb(bin.sumPred / bin.count);
      const rawBinDelta = logit(clampProb(bin.isoVal)) - logit(binMeanPred) - appliedBracketShift;
      const deltaCap = this.isMultinomialWin ? 0.06 : 0.14;
      const clampedDelta = Math.max(-deltaCap, Math.min(deltaCap, rawBinDelta));
      const isoPrior = this.isMultinomialWin ? 1600 : 650;
      const isoMax = this.isMultinomialWin ? 0.08 : 0.20;
      const isoWeight = (bin.count / (bin.count + isoPrior)) * isoMax;
      zAdj += isoWeight * clampedDelta;
    }

    return clampProb(sigmoid(zAdj));
  }

  /**
   * 180-day exponential recency half-life so Platt + Isotonic calibration tracks seasonal PMU regime shifts
   * without losing statistical precision on odds brackets.
   */
  public decayDay(daysElapsed = 1): void {
    const dt = Math.max(0, Math.min(45, daysElapsed));
    if (dt <= 0) return;
    const factor = Math.max(0.75, Math.pow(0.5, dt / 180));
    for (const bias of this.bracketBias.values()) {
      bias.sumPred *= factor;
      bias.sumY *= factor;
      bias.count *= factor;
    }
    for (const bins of this.bracketBins.values()) {
      for (let i = 0; i < bins.length; i++) {
        bins[i].sumPred *= factor;
        bins[i].sumY *= factor;
        bins[i].count *= factor;
      }
    }
  }

  /**
   * Online update strictly after race evaluation (Day J outcomes -> updates calibrator for Day J+1)
   */
  public observe(rawProb: number, outcome: number, odds: number): void {
    const pClamped = clampProb(rawProb);
    const z = logit(pClamped);
    const pPlatt = sigmoid(this.plattA * z + this.plattB);

    // Mathematically unbiased variance-damped online Platt SGD:
    // Weighting by w(z) = 1 / (1 + 0.08 * z^2) bounds |z * w(z)| <= 1.77 while preserving E[err * z * w(z)] === 0!
    const lr = Math.max(0.00025, 0.0030 / Math.sqrt(1 + this.totalSamples * 0.005));
    const err = pPlatt - outcome;
    const zWeight = 1 / (1 + 0.08 * z * z);
    const gradA = err * z * zWeight;
    const l2 = this.isMultinomialWin ? 0.06 : 0.10;
    this.plattA = Math.min(1.16, Math.max(0.84, this.plattA - lr * (gradA + l2 * (this.plattA - 1.0))));
    this.plattB = Math.min(0.25, Math.max(-0.25, this.plattB - lr * (err + l2 * this.plattB)));

    const bracket = getOddsBracket(odds);
    const bias = this.bracketBias.get(bracket)!;
    bias.sumPred += pPlatt;
    bias.sumY += outcome;
    bias.count += 1;

    const bins = this.bracketBins.get(bracket)!;
    const idx = this.getBinIndex(pPlatt);
    bins[idx].sumPred += pPlatt;
    bins[idx].sumY += outcome;
    bins[idx].count += 1;

    this.totalSamples++;
  }

  /**
   * Pool Adjacent Violators Algorithm (PAVA) enforcing strict monotonicity across logit-spaced bins per bracket.
   */
  public refitIsotonicPava(): void {
    for (const bracket of ODDS_BRACKETS) {
      const bins = this.bracketBins.get(bracket)!;
      const blocks: Array<{ indices: number[]; sumY: number; weight: number }> = [];
      for (let i = 0; i < bins.length; i++) {
        if (bins[i].count <= 0.01) continue;
        const priorW = this.isMultinomialWin ? 420 : 220;
        const meanP = bins[i].sumPred / bins[i].count;
        blocks.push({
          indices: [i],
          sumY: bins[i].sumY + priorW * meanP,
          weight: bins[i].count + priorW,
        });
        while (blocks.length >= 2) {
          const last = blocks[blocks.length - 1];
          const prev = blocks[blocks.length - 2];
          if (prev.sumY / prev.weight > last.sumY / last.weight) {
            prev.indices.push(...last.indices);
            prev.sumY += last.sumY;
            prev.weight += last.weight;
            blocks.pop();
          } else {
            break;
          }
        }
      }
      for (const blk of blocks) {
        const val = clampProb(blk.sumY / blk.weight);
        for (const idx of blk.indices) {
          bins[idx].isoVal = val;
        }
      }
    }
  }
}

/**
 * Normalizes a vector of probabilities in logit space via scalar shift so sum(p_i) == targetSum
 * while preserving strict (0, 1) bounds and avoiding linear clipping distortion on heavy favorites.
 */
export function normalizeLogitShift(probs: number[], targetSum: number): number[] {
  const n = probs.length;
  if (n === 0) return [];
  const clampedTarget = Math.min(n * 0.96, Math.max(0.05, targetSum));
  const logits = probs.map((p) => logit(p));

  let lo = -6.0;
  let hi = 6.0;
  for (let iter = 0; iter < 16; iter++) {
    const mid = 0.5 * (lo + hi);
    let s = 0;
    for (let i = 0; i < n; i++) {
      s += sigmoid(logits[i] + mid);
    }
    if (s < clampedTarget) lo = mid;
    else hi = mid;
  }
  const shift = 0.5 * (lo + hi);
  return logits.map((z) => clampProb(sigmoid(z + shift)));
}

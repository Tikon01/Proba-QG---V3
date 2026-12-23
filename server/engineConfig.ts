import { ENGINE_PMU_FORMATS } from '../src/lib/pmuRules.ts';
import type { BetFormat, EngineConfig } from '../src/types/turf.ts';
import { DEFAULT_ENGINE_CONFIG } from './engine/walkForward.ts';

export function sanitizeNtfyTopic(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return /^[a-zA-Z0-9_-]{6,64}$/.test(trimmed) ? trimmed : '';
}

export function sanitizeEngineConfig(
  raw: Partial<EngineConfig>,
  fallback: EngineConfig,
): EngineConfig {
  const clamp = (v: unknown, lo: number, hi: number, fb: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fb;
    return Math.min(hi, Math.max(lo, n));
  };

  const validMode =
    raw.calibrationMode === 'NONE' || raw.calibrationMode === 'PLATT' || raw.calibrationMode === 'PLATT_ISOTONIC'
      ? raw.calibrationMode
      : fallback.calibrationMode;

  const validFormats = Array.isArray(raw.enabledFormats)
    ? Array.from(
        new Set(raw.enabledFormats.filter((f): f is BetFormat => ENGINE_PMU_FORMATS.includes(f as BetFormat))),
      )
    : fallback.enabledFormats;

  const validMultiMode =
    raw.multiBetMode === 'CONSERVATIVE' || raw.multiBetMode === 'BALANCED' || raw.multiBetMode === 'AGGRESSIVE'
      ? raw.multiBetMode
      : fallback.multiBetMode ?? 'BALANCED';

  const validDutchMax =
    raw.dutchingMaxRunners === 2 || raw.dutchingMaxRunners === 3
      ? raw.dutchingMaxRunners
      : fallback.dutchingMaxRunners ?? 3;

  const validAssocMax =
    raw.champReduitMaxAssoc === 2 || raw.champReduitMaxAssoc === 3 || raw.champReduitMaxAssoc === 4
      ? raw.champReduitMaxAssoc
      : fallback.champReduitMaxAssoc ?? 3;

  return {
    l2Lambda: clamp(raw.l2Lambda, 0.0005, 0.05, fallback.l2Lambda),
    learningRate: clamp(raw.learningRate, 0.004, 0.05, fallback.learningRate),
    calibrationMode: validMode,
    kellyFraction: clamp(raw.kellyFraction, 0.05, 0.6, fallback.kellyFraction),
    minEvWin: clamp(raw.minEvWin, 0.01, 0.35, fallback.minEvWin),
    minEvPlace: clamp(raw.minEvPlace, 0.01, 0.3, fallback.minEvPlace),
    minEvExotic: clamp(raw.minEvExotic, 0.02, 0.45, fallback.minEvExotic),
    maxStakePct: clamp(raw.maxStakePct, 0.005, 0.06, fallback.maxStakePct),
    bankroll: clamp(raw.bankroll, 50, 50000, fallback.bankroll),
    stakeScalePct: Math.round(clamp(raw.stakeScalePct, 0, 300, fallback.stakeScalePct ?? 100)),
    enabledFormats: validFormats.length > 0 ? validFormats : ['SIMPLE_GAGNANT', 'SIMPLE_PLACE'],
    recommendationOpenness: Math.round(clamp(raw.recommendationOpenness, 0, 100, fallback.recommendationOpenness ?? 50)),
    minBetWinProb: Number(clamp(raw.minBetWinProb, 0, 0.75, fallback.minBetWinProb ?? 0).toFixed(2)),
    multiBetMode: validMultiMode,
    dutchingMaxRunners: validDutchMax,
    champReduitMaxAssoc: validAssocMax,
    minScenarioHitProb: clamp(raw.minScenarioHitProb, 0.2, 0.8, fallback.minScenarioHitProb ?? 0.4),
    dailyBudgetPct: clamp(raw.dailyBudgetPct, 0.04, 0.35, fallback.dailyBudgetPct ?? 0.15),
    dailyStopLossPct: clamp(raw.dailyStopLossPct, 0.03, 0.25, fallback.dailyStopLossPct ?? 0.08),
    preferFlexi: typeof raw.preferFlexi === 'boolean' ? raw.preferFlexi : fallback.preferFlexi ?? true,
    autoValidatePreStart:
      typeof raw.autoValidatePreStart === 'boolean'
        ? raw.autoValidatePreStart
        : fallback.autoValidatePreStart ?? true,
    autoValidateLeadSeconds: Math.round(
      clamp(
        raw.autoValidateLeadSeconds,
        60,
        120,
        Math.max(60, Math.min(120, fallback.autoValidateLeadSeconds ?? 60)),
      ),
    ),
    maxDailyAutoStakeEur: Math.round(
      clamp(raw.maxDailyAutoStakeEur, 0, 10000, fallback.maxDailyAutoStakeEur ?? 0),
    ),
    autoLossLimitPct: Number(
      clamp(raw.autoLossLimitPct, 0, 0.6, fallback.autoLossLimitPct ?? 0).toFixed(2),
    ),
    notifyNtfyEnabled:
      typeof raw.notifyNtfyEnabled === 'boolean'
        ? raw.notifyNtfyEnabled
        : fallback.notifyNtfyEnabled ?? false,
    notifyNtfyTopic:
      typeof raw.notifyNtfyTopic === 'string'
        ? sanitizeNtfyTopic(raw.notifyNtfyTopic)
        : fallback.notifyNtfyTopic ?? '',
    prioritizeHighHitFormats:
      typeof raw.prioritizeHighHitFormats === 'boolean'
        ? raw.prioritizeHighHitFormats
        : fallback.prioritizeHighHitFormats ?? true,
    focusTopModelHighHit:
      typeof raw.focusTopModelHighHit === 'boolean'
        ? raw.focusTopModelHighHit
        : fallback.focusTopModelHighHit ?? false,
    antiLateDriftFilter:
      typeof raw.antiLateDriftFilter === 'boolean'
        ? raw.antiLateDriftFilter
        : fallback.antiLateDriftFilter ?? false,
    targetRacesPerDay: Math.round(
      clamp(raw.targetRacesPerDay, 0, 30, fallback.targetRacesPerDay ?? 0),
    ),
    excludeForeignRaces:
      typeof raw.excludeForeignRaces === 'boolean'
        ? raw.excludeForeignRaces
        : fallback.excludeForeignRaces ?? false,
    includeOfflinePmu:
      typeof raw.includeOfflinePmu === 'boolean'
        ? raw.includeOfflinePmu
        : fallback.includeOfflinePmu ?? false,
    enableEnsembleModel:
      typeof raw.enableEnsembleModel === 'boolean'
        ? raw.enableEnsembleModel
        : fallback.enableEnsembleModel ?? true,
    ensembleWeight: Number(
      clamp(raw.ensembleWeight, 0, 0.5, fallback.ensembleWeight ?? 0.22).toFixed(2),
    ),
    enablePariMutuelPoolModel:
      typeof raw.enablePariMutuelPoolModel === 'boolean'
        ? raw.enablePariMutuelPoolModel
        : fallback.enablePariMutuelPoolModel ?? true,
    enablePortfolioKelly:
      typeof raw.enablePortfolioKelly === 'boolean'
        ? raw.enablePortfolioKelly
        : fallback.enablePortfolioKelly ?? true,
    maxRaceExposurePct: Number(
      clamp(raw.maxRaceExposurePct, 0.02, 0.15, fallback.maxRaceExposurePct ?? 0.07).toFixed(3),
    ),
    enableRegimeFilter:
      typeof raw.enableRegimeFilter === 'boolean'
        ? raw.enableRegimeFilter
        : fallback.enableRegimeFilter ?? true,
    enableClvCalibration:
      typeof raw.enableClvCalibration === 'boolean'
        ? raw.enableClvCalibration
        : fallback.enableClvCalibration ?? true,
    excludeUnpredictableRaces:
      typeof raw.excludeUnpredictableRaces === 'boolean'
        ? raw.excludeUnpredictableRaces
        : fallback.excludeUnpredictableRaces ?? true,
    dynamicBankrollCompounding:
      typeof raw.dynamicBankrollCompounding === 'boolean'
        ? raw.dynamicBankrollCompounding
        : fallback.dynamicBankrollCompounding ?? true,
  };
}

export function isConfigDifferentFromDefault(cfg: EngineConfig): boolean {
  return (
    Math.abs(cfg.l2Lambda - DEFAULT_ENGINE_CONFIG.l2Lambda) > 1e-6 ||
    Math.abs(cfg.learningRate - DEFAULT_ENGINE_CONFIG.learningRate) > 1e-6 ||
    cfg.calibrationMode !== DEFAULT_ENGINE_CONFIG.calibrationMode ||
    Math.abs(cfg.kellyFraction - DEFAULT_ENGINE_CONFIG.kellyFraction) > 1e-6 ||
    Math.abs(cfg.minEvWin - DEFAULT_ENGINE_CONFIG.minEvWin) > 1e-6 ||
    Math.abs(cfg.minEvPlace - DEFAULT_ENGINE_CONFIG.minEvPlace) > 1e-6 ||
    Math.abs(cfg.minEvExotic - DEFAULT_ENGINE_CONFIG.minEvExotic) > 1e-6 ||
    Math.abs(cfg.maxStakePct - DEFAULT_ENGINE_CONFIG.maxStakePct) > 1e-6 ||
    Math.abs(cfg.bankroll - DEFAULT_ENGINE_CONFIG.bankroll) > 1e-6 ||
    Math.abs((cfg.stakeScalePct ?? 100) - (DEFAULT_ENGINE_CONFIG.stakeScalePct ?? 100)) > 1e-6 ||
    Math.abs((cfg.recommendationOpenness ?? 50) - (DEFAULT_ENGINE_CONFIG.recommendationOpenness ?? 50)) > 1e-6 ||
    Math.abs((cfg.minBetWinProb ?? 0) - (DEFAULT_ENGINE_CONFIG.minBetWinProb ?? 0)) > 1e-6 ||
    (cfg.multiBetMode ?? 'BALANCED') !== (DEFAULT_ENGINE_CONFIG.multiBetMode ?? 'BALANCED') ||
    (cfg.dutchingMaxRunners ?? 3) !== (DEFAULT_ENGINE_CONFIG.dutchingMaxRunners ?? 3) ||
    (cfg.champReduitMaxAssoc ?? 3) !== (DEFAULT_ENGINE_CONFIG.champReduitMaxAssoc ?? 3) ||
    Math.abs((cfg.minScenarioHitProb ?? 0.4) - (DEFAULT_ENGINE_CONFIG.minScenarioHitProb ?? 0.4)) > 1e-6 ||
    Math.abs((cfg.dailyBudgetPct ?? 0.15) - (DEFAULT_ENGINE_CONFIG.dailyBudgetPct ?? 0.15)) > 1e-6 ||
    Math.abs((cfg.dailyStopLossPct ?? 0.08) - (DEFAULT_ENGINE_CONFIG.dailyStopLossPct ?? 0.08)) > 1e-6 ||
    (cfg.preferFlexi ?? true) !== (DEFAULT_ENGINE_CONFIG.preferFlexi ?? true) ||
    (cfg.autoValidatePreStart ?? true) !== (DEFAULT_ENGINE_CONFIG.autoValidatePreStart ?? true) ||
    (cfg.autoValidateLeadSeconds ?? 60) !== (DEFAULT_ENGINE_CONFIG.autoValidateLeadSeconds ?? 60) ||
    (cfg.maxDailyAutoStakeEur ?? 0) !== (DEFAULT_ENGINE_CONFIG.maxDailyAutoStakeEur ?? 0) ||
    Math.abs((cfg.autoLossLimitPct ?? 0) - (DEFAULT_ENGINE_CONFIG.autoLossLimitPct ?? 0)) > 1e-4 ||
    (cfg.notifyNtfyEnabled ?? false) !== (DEFAULT_ENGINE_CONFIG.notifyNtfyEnabled ?? false) ||
    (cfg.notifyNtfyTopic ?? '') !== (DEFAULT_ENGINE_CONFIG.notifyNtfyTopic ?? '') ||
    (cfg.prioritizeHighHitFormats ?? true) !== (DEFAULT_ENGINE_CONFIG.prioritizeHighHitFormats ?? true) ||
    (cfg.focusTopModelHighHit ?? false) !== (DEFAULT_ENGINE_CONFIG.focusTopModelHighHit ?? false) ||
    (cfg.antiLateDriftFilter ?? false) !== (DEFAULT_ENGINE_CONFIG.antiLateDriftFilter ?? false) ||
    (cfg.targetRacesPerDay ?? 0) !== (DEFAULT_ENGINE_CONFIG.targetRacesPerDay ?? 0) ||
    (cfg.excludeForeignRaces ?? false) !== (DEFAULT_ENGINE_CONFIG.excludeForeignRaces ?? false) ||
    (cfg.includeOfflinePmu ?? false) !== (DEFAULT_ENGINE_CONFIG.includeOfflinePmu ?? false) ||
    (cfg.enableEnsembleModel ?? true) !== (DEFAULT_ENGINE_CONFIG.enableEnsembleModel ?? true) ||
    Math.abs((cfg.ensembleWeight ?? 0.22) - (DEFAULT_ENGINE_CONFIG.ensembleWeight ?? 0.22)) > 1e-4 ||
    (cfg.enablePariMutuelPoolModel ?? true) !== (DEFAULT_ENGINE_CONFIG.enablePariMutuelPoolModel ?? true) ||
    (cfg.enablePortfolioKelly ?? true) !== (DEFAULT_ENGINE_CONFIG.enablePortfolioKelly ?? true) ||
    Math.abs((cfg.maxRaceExposurePct ?? 0.07) - (DEFAULT_ENGINE_CONFIG.maxRaceExposurePct ?? 0.07)) > 1e-4 ||
    (cfg.enableRegimeFilter ?? true) !== (DEFAULT_ENGINE_CONFIG.enableRegimeFilter ?? true) ||
    (cfg.enableClvCalibration ?? true) !== (DEFAULT_ENGINE_CONFIG.enableClvCalibration ?? true) ||
    (cfg.excludeUnpredictableRaces ?? true) !== (DEFAULT_ENGINE_CONFIG.excludeUnpredictableRaces ?? true) ||
    (cfg.dynamicBankrollCompounding ?? true) !== (DEFAULT_ENGINE_CONFIG.dynamicBankrollCompounding ?? true) ||
    cfg.enabledFormats.length !== DEFAULT_ENGINE_CONFIG.enabledFormats.length ||
    cfg.enabledFormats.some((f) => !DEFAULT_ENGINE_CONFIG.enabledFormats.includes(f))
  );
}

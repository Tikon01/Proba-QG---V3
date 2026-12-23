import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCorrelatedPortfolioKelly, applyProWinDutching } from './v3QuantModules.ts';
import { FEATURE_NAMES } from './features.ts';
import { loadHistoricalDataset } from './csvLoader.ts';
import { DEFAULT_ENGINE_CONFIG, runWalkForwardEngine } from './walkForward.ts';
import { createSessionToken, revokeSessionToken, verifySessionToken } from '../auth.ts';
import { sanitizeEngineConfig, sanitizeNtfyTopic } from '../engineConfig.ts';
import { FEATURE_LABELS_FR, FORMAT_LABELS } from '../../src/lib/api.ts';
import {
  ALLOWED_BET_FORMATS,
  ALLOWED_ENGINE_FORMATS,
  sanitizeEngineSettingsForFirestore,
} from '../../src/lib/firestoreValidation.ts';
import {
  ALL_PMU_FORMATS,
  ENGINE_PMU_FORMATS,
  getBetSelectionSignature,
  PMU_RULES,
  validatePmuBet,
} from '../../src/lib/pmuRules.ts';
import type { EngineConfig, RecommendedTicket } from '../../src/types/turf.ts';

function makeTicket(overrides: Partial<RecommendedTicket>): RecommendedTicket {
  return {
    format: 'SIMPLE_GAGNANT',
    label: 'Simple Gagnant',
    selection: [1],
    selectionNames: ['Cheval 1'],
    modelProb: 0.25,
    estOdds: 5.0,
    takeoutRate: 0.15,
    ev: 0.25,
    kellyRaw: 0.05,
    varianceCap: 0.03,
    recommendedStake: 4,
    isHit: null,
    payoutReturn: 0,
    netProfit: 0,
    ...overrides,
  };
}

const TEST_CFG: EngineConfig = {
  ...DEFAULT_ENGINE_CONFIG,
  bankroll: 200,
  maxRaceExposurePct: 0.04,
};

test('applyCorrelatedPortfolioKelly preserves netProfit === 0 on unfinished races (isHit === null)', () => {
  const t1 = makeTicket({ format: 'SIMPLE_GAGNANT', selection: [1], recommendedStake: 8, isHit: null, payoutReturn: 0, netProfit: 0 });
  const t2 = makeTicket({ format: 'SIMPLE_PLACE', label: 'Simple Placé', selection: [1], recommendedStake: 8, isHit: null, payoutReturn: 0, netProfit: 0 });

  // Trigger both correlation scaling and race-level max exposure cap (maxRaceStakeEur = 8 EUR)
  const res = applyCorrelatedPortfolioKelly([t1, t2], TEST_CFG, 10, 200);
  assert.equal(res.wasCapped, true);
  assert.equal(res.tickets.length, 2);
  for (const t of res.tickets) {
    assert.equal(t.isHit, null);
    assert.equal(t.payoutReturn, 0);
    assert.equal(t.netProfit, 0, `Expected netProfit 0 for unfinished ticket ${t.format}, got ${t.netProfit}`);
    assert.ok(t.recommendedStake >= PMU_RULES[t.format].minStakeEur);
  }
});

test('applyCorrelatedPortfolioKelly computes accurate netProfit on settled tickets', () => {
  const won = makeTicket({ format: 'SIMPLE_GAGNANT', selection: [2], recommendedStake: 6, isHit: true, payoutReturn: 30, netProfit: 24 });
  const lost = makeTicket({ format: 'SIMPLE_PLACE', label: 'Simple Placé', selection: [2], recommendedStake: 6, isHit: false, payoutReturn: 0, netProfit: -6 });

  const res = applyCorrelatedPortfolioKelly([won, lost], TEST_CFG, 0, 200);
  for (const t of res.tickets) {
    const expectedNet = Number((t.payoutReturn - t.recommendedStake).toFixed(2));
    assert.equal(t.netProfit, expectedNet);
  }
});

test('applyProWinDutching enforces PMU Simple Gagnant minimum stake (2 EUR) and preserves pending netProfit', () => {
  const tA = makeTicket({ format: 'SIMPLE_GAGNANT', selection: [1], modelProb: 0.22, estOdds: 3.2, recommendedStake: 2, isHit: null });
  const tB = makeTicket({ format: 'SIMPLE_GAGNANT', selection: [4], modelProb: 0.14, estOdds: 7.5, recommendedStake: 2, isHit: null });

  const out = applyProWinDutching([tA, tB]);
  assert.equal(out.length, 2);
  for (const t of out) {
    assert.ok(
      t.recommendedStake >= PMU_RULES.SIMPLE_GAGNANT.minStakeEur,
      `Expected stake >= ${PMU_RULES.SIMPLE_GAGNANT.minStakeEur}, got ${t.recommendedStake}`,
    );
    assert.equal(t.netProfit, 0);
    const check = validatePmuBet({
      format: t.format,
      selection: t.selection,
      stake: t.recommendedStake,
      runnersCount: 12,
    });
    assert.equal(check.valid, true, JSON.stringify(check));
  }
});

test('FEATURE_LABELS_FR covers 100% of FEATURE_NAMES from server/engine/features.ts', () => {
  const missing = FEATURE_NAMES.filter((name) => !FEATURE_LABELS_FR[name] || FEATURE_LABELS_FR[name].trim().length === 0);
  assert.deepEqual(missing, [], `Missing French labels for features: ${missing.join(', ')}`);
});

test('getBetSelectionSignature preserves order for PICK5 and QUINTE while sorting unordered formats', () => {
  const race = { raceKey: '2026-12-22_R1C4', raceId: 42 };
  assert.notEqual(
    getBetSelectionSignature(race, 'PICK5', [1, 2, 3, 4, 5]),
    getBetSelectionSignature(race, 'PICK5', [5, 4, 3, 2, 1]),
  );
  assert.notEqual(
    getBetSelectionSignature(race, 'QUINTE', [1, 2, 3, 4, 5]),
    getBetSelectionSignature(race, 'QUINTE', [5, 4, 3, 2, 1]),
  );
  assert.equal(
    getBetSelectionSignature(race, 'COUPLE_PLACE', [7, 2]),
    getBetSelectionSignature(race, 'COUPLE_PLACE', [2, 7]),
  );
});

test('session token creation, verification, and revocation work cleanly', () => {
  const session = createSessionToken('tester', 'Tester');
  const v1 = verifySessionToken(session.token);
  assert.equal(v1.valid, true);
  if (v1.valid) {
    assert.equal(v1.username, 'tester');
  }
  revokeSessionToken(session.token);
  const v2 = verifySessionToken(session.token);
  assert.equal(v2.valid, false);
});

test('sanitizeEngineConfig and sanitizeEngineSettingsForFirestore share harmonized bounds', () => {
  const extremeLow: Partial<EngineConfig> = {
    l2Lambda: 0.00001,
    learningRate: 0.0001,
    kellyFraction: 0.01,
    minEvWin: -0.5,
    minEvPlace: -0.5,
    minEvExotic: -0.5,
    maxStakePct: 0.0001,
    bankroll: 5,
    stakeScalePct: -10,
    minScenarioHitProb: 0.05,
    dailyBudgetPct: 0.001,
    dailyStopLossPct: 0.001,
    autoLossLimitPct: -0.2,
    notifyNtfyTopic: 'bad topic with spaces!',
  };
  const extremeHigh: Partial<EngineConfig> = {
    l2Lambda: 5,
    learningRate: 5,
    kellyFraction: 2,
    minEvWin: 5,
    minEvPlace: 5,
    minEvExotic: 5,
    maxStakePct: 0.9,
    bankroll: 999999,
    stakeScalePct: 999,
    minScenarioHitProb: 0.99,
    dailyBudgetPct: 0.99,
    dailyStopLossPct: 0.99,
    autoLossLimitPct: 0.99,
    notifyNtfyTopic: 'valid_topic-123',
  };

  const srvLow = sanitizeEngineConfig(extremeLow, DEFAULT_ENGINE_CONFIG);
  const fsLow = sanitizeEngineSettingsForFirestore('uid_test', srvLow, '2026-12-22T12:00:00.000Z', true);
  assert.equal(srvLow.l2Lambda, 0.0005);
  assert.equal(fsLow.l2Lambda, srvLow.l2Lambda);
  assert.equal(srvLow.bankroll, 50);
  assert.equal(fsLow.bankroll, srvLow.bankroll);
  assert.equal(srvLow.stakeScalePct, 0);
  assert.equal(fsLow.stakeScalePct, srvLow.stakeScalePct);
  assert.equal(srvLow.notifyNtfyTopic, '');
  assert.equal(sanitizeNtfyTopic('bad topic!'), '');

  const srvHigh = sanitizeEngineConfig(extremeHigh, DEFAULT_ENGINE_CONFIG);
  const fsHigh = sanitizeEngineSettingsForFirestore('uid_test', srvHigh, '2026-12-22T12:00:00.000Z', true);
  assert.equal(srvHigh.l2Lambda, 0.05);
  assert.equal(fsHigh.l2Lambda, srvHigh.l2Lambda);
  assert.equal(srvHigh.bankroll, 50000);
  assert.equal(fsHigh.bankroll, srvHigh.bankroll);
  assert.equal(srvHigh.stakeScalePct, 300);
  assert.equal(fsHigh.stakeScalePct, srvHigh.stakeScalePct);
  assert.equal(srvHigh.maxStakePct, 0.06);
  assert.equal(fsHigh.maxStakePct, srvHigh.maxStakePct);
  assert.equal(srvHigh.notifyNtfyTopic, 'valid_topic-123');
});

test('FORMAT_LABELS and ALLOWED_BET_FORMATS stay deduplicated from PMU_RULES', () => {
  for (const fmt of ALL_PMU_FORMATS) {
    assert.equal(FORMAT_LABELS[fmt], PMU_RULES[fmt].label);
    assert.ok(ALLOWED_BET_FORMATS.has(fmt));
  }
  assert.equal(ALLOWED_BET_FORMATS.size, ALL_PMU_FORMATS.length);
  assert.equal(ALLOWED_ENGINE_FORMATS.size, ENGINE_PMU_FORMATS.length);
});

test('loadHistoricalDataset loads the tracked PMU archive and runWalkForwardEngine degrades cleanly on empty datasets', () => {
  const ds = loadHistoricalDataset();
  assert.ok(Array.isArray(ds.races));
  assert.ok(ds.totalRunners >= 91000, `Expected >= 91000 archived runners, got ${ds.totalRunners}`);

  const emptyDs = {
    races: [],
    totalRunners: 0,
    uniqueHorses: 0,
    repeatHorses: 0,
    dateStart: '',
    dateEnd: '',
    raceDays: 0,
    loadTimeMs: 0,
  };
  const res = runWalkForwardEngine(emptyDs, DEFAULT_ENGINE_CONFIG);
  assert.equal(res.summary.datasetStats.totalRaces, 0);
  assert.equal(Number.isFinite(res.summary.headline.v2CalRoiPct), true);
  assert.equal(Number.isFinite(res.summary.headline.v2CalBrierWin), true);
});



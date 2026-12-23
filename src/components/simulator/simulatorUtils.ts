import type {
  RaceDetail,
  RecommendedTicket,
  RunnerPrediction,
  SimulationBet,
} from '../../types/turf';

export function fmtDateShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('fr-FR', {
    timeZone: 'Europe/Paris',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function fmtTimeShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('fr-FR', {
    timeZone: 'Europe/Paris',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatLeadLabel(sec: number): string {
  const clamped = Math.max(60, Math.min(120, Math.round(sec)));
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return rem === 0 ? `${mins} min` : `${mins} min ${String(rem).padStart(2, '0')}`;
}

export function fmtCountdown(iso: string, nowMs: number): { label: string; isSoon: boolean } {
  const startMs = Date.parse(iso);
  if (!Number.isFinite(startMs)) return { label: '—', isSoon: false };
  const diffMs = startMs - nowMs;
  if (diffMs <= 0) return { label: 'Départ atteint', isSoon: true };
  const totalMins = Math.ceil(diffMs / 60_000);
  if (totalMins < 60) {
    return { label: `Dans ${totalMins} min`, isSoon: totalMins <= 15 };
  }
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return { label: m > 0 ? `Dans ${h}h ${String(m).padStart(2, '0')}m` : `Dans ${h}h`, isSoon: false };
}

export function collectRunnerReasons(r: RunnerPrediction, discipline: RaceDetail['discipline']): string[] {
  const tags: string[] = [];
  if (r.signals.marketTag === 'STEAMER_TARDIF' || r.signals.lateSteam + r.signals.finalSteam >= 0.14) {
    tags.push('appui tardif des cotes');
  } else if (r.signals.marketTag === 'STEAMER' || r.signals.driftTotal >= 0.18) {
    tags.push('cote en baisse');
  }
  if (r.signals.grossePrise) tags.push('flux acheteur marqué');
  if (r.signals.trainerAdvice === 'POSITIF') tags.push('avis entraîneur positif');
  if (r.signals.shoeingDelta === 'DEFERRE_UP') {
    tags.push(`déferrage améliorant (${r.shoeing || 'D4'})`);
  } else if (r.signals.shoeingDelta === 'MAINTIEN_D4') {
    tags.push('maintien D4 optimal');
  }
  if (r.signals.blinkersDelta === 'AJOUT_OEILLERES') tags.push('ajout d’œillères');
  if (r.signals.chronoRedKmZ >= 0.55) tags.push('chrono rapide');
  if (r.signals.musiqueScore >= 0.68) tags.push('forme récente régulière');
  if (r.signals.jthWinRate >= 0.16 && r.signals.jthStarts >= 5) {
    tags.push('synergie jockey/piste');
  }
  if (r.signals.driverChange) tags.push('changement de pilote');
  if (r.signals.supplemented) tags.push('supplémenté');
  if ((discipline === 'ATTELE' || discipline === 'MONTE') && r.signals.daiRisk <= 0.12) {
    tags.push('faible risque DAI');
  }
  if (tags.length === 0 && (r.signals.signalConsensus ?? 50) >= 60) {
    tags.push(`consensus signaux ${Math.round(r.signals.signalConsensus ?? 50)}/100`);
  }
  return tags.slice(0, 3);
}

export function buildRecommendationReason(ticket: RecommendedTicket, race: RaceDetail): string {
  const runnerByNum = new Map<number, RunnerPrediction>();
  for (const r of race.runners) runnerByNum.set(r.numPmu, r);
  const selectedRunners = ticket.selection
    .map((n) => runnerByNum.get(n))
    .filter((r): r is RunnerPrediction => Boolean(r));
  const evPct = Math.round(ticket.ev * 100);

  if (ticket.format === 'SIMPLE_GAGNANT' && selectedRunners[0]) {
    const r = selectedRunners[0];
    const reasons = collectRunnerReasons(r, race.discipline);
    const core = `${r.horseName} : prob. modèle ${(r.winProb * 100).toFixed(1)}% vs ${(r.marketWinProb * 100).toFixed(1)}% implicite à cote ${r.currentOdds.toFixed(1)} (EV +${evPct}%).`;
    return reasons.length > 0
      ? `${core} Facteurs : ${reasons.join(', ')}.`
      : `${core} Décote du marché détectée par la calibration Kelly.`;
  }

  if (ticket.format === 'SIMPLE_PLACE' && selectedRunners[0]) {
    const r = selectedRunners[0];
    const reasons = collectRunnerReasons(r, race.discipline);
    const core = `${r.horseName} : prob. placée ${(r.placeProb * 100).toFixed(1)}% vs ${(r.marketPlaceProb * 100).toFixed(1)}% marché à cote est. ${r.estPlaceOdds.toFixed(2)} (EV +${evPct}%).`;
    return reasons.length > 0
      ? `${core} Facteurs : ${reasons.join(', ')}.`
      : `${core} Régularité placée supérieure à la cote estimée.`;
  }

  const probPct = (ticket.modelProb * 100).toFixed(1);
  const core = `Prob. combinée ${probPct}% pour cote estimée ${ticket.estOdds.toFixed(1)} (EV +${evPct}% après prélèvement ${(ticket.takeoutRate * 100).toFixed(0)}%).`;
  const perHorse = selectedRunners
    .map((r) => {
      const reasons = collectRunnerReasons(r, race.discipline);
      if (reasons.length === 0) return null;
      return `N°${r.numPmu} (${reasons.slice(0, 2).join(', ')})`;
    })
    .filter((s): s is string => Boolean(s))
    .slice(0, 3);

  return perHorse.length > 0
    ? `${core} Appuis : ${perHorse.join(' · ')}.`
    : `${core} Top contenders calibrés présentant un sur-rendement sur le pool.`;
}

export function compareUpcomingFirst(
  a: { isFinished: boolean; startTime: string; reunionNum: number; courseNum: number; raceId: number },
  b: { isFinished: boolean; startTime: string; reunionNum: number; courseNum: number; raceId: number },
): number {
  if (a.isFinished !== b.isFinished) return a.isFinished ? 1 : -1;
  const ta = Date.parse(a.startTime);
  const tb = Date.parse(b.startTime);
  const va = Number.isFinite(ta) ? ta : Number.MAX_SAFE_INTEGER;
  const vb = Number.isFinite(tb) ? tb : Number.MAX_SAFE_INTEGER;
  if (va !== vb) return va - vb;
  return a.reunionNum - b.reunionNum || a.courseNum - b.courseNum || a.raceId - b.raceId;
}

export function isBetOutsideRecommendation(b: SimulationBet): boolean {
  if (b.autoPlaced) return false;
  if (typeof b.isRecommended === 'boolean') return !b.isRecommended;
  return b.kellyRecommended <= 0 || b.evExpected <= 0;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

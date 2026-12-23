import fs from 'fs';
import type { BetFormat, Discipline, PmuPool, RaceDetail } from '../src/types/turf.ts';
import type { RawRace, RawRaceRealPayouts } from './engine/csvLoader.ts';
import { writeJsonAtomic } from './fsAtomic.ts';

export interface PreStartTruthCheckpoint {
  capturedAt: string;
  secondsToStart: number;
  runners: Array<{
    numPmu: number;
    horseName: string;
    currentOdds: number;
    internetOdds?: number;
    livePlaceOdds?: number;
    winProb: number;
    placeProb: number;
    estPlaceOdds: number;
    winEv: number;
    placeEv: number;
    consensus?: number;
  }>;
  tickets: Array<{
    format: BetFormat;
    selection: number[];
    estOdds: number;
    ev: number;
    modelProb: number;
    recommendedStake: number;
    recommendedPool?: PmuPool;
  }>;
}

export interface PreStartTruthEntry {
  raceKey: string;
  raceDate: string;
  hippodrome: string;
  country: string;
  discipline: Discipline;
  allocation: number;
  runnersCount: number;
  startTime: string;
  t5?: PreStartTruthCheckpoint;
  t1?: PreStartTruthCheckpoint;
  latestPreStart?: PreStartTruthCheckpoint;
  officialOrder?: number[];
  realPayouts?: RawRaceRealPayouts;
  settledAt?: string;
}

export function normalizePreStartRaceKey(raceKey: string): string {
  return raceKey.trim().toUpperCase();
}

export function createPreStartTruthStore(archivePath: string) {
  const archive = new Map<string, PreStartTruthEntry>();
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  function load(): void {
    try {
      if (!fs.existsSync(archivePath)) return;
      const raw = JSON.parse(fs.readFileSync(archivePath, 'utf8')) as {
        entries?: Record<string, PreStartTruthEntry>;
      };
      const rows = raw?.entries && typeof raw.entries === 'object' ? Object.entries(raw.entries) : [];
      const cutoffDate = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
      archive.clear();
      for (const [k, entry] of rows) {
        if (!entry || typeof entry !== 'object' || typeof entry.raceDate !== 'string') continue;
        if (entry.raceDate < cutoffDate) continue;
        archive.set(normalizePreStartRaceKey(k), entry);
      }
    } catch (err) {
      console.error('[TurfProb RV] Failed to load pre-start truth archive:', err);
    }
  }

  function flushToDisk(): void {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      const cutoffDate = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
      const out: Record<string, PreStartTruthEntry> = {};
      for (const [key, entry] of archive.entries()) {
        if (typeof entry.raceDate === 'string' && entry.raceDate < cutoffDate) {
          archive.delete(key);
          continue;
        }
        out[key] = entry;
      }
      writeJsonAtomic(archivePath, {
        savedAt: new Date().toISOString(),
        totalArchivedRaces: Object.keys(out).length,
        entries: out,
      });
    } catch (err) {
      console.error('[TurfProb RV] Failed to persist pre-start truth archive:', err);
    }
  }

  function scheduleSave(immediate = false): void {
    if (immediate) {
      flushToDisk();
      return;
    }
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      flushToDisk();
    }, 3_000);
  }

  function recordCheckpoint(
    detail: RaceDetail | undefined | null,
    rawRace?: RawRace | null,
    forceSave = false,
  ): void {
    if (!detail || detail.isFinished) return;
    if (detail.country && detail.country.trim().toUpperCase() !== 'FRA') return;
    const key = normalizePreStartRaceKey(detail.raceKey);
    if (!key) return;
    const startMs = Date.parse(detail.startTime);
    if (!Number.isFinite(startMs)) return;
    const secToStart = Math.round((startMs - Date.now()) / 1000);
    if (secToStart < 10) return;

    const rawByNum = new Map<number, RawRace['runners'][number]>();
    if (rawRace) {
      for (const rr of rawRace.runners) rawByNum.set(rr.numPmu, rr);
    }

    const checkpoint: PreStartTruthCheckpoint = {
      capturedAt: new Date().toISOString(),
      secondsToStart: secToStart,
      runners: detail.runners.map((r) => {
        const rr = rawByNum.get(r.numPmu);
        return {
          numPmu: r.numPmu,
          horseName: r.horseName,
          currentOdds: r.currentOdds,
          internetOdds: rr?.internetOdds ?? r.signals.internetOdds,
          livePlaceOdds: rr?.livePlaceOdds,
          winProb: r.winProb,
          placeProb: r.placeProb,
          estPlaceOdds: r.estPlaceOdds,
          winEv: r.winEv,
          placeEv: r.placeEv,
          consensus: r.signals.signalConsensus,
        };
      }),
      tickets: detail.tickets.map((t) => ({
        format: t.format,
        selection: [...t.selection],
        estOdds: t.estOdds,
        ev: t.ev,
        modelProb: t.modelProb,
        recommendedStake: t.recommendedStake,
        recommendedPool: t.recommendedPool,
      })),
    };

    let entry = archive.get(key);
    if (!entry) {
      entry = {
        raceKey: key,
        raceDate: detail.raceDate,
        hippodrome: detail.hippodrome,
        country: detail.country || 'FRA',
        discipline: detail.discipline,
        allocation: detail.allocation,
        runnersCount: detail.runnersCount,
        startTime: detail.startTime,
      };
      archive.set(key, entry);
    }

    let changed = false;
    // Freeze T-5 min checkpoint cleanly once inside 3m..8m window
    if (secToStart <= 480 && secToStart >= 180) {
      if (!entry.t5 || Math.abs(secToStart - 300) < Math.abs(entry.t5.secondsToStart - 300)) {
        entry.t5 = checkpoint;
        changed = true;
      }
    }
    // Freeze T-1 min checkpoint cleanly once inside 10s..110s window
    if (secToStart <= 110 && secToStart >= 10) {
      if (!entry.t1 || Math.abs(secToStart - 60) < Math.abs(entry.t1.secondsToStart - 60)) {
        entry.t1 = checkpoint;
        changed = true;
      }
    }
    // Always keep latest pre-start fallback while >= 15s before start
    if (secToStart >= 15) {
      entry.latestPreStart = checkpoint;
      changed = true;
    }
    if (changed) {
      scheduleSave(forceSave);
    }
  }

  function settleFromRawRaces(rawRaces: Iterable<RawRace>): void {
    if (archive.size === 0) return;
    let updated = false;
    for (const raw of rawRaces) {
      if (!raw.isFinished || raw.officialOrder.length === 0) continue;
      const key = normalizePreStartRaceKey(raw.raceKey);
      const entry = archive.get(key);
      if (!entry) continue;
      const hasNewOrder = !entry.officialOrder || entry.officialOrder.length === 0;
      const hasNewPayouts =
        Boolean(raw.realPayouts && Object.keys(raw.realPayouts).length > 0) &&
        (!entry.realPayouts || Object.keys(entry.realPayouts).length < Object.keys(raw.realPayouts!).length);
      if (hasNewOrder || hasNewPayouts) {
        entry.officialOrder = [...raw.officialOrder];
        if (raw.realPayouts && Object.keys(raw.realPayouts).length > 0) {
          entry.realPayouts = { ...raw.realPayouts };
        }
        entry.settledAt = new Date().toISOString();
        updated = true;
      }
    }
    if (updated) {
      scheduleSave(false);
    }
  }

  return {
    archive,
    load,
    flushToDisk,
    scheduleSave,
    recordCheckpoint,
    settleFromRawRaces,
  };
}

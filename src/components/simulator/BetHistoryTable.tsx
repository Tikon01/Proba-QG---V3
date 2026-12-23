import { Fragment, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Trash2 } from 'lucide-react';
import type { SimulationBet } from '../../types/turf';
import { PMU_RULES } from '../../lib/pmuRules';
import { fmtDateShort, fmtTimeShort, isBetOutsideRecommendation } from './simulatorUtils';

export type BetSortKey =
  | 'createdAt'
  | 'raceKey'
  | 'raceStartTime'
  | 'betFormat'
  | 'selectionLabel'
  | 'modelProb'
  | 'evExpected'
  | 'oddsAtBet'
  | 'stake'
  | 'payoutReturn'
  | 'netProfit'
  | 'status';

export interface BetHistoryTableProps {
  bets: SimulationBet[];
  pendingBetsCount: number;
  autoBetLeadSec: number;
  confirmClearPending: boolean;
  clearingPending: boolean;
  onRequestClearPending: (open: boolean) => void;
  onConfirmClearPending: () => void;
  onDeleteBet: (betId: string) => void;
}

export function BetHistoryTable({
  bets,
  pendingBetsCount,
  autoBetLeadSec,
  confirmClearPending,
  clearingPending,
  onRequestClearPending,
  onConfirmClearPending,
  onDeleteBet,
}: BetHistoryTableProps) {
  const [sortKey, setSortKey] = useState<BetSortKey>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const toggleSort = (key: BetSortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(
        ['createdAt', 'raceStartTime', 'modelProb', 'evExpected', 'oddsAtBet', 'stake', 'payoutReturn', 'netProfit'].includes(
          key,
        )
          ? 'desc'
          : 'asc',
      );
    }
  };

  const sortedBets = useMemo(() => {
    const copy = [...bets];
    const mult = sortDir === 'asc' ? 1 : -1;
    const valOf = (b: SimulationBet): number | string => {
      switch (sortKey) {
        case 'createdAt':
          return new Date(b.createdAt).getTime();
        case 'raceKey':
          return `${b.raceKey} ${b.hippodrome}`;
        case 'raceStartTime':
          return new Date(b.raceStartTime || b.createdAt).getTime();
        case 'betFormat':
          return PMU_RULES[b.betFormat]?.label ?? b.betFormat;
        case 'selectionLabel':
          return b.selectionLabel;
        case 'modelProb':
          return typeof b.modelProb === 'number' && Number.isFinite(b.modelProb) ? b.modelProb : -1;
        case 'evExpected':
          return typeof b.evExpected === 'number' && Number.isFinite(b.evExpected) ? b.evExpected : -999;
        case 'oddsAtBet':
          return b.oddsAtBet;
        case 'stake':
          return b.stake;
        case 'payoutReturn':
          return b.status === 'PENDING' ? -1 : b.payoutReturn;
        case 'netProfit':
          return b.status === 'PENDING' ? -999999 : b.netProfit;
        case 'status':
          return b.status === 'WON' ? 2 : b.status === 'PENDING' ? 1 : 0;
      }
    };
    copy.sort((a, b) => {
      const va = valOf(a);
      const vb = valOf(b);
      if (typeof va === 'number' && typeof vb === 'number') {
        if (va !== vb) return (va - vb) * mult;
      } else {
        const cmp = String(va).localeCompare(String(vb), 'fr');
        if (cmp !== 0) return cmp * mult;
      }
      return b.id.localeCompare(a.id);
    });
    return copy;
  }, [bets, sortKey, sortDir]);

  const SortIcon = ({ col }: { col: BetSortKey }) =>
    sortKey === col ? (
      sortDir === 'asc' ? (
        <ArrowUp className="w-3 h-3 text-emerald-700 dark:text-emerald-400 shrink-0" />
      ) : (
        <ArrowDown className="w-3 h-3 text-emerald-700 dark:text-emerald-400 shrink-0" />
      )
    ) : (
      <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />
    );

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Historique de vos paris simulés
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Cliquez sur un en-tête de colonne pour trier vos paris. Les paris sont réglés automatiquement sur
            l’arrivée officielle PMU.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <span className="text-xs font-mono-num tabular-nums text-slate-500 dark:text-slate-400">
            {bets.length} paris
          </span>
          {pendingBetsCount > 0 &&
            (confirmClearPending ? (
              <div className="inline-flex items-center gap-2 bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 rounded-lg p-1">
                <span className="text-xs text-rose-700 dark:text-rose-400 px-1.5">
                  Effacer {pendingBetsCount} en attente ?
                </span>
                <button
                  type="button"
                  disabled={clearingPending}
                  onClick={onConfirmClearPending}
                  className="px-2.5 py-1 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded cursor-pointer"
                >
                  {clearingPending ? 'Suppression...' : 'Confirmer'}
                </button>
                <button
                  type="button"
                  onClick={() => onRequestClearPending(false)}
                  className="px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                >
                  Annuler
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onRequestClearPending(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 hover:bg-rose-100 dark:hover:bg-rose-900/50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Effacer tous les paris en attente ({pendingBetsCount})
              </button>
            ))}
        </div>
      </div>

      {bets.length === 0 ? (
        <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          Aucun pari simulé enregistré. Sélectionnez une course ci-dessus pour engager votre premier pari fictif sur le
          portefeuille de 200 €.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort('raceKey')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap"
                  >
                    <span>Course</span>
                    <SortIcon col="raceKey" />
                  </button>
                </th>
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('raceStartTime')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap"
                  >
                    <span>Départ prévu</span>
                    <SortIcon col="raceStartTime" />
                  </button>
                </th>
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('betFormat')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap"
                  >
                    <span>Format</span>
                    <SortIcon col="betFormat" />
                  </button>
                </th>
                <th className="py-2.5 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('selectionLabel')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap"
                  >
                    <span>Sélection</span>
                    <SortIcon col="selectionLabel" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('modelProb')}
                    className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap ml-auto"
                  >
                    <span>Proba</span>
                    <SortIcon col="modelProb" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('evExpected')}
                    className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap ml-auto"
                  >
                    <span>EV</span>
                    <SortIcon col="evExpected" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('oddsAtBet')}
                    className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap ml-auto"
                  >
                    <span>Cote PMU</span>
                    <SortIcon col="oddsAtBet" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('stake')}
                    className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap ml-auto"
                  >
                    <span>Mise</span>
                    <SortIcon col="stake" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('payoutReturn')}
                    className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap ml-auto"
                  >
                    <span>Rapport</span>
                    <SortIcon col="payoutReturn" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('netProfit')}
                    className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap ml-auto"
                  >
                    <span>Bilan net</span>
                    <SortIcon col="netProfit" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('status')}
                    className="inline-flex items-center justify-end gap-1 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap ml-auto"
                  >
                    <span>Statut</span>
                    <SortIcon col="status" />
                  </button>
                </th>
                <th
                  className="py-2.5 px-2.5 text-center whitespace-nowrap"
                  title="M = pari manuel placé hors recommandation Prob QG - V3 (vert si gagnant, rouge si perdant)"
                >
                  Hors rec.
                </th>
                <th className="py-2.5 pr-4 pl-1 w-8" aria-label="Actions" />
              </tr>
            </thead>
            <tbody className="text-xs">
              {sortedBets.map((b) => {
                const rule = PMU_RULES[b.betFormat];
                const dt = b.raceStartTime || b.createdAt;
                const outsideRec = !b.autoPlaced && isBetOutsideRecommendation(b);
                const hasReason = Boolean(b.outcomeReason);
                return (
                  <Fragment key={b.id}>
                    <tr
                      className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors ${
                        hasReason ? '' : 'border-b border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-mono-num font-semibold text-slate-900 dark:text-slate-100">
                          {b.raceKey}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
                          {b.hippodrome}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono-num tabular-nums whitespace-nowrap">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{fmtDateShort(dt)}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">{fmtTimeShort(dt)}</div>
                      </td>
                      <td className="py-3 px-3 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        <span title={rule?.tooltip} className="cursor-help">
                          {rule?.label ?? b.betFormat}
                        </span>
                        {b.autoPlaced && (
                          <div className="text-[10px] font-mono-num text-teal-700 dark:text-teal-400 font-medium">
                            Auto T-{autoBetLeadSec}s
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono-num text-slate-900 dark:text-slate-100">
                        {b.selectionLabel}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {typeof b.modelProb === 'number' && Number.isFinite(b.modelProb)
                          ? `${(b.modelProb * 100).toFixed(1)}%`
                          : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num tabular-nums whitespace-nowrap">
                        {typeof b.evExpected === 'number' && Number.isFinite(b.evExpected) ? (
                          <span
                            className={
                              b.evExpected >= 0
                                ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                : 'text-rose-700 dark:text-rose-400'
                            }
                          >
                            {b.evExpected >= 0 ? '+' : ''}
                            {(b.evExpected * 100).toFixed(1)}%
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num tabular-nums text-slate-700 dark:text-slate-300">
                        {b.oddsAtBet.toFixed(2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num tabular-nums text-slate-900 dark:text-slate-100">
                        {b.stake.toFixed(2)} €
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num tabular-nums text-slate-900 dark:text-slate-100">
                        {b.status === 'PENDING' ? '—' : `${b.payoutReturn.toFixed(2)} €`}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num tabular-nums">
                        {b.status === 'PENDING' ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <span
                            className={
                              b.netProfit >= 0
                                ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                : 'text-rose-700 dark:text-rose-400'
                            }
                          >
                            {b.netProfit >= 0 ? `+${b.netProfit.toFixed(2)}` : b.netProfit.toFixed(2)} €
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right whitespace-nowrap">
                        {b.status === 'PENDING' ? (
                          <span className="text-amber-700 dark:text-amber-400 font-medium">En attente</span>
                        ) : b.status === 'WON' ? (
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                            Gagnant{b.winRank ? ` · ${b.winRank}` : ''}
                          </span>
                        ) : (
                          <span className="text-rose-700 dark:text-rose-400">Perdant</span>
                        )}
                      </td>
                      <td className="py-3 px-2.5 text-center whitespace-nowrap">
                        {outsideRec ? (
                          <span
                            title={
                              b.status === 'WON'
                                ? 'Pari manuel hors recommandation Prob QG - V3 (gagnant)'
                                : b.status === 'LOST'
                                  ? 'Pari manuel hors recommandation Prob QG - V3 (perdant)'
                                  : 'Pari manuel hors recommandation Prob QG - V3 (en attente)'
                            }
                            className={`font-mono-num font-bold ${
                              b.status === 'WON'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : b.status === 'LOST'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            M
                          </span>
                        ) : (
                          <span className="text-slate-300 dark:text-slate-600">—</span>
                        )}
                      </td>
                      <td className="py-3 pr-4 pl-1 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onDeleteBet(b.id)}
                          title={b.status === 'PENDING' ? 'Annuler ce pari en attente' : 'Supprimer ce pari'}
                          className="text-slate-400 hover:text-rose-700 dark:hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                    {hasReason && (
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/20">
                        <td colSpan={13} className="pt-0 pb-2.5 px-4">
                          <div
                            className={`pl-3 border-l-2 text-[11px] leading-relaxed ${
                              b.status === 'WON'
                                ? 'border-emerald-500 text-emerald-900 dark:text-emerald-200'
                                : b.status === 'LOST'
                                  ? 'border-rose-500 text-rose-900 dark:text-rose-200'
                                  : 'border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            <span className="font-semibold">
                              {b.status === 'WON'
                                ? 'Raison du gain : '
                                : b.status === 'LOST'
                                  ? 'Raison de la perte : '
                                  : 'Analyse pré-course : '}
                            </span>
                            <span>{b.outcomeReason}</span>
                            {b.outcomeLesson && (
                              <span className="ml-2 text-slate-600 dark:text-slate-400">
                                · {b.outcomeLesson}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

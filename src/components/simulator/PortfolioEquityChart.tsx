import { PMU_RULES } from '../../lib/pmuRules';
import type { SimulationEquityPoint } from '../../types/turf';

interface PortfolioEquityChartProps {
  data: SimulationEquityPoint[];
  startingBankroll?: number;
}

export function PortfolioEquityChart({
  data,
  startingBankroll = 200,
}: PortfolioEquityChartProps) {
  if (data.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400 text-center px-4">
        Aucun pari simulé réglé pour le moment. Placez un pari fictif sur une course et actualisez pour tracer votre
        courbe.
      </div>
    );
  }

  const points = [
    { index: 0, bankroll: startingBankroll, cumulativeNet: 0, label: 'Départ', point: null as SimulationEquityPoint | null },
    ...data.map((d) => ({
      index: d.index,
      bankroll: d.bankroll,
      cumulativeNet: d.cumulativeNet,
      label: `#${d.index}`,
      point: d,
    })),
  ];

  const vals = points.map((p) => p.bankroll);
  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);
  const span = Math.max(40, maxVal - minVal);
  const yLow = Math.max(0, minVal - span * 0.15);
  const yHigh = maxVal + span * 0.15;

  const getX = (idx: number) => 60 + (points.length === 1 ? 280 : (idx / (points.length - 1)) * 560);
  const getY = (val: number) => 24 + ((yHigh - val) / (yHigh - yLow)) * 166;
  const baseLineY = getY(startingBankroll);
  const polyPoints = points.map((p, idx) => `${getX(idx).toFixed(1)},${getY(p.bankroll).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  const isPositive = last.bankroll >= startingBankroll;

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox="0 0 640 220"
        className="w-full h-56 select-none"
        role="img"
        aria-label="Courbe du portefeuille simulé démarrant à 200 euros"
      >
        <line x1={60} y1={baseLineY} x2={620} y2={baseLineY} stroke="#94a3b8" strokeDasharray="4 4" strokeWidth={1} />
        <text x={52} y={baseLineY + 4} textAnchor="end" className="fill-slate-600 dark:fill-slate-400 text-[10px] font-mono-num font-medium">
          {startingBankroll} €
        </text>
        <text x={52} y={28} textAnchor="end" className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono-num">
          {Math.round(yHigh)} €
        </text>
        <text x={52} y={190} textAnchor="end" className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono-num">
          {Math.round(yLow)} €
        </text>
        <polyline
          fill="none"
          stroke={isPositive ? '#047857' : '#dc2626'}
          strokeWidth={2.4}
          strokeLinejoin="round"
          strokeLinecap="round"
          points={polyPoints}
        />
        {points.map((pt, idx) => {
          const cx = getX(idx);
          const cy = getY(pt.bankroll);
          const isOutsideRec = Boolean(pt.point && pt.point.isRecommended === false);
          const isWon = pt.point ? (pt.point.status ? pt.point.status === 'WON' : pt.point.netProfit >= 0) : false;
          return (
            <g key={pt.point ? pt.point.betId : 'start'}>
              <circle
                cx={cx}
                cy={cy}
                r={pt.point ? 4 : 3}
                fill={pt.point ? (pt.point.netProfit >= 0 ? '#047857' : '#dc2626') : '#64748b'}
                stroke="#ffffff"
                strokeWidth={1.2}
              >
                <title>
                  {pt.point
                    ? `Pari #${pt.point.index} · ${pt.point.raceKey} (${pt.point.hippodrome}) · ${PMU_RULES[pt.point.betFormat]?.label ?? pt.point.betFormat} (${pt.point.selectionLabel}) · Mise ${pt.point.stake} € → Gain ${pt.point.payoutReturn.toFixed(2)} € (${pt.point.netProfit >= 0 ? '+' : ''}${pt.point.netProfit.toFixed(2)} €) · Portefeuille : ${pt.bankroll.toFixed(2)} €${isOutsideRec ? ' · Hors recommandation (M)' : ''}`
                    : `Portefeuille de départ : ${startingBankroll.toFixed(2)} €`}
                </title>
              </circle>
              {isOutsideRec && (
                <text
                  x={cx}
                  y={Math.max(12, cy - 9)}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={700}
                  className={`font-mono-num pointer-events-none ${
                    isWon ? 'fill-emerald-700 dark:fill-emerald-400' : 'fill-rose-600 dark:fill-rose-400'
                  }`}
                >
                  M
                </text>
              )}
            </g>
          );
        })}
        <text x={60} y={212} className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono-num">
          Départ ({startingBankroll} €)
        </text>
        <text x={620} y={212} textAnchor="end" className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono-num">
          Pari #{data.length} ({last.bankroll.toFixed(2)} €)
        </text>
      </svg>
    </div>
  );
}

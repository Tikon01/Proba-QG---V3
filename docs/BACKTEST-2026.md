# Backtest 2026 — métriques de référence

Généré le 2026-12-24T16:32:35.363Z via `runWalkForwardEngine` (walk-forward chronologique, sans fuite temporelle) sur `server/datasets/turfprob-courses-complet.json.gz`. Gains calculés aux **dividendes finaux réels**.

## Périmètre

- Courses totales : 12999 · évaluées : 11833
- Période : 2026-01-01 → 2026-12-22 · jours de course : 355
- Config : minEvWin 0.065, minEvPlace 0.045, minEvExotic 0.14, openness 75, kellyFraction 0.25, bankroll 200 €

## Résultats globaux

| Métrique | Valeur |
|---|---|
| ROI calibré | 33.01 % |
| Net | 431.6 € |
| Mises / retours | 1307.5 € / 1739.1 € |
| Nombre de paris | 511 |
| Hit rate | 29.16 % |
| Sharpe | 3.61 |
| Drawdown max | 13.66 % |
| Paris / jour | 1.70 |

## Qualité des probabilités (vs marché)

| Métrique | Valeur |
|---|---|
| Log loss marché / modèle | 0.24412 / 0.24409 |
| Gain log loss | 0.01 % |
| Brier marché / modèle | 0.06951 / 0.06952 |
| Gain Brier vs marché | -0.01 % |
| tStat ROI | 2.60 |
| CLV moyen | 55.32 % (n=311) |
| Beat SP | 100.00 % |
| Courses filtrées imprévisibles | 2895 |

## Par format

| Format | Paris | Hit rate | Cote moy. | EV moy. | Mises | Net | ROI |
|---|---|---|---|---|---|---|---|
| SIMPLE_GAGNANT | 138 | 20.29 % | 8.45 | 7.47 % | 283.5 € | 157.0 € | 55.38 % |
| SIMPLE_PLACE | 173 | 45.66 % | 2.67 | 13.87 % | 621.0 € | 79.4 € | 12.78 % |
| COUPLE_GAGNANT | 89 | 14.61 % | 15.06 | 11.06 % | 178.0 € | 149.2 € | 83.82 % |
| COUPLE_PLACE | 110 | 25.45 % | 5.25 | 9.23 % | 222.5 € | 43.1 € | 19.37 % |
| TRIO | 1 | 100.00 % | 4.50 | 23.46 % | 2.5 € | 3.0 € | 120.00 % |

## Par discipline

| Discipline | Courses | Paris | Mises | Retours | ROI |
|---|---|---|---|---|---|
| ATTELE | 5113 | 299 | 755.0 € | 867.8 € | 14.95 % |
| MONTE | 768 | 102 | 274.0 € | 423.7 € | 54.62 % |
| PLAT | 4875 | 92 | 239.0 € | 359.9 € | 50.56 % |
| OBSTACLE | 1077 | 18 | 39.5 € | 87.8 € | 122.28 % |

## Calibration (bin de probabilité prédite)

| Bin | Préd. brute | Préd. calibrée | Réel | n |
|---|---|---|---|---|
| 0-6% | 2.26 % | 2.24 % | 2.11 % | 70277 |
| 6-11% | 7.95 % | 7.95 % | 8.10 % | 28517 |
| 11-17% | 13.46 % | 13.47 % | 13.79 % | 13155 |
| 17-22% | 18.95 % | 18.99 % | 19.34 % | 7866 |
| 22-28% | 24.46 % | 24.54 % | 24.76 % | 4959 |
| 28-33% | 29.97 % | 30.06 % | 29.85 % | 3102 |
| 33-39% | 35.42 % | 35.51 % | 35.93 % | 1993 |
| 39-44% | 40.97 % | 41.09 % | 40.98 % | 1308 |
| 44-50% | 46.37 % | 46.50 % | 44.66 % | 936 |
| 50-55% | 58.03 % | 58.21 % | 56.92 % | 1546 |

## Limites

- Backtest historique walk-forward : ne garantit pas les résultats futurs.
- ROI supérieur au plafond professionnel réaliste (3–8 %) : à interpréter avec prudence.
- Les métriques sont archivées ici ; le détail des prédictions reste consultable via la vue Audit & Calibration de l'application.

# Cadrage — Application de pronostics PMU avec alertes Telegram

Document de référence pour les étapes de développement. Mis à jour à chaque phase.

## Objectif

Application web personnelle d'aide à la décision pour les courses PMU (trot attelé, trot monté, galop plat, obstacle), avec :

- probabilités estimées par cheval (victoire, place, top 3) et classement expliqué ;
- notifications **Telegram** quand un pari correspond aux critères de filtre du moteur ;
- objectif de performance : ROI et taux de succès les plus élevés possible, avec fiabilité et volume suffisants ;
- **paramètres du moteur réglables par l'utilisateur**.

L'application est un outil d'aide à la décision : **aucun gain n'est garanti**, aucun pari n'est passé automatiquement.

## Principes non négociables

- Aucune fuite de données temporelles : aucune caractéristique postérieure à l'instant de prédiction.
- Les probabilités sont des estimations, jamais des certitudes ; les métriques négatives sont publiées.
- Validation walk-forward chronologique, comparaison systématique aux probabilités implicites du marché.
- Aucun secret dans Git, le navigateur ou les logs ; `.env.example` sans valeurs secrètes.
- Construction par phases courtes, tests exécutés à chaque étape.

## Décisions validées

| Décision | Choix |
|---|---|
| Base technique | **Moteur de ce dépôt (`Proba-QG---V3`)** — choisi après comparaison backtest sur dataset identique |
| Livraison | Branche `vibe/` + pull request sur ce dépôt, `main` intact |
| Alertes Telegram | Formats **Simple Gagnant, Simple Placé, Couplés** |
| Périmètre | Usage personnel, courses françaises en priorité |

## Pourquoi cette base

Comparaison walk-forward sur le **même dataset 2026 avec gains officiels** (12 999 courses) :

| Moteur | ROI | Paris | Hit rate | Sharpe |
|---|---|---|---|---|
| **Proba-QG---V3 (ce dépôt)** | **+33,01 %** | 511 | 29,16 % | 3,61 |
| TurfProb-QG--11-12-multi-paris | −13,81 % | 71 | 19,72 % | −0,73 |

TurfProb ajoute un lissage marché plus fort et de nombreux filtres restrictifs qui dégradent volume et ROI en 2026. Détail : `TurfProb-QG--11-12-multi-paris/docs/PHASE3-BACKTEST.md` (PR #1 de ce dépôt).

## Données disponibles

- **Dataset de référence (ce dépôt)** : `server/datasets/turfprob-courses-complet.json.gz` — **12 999 courses 2026 avec gains officiels** (`realPayouts` sur 12 999/12 999).
- **API PMU publique** utilisée par `server/engine/pmuSync.ts` — routes live à valider, droits/licences à confirmer par l'utilisateur.
- **Statistiques de biais hippodromes** (fichier Excel fourni par l'utilisateur) : variables candidates pour le moteur.

## Référence backtest (walk-forward 2026, dividendes réels)

- ROI calibré : **+33,01 %** · net **+431,6 €** · **511 paris** · hit rate **29,16 %** · Sharpe **3,61** · drawdown max **13,66 %**
- Par format : Simple Gagnant ROI +55,4 % (n=138) · Simple Placé +12,8 % (n=173, hit 45,7 %) · Couplé Gagnant +83,8 % (n=89) · Couplé Placé +19,4 % (n=110)
- Rappel : ROI backtest au-dessus du plafond professionnel réaliste (3–8 %) — à interpréter avec prudence, jamais comme une garantie.

## Secrets et notifications

- Bot Telegram créé par l'utilisateur via @BotFather.
- Variables d'environnement serveur : `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` — **jamais** dans le chat, Git ou le navigateur.
- Envoi d'alertes en **mode test** avant activation.

## Phases

1. **Socle (en cours)** — branche de travail, baseline typecheck, CI, présent document.
2. **Validation moteur** — backtest 2026 rejoué et archivé avec métriques et baselines marché.
3. **Paramètres & interface** — réglages du moteur (seuils EV, formats, openness, bankroll) accessibles.
4. **Telegram** — module d'alertes SG + Placé + Couplés, mode test puis activation.
5. **Exploitation** — tâches planifiées, monitoring, rapports par discipline, documentation à jour.

## Journal des phases

### Phase 1 — Socle
- Branche `vibe/pronostics-telegram-eb84df`, baseline `npm run lint`.
- CI ajoutée (`.github/workflows/ci.yml`) : typecheck sur push et pull request.

### Phase 2 — Backtest 2026 archivé (voir docs/BACKTEST-2026.md)
- Backtest walk-forward rejoué sur 12 999 courses 2026 avec dividendes réels : ROI +33,01 %, 511 paris, hit 29,16 %, Sharpe 3,61, DD 13,66 %.
- Calibration des probabilités validée : prédictions ≈ fréquences réelles sur tous les bins ; log loss modèle ≈ marché (gain +0,01 %).
- Par format : Simple Gagnant ROI +55,38 % (n=138) · Simple Placé +12,78 % (n=173, hit 45,66 %) · Couplé Gagnant +83,82 % (n=89) · Couplé Placé +19,37 % (n=110).
- Point d'attention : ATTELE est la discipline la plus faible (ROI +14,95 %).

### Phase 3 — Paramètres réglables (guide utilisateur)
- Les réglages fins sont dans l'onglet **Walk-Forward Lab** : inputs « EV min Gagnant / Placé / Exotique (%) », bascules **« Formats PMU actifs »**, curseur **Ouverture (0–100 %)**, champ **Bankroll de référence (€)**, plus Kelly, mise max et échelle de mise.
- **Sauvegarde automatique** (local + cloud via `/api/engine/config`) ; le bouton **« Recalculer l'impact V3 Pro »** relance le backtest avec la nouvelle configuration.
- Correctif phase 3 : le recalcul se déclenche aussi pour **bankroll, mise max, échelle de mise** et **permutation de formats** (comparaison d'ensemble des formats, pas seulement du nombre).
- Bornes serveur respectées : EV Gagnant 1–35 %, EV Placé 1–30 %, EV Exotique 2–45 %, bankroll 50–50 000 €, ouverture 0–100 % ; au moins un format doit rester actif.

### Phase 4 — Alertes Telegram (système existant + filtre de formats)
- Le serveur dispose déjà d'un système de notification : `sendTelegramPush`, `dispatchSingleBetNotification`, `/api/telegram/detect-chat`, `/api/telegram/test` et le panneau NotificationChannelsPanel.
- Les alertes partent des **paris automatiques simulés** créés par le cycle pré-départ (`runPreStartCycle`) quand `autoValidatePreStart` est activé ; elles reflètent les paris qui passent les filtres du moteur (aucun pari réel n'est passé).
- Nouveau : variable `TELEGRAM_ALERT_FORMATS` (ex. `SIMPLE_GAGNANT,SIMPLE_PLACE,COUPLE_GAGNANT,COUPLE_PLACE`) pour ne notifier sur Telegram que ces formats ; **vide = tous les formats**. Les autres canaux (push web, ntfy) ne sont pas filtrés. Changement pris en compte au redémarrage du serveur.
- Mode test : créer le bot via @BotFather, détecter le Chat ID (`/api/telegram/detect-chat` ou panneau NotificationChannelsPanel), tester avec `/api/telegram/test` avant d'activer les alertes automatiques.

### Phase 5 — Exploitation (vérifiée et documentée)
- **Tâches planifiées existantes** : scheduler interne au boot (ticks pré-départ toutes les 5 s, cotes live toutes les 30 s, sync PMU + recalibration toutes les 5 min) + cron externe `/api/cron/tick?secret=...` et `/api/cron/run-now`.
- **Monitoring existant** : `GET /api/health` (ready, booting, error, configSavedAt, betsCount, lastAutoBetPlacedAt, lastExternalCronAt) + logs `[TurfProb RV]`.
- **Rapports par discipline existants** : tableau dans la vue Audit & Calibration (`summary.byDiscipline`) + exports `/api/audit/export.csv` et `/api/prestart-truth/export`.
- **Ajout** : `README.md` (démarrage, scheduler, monitoring, exports, Telegram, sauvegarde/restauration du dossier `data/`, tests, structure, limites).

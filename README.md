# TurfProb / Proba QG — V3

Application web personnelle d'aide à la décision pour les courses PMU. Le moteur calcule des probabilités et des paris **simulés** ; **aucun pari réel n'est passé** et **aucun gain n'est garanti**.

## Démarrage local

```bash
npm install --legacy-peer-deps
cp .env.example .env   # puis renseigner les secrets dans .env (jamais dans Git)
npm run dev            # tsx server.ts
```

Vérifications :

```bash
npm run lint                                                   # typecheck
node_modules/.bin/tsx --test server/telegramAlerts.test.ts server/engine/v3QuantModules.test.ts
```

## Tâches planifiées (exploitation)

Au démarrage du serveur, un scheduler interne lance :

- toutes les **5 s** : ticks de course pré-départ (notification des paris simulés et auto-validation si activée) ;
- toutes les **30 s** : rafraîchissement des cotes live du jour ;
- toutes les **5 min** : synchronisation PMU + recalibration.

Un cron externe est aussi possible :

- `GET /api/cron/tick?secret=<CRON_SECRET>` (keep-alive externe) ;
- `POST /api/cron/run-now` (déclenchement manuel).

## Monitoring

- `GET /api/health` : `ready`, `booting`, `error`, et (si authentifié) `configSavedAt`, `autoValidatePreStart`, `betsCount`, `lastAutoBetPlacedAt`, `lastExternalCronAt`.
- Logs structurés côté serveur avec préfixe `[TurfProb RV]` (synchronisations, notifications, erreurs).
- Fraîcheur des données visible dans l'interface (heure de dernière synchro).

## Rapports et exports

- Vue **Audit & Calibration** : métriques walk-forward, calibration, tableau **par discipline** (`summary.byDiscipline`).
- `GET /api/audit/export.csv` : export CSV des résultats d'audit.
- `GET /api/prestart-truth/export` : export des vérifications pré-départ.
- Métriques de référence archivées : `docs/BACKTEST-2026.md`.

## Notifications Telegram

- Bot créé via **@BotFather** ; Chat ID détecté via `/api/telegram/detect-chat` ou le panneau NotificationChannelsPanel.
- Variables d'environnement serveur : `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_ENABLED`.
- Filtre de formats d'alertes : `TELEGRAM_ALERT_FORMATS=SIMPLE_GAGNANT,SIMPLE_PLACE,COUPLE_GAGNANT,COUPLE_PLACE` (vide = tous les formats).
- Test avant activation : `POST /api/telegram/test`.
- Les alertes concernent les **paris simulés automatiques** créés par le cycle pré-départ (`autoValidatePreStart` activé).

## Sauvegarde et restauration

Les données persistantes sont dans le dossier **`data/`** (`engine-config.json`, `telegram-config.json`, `simulation-bets.json`, `prestart-truth-archive.json`, etc.).

- **Sauvegarde** : copier le dossier `data/` (et le fichier `.env` si utilisé) vers un emplacement sûr.
- **Restauration** : arrêter le serveur, recopier le dossier `data/` dans la racine du projet, redémarrer.
- Le dossier `data/` et `.env` sont exclus de Git (voir `.gitignore`) : ne jamais les committer.

## Structure

```
server.ts                     serveur Express + routes API + scheduler
server/engine/                moteur walk-forward, features, calibration, Kelly
server/telegramAlerts.ts      filtre de formats des alertes Telegram
server/notificationsStore.ts  configuration Telegram persistée
src/components/               interface (WalkForwardLabView, AuditCalibrationView…)
src/lib/                      clients API
docs/CADRAGE.md               cadrage, décisions et journal des phases
docs/BACKTEST-2026.md         métriques de référence backtest 2026
server/datasets/              dataset historique 2026 (gains officiels)
```

## Limites

- Backtest historique walk-forward : ne garantit pas les résultats futurs.
- Droits/licences des données PMU à confirmer par l'utilisateur.
- Usage personnel uniquement ; toute diffusion ou monétisation nécessite une vérification juridique.

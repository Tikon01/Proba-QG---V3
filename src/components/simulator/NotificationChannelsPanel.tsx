import { Bell, ChevronDown, ChevronUp, Copy, Send } from 'lucide-react';
import type { EngineConfig } from '../../types/turf';

export interface NotificationChannelsPanelProps {
  leadSecDraft: number;
  engineConfig?: EngineConfig;
  isInIframe: boolean;
  panelOpen: boolean;
  onTogglePanelOpen: () => void;

  // Telegram
  telegramEnabled: boolean;
  telegramConfigured: boolean;
  telegramHasToken: boolean;
  telegramBotTokenMasked: string;
  persistedTelegramChatId: string;
  telegramTokenDraft: string;
  telegramChatIdDraft: string;
  savingTelegram: boolean;
  testingTelegram: boolean;
  detectingTelegram: boolean;
  onTelegramTokenDraftChange: (value: string) => void;
  onTelegramChatIdDraftChange: (value: string) => void;
  onDetectTelegramChat: () => void;
  onSaveTelegram: (enable: boolean) => void;
  onTestTelegram: () => void;

  // Web Push
  webPushCount: number;
  webPushLocalActive: boolean;
  subscribingWebPush: boolean;
  testingWebPush: boolean;
  onEnableWebPush: () => void;
  onDisableWebPush: () => void;
  onTestWebPush: () => void;
  onClearOldWebPushDevices: () => void;

  // ntfy
  notifyNtfyEnabled: boolean;
  persistedNtfyTopic: string;
  ntfyTopicDraft: string;
  copiedNtfyTopic: boolean;
  savingNtfy: boolean;
  testingNtfy: boolean;
  onNtfyTopicDraftChange: (value: string) => void;
  onGenerateNtfyTopic: () => void;
  onCopyNtfyTopic: () => void;
  onToggleNtfy: (enabled: boolean) => void;
  onSaveNtfy: () => void;
  onTestNtfy: () => void;
}

export function NotificationChannelsPanel({
  leadSecDraft,
  engineConfig,
  isInIframe,
  panelOpen,
  onTogglePanelOpen,
  telegramEnabled,
  telegramConfigured,
  telegramHasToken,
  telegramBotTokenMasked,
  persistedTelegramChatId,
  telegramTokenDraft,
  telegramChatIdDraft,
  savingTelegram,
  testingTelegram,
  detectingTelegram,
  onTelegramTokenDraftChange,
  onTelegramChatIdDraftChange,
  onDetectTelegramChat,
  onSaveTelegram,
  onTestTelegram,
  webPushCount,
  webPushLocalActive,
  subscribingWebPush,
  testingWebPush,
  onEnableWebPush,
  onDisableWebPush,
  onTestWebPush,
  onClearOldWebPushDevices,
  notifyNtfyEnabled,
  persistedNtfyTopic,
  ntfyTopicDraft,
  copiedNtfyTopic,
  savingNtfy,
  testingNtfy,
  onNtfyTopicDraftChange,
  onGenerateNtfyTopic,
  onCopyNtfyTopic,
  onToggleNtfy,
  onSaveNtfy,
  onTestNtfy,
}: NotificationChannelsPanelProps) {
  return (
    <div className="bg-slate-50/40 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800">
      <div className="px-6 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div className="inline-flex items-center gap-2.5 font-medium text-slate-800 dark:text-slate-200">
          <Bell className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <span>
            Notifications (1 par pari à jouer) · {leadSecDraft} s avant départ
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {telegramEnabled && telegramConfigured && (
            <span className="font-mono-num text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
              Telegram actif
            </span>
          )}
          {!telegramEnabled && telegramConfigured && (
            <button
              type="button"
              disabled={savingTelegram}
              onClick={() => onSaveTelegram(true)}
              className="px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/60 disabled:opacity-50 rounded cursor-pointer whitespace-nowrap"
            >
              {savingTelegram ? 'Activation...' : 'Telegram en pause · Activer'}
            </button>
          )}
          {(webPushCount > 0 || webPushLocalActive) && (
            <span className="font-mono-num text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
              Push actif · {Math.max(webPushCount, webPushLocalActive ? 1 : 0)} appareil
              {Math.max(webPushCount, webPushLocalActive ? 1 : 0) > 1 ? 's' : ''}
            </span>
          )}
          {notifyNtfyEnabled && persistedNtfyTopic && (
            <span className="font-mono-num text-[11px] text-amber-700 dark:text-amber-400 font-medium">
              ntfy actif · {persistedNtfyTopic}
            </span>
          )}
          {!(telegramEnabled && telegramConfigured) &&
            !telegramConfigured &&
            webPushCount === 0 &&
            !webPushLocalActive &&
            !(notifyNtfyEnabled && persistedNtfyTopic) && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Telegram (gratuit &amp; illimité) ou Push direct · iPhone &amp; Android
              </span>
            )}

          {telegramConfigured && (
            <button
              type="button"
              disabled={testingTelegram}
              onClick={onTestTelegram}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-sky-800 dark:text-sky-200 bg-sky-50 dark:bg-sky-950/60 border border-sky-300 dark:border-sky-700 hover:bg-sky-100 dark:hover:bg-sky-900/60 disabled:opacity-50 rounded cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3 h-3" />
              {testingTelegram ? 'Envoi...' : 'Tester Telegram'}
            </button>
          )}

          {!isInIframe && (
            <button
              type="button"
              disabled={subscribingWebPush}
              onClick={() => (webPushLocalActive ? onDisableWebPush() : onEnableWebPush())}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                webPushLocalActive
                  ? 'text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50'
                  : 'text-white bg-emerald-700 hover:bg-emerald-800'
              }`}
            >
              {subscribingWebPush
                ? 'Activation...'
                : webPushLocalActive
                  ? 'Désactiver Push'
                  : 'Activer Push ici'}
            </button>
          )}

          {(webPushCount > 0 || webPushLocalActive) && (
            <button
              type="button"
              disabled={testingWebPush}
              onClick={onTestWebPush}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-300 dark:border-teal-700 hover:bg-teal-100 dark:hover:bg-teal-900/60 disabled:opacity-50 rounded cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3 h-3" />
              {testingWebPush ? 'Envoi...' : 'Tester Push'}
            </button>
          )}

          <button
            type="button"
            onClick={onTogglePanelOpen}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-slate-400 rounded cursor-pointer whitespace-nowrap"
          >
            {panelOpen ? 'Masquer config notifs' : 'Configurer Telegram / Push'}
            {panelOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {panelOpen && (
        <div className="px-6 py-4 border-t border-slate-200/80 dark:border-slate-800 space-y-5 text-xs bg-white/70 dark:bg-slate-900/80">
          {/* Section 1 : Telegram */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                1. Notifications Telegram (recommandé : gratuit, illimité, instantané sur iPhone, Android &amp; PC)
              </div>
              <span
                className={`font-mono-num text-[11px] font-semibold ${
                  telegramEnabled && telegramConfigured
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : telegramConfigured
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {telegramEnabled && telegramConfigured
                  ? `Actif · Chat ID ${persistedTelegramChatId}`
                  : telegramConfigured
                    ? `Configuré (en pause) · Chat ID ${persistedTelegramChatId}`
                    : 'Non configuré'}
              </span>
            </div>

            <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50/90 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-md p-3">
              <li>
                Ouvrez <strong>Telegram</strong>, recherchez <strong>@BotFather</strong> (compte certifié bleu) et envoyez la commande{' '}
                <code className="font-mono-num px-1 py-0.5 bg-slate-200/70 dark:bg-slate-800 rounded">/newbot</code>.
              </li>
              <li>
                Donnez un nom (ex. <em>Prob QG - V3 Paris</em>) puis un identifiant finissant par{' '}
                <code className="font-mono-num px-1 py-0.5 bg-slate-200/70 dark:bg-slate-800 rounded">bot</code> (ex.{' '}
                <em>probqg_alertes_bot</em>). BotFather vous répond avec votre <strong>Bot Token</strong> (ex.{' '}
                <code className="font-mono-num">7123456:AAH...</code>).
              </li>
              <li>
                Ouvrez votre nouveau bot (lien <code className="font-mono-num">t.me/...</code> donné par BotFather) et appuyez sur{' '}
                <strong>Démarrer</strong> (ou envoyez <code className="font-mono-num">/start</code>).
              </li>
              <li>
                Collez le <strong>Bot Token</strong> ci-dessous, cliquez sur <strong>Détecter mon Chat ID</strong>, puis sur{' '}
                <strong>Enregistrer &amp; Activer</strong> et <strong>Tester Telegram</strong>.
              </li>
            </ol>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="space-y-1 block">
                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  Bot Token (@BotFather)
                </span>
                <input
                  type="password"
                  autoComplete="off"
                  value={telegramTokenDraft}
                  onChange={(e) => onTelegramTokenDraftChange(e.target.value)}
                  placeholder={
                    telegramHasToken
                      ? `Enregistré (${telegramBotTokenMasked}) · laisser vide pour conserver`
                      : 'ex: 7123456789:AAH...'
                  }
                  className="w-full px-3 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                  Chat ID Telegram (votre compte, jamais celui du bot)
                </span>
                <input
                  type="text"
                  value={telegramChatIdDraft}
                  onChange={(e) => onTelegramChatIdDraftChange(e.target.value)}
                  placeholder="Cliquez « Détecter mon Chat ID » après /start"
                  className="w-full px-3 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={detectingTelegram || (!telegramTokenDraft.trim() && !telegramHasToken)}
                onClick={onDetectTelegramChat}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
              >
                {detectingTelegram ? 'Détection...' : 'Détecter mon Chat ID'}
              </button>
              <button
                type="button"
                disabled={
                  savingTelegram ||
                  (!telegramTokenDraft.trim() && !telegramHasToken) ||
                  (!telegramChatIdDraft.trim() && !persistedTelegramChatId)
                }
                onClick={() => onSaveTelegram(true)}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
              >
                {savingTelegram ? 'Enregistrement...' : 'Enregistrer & Activer'}
              </button>
              {telegramEnabled && (
                <button
                  type="button"
                  disabled={savingTelegram}
                  onClick={() => onSaveTelegram(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                >
                  Désactiver Telegram
                </button>
              )}
              <button
                type="button"
                disabled={
                  testingTelegram ||
                  (!telegramTokenDraft.trim() && !telegramHasToken) ||
                  (!telegramChatIdDraft.trim() && !persistedTelegramChatId)
                }
                onClick={onTestTelegram}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-sky-800 dark:text-sky-200 bg-sky-50 dark:bg-sky-950/60 border border-sky-300 dark:border-sky-700 hover:bg-sky-100 dark:hover:bg-sky-900/60 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
              >
                <Send className="w-3 h-3" />
                {testingTelegram ? 'Envoi...' : 'Tester Telegram'}
              </button>
            </div>
          </div>

          {/* Section 2 : Direct Web Push */}
          <details className="pt-3 border-t border-slate-200/80 dark:border-slate-800">
            <summary className="cursor-pointer font-semibold text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white select-none">
              2. Notifications Push directes navigateur (sans Telegram)
            </summary>
            <div className="pt-3 space-y-2">
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                Envoie 1 alerte par pari directement via Apple/Google sur votre téléphone, même application fermée.
              </p>
              <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                <li>
                  <strong>Sur Android (Chrome)</strong> : ouvrez l’URL de l’application directement dans Chrome sur votre téléphone, puis appuyez sur{' '}
                  <strong>Activer sur cet appareil</strong>.
                </li>
                <li>
                  <strong>Sur iPhone / iPad (Safari)</strong> : ouvrez l’URL de l’application dans Safari, touchez{' '}
                  <strong>Partager</strong> → <strong>Sur l’écran d’accueil</strong>, ouvrez l’icône{' '}
                  <strong>Prob QG - V3</strong>, puis touchez <strong>Activer sur cet appareil</strong>.
                </li>
                <li>
                  Appuyez sur <strong>Tester Push</strong> : vous recevez immédiatement la notification ({leadSecDraft} s avant départ).
                </li>
              </ol>

              {isInIframe && (
                <div className="px-3 py-2 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200">
                  Vous consultez l’application dans un aperçu intégré : ouvrez l’URL de l’application directement dans le navigateur de votre téléphone pour activer le Push sur votre mobile (ou utilisez Telegram ci-dessus qui fonctionne partout).
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={subscribingWebPush}
                  onClick={() => (webPushLocalActive ? onDisableWebPush() : onEnableWebPush())}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                >
                  {subscribingWebPush
                    ? 'Activation...'
                    : webPushLocalActive
                      ? 'Désactiver sur cet appareil'
                      : 'Activer sur cet appareil'}
                </button>
                <button
                  type="button"
                  disabled={testingWebPush || (webPushCount === 0 && !webPushLocalActive)}
                  onClick={onTestWebPush}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 dark:text-teal-200 bg-teal-50 dark:bg-teal-950/60 border border-teal-300 dark:border-teal-700 hover:bg-teal-100 dark:hover:bg-teal-900/60 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3 h-3" />
                  {testingWebPush ? 'Envoi...' : 'Tester Push'}
                </button>
                {webPushCount > 0 && !webPushLocalActive && (
                  <button
                    type="button"
                    onClick={onClearOldWebPushDevices}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Supprimer les anciens appareils ({webPushCount})
                  </button>
                )}
              </div>
            </div>
          </details>

          {/* Section 3 : ntfy fallback */}
          <details className="pt-2 border-t border-slate-200/80 dark:border-slate-800">
            <summary className="cursor-pointer font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 select-none">
              3. Option secondaire : canal ntfy.sh (sujet au quota IP gratuit 429)
            </summary>
            <div className="pt-3 space-y-2.5">
              <label className="inline-flex items-center gap-2 font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                <input
                  type="checkbox"
                  disabled={savingNtfy || !engineConfig}
                  checked={notifyNtfyEnabled}
                  onChange={(e) => onToggleNtfy(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                />
                <span>Activer aussi l’envoi vers ntfy.sh</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={ntfyTopicDraft}
                  onChange={(e) => onNtfyTopicDraftChange(e.target.value)}
                  placeholder="ex: probqg-pmu-a1b2c3d4"
                  className="flex-1 min-w-[220px] max-w-sm px-3 py-1.5 text-xs font-mono-num bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md"
                />
                <button
                  type="button"
                  onClick={onGenerateNtfyTopic}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md cursor-pointer whitespace-nowrap"
                >
                  Générer un canal
                </button>
                <button
                  type="button"
                  disabled={!ntfyTopicDraft.trim()}
                  onClick={onCopyNtfyTopic}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Copy className="w-3 h-3" />
                  {copiedNtfyTopic ? 'Copié' : 'Copier'}
                </button>
                <button
                  type="button"
                  disabled={savingNtfy || !engineConfig}
                  onClick={onSaveNtfy}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-700 hover:bg-slate-800 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                >
                  {savingNtfy ? 'Enregistrement...' : 'Enregistrer ntfy'}
                </button>
                <button
                  type="button"
                  disabled={testingNtfy || !ntfyTopicDraft.trim()}
                  onClick={onTestNtfy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-200 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3 h-3" />
                  {testingNtfy ? 'Envoi...' : 'Tester ntfy'}
                </button>
              </div>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

import crypto from 'crypto';
import fs from 'fs';
import * as webPush from 'web-push';
import { writeJsonAtomic } from './fsAtomic.ts';

export interface StoredTelegramConfig {
  enabled: boolean;
  userDisabled?: boolean;
  botToken: string;
  chatId: string;
  updatedAt: string | null;
}

export interface StoredWebPushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  deviceLabel?: string;
  createdAt: string;
}

export function sanitizeTelegramBotToken(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return /^\d{6,15}:[A-Za-z0-9_-]{25,60}$/.test(trimmed) ? trimmed : '';
}

export function sanitizeTelegramChatId(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const trimmed = String(raw).trim();
  return /^-?\d{5,20}$|^@[a-zA-Z0-9_]{5,32}$/.test(trimmed) ? trimmed : '';
}

export function getTelegramBotId(token: string): string {
  const colonIdx = token.indexOf(':');
  return colonIdx > 0 ? token.slice(0, colonIdx).trim() : '';
}

export function isSameAsTelegramBotId(token: string, chatId: string): boolean {
  const botId = getTelegramBotId(token);
  return Boolean(botId && chatId && chatId.trim() === botId);
}

export function maskTelegramBotToken(token: string): string {
  if (!token) return '';
  const colonIdx = token.indexOf(':');
  if (colonIdx <= 0) return '••••••';
  const prefix = token.slice(0, colonIdx);
  const tail = token.slice(-4);
  return `${prefix}:•••••${tail}`;
}

export function saveTelegramConfigFile(filePath: string, config: StoredTelegramConfig): void {
  try {
    writeJsonAtomic(filePath, config, true);
  } catch (err) {
    console.error('[TurfProb RV] Failed to persist telegram config:', err);
  }
}

export function loadTelegramConfigFile(filePath: string): StoredTelegramConfig {
  const envToken = sanitizeTelegramBotToken(process.env.TELEGRAM_BOT_TOKEN);
  const rawEnvChatId = sanitizeTelegramChatId(process.env.TELEGRAM_CHAT_ID);
  const envChatId =
    rawEnvChatId && !isSameAsTelegramBotId(envToken, rawEnvChatId) ? rawEnvChatId : '';

  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<StoredTelegramConfig>;
      const botToken = sanitizeTelegramBotToken(parsed.botToken) || envToken;
      let chatId = sanitizeTelegramChatId(parsed.chatId);
      let cleanedOrHealed = false;
      if (isSameAsTelegramBotId(botToken, chatId)) {
        chatId = '';
        cleanedOrHealed = true;
      }
      if (!chatId && envChatId && !isSameAsTelegramBotId(botToken, envChatId)) {
        chatId = envChatId;
        cleanedOrHealed = true;
      }
      const userDisabled = parsed.userDisabled === true;
      const canEnable = Boolean(botToken && chatId && !isSameAsTelegramBotId(botToken, chatId));
      const enabled =
        canEnable && !userDisabled && (parsed.enabled === true || Boolean(envToken && envChatId));
      const next: StoredTelegramConfig = {
        enabled,
        userDisabled,
        botToken,
        chatId,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      };
      if (cleanedOrHealed || (enabled && parsed.enabled !== true)) {
        saveTelegramConfigFile(filePath, next);
      }
      return next;
    }
  } catch {
    // ignore corrupted telegram config
  }

  if (envToken) {
    const canEnable = Boolean(envChatId && !isSameAsTelegramBotId(envToken, envChatId));
    const next: StoredTelegramConfig = {
      enabled: canEnable && process.env.TELEGRAM_ENABLED !== 'false',
      userDisabled: false,
      botToken: envToken,
      chatId: envChatId,
      updatedAt: new Date().toISOString(),
    };
    saveTelegramConfigFile(filePath, next);
    return next;
  }

  return {
    enabled: false,
    userDisabled: false,
    botToken: '',
    chatId: '',
    updatedAt: null,
  };
}

export async function autoHealTelegramChatId(
  current: StoredTelegramConfig,
  filePath: string,
): Promise<StoredTelegramConfig> {
  const cleanToken = sanitizeTelegramBotToken(current.botToken);
  if (!cleanToken) return current;
  if (current.chatId && !isSameAsTelegramBotId(cleanToken, current.chatId)) return current;

  try {
    const resp = await fetch(`https://api.telegram.org/bot${cleanToken}/getUpdates?limit=25`, {
      signal: AbortSignal.timeout(8000),
    });
    const json = (await resp.json().catch(() => null)) as {
      ok?: boolean;
      result?: Array<{
        message?: {
          from?: { id?: number | string; is_bot?: boolean };
          chat?: { id?: number | string };
        };
        my_chat_member?: {
          chat?: { id?: number | string };
        };
      }>;
    } | null;
    if (!resp.ok || !json?.ok || !Array.isArray(json.result)) return current;

    const botId = getTelegramBotId(cleanToken);
    const entries = [...json.result].reverse();
    for (const item of entries) {
      const c = item?.message?.chat || item?.my_chat_member?.chat;
      if (!c || c.id === undefined) continue;
      const cid = sanitizeTelegramChatId(c.id);
      if (!cid || cid === botId) continue;
      if (item?.message?.from?.is_bot && String(item.message.from.id) === cid) continue;
      const updated: StoredTelegramConfig = {
        enabled: current.userDisabled !== true,
        userDisabled: Boolean(current.userDisabled),
        botToken: cleanToken,
        chatId: cid,
        updatedAt: new Date().toISOString(),
      };
      saveTelegramConfigFile(filePath, updated);
      console.log(`[TurfProb RV] Telegram Chat ID auto-détecté (${cid}), alertes actives=${updated.enabled}`);
      return updated;
    }
  } catch {
    // ignore transient network failure at boot
  }
  return current;
}

export function saveWebPushStoreFile(
  filePath: string,
  vapidKeys: { publicKey: string; privateKey: string } | null,
  subscriptions: StoredWebPushSubscription[],
): void {
  if (!vapidKeys) return;
  try {
    writeJsonAtomic(filePath, { vapidKeys, subscriptions }, true);
  } catch (err) {
    console.error('[TurfProb RV] Failed to persist web push store:', err);
  }
}

export function initWebPushStoreFromFile(filePath: string): {
  vapidKeys: { publicKey: string; privateKey: string };
  subscriptions: StoredWebPushSubscription[];
} {
  const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
  const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();
  let loadedSubs: StoredWebPushSubscription[] = [];
  let loadedKeys: { publicKey: string; privateKey: string } | null = null;

  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
        vapidKeys?: { publicKey?: string; privateKey?: string };
        subscriptions?: StoredWebPushSubscription[];
      };
      if (parsed.vapidKeys?.publicKey && parsed.vapidKeys?.privateKey) {
        loadedKeys = {
          publicKey: parsed.vapidKeys.publicKey,
          privateKey: parsed.vapidKeys.privateKey,
        };
      }
      if (Array.isArray(parsed.subscriptions)) {
        loadedSubs = parsed.subscriptions.filter(
          (s) =>
            s &&
            typeof s.endpoint === 'string' &&
            s.endpoint.startsWith('https://') &&
            s.keys &&
            typeof s.keys.p256dh === 'string' &&
            typeof s.keys.auth === 'string',
        );
      }
    }
  } catch {
    // ignore corrupted file
  }

  const vapidKeys =
    envPub && envPriv
      ? { publicKey: envPub, privateKey: envPriv }
      : loadedKeys ?? webPush.generateVAPIDKeys();
  webPush.setVapidDetails('mailto:notifications@probqg.app', vapidKeys.publicKey, vapidKeys.privateKey);
  if (!loadedKeys || (envPub && envPriv)) {
    saveWebPushStoreFile(filePath, vapidKeys, loadedSubs);
  }
  return { vapidKeys, subscriptions: loadedSubs };
}

export function loadOrProvisionCronSecretFile(
  filePath: string,
  cachedSecret: string | null,
): { secret: string; managedByEnv: boolean; nextCached: string | null } {
  const envSecret = process.env.CRON_SECRET?.trim();
  if (envSecret && envSecret.length >= 12) {
    return { secret: envSecret, managedByEnv: true, nextCached: cachedSecret };
  }
  if (cachedSecret) {
    return { secret: cachedSecret, managedByEnv: false, nextCached: cachedSecret };
  }
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { secret?: unknown };
      if (typeof parsed.secret === 'string' && parsed.secret.trim().length >= 16) {
        const s = parsed.secret.trim();
        return { secret: s, managedByEnv: false, nextCached: s };
      }
    }
  } catch {
    // regenerate if corrupted
  }
  const generated = crypto.randomBytes(24).toString('hex');
  try {
    writeJsonAtomic(filePath, { secret: generated, createdAt: new Date().toISOString() }, true);
  } catch (err) {
    console.error('[TurfProb RV] Failed to persist cron secret:', err);
  }
  return { secret: generated, managedByEnv: false, nextCached: generated };
}

export function rotateRuntimeCronSecretFile(filePath: string): string {
  const generated = crypto.randomBytes(24).toString('hex');
  writeJsonAtomic(filePath, { secret: generated, rotatedAt: new Date().toISOString() }, true);
  return generated;
}

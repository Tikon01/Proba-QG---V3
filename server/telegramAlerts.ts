import type { BetFormat } from '../src/types/turf.ts';
import { ENGINE_PMU_FORMATS } from '../src/lib/pmuRules.ts';

const VALID_FORMATS = new Set<string>(ENGINE_PMU_FORMATS);

export function parseTelegramAlertFormats(raw: string | undefined): BetFormat[] {
  if (!raw) return [];
  const seen = new Set<BetFormat>();
  for (const part of raw.split(',')) {
    const value = part.trim().toUpperCase();
    if (VALID_FORMATS.has(value)) seen.add(value as BetFormat);
  }
  return [...seen];
}

export function isTelegramAlertFormatAllowed(
  format: BetFormat,
  allowed: readonly BetFormat[],
): boolean {
  return allowed.length === 0 || allowed.includes(format);
}

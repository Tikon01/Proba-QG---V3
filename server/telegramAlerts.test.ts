import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isTelegramAlertFormatAllowed, parseTelegramAlertFormats } from './telegramAlerts.ts';

describe('parseTelegramAlertFormats', () => {
  it('retourne une liste vide si la variable est absente', () => {
    assert.deepEqual(parseTelegramAlertFormats(undefined), []);
    assert.deepEqual(parseTelegramAlertFormats(''), []);
  });

  it('parse les formats valides en majuscules', () => {
    assert.deepEqual(
      parseTelegramAlertFormats('simple_gagnant, SIMPLE_PLACE ,COUPLE_GAGNANT'),
      ['SIMPLE_GAGNANT', 'SIMPLE_PLACE', 'COUPLE_GAGNANT'],
    );
  });

  it('ignore les valeurs invalides et les doublons', () => {
    assert.deepEqual(parseTelegramAlertFormats('SIMPLE_GAGNANT,FOO,SIMPLE_GAGNANT'), [
      'SIMPLE_GAGNANT',
    ]);
  });
});

describe('isTelegramAlertFormatAllowed', () => {
  it('autorise tout si la liste est vide', () => {
    assert.equal(isTelegramAlertFormatAllowed('QUINTE', []), true);
  });

  it('filtre selon la liste des formats alertés', () => {
    const allowed = parseTelegramAlertFormats(
      'SIMPLE_GAGNANT,SIMPLE_PLACE,COUPLE_GAGNANT,COUPLE_PLACE',
    );
    assert.equal(isTelegramAlertFormatAllowed('SIMPLE_GAGNANT', allowed), true);
    assert.equal(isTelegramAlertFormatAllowed('COUPLE_PLACE', allowed), true);
    assert.equal(isTelegramAlertFormatAllowed('QUINTE', allowed), false);
    assert.equal(isTelegramAlertFormatAllowed('TRIO', allowed), false);
  });
});

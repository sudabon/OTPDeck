import { describe, expect, test } from 'vitest';
import type { ImportErrorCode } from '../../src/core/manualInput';
import {
  formatDuplicateEntryWarning,
  formatNotTotpQrMessage,
  IMPORT_ERROR_MESSAGES,
  importErrorMessage,
} from '../../src/ui/importMessages';

const ALL_CODES: ImportErrorCode[] = [
  'NOT_OTPAUTH',
  'HOTP_UNSUPPORTED',
  'UNSUPPORTED_OTP_TYPE',
  'MISSING_SECRET',
  'INVALID_SECRET',
  'INVALID_ALGORITHM',
  'INVALID_DIGITS',
  'INVALID_PERIOD',
  'INVALID_URI',
  'BASE32_INVALID_CHAR',
  'BASE32_INVALID_FORMAT',
];

describe('importMessages (5.1)', () => {
  test('すべての ImportErrorCode に対応する非空の固定文言がある', () => {
    expect(Object.keys(IMPORT_ERROR_MESSAGES).sort()).toEqual([...ALL_CODES].sort());
    for (const code of ALL_CODES) {
      const msg = importErrorMessage(code);
      expect(typeof msg).toBe('string');
      expect(msg.length).toBeGreaterThan(0);
    }
    // 入力値を差し込む引数を受け取らないこと
    expect(importErrorMessage.length).toBe(1);
  });

  test('A2・A3 の仕様文言と一致する', () => {
    expect(importErrorMessage('NOT_OTPAUTH')).toBe('otpauth URI ではありません');
    expect(importErrorMessage('HOTP_UNSUPPORTED')).toBe('HOTPは未対応です');
    expect(importErrorMessage('UNSUPPORTED_OTP_TYPE')).toBe('TOTP 以外の種類は未対応です');
    expect(importErrorMessage('MISSING_SECRET')).toBe('シークレットがありません');
    expect(importErrorMessage('INVALID_SECRET')).toBe('シークレットが正しくありません');
    expect(importErrorMessage('INVALID_ALGORITHM')).toBe('アルゴリズムが未対応です');
    expect(importErrorMessage('INVALID_DIGITS')).toBe('桁数が未対応です');
    expect(importErrorMessage('INVALID_PERIOD')).toBe('周期が正しくありません');
    expect(importErrorMessage('INVALID_URI')).toBe('URI の形式が正しくありません');
    expect(importErrorMessage('BASE32_INVALID_CHAR')).toBe('Base32 で使えない文字が含まれています');
    expect(importErrorMessage('BASE32_INVALID_FORMAT')).toBe(
      'シークレットの形式が正しくありません',
    );
  });

  test('重複警告と TOTP 以外の QR 文言を正しく整形する', () => {
    expect(formatDuplicateEntryWarning('サービスA / prod / admin')).toBe(
      '既に『サービスA / prod / admin』として登録済みです',
    );
    expect(formatNotTotpQrMessage('https://example.com/very/long/')).toBe(
      'TOTP用のQRコードではありません: https://example.com/very/long/',
    );
    expect(formatNotTotpQrMessage('')).toBe('TOTP用のQRコードではありません');
  });
});

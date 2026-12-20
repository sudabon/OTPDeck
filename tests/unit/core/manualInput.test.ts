import { describe, expect, test } from 'vitest';
import {
  classifyManualInput,
  prenormalizeBase32Input,
  type ImportErrorCode,
} from '../../../src/core/manualInput';

describe('prenormalizeBase32Input', () => {
  test('空白・改行・ハイフン・= を除去して大文字化する', () => {
    expect(prenormalizeBase32Input('jbsw-y3dp\r\nehpk 3pxp==')).toBe('JBSWY3DPEHPK3PXP');
    expect(prenormalizeBase32Input('a=b-c\td')).toBe('ABCD');
  });
});

describe('classifyManualInput', () => {
  test.each<[name: string, input: string]>([
    ['空文字', ''],
    ['空白と改行のみ', '   \n\t\r\n  '],
  ])('空入力: %s', (_name, input) => {
    expect(classifyManualInput(input)).toEqual({ kind: 'empty' });
  });

  test('TOTP の URI 1行を解析する', () => {
    const res = classifyManualInput(
      '  otpauth://totp/ACME%20Co:john@example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME%20Co  ',
    );
    expect(res).toEqual({
      kind: 'uri',
      parsed: {
        otp: {
          secret: 'JBSWY3DPEHPK3PXP',
          algorithm: 'SHA1',
          digits: 6,
          period: 30,
        },
        issuer: 'ACME Co',
        account: 'john@example.com',
      },
    });
  });

  test('大文字の OTPAUTH://TOTP/ も URI として解析する', () => {
    const res = classifyManualInput('OTPAUTH://TOTP/test?secret=JBSWY3DPEHPK3PXP');
    expect(res.kind).toBe('uri');
  });

  test.each<[name: string, input: string]>([
    [
      'otpauth://totp/ 3行',
      [
        'otpauth://totp/A:u1?secret=JBSWY3DPEHPK3PXP',
        'otpauth://totp/B:u2?secret=GEZDGNBVGY3TQOJQ',
        'otpauth://totp/C:u3?secret=MFRGGZDFMZTWQ2LK',
      ].join('\n'),
    ],
    [
      'A1: 他の行が混ざった複数行',
      ['hello world', 'otpauth://totp/A:u1?secret=JBSWY3DPEHPK3PXP'].join('\n'),
    ],
    [
      '大文字 OTPAUTH:// を含む複数行',
      ['OTPAUTH://TOTP/A:u1?secret=JBSWY3DPEHPK3PXP', 'invalid line'].join('\r\n'),
    ],
  ])('複数行の一括取り込み判定: %s', (_name, input) => {
    expect(classifyManualInput(input)).toEqual({ kind: 'bulk', text: input });
  });

  test.each<[name: string, input: string, expectedCode: ImportErrorCode]>([
    ['HOTP の URI 1行', 'otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=0', 'HOTP_UNSUPPORTED'],
    ['TOTP・HOTP 以外の種類', 'otpauth://steam/x?secret=JBSWY3DPEHPK3PXP', 'UNSUPPORTED_OTP_TYPE'],
    ['otpauth:// のみ', 'otpauth://', 'INVALID_URI'],
    ['シークレットなし', 'otpauth://totp/x?issuer=A', 'MISSING_SECRET'],
    ['シークレット不正', 'otpauth://totp/x?secret=INVALID!1', 'INVALID_SECRET'],
    [
      'アルゴリズム未対応',
      'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5',
      'INVALID_ALGORITHM',
    ],
    ['桁数未対応', 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=10', 'INVALID_DIGITS'],
    ['周期不正', 'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=0', 'INVALID_PERIOD'],
    ['ラベルのエンコード不正', 'otpauth://totp/%ZZ?secret=JBSWY3DPEHPK3PXP', 'INVALID_URI'],
    ['otpauth-migration URI', 'otpauth-migration://offline?data=abc', 'NOT_OTPAUTH'],
    ['その他の URL', 'https://example.com/setup', 'NOT_OTPAUTH'],
    ['Base32 不正文字', 'JBSW1!Y3DP', 'BASE32_INVALID_CHAR'],
    ['Base32 長さ不正（余り1）', 'JBSWY3DPA', 'BASE32_INVALID_FORMAT'],
    ['Base32 端数ビット不正（A2）', 'AB', 'BASE32_INVALID_FORMAT'],
    ['区切り文字のみ', '--- ===', 'BASE32_INVALID_FORMAT'],
  ])('エラー判定: %s -> %s', (_name, input, expectedCode) => {
    expect(classifyManualInput(input)).toEqual({ kind: 'error', reasonCode: expectedCode });
  });

  test.each<
    [name: string, input: string, expectedSecret: string, expectedWarning?: 'SHORT_SECRET']
  >([
    ['空白・小文字を含む Base32', 'jbsw y3dp ehpk 3pxp', 'JBSWY3DPEHPK3PXP', undefined],
    ['ハイフン・=・改行を含む Base32', 'jbsw-y3dp\nehpk-3pxp==', 'JBSWY3DPEHPK3PXP', undefined],
    ['8文字の短いシークレット（警告あり）', 'JBSWY3DP', 'JBSWY3DP', 'SHORT_SECRET'],
    ['16文字ちょうどのシークレット（警告なし）', 'JBSWY3DPEHPK3PXP', 'JBSWY3DPEHPK3PXP', undefined],
  ])('Base32 シークレット: %s', (_name, input, expectedSecret, expectedWarning) => {
    const res = classifyManualInput(input);
    expect(res).toEqual({
      kind: 'secret',
      otp: {
        secret: expectedSecret,
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
      },
      ...(expectedWarning ? { warning: expectedWarning } : {}),
    });
  });
});

import { describe, expect, test } from 'vitest';
import { classifyQrContent, truncateQrPreview } from '../../../src/core/qrContent';

describe('truncateQrPreview', () => {
  test('URL 等の長い文字列は先頭30文字で切る', () => {
    expect(truncateQrPreview('https://example.com/very/long/path/to/some/resource')).toBe(
      'https://example.com/very/long/',
    );
  });

  test('otpauth で始まる内容は ? より前だけを取り、さらに30文字上限をかける', () => {
    expect(truncateQrPreview('otpauth://steam/a?secret=ABCDEFGH')).toBe('otpauth://steam/a');
    expect(
      truncateQrPreview('OTPAUTH://custom-very-long-provider/account-name?secret=SECRET'),
    ).toBe('OTPAUTH://custom-very-long-pro');
  });

  test('短い文字列はそのまま返す', () => {
    expect(truncateQrPreview('  hello  ')).toBe('hello');
  });
});

describe('classifyQrContent', () => {
  test('TOTP の QR を正常に解析する', () => {
    const res = classifyQrContent('otpauth://totp/ACME:john?secret=JBSWY3DPEHPK3PXP&issuer=ACME');
    expect(res).toEqual({
      kind: 'totp',
      parsed: {
        otp: {
          secret: 'JBSWY3DPEHPK3PXP',
          algorithm: 'SHA1',
          digits: 6,
          period: 30,
        },
        issuer: 'ACME',
        account: 'john',
      },
    });
  });

  test('HOTP の QR は hotp として分類する', () => {
    expect(classifyQrContent('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=0')).toEqual({
      kind: 'hotp',
    });
    expect(classifyQrContent('OTPAUTH://HOTP/x?secret=JBSWY3DPEHPK3PXP')).toEqual({
      kind: 'hotp',
    });
  });

  test('解析できない TOTP の QR は理由コード付きで totp_error に分類する', () => {
    expect(classifyQrContent('otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=10')).toEqual({
      kind: 'totp_error',
      reasonCode: 'INVALID_DIGITS',
    });
    expect(classifyQrContent('otpauth://totp/x?issuer=ACME')).toEqual({
      kind: 'totp_error',
      reasonCode: 'MISSING_SECRET',
    });
    expect(classifyQrContent('otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=0')).toEqual({
      kind: 'totp_error',
      reasonCode: 'INVALID_PERIOD',
    });
  });

  test('URL の QR は other として先頭30文字を返す', () => {
    expect(classifyQrContent('https://example.com/very/long/path/to/some/resource')).toEqual({
      kind: 'other',
      preview: 'https://example.com/very/long/',
    });
  });

  test('TOTP 以外の otpauth 系の QR は ? より前だけを preview に返す', () => {
    const res = classifyQrContent('otpauth://steam/a?secret=ABCDEFGH');
    expect(res).toEqual({
      kind: 'other',
      preview: 'otpauth://steam/a',
    });
    if (res.kind === 'other') {
      expect(res.preview).not.toContain('ABCDEFGH');
    }
  });
});

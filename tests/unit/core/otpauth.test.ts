import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { encodeBase32 } from '../../../src/core/base32';
import { buildOtpauth, parseOtpauth } from '../../../src/core/otpauth';
import type { Algorithm, OtpParams } from '../../../src/core/types';

describe('parseOtpauth', () => {
  test('SPEC.md の正常系 4 件と未知パラメータ・大文字・前後改行を解析できる', () => {
    expect(
      parseOtpauth(
        'otpauth://totp/ACME%20Co:john@example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME%20Co',
      ),
    ).toEqual({
      ok: true,
      value: {
        issuer: 'ACME Co',
        account: 'john@example.com',
        otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      },
    });

    expect(parseOtpauth('otpauth://totp/john?secret=jbswy3dpehpk3pxp')).toEqual({
      ok: true,
      value: {
        account: 'john',
        otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      },
    });

    expect(parseOtpauth('otpauth://totp/Old:john?secret=JBSWY3DPEHPK3PXP&issuer=New')).toEqual({
      ok: true,
      value: {
        issuer: 'New',
        account: 'john',
        otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      },
    });

    expect(
      parseOtpauth('otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=sha256&digits=8&period=60'),
    ).toEqual({
      ok: true,
      value: {
        account: 'x',
        otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA256', digits: 8, period: 60 },
      },
    });

    expect(
      parseOtpauth(
        'otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&image=https%3A%2F%2Fexample.com%2Flogo.png',
      ),
    ).toEqual({
      ok: true,
      value: {
        account: 'x',
        otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      },
    });

    expect(parseOtpauth('\n  OTPAUTH://TOTP/x?secret=JBSWY3DPEHPK3PXP \r\n')).toEqual({
      ok: true,
      value: {
        account: 'x',
        otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      },
    });
  });

  test.each([
    ['otpauth://totp/x?issuer=A', 'MISSING_SECRET'],
    ['otpauth://totp/x?secret=', 'MISSING_SECRET'],
    ['otpauth://totp/x?secret=JBSW1!', 'INVALID_SECRET'],
    ['otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5', 'INVALID_ALGORITHM'],
    ['otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=10', 'INVALID_DIGITS'],
    ['otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=abc', 'INVALID_DIGITS'],
    ['otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=0', 'INVALID_PERIOD'],
    ['otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=-30', 'INVALID_PERIOD'],
    ['otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=1.5', 'INVALID_PERIOD'],
    ['otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=abc', 'INVALID_PERIOD'],
    ['otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=0', 'UNSUPPORTED_TYPE'],
    ['https://example.com', 'NOT_OTPAUTH'],
    ['otpauth-migration://offline?data=abc', 'NOT_OTPAUTH'],
    ['otpauth://totp/%E0%A4?secret=JBSWY3DPEHPK3PXP', 'INVALID_LABEL'],
  ] as const)('エラー種別: %s -> %s', (uri, expectedCode) => {
    const res = parseOtpauth(uri);
    expect(res).toEqual({ ok: false, error: { code: expectedCode } });
    expect(JSON.stringify(res)).not.toContain('JBSWY3DPEHPK3PXP');
    expect(JSON.stringify(res)).not.toContain('JBSW1!');
  });

  test('複数の誤りがあるときは design.md D5 の検査順で最初のエラーを返す', () => {
    // UNSUPPORTED_TYPE beats INVALID_LABEL / MISSING_SECRET
    expect(parseOtpauth('otpauth://hotp/%E0%A4?digits=10')).toEqual({
      ok: false,
      error: { code: 'UNSUPPORTED_TYPE' },
    });
    // INVALID_LABEL beats MISSING_SECRET
    expect(parseOtpauth('otpauth://totp/%E0%A4?digits=10')).toEqual({
      ok: false,
      error: { code: 'INVALID_LABEL' },
    });
    // MISSING_SECRET beats INVALID_ALGORITHM / INVALID_DIGITS / INVALID_PERIOD
    expect(parseOtpauth('otpauth://totp/x?algorithm=MD5&digits=10&period=0')).toEqual({
      ok: false,
      error: { code: 'MISSING_SECRET' },
    });
    // INVALID_SECRET beats INVALID_ALGORITHM
    expect(parseOtpauth('otpauth://totp/x?secret=JBSW1!&algorithm=MD5')).toEqual({
      ok: false,
      error: { code: 'INVALID_SECRET' },
    });
    // INVALID_ALGORITHM beats INVALID_DIGITS / INVALID_PERIOD
    expect(
      parseOtpauth('otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&algorithm=MD5&digits=10&period=0'),
    ).toEqual({
      ok: false,
      error: { code: 'INVALID_ALGORITHM' },
    });
    // INVALID_DIGITS beats INVALID_PERIOD
    expect(parseOtpauth('otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&digits=10&period=0')).toEqual({
      ok: false,
      error: { code: 'INVALID_DIGITS' },
    });
  });
});

describe('buildOtpauth', () => {
  test('issuer と account を含む URI を規定形式で生成する', () => {
    const uri = buildOtpauth(
      { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      { issuer: 'ACME Co', account: 'john@example.com' },
    );
    expect(uri.startsWith('otpauth://totp/')).toBe(true);
    expect(uri).toContain('secret=JBSWY3DPEHPK3PXP');
    expect(uri).toContain('issuer=ACME%20Co');
    expect(uri).toContain('algorithm=SHA1');
    expect(uri).toContain('digits=6');
    expect(uri).toContain('period=30');

    expect(parseOtpauth(uri)).toEqual({
      ok: true,
      value: {
        issuer: 'ACME Co',
        account: 'john@example.com',
        otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      },
    });
  });

  test('パディングを含むシークレットから = を含まない URI を生成する', () => {
    const uri = buildOtpauth(
      { secret: 'mzxw6===', algorithm: 'SHA1', digits: 6, period: 30 },
      { account: 'foo' },
    );
    expect(uri).toContain('secret=MZXW6&');
    expect(uri).not.toContain('MZXW6=');
  });

  test('issuer や account に : を含んでも往復で壊れない', () => {
    const otp: OtpParams = {
      secret: 'JBSWY3DPEHPK3PXP',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
    };

    const withIssuerColon = buildOtpauth(otp, { issuer: 'AWS: prod', account: 'ops' });
    expect(parseOtpauth(withIssuerColon)).toEqual({
      ok: true,
      value: { issuer: 'AWS: prod', account: 'ops', otp },
    });

    const withAccountColonOnly = buildOtpauth(otp, { account: 'user:admin' });
    expect(parseOtpauth(withAccountColonOnly)).toEqual({
      ok: true,
      value: { account: 'user:admin', otp },
    });

    // 外部サービスが区切りを %3A でエンコードした場合、クエリの issuer と一致する接頭辞に限って区切る
    expect(parseOtpauth('otpauth://totp/ACME%3Ajohn?secret=JBSWY3DPEHPK3PXP&issuer=ACME')).toEqual({
      ok: true,
      value: { issuer: 'ACME', account: 'john', otp },
    });
    expect(
      parseOtpauth(
        'otpauth://totp/AWS%3A%20prod%3Aops?secret=JBSWY3DPEHPK3PXP&issuer=AWS%3A%20prod',
      ),
    ).toEqual({
      ok: true,
      value: { issuer: 'AWS: prod', account: 'ops', otp },
    });
    // クエリの issuer が無い場合は %3A を account の一部として保つ
    expect(parseOtpauth('otpauth://totp/user%3Aadmin?secret=JBSWY3DPEHPK3PXP')).toEqual({
      ok: true,
      value: { account: 'user:admin', otp },
    });
  });

  test('往復一致: spec の条件を満たす任意の入力で生成 → 解析が元に戻る', () => {
    const trimmedNonEmptyAny = fc
      .string({ minLength: 1, maxLength: 32 })
      .filter((s) => s.trim() === s && s.length > 0);

    const labelArb = fc.oneof(
      // issuer present: issuer and account can contain ':'
      fc.record({
        issuer: trimmedNonEmptyAny,
        account: fc.option(trimmedNonEmptyAny, { nil: undefined }),
      }),
      // issuer absent: account can contain ':' (or be absent)
      fc.record({
        issuer: fc.constant(undefined),
        account: fc.option(trimmedNonEmptyAny, { nil: undefined }),
      }),
    );

    const otpArb: fc.Arbitrary<OtpParams> = fc.record({
      secret: fc.uint8Array({ minLength: 1, maxLength: 64 }).map((b) => encodeBase32(b)),
      algorithm: fc.constantFrom<Algorithm>('SHA1', 'SHA256', 'SHA512'),
      digits: fc.constantFrom<6 | 7 | 8>(6, 7, 8),
      period: fc.integer({ min: 1, max: 3600 }),
    });

    fc.assert(
      fc.property(otpArb, labelArb, (otp, label) => {
        const uri = buildOtpauth(otp, label);
        const parsed = parseOtpauth(uri);
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
          expect(parsed.value.otp).toEqual(otp);
          expect(parsed.value.issuer).toBe(label.issuer);
          expect(parsed.value.account).toBe(label.account);
        }
      }),
    );
  });
});

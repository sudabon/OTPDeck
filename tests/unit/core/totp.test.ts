import { describe, expect, test, vi } from 'vitest';
import { encodeBase32 } from '../../../src/core/base32';
import { counterAt, secondsRemaining, totp } from '../../../src/core/totp';
import type { Algorithm, KeyCache, OtpParams } from '../../../src/core/types';

const encoder = new TextEncoder();

function secretOfLength(len: number): string {
  const seed = '12345678901234567890';
  const repeated = seed.repeat(Math.ceil(len / seed.length)).slice(0, len);
  return encodeBase32(encoder.encode(repeated));
}

const RFC_KEYS: Record<Algorithm, string> = {
  SHA1: secretOfLength(20),
  SHA256: secretOfLength(32),
  SHA512: secretOfLength(64),
};

describe('counterAt & secondsRemaining', () => {
  test('周期 30 秒の境界直前・境界ちょうど・32 ビット超のカウンタ', () => {
    expect(counterAt(30, 29_999)).toBe(0n);
    expect(secondsRemaining(30, 29_999)).toBe(1);

    expect(counterAt(30, 30_000)).toBe(1n);
    expect(secondsRemaining(30, 30_000)).toBe(30);

    expect(counterAt(30, 20_000_000_000 * 1000)).toBe(666_666_666n);
  });
});

describe('totp', () => {
  const rfc6238Vectors: Array<[unixSec: number, algorithm: Algorithm, expected: string]> = [
    [59, 'SHA1', '94287082'],
    [59, 'SHA256', '46119246'],
    [59, 'SHA512', '90693936'],
    [1111111109, 'SHA1', '07081804'],
    [1111111109, 'SHA256', '68084774'],
    [1111111109, 'SHA512', '25091201'],
    [1111111111, 'SHA1', '14050471'],
    [1111111111, 'SHA256', '67062674'],
    [1111111111, 'SHA512', '99943326'],
    [1234567890, 'SHA1', '89005924'],
    [1234567890, 'SHA256', '91819424'],
    [1234567890, 'SHA512', '93441116'],
    [2000000000, 'SHA1', '69279037'],
    [2000000000, 'SHA256', '90698825'],
    [2000000000, 'SHA512', '38618901'],
    [20000000000, 'SHA1', '65353130'],
    [20000000000, 'SHA256', '77737706'],
    [20000000000, 'SHA512', '47863826'],
  ];

  test.each(rfc6238Vectors)(
    'RFC 6238 Appendix B: t=%i %s -> %s',
    async (unixSec, algorithm, expected) => {
      const code = await totp(
        { secret: RFC_KEYS[algorithm], algorithm, digits: 8, period: 30 },
        unixSec * 1000,
      );
      expect(code).toBe(expected);
    },
  );

  test('6 桁と 7 桁、先頭ゼロ埋め', async () => {
    expect(
      await totp({ secret: RFC_KEYS.SHA1, algorithm: 'SHA1', digits: 6, period: 30 }, 59 * 1000),
    ).toBe('287082');
    expect(
      await totp({ secret: RFC_KEYS.SHA1, algorithm: 'SHA1', digits: 7, period: 30 }, 59 * 1000),
    ).toBe('4287082');
    expect(
      await totp(
        { secret: RFC_KEYS.SHA1, algorithm: 'SHA1', digits: 6, period: 30 },
        1111111109 * 1000,
      ),
    ).toBe('081804');
  });

  test('周期 60 秒と周期 30 秒の境界', async () => {
    const p60: OtpParams = {
      secret: 'JBSWY3DPEHPK3PXP',
      algorithm: 'SHA1',
      digits: 6,
      period: 60,
    };
    expect(await totp(p60, 0)).toBe('282760');
    expect(await totp(p60, 59 * 1000)).toBe('282760');

    const p30: OtpParams = {
      secret: 'JBSWY3DPEHPK3PXP',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
    };
    expect(await totp(p30, 29 * 1000)).toBe('282760');
    expect(await totp(p30, 30 * 1000)).toBe('996554');
  });

  test('不正なシークレットではシークレットを漏らさず reject する', async () => {
    const badSecret = 'INVALID1!';
    await expect(
      totp({ secret: badSecret, algorithm: 'SHA1', digits: 6, period: 30 }, 0),
    ).rejects.toThrow();

    try {
      await totp({ secret: badSecret, algorithm: 'SHA1', digits: 6, period: 30 }, 0);
    } catch (err) {
      expect(String(err)).not.toContain(badSecret);
    }
  });

  test('KeyCache により同じ OtpParams では importKey が 1 回だけ呼ばれる', async () => {
    const spy = vi.spyOn(globalThis.crypto.subtle, 'importKey');
    try {
      const cache: KeyCache = new WeakMap();
      const params1: OtpParams = {
        secret: 'JBSWY3DPEHPK3PXP',
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
      };
      const params2: OtpParams = { ...params1 };

      const code1 = await totp(params1, 29 * 1000, cache);
      const code2 = await totp(params1, 30 * 1000, cache);
      expect(spy).toHaveBeenCalledTimes(1);

      const code3 = await totp(params2, 29 * 1000, cache);
      expect(spy).toHaveBeenCalledTimes(2);

      const codeNoCache = await totp(params1, 29 * 1000);
      expect(code1).toBe(codeNoCache);
      expect(code3).toBe(codeNoCache);
      expect(code2).toBe('996554');
    } finally {
      spy.mockRestore();
    }
  });
});

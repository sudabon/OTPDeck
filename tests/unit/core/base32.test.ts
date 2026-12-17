import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { decodeBase32, encodeBase32, normalizeBase32 } from '../../../src/core/base32';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

describe('normalizeBase32', () => {
  test('小文字・空白・ハイフンを正規化する', () => {
    expect(normalizeBase32('jbsw y3dp-ehpk 3pxp')).toEqual({
      ok: true,
      value: 'JBSWY3DPEHPK3PXP',
    });
  });

  test('タブや改行を除去する', () => {
    expect(normalizeBase32('  jbsw\ty3dp\r\nehpk\n3pxp  ')).toEqual({
      ok: true,
      value: 'JBSWY3DPEHPK3PXP',
    });
  });

  test('末尾のパディングを除去する', () => {
    expect(normalizeBase32('MZXW6===')).toEqual({
      ok: true,
      value: 'MZXW6',
    });
  });

  test('途中に = を含む入力は INVALID_CHAR になる', () => {
    expect(normalizeBase32('MZ=XW6')).toEqual({
      ok: false,
      error: { code: 'INVALID_CHAR' },
    });
  });

  test('toUpperCase で ASCII 英字へ変換される非 ASCII 文字を拒否する', () => {
    for (const input of [
      'JBSWY3DPEHPK3Pß',
      'JBSWY3DPEHPK3PXſ',
      'JBSWY3DPEHPK3PXı',
      'JBSWY3DPEHPK3Pﬁ',
    ]) {
      expect(normalizeBase32(input)).toEqual({
        ok: false,
        error: { code: 'INVALID_CHAR' },
      });
    }
  });
});

describe('decodeBase32', () => {
  const rfc4648Vectors: Array<[padded: string, unpadded: string, expected: string]> = [
    ['', '', ''],
    ['MY======', 'MY', 'f'],
    ['MZXQ====', 'MZXQ', 'fo'],
    ['MZXW6===', 'MZXW6', 'foo'],
    ['MZXW6YQ=', 'MZXW6YQ', 'foob'],
    ['MZXW6YTB', 'MZXW6YTB', 'fooba'],
    ['MZXW6YTBOI======', 'MZXW6YTBOI', 'foobar'],
  ];

  test.each(rfc4648Vectors)('RFC 4648 第10節: %s / %s -> %s', (padded, unpadded, expected) => {
    const resPadded = decodeBase32(padded);
    expect(resPadded.ok).toBe(true);
    if (resPadded.ok) {
      expect(decoder.decode(resPadded.value)).toBe(expected);
    }

    const resUnpadded = decodeBase32(unpadded);
    expect(resUnpadded.ok).toBe(true);
    if (resUnpadded.ok) {
      expect(decoder.decode(resUnpadded.value)).toBe(expected);
    }
  });

  test('アルファベット外の文字は INVALID_CHAR になる', () => {
    expect(decodeBase32('JBSW1!')).toEqual({
      ok: false,
      error: { code: 'INVALID_CHAR' },
    });
  });

  test('端数ビットが 0 でない入力は NONZERO_TRAILING_BITS になる', () => {
    expect(decodeBase32('MZ')).toEqual({
      ok: false,
      error: { code: 'NONZERO_TRAILING_BITS' },
    });
  });

  test('生じ得ない長さは INVALID_LENGTH になる', () => {
    expect(decodeBase32('MZX')).toEqual({
      ok: false,
      error: { code: 'INVALID_LENGTH' },
    });
    expect(decodeBase32('M')).toEqual({
      ok: false,
      error: { code: 'INVALID_LENGTH' },
    });
    expect(decodeBase32('MZXW6Y')).toEqual({
      ok: false,
      error: { code: 'INVALID_LENGTH' },
    });
  });
});

describe('encodeBase32', () => {
  test('パディングなしの大文字でエンコードする', () => {
    expect(encodeBase32(encoder.encode(''))).toBe('');
    expect(encodeBase32(encoder.encode('f'))).toBe('MY');
    expect(encodeBase32(encoder.encode('foobar'))).toBe('MZXW6YTBOI');
  });

  test('任意のバイト列でエンコード → デコードが元に戻る', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 0, maxLength: 128 }), (bytes) => {
        const encoded = encodeBase32(bytes);
        expect(encoded).not.toContain('=');
        const decoded = decodeBase32(encoded);
        expect(decoded.ok).toBe(true);
        if (decoded.ok) {
          expect(decoded.value).toEqual(bytes);
        }
      }),
    );
  });
});

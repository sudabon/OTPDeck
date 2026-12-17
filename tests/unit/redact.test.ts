import { describe, expect, test } from 'vitest';
import { redact } from '../../src/core/redact';

const mask = '[REDACTED]';
const uri = 'otpauth://totp/Issuer:alice@example.org?secret=JBSWY3DPEHPK3PXP&issuer=Issuer';

describe('redact', () => {
  test('長大な文字列を部分的に残さず伏せる', () => {
    expect(redact('word '.repeat(24_000) + 'private')).toBe(mask);
  });
  test('発行者、アカウント名、クエリを含む URI 全体を伏せる', () => {
    expect(redact(`input "${uri}" and ${uri.toUpperCase()} end`)).toBe(
      `input "${mask}" and ${mask} end`,
    );
  });

  test('16 文字以上の Base32 はパディングも含めて伏せる', () => {
    expect(redact('xJBSWY3DPEHPK3PXP====y JBSWY3DPEHPK3PX')).toBe(`x${mask}y JBSWY3DPEHPK3PX`);
  });

  test('小文字や空白・ハイフン区切りの Base32 と画像データ URL を伏せ、通常の識別子は保つ', () => {
    expect(redact('secret jbswy3dpehpk3pxp====')).toBe(`secret ${mask}`);
    expect(redact('JBSW Y3DP EHPK 3PXP and jbsw-y3dp-ehpk-3pxp')).toBe(`${mask} and ${mask}`);
    expect(redact('img data:image/png;base64,AAAA end')).toBe(`img ${mask} end`);
    expect(redact('UnsupportedFormatError at createQrCaptureController')).toBe(
      'UnsupportedFormatError at createQrCaptureController',
    );
  });

  test('移行 URI と区切り付きのコードを伏せる', () => {
    expect(redact('otpauth-migration://offline?data=private 123 456 1234 567 1234 5678')).toBe(
      [mask, mask, mask, mask].join(' '),
    );
  });

  test('連続した数字は 6〜8 桁をコードとして伏せる', () => {
    expect(redact('123456 a1234567b 12345678')).toBe(`${mask} a${mask}b ${mask}`);
    expect(redact('12345 123456789 01234567890123456789')).toBe(
      '12345 123456789 01234567890123456789',
    );
  });
});

describe('構造化されたログ', () => {
  test('名前で秘密を判定し、配列とオブジェクトを元の値を変えずに複製する', () => {
    const account = Object.freeze({ label: 'work', totpSecret: 'short', nested: ['123456'] });
    const input = Object.freeze({ accounts: [account, account], count: 2, enabled: true });
    const expected = { label: 'work', totpSecret: mask, nested: [mask] };
    expect(redact(input)).toEqual({ accounts: [expected, expected], count: 2, enabled: true });
    expect(account.totpSecret).toBe('short');
    expect(account.nested).toEqual(['123456']);
  });

  test.each([
    'secretBytes',
    'masterPassword',
    'passPhraseHint',
    'otpAuthText',
    'URIString',
    'imageDataUrl',
    'qrImage',
    'wrappedDEK',
    'kekId',
    'oneTimeCode',
    'apiKEY',
  ])('%s の内容にかかわらず値を伏せる', (key) => {
    expect(redact({ [key]: { data: 'short' }, codeLabel: 'ok' })).toEqual({
      [key]: mask,
      codeLabel: 'ok',
    });
  });

  test('数値のコードも伏せる', () => {
    expect(redact([123456, 12345678n, 42])).toEqual([mask, mask, 42]);
  });

  test('例外のメッセージ、スタック、原因をたどる', () => {
    const cause = new Error('bad 012345');
    const error = new Error(`invalid ${uri}`, { cause });
    error.stack = `Error: ${uri}\n at JBSWY3DPEHPK3PXP`;
    expect(redact(error)).toMatchObject({
      name: 'Error',
      message: `invalid ${mask}`,
      stack: `Error: ${mask}\n at ${mask}`,
      cause: { message: `bad ${mask}` },
    });
    expect(error.message).toContain(uri);
  });

  test('バイナリと鍵は種類だけを出す', async () => {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
    ]);
    const bytes = new Uint8Array([1, 2, 3]);
    expect(redact([bytes.buffer, bytes, new DataView(bytes.buffer), key])).toEqual([
      '[ArrayBuffer]',
      '[Uint8Array]',
      '[DataView]',
      '[CryptoKey]',
    ]);
  });

  test('循環参照、深い入れ子、読み取れない値は打ち切る', () => {
    const cycle: unknown[] = [];
    cycle.push(cycle);
    expect(redact(cycle)).toEqual([mask]);
    let deep: unknown = 'unreachable';
    for (let i = 0; i < 1000; i++) deep = { child: deep };
    expect(JSON.stringify(redact(deep))).not.toContain('unreachable');
    const proxy = Proxy.revocable({}, {});
    proxy.revoke();
    expect(redact(proxy.proxy)).toBe(mask);
  });
});

import fc from 'fast-check';
import { expect, test } from 'vitest';
import { fromBase64, toBase64 } from '../../src/crypto/base64';
import { DEFAULT_KDF_ITERATIONS, deriveKek } from '../../src/crypto/kdf';

test('Base64 は空配列、端数、大きな配列でも往復できる', () => {
  for (const length of [0, 1, 2, 3, 65537, 98304]) {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: length, maxLength: length }), (bytes) => {
        const s = toBase64(bytes);
        expect(s).toBe(Buffer.from(bytes).toString('base64'));
        expect(Buffer.from(fromBase64(s)).equals(bytes)).toBe(true);
      }),
      { numRuns: 5 },
    );
  }
});

test('NFC で等価な入力から取り出し不可の同じ鍵を導出する', async () => {
  expect(DEFAULT_KDF_ITERATIONS).toBe(600_000);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKek(' が ', salt, 1000);
  const other = await deriveKek(' か\u3099 ', salt, 1000);
  expect(key.algorithm).toMatchObject({ name: 'AES-GCM', length: 256 });
  await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
  const params = { name: 'AES-GCM', iv: crypto.getRandomValues(new Uint8Array(12)) };
  const encrypted = await crypto.subtle.encrypt(params, key, salt);
  expect(new Uint8Array(await crypto.subtle.decrypt(params, other, encrypted))).toEqual(salt);
});

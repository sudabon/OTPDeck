import { expect, test } from 'vitest';

test('Web Crypto と WXT の Chrome MV3 環境を利用できる', async () => {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array());
  expect(digest.byteLength).toBe(32);
  expect(import.meta.env.BROWSER).toBe('chrome');
  expect(Number(import.meta.env.MANIFEST_VERSION)).toBe(3);
});

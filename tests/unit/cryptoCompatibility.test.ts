import { expect, test } from 'vitest';
import { totp } from '../../src/core/totp';
import type { Vault } from '../../src/core/types';
import { decryptBackup } from '../../src/crypto/backupCrypto';
import {
  assertVaultBlob,
  CorruptedVaultError,
  unlockVaultBlob,
} from '../../src/crypto/vaultCrypto';
import backup from '../fixtures/backup-v1.json';
import blob from '../fixtures/vault-v1.json';

// v1 の暗号文は固定する。パスワードの é は分解形で渡し、NFC 正規化も検証する。
const password = 'fixture-v1-e\u0301';

async function checkContent(vault: Vault) {
  expect(vault.schemaVersion).toBe(1);
  expect(vault.nodes.root).toMatchObject({ kind: 'folder', children: ['rfc'] });
  const entry = vault.nodes.rfc;
  expect(entry).toMatchObject({
    kind: 'entry',
    name: '互換性テスト',
    parentId: 'root',
    otp: { secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', algorithm: 'SHA1', digits: 8, period: 30 },
  });
  if (entry?.kind !== 'entry') throw new Error('Missing RFC 6238 entry');
  expect(await totp(entry.otp, 59_000)).toBe('94287082');
}

test('保存済みの v1 ボールトを解除して RFC 6238 のコードを生成できる', async () => {
  assertVaultBlob(blob);
  const { vault, rawDek } = await unlockVaultBlob(blob, password);
  rawDek.fill(0);
  await checkContent(vault);
});

test('保存済みの v1 バックアップを復元して RFC 6238 のコードを生成できる', async () => {
  const result = await decryptBackup(JSON.stringify(backup), password);
  if (!result.ok) throw new Error(result.error);
  await checkContent(result.value);
});

test.each([
  { kdf: null },
  { kdf: { ...blob.kdf, hash: 'SHA-1' } },
  { kdf: { ...blob.kdf, iterations: 0 } },
  { kdf: { ...blob.kdf, iterations: 1.5 } },
  { kdf: { ...blob.kdf, iterations: 2 ** 32 } },
  { kdf: { ...blob.kdf, salt: 0 } },
  { data: undefined },
  { data: { ct: '' } },
  { wrappedKey: null },
  { wrappedKey: { ct: '' } },
  { rev: undefined },
  { rev: 0 },
  { updatedAt: 'invalid' },
])('v1 ボールトの構造の破損を検出する (%#)', (change) => {
  expect(() => assertVaultBlob({ ...blob, ...change })).toThrow(CorruptedVaultError);
});

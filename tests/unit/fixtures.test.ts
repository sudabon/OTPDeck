import { expect, test } from 'vitest';
import { decodeBase32 } from '../../src/core/base32';
import { checkInvariants, countEntries } from '../../src/core/tree';
import { ROOT_ID, type FolderNode } from '../../src/core/types';
import { createScaleVault, createSmallVault, KNOWN_TEST_SECRET } from '../fixtures/vaults';

test('125件フィクスチャは 5サービス × 5環境 × 5ロール で不変条件を満たす', () => {
  const vault = createScaleVault();

  expect(checkInvariants(vault)).toEqual([]);
  expect(countEntries(vault, ROOT_ID)).toBe(125);

  const envFolders = Object.values(vault.nodes).filter(
    (n): n is FolderNode => n.kind === 'folder' && n.envTag !== undefined,
  );
  expect(envFolders).toHaveLength(25);

  const entries = Object.values(vault.nodes).filter((n) => n.kind === 'entry');
  expect(entries).toHaveLength(125);
  for (const entry of entries) {
    expect(decodeBase32(entry.otp.secret).ok).toBe(true);
  }
});

test('既知のシークレットを追加すると126件になり不変条件を満たす', () => {
  const vault = createScaleVault({ knownSecret: KNOWN_TEST_SECRET });
  expect(checkInvariants(vault)).toEqual([]);
  expect(countEntries(vault, ROOT_ID)).toBe(126);
});

test('小さな検証用ボールトが不変条件を満たす', () => {
  const { vault, ids } = createSmallVault();
  expect(checkInvariants(vault)).toEqual([]);
  expect(countEntries(vault, ROOT_ID)).toBe(5);
  expect(vault.nodes[ids.prodAdmin]?.kind).toBe('entry');
});

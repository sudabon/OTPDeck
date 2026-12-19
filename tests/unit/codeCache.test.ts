import { afterEach, expect, test, vi } from 'vitest';
import { trash, updateEntry } from '../../src/core/tree';
import type { EntryNode, OtpParams } from '../../src/core/types';
import { createCodeCache } from '../../src/ui/codeCache';
import { createSmallVault, KNOWN_TEST_SECRET } from '../fixtures/vaults';

afterEach(() => {
  vi.restoreAllMocks();
});

const baseOtp: OtpParams = {
  secret: KNOWN_TEST_SECRET,
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
};

test('同じカウンタでは再計算せず、別カウンタでも同一パラメータなら importKey を再利用する', async () => {
  const importSpy = vi.spyOn(globalThis.crypto.subtle, 'importKey');
  const signSpy = vi.spyOn(globalThis.crypto.subtle, 'sign');
  const cache = createCodeCache();

  const c1a = await cache.getCodeForCounter('e1', baseOtp, 100n, 100n);
  // ボールト再復号でオブジェクト参照が変わっても、値が同じならキャッシュが効く
  const c1b = await cache.getCodeForCounter('e1', { ...baseOtp }, 100n, 100n);
  expect(c1a).toBe(c1b);
  expect(importSpy).toHaveBeenCalledTimes(1);
  expect(signSpy).toHaveBeenCalledTimes(1);

  // 次のカウンタでは sign のみ呼ばれ importKey は再利用される
  const c2 = await cache.getCodeForCounter('e1', { ...baseOtp }, 101n, 100n);
  expect(c2).not.toBe(c1a);
  expect(importSpy).toHaveBeenCalledTimes(1);
  expect(signSpy).toHaveBeenCalledTimes(2);
  expect(cache.cachedCounters('e1')).toEqual([100n, 101n]);

  // カウンタが 102 に進むと古い 100 が捨てられ、最大2件に保たれる
  await cache.getCodeForCounter('e1', baseOtp, 102n, 101n);
  expect(cache.cachedCounters('e1')).toEqual([101n, 102n]);
  expect(cache.peekCodeForCounter('e1', baseOtp, 100n)).toBeUndefined();
  expect(cache.peekCodeForCounter('e1', baseOtp, 101n)).toBe(c2);
});

test('シークレット等のパラメータ変更でキャッシュと鍵を無効化して新しいコードを返す', async () => {
  const importSpy = vi.spyOn(globalThis.crypto.subtle, 'importKey');
  const cache = createCodeCache();

  const before = await cache.getCodeForCounter('e1', baseOtp, 100n, 100n);
  const changedOtp: OtpParams = { ...baseOtp, secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' };
  const after = await cache.getCodeForCounter('e1', changedOtp, 100n, 100n);

  expect(after).not.toBe(before);
  expect(importSpy).toHaveBeenCalledTimes(2);
});

test('syncWithVault は消えたエントリと変更されたエントリのキャッシュを掃除し、clear は全破棄する', async () => {
  const { vault, ids } = createSmallVault();
  const cache = createCodeCache();

  const prodAdmin = vault.nodes[ids.prodAdmin] as EntryNode;
  const stgAdmin = vault.nodes[ids.stgAdmin] as EntryNode;

  await cache.getCodeAt(prodAdmin.id, prodAdmin.otp, 1_700_000_000_000);
  await cache.getCodeAt(stgAdmin.id, stgAdmin.otp, 1_700_000_000_000);
  expect(cache.entryCount()).toBe(2);

  // prodAdmin のシークレット変更 + stgAdmin をゴミ箱へ
  const updated = updateEntry(vault, ids.prodAdmin, {
    otp: { ...prodAdmin.otp, digits: 8 },
  });
  if (!updated.ok) throw new Error('update failed');
  const trashed = trash(updated.value, [ids.stgAdmin]);
  if (!trashed.ok) throw new Error('trash failed');

  cache.syncWithVault(trashed.value);
  expect(cache.entryCount()).toBe(0);

  // clear で全破棄
  await cache.getCodeAt(prodAdmin.id, prodAdmin.otp, 1_700_000_000_000);
  expect(cache.entryCount()).toBe(1);
  cache.clear();
  expect(cache.entryCount()).toBe(0);
});

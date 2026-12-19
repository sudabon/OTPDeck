import { afterEach, expect, test, vi } from 'vitest';
import { checkInvariants, countEntries } from '../../src/core/tree';
import { ROOT_ID } from '../../src/core/types';
import { seedDevVault } from '../../src/dev/seed';
import { createPanelStore } from '../../src/ui/store';
import { KNOWN_TEST_SECRET } from '../fixtures/vaults';
import { fakeLock, fakeStorage } from './fakeStorage';

afterEach(() => vi.unstubAllGlobals());

test('seedDevVault は 02 の保存経路と 01 のツリー操作で 125件＋既知シークレット1件を保存する', async () => {
  const local = fakeStorage();
  const session = fakeStorage();
  const withLock = fakeLock();
  const store = createPanelStore({
    local,
    session,
    withLock,
    iterations: 1000,
    notify: vi.fn(async () => {}),
  });

  await store.setup('password1234');
  const result = await seedDevVault(store, KNOWN_TEST_SECRET);

  expect(result).toEqual({ totalEntries: 126, addedEntries: 126 });
  const vault = store.getSnapshot().vault!;
  expect(checkInvariants(vault)).toEqual([]);
  expect(countEntries(vault, ROOT_ID)).toBe(126);

  // ロックして再解除しても126件が復元される
  await store.lockNow();
  await store.unlock('password1234');
  expect(countEntries(store.getSnapshot().vault!, ROOT_ID)).toBe(126);
});

test('seedDevVault は不正な Base32 シークレットを拒否する', async () => {
  const local = fakeStorage();
  const session = fakeStorage();
  const withLock = fakeLock();
  const store = createPanelStore({
    local,
    session,
    withLock,
    iterations: 1000,
    notify: vi.fn(async () => {}),
  });

  await store.setup('password1234');
  await expect(seedDevVault(store, '!!!INVALID!!!')).rejects.toThrow();
});

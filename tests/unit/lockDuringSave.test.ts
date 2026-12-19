import { afterEach, expect, test, vi } from 'vitest';
import { createFolder } from '../../src/core/tree';
import { ROOT_ID } from '../../src/core/types';
import { LockedError } from '../../src/storage/vaultRepo';
import { createPanelStore } from '../../src/ui/store';
import { fakeLock, fakeStorage } from './fakeStorage';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function make() {
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'self',
      getURL: (p: string) => 'chrome-extension://self' + p,
      onMessage: { addListener() {}, removeListener() {} },
    },
  });
  const local = fakeStorage();
  const session = fakeStorage();
  const withLock = fakeLock();
  const panel = () =>
    createPanelStore({
      local,
      session,
      withLock,
      iterations: 1000,
      notify: vi.fn(async () => {}),
    });
  return { store: panel(), panel, local };
}

test('decrypt 中にロックされたら保存せず、平文ボールトを状態に戻さない', async () => {
  const { store: a, panel, local } = make();
  await a.setup('test password');
  const b = panel();
  await b.initialize();
  expect(b.getSnapshot().status).toBe('unlocked');

  // a が保存して rev を進めることで、b の mutate 時に latest() が decryptVaultData を呼ぶ状態にする
  await a.repo.mutate((v) => createFolder(v, ROOT_ID, 'from-a'));
  const before = structuredClone(local.values.vault);

  const decrypt = crypto.subtle.decrypt.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'decrypt').mockImplementationOnce(
    async (...args: Parameters<SubtleCrypto['decrypt']>) => {
      b.lockLocal();
      return decrypt(...args);
    },
  );
  const op = vi.fn((v) => createFolder(v, ROOT_ID, 'late'));

  await expect(b.repo.mutate(op)).rejects.toBeInstanceOf(LockedError);
  expect(op).not.toHaveBeenCalled();
  expect(local.values.vault).toEqual(before);
  expect(b.getSnapshot()).toMatchObject({ status: 'locked', vault: null, dek: null });
});

test('encrypt 中にロックされたら保存せず、平文ボールトを状態に戻さない', async () => {
  const { store, local } = make();
  await store.setup('test password');
  const before = structuredClone(local.values.vault);
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, 'encrypt').mockImplementationOnce(
    async (...args: Parameters<SubtleCrypto['encrypt']>) => {
      store.lockLocal();
      return encrypt(...args);
    },
  );
  await expect(store.repo.mutate((v) => createFolder(v, ROOT_ID, 'late'))).rejects.toBeInstanceOf(
    LockedError,
  );
  expect(local.values.vault).toEqual(before);
  expect(store.getSnapshot()).toMatchObject({ status: 'locked', vault: null, dek: null });
});

test('storage への書き込み中にロックされても平文ボールトを状態に戻さない', async () => {
  const { store, local } = make();
  await store.setup('test password');
  const set = local.set.getMockImplementation()!;
  local.set.mockImplementationOnce(async (items) => {
    await set(items);
    store.lockLocal();
  });
  await store.repo.mutate((v) => createFolder(v, ROOT_ID, 'late')).catch(() => {});
  expect(store.getSnapshot()).toMatchObject({ status: 'locked', vault: null, dek: null });
});

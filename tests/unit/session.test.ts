import { afterEach, expect, test, vi } from 'vitest';
import { logger } from '../../src/logging/logger';
import {
  getDek,
  getLastActivityAt,
  lockVault,
  recordActivity,
  saveSession,
} from '../../src/storage/session';
import { fakeLock, fakeStorage } from './fakeStorage';

afterEach(() => vi.unstubAllGlobals());

function installSettings() {
  vi.stubGlobal('chrome', { storage: { local: fakeStorage() } });
}

test('一括保存と操作時刻の更新。ロック中の操作は無視する', async () => {
  installSettings();
  const session = fakeStorage();
  const lock = fakeLock();
  expect(await getDek(session)).toBeNull();
  expect(await getLastActivityAt(session)).toBeNull();
  await recordActivity(session, lock);
  expect(session.set).not.toHaveBeenCalled();
  const raw = crypto.getRandomValues(new Uint8Array(32));
  await saveSession(raw, session, lock);
  expect(session.set).toHaveBeenCalledExactlyOnceWith({
    dek: Buffer.from(raw).toString('base64'),
    lastActivityAt: expect.any(Number),
  });
  expect(await getDek(session)).toEqual(raw);
  const last = Date.now() - 1000;
  session.values.lastActivityAt = last;
  await recordActivity(session, lock);
  expect(await getLastActivityAt(session)).toBeGreaterThan(last);
  expect(session.get).toHaveBeenLastCalledWith('lastActivityAt');
});

test('削除を待ってから通知し、操作と競合しても再ロックしてもセッションは空', async () => {
  installSettings();
  const session = fakeStorage();
  const lock = fakeLock();
  await saveSession(new Uint8Array(32), session, lock);
  const remove = session.remove.getMockImplementation()!;
  session.remove.mockImplementation(async (keys) => {
    await Promise.resolve();
    await remove(keys);
  });
  const notify = vi.fn(async () => {
    expect(session.values).toEqual({});
  });
  await Promise.all([recordActivity(session, lock), lockVault(session, notify, lock)]);
  await lockVault(session, notify, lock);
  expect(session.remove).toHaveBeenCalledWith(['dek', 'lastActivityAt']);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify).toHaveBeenCalledWith({ type: 'VAULT_LOCKED' });
  expect(session.values).toEqual({});
});

test('セッションロック待ちの間に無効になった解除処理は鍵を戻さない', async () => {
  const session = fakeStorage();
  const lock = fakeLock();
  let current = true;
  const saving = saveSession(new Uint8Array(32), session, lock, () => current);
  current = false;
  await saving;
  expect(session.set).not.toHaveBeenCalled();
});

test('自動ロックの判定前に届いた操作は判定に反映される', async () => {
  installSettings();
  const session = fakeStorage();
  const lock = fakeLock();
  const notify = vi.fn(async () => {});
  const last = Date.now() - 1000;
  session.values.lastActivityAt = last;
  await Promise.all([
    recordActivity(session, lock),
    lockVault(session, notify, lock, async () => (await getLastActivityAt(session)) === last),
  ]);
  expect(session.remove).not.toHaveBeenCalled();
  expect(notify).not.toHaveBeenCalled();
});

test('VAULT_LOCKED 通知が失敗しても DEK 削除済みならログに残してロックを完了する', async () => {
  installSettings();
  const session = fakeStorage();
  const lock = fakeLock();
  const error = new Error('broadcast failed');
  const notify = vi.fn(async () => {
    throw error;
  });
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    await saveSession(new Uint8Array(32), session, lock);
    await expect(lockVault(session, notify, lock)).resolves.toBeUndefined();
    expect(session.values).toEqual({});
    expect(notify).toHaveBeenCalledWith({ type: 'VAULT_LOCKED' });
    expect(log).toHaveBeenCalledWith(error);
  } finally {
    log.mockRestore();
  }
});

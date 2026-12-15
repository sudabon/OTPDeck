import { fromBase64, toBase64 } from '../crypto/base64';
import { broadcast } from '../messaging/types';
import { withWebLock, type StorageArea, type WithLock } from './adapter';

// ACTIVITY の読み書きの途中でロックして lastActivityAt だけが復活するのを防ぐ。
const SESSION_LOCK = 'totp-tree-session';

export async function getDek(session: StorageArea = chrome.storage.session) {
  const { dek } = await session.get('dek');
  return typeof dek === 'string' ? fromBase64(dek) : null;
}

export async function getLastActivityAt(session: StorageArea = chrome.storage.session) {
  const { lastActivityAt } = await session.get('lastActivityAt');
  return typeof lastActivityAt === 'number' && Number.isFinite(lastActivityAt)
    ? lastActivityAt
    : null;
}

export function saveSession(
  rawDek: Uint8Array,
  session: StorageArea = chrome.storage.session,
  withLock: WithLock = withWebLock,
  isCurrent = () => true,
) {
  return withLock(SESSION_LOCK, async () => {
    // DEK を置くため、session のアクセスは信頼された拡張コンテキストに限定したままにする。
    if (isCurrent()) await session.set({ dek: toBase64(rawDek), lastActivityAt: Date.now() });
  });
}

export function recordActivity(
  session: StorageArea = chrome.storage.session,
  withLock: WithLock = withWebLock,
) {
  return withLock(SESSION_LOCK, async () => {
    if ((await getLastActivityAt(session)) !== null)
      await session.set({ lastActivityAt: Date.now() });
  });
}

export function lockVault(
  session: StorageArea = chrome.storage.session,
  notify = broadcast,
  withLock: WithLock = withWebLock,
  shouldLock: () => Promise<boolean> = async () => true,
) {
  return withLock(SESSION_LOCK, async () => {
    if (!(await shouldLock())) return;
    await session.remove(['dek', 'lastActivityAt']);
    await notify({ type: 'VAULT_LOCKED' });
  });
}

import { fromBase64, toBase64 } from '../crypto/base64';
import { logger } from '../logging/logger';
import { broadcast } from '../messaging/types';
import { withWebLock, type StorageArea, type WithLock } from './adapter';
import { shouldAutoLock } from './autoLock';
import { getSettings } from './settings';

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

async function clearSession(session: StorageArea, notify: typeof broadcast) {
  let sessionCleared = false;
  try {
    await session.remove(['dek', 'lastActivityAt']);
    sessionCleared = true;
  } catch (error) {
    // 削除に失敗しても、次回起動時の自動復元を防ぐため最終操作時刻の無効化を試みる。
    await session.set({ lastActivityAt: null }).catch(logger.error);
    throw error;
  } finally {
    // 削除に失敗して onChanged が届かない場合も、各画面の復号済みデータを破棄させる。
    try {
      await notify(
        sessionCleared ? { type: 'VAULT_LOCKED' } : { type: 'VAULT_LOCKED', sessionCleared: false },
      );
    } catch (error) {
      logger.error(error);
    }
  }
}

// 判定に失敗した場合も、期限が不明なセッションを延長・再開しない。
export async function sessionStatus(session: StorageArea, local?: StorageArea) {
  try {
    const last = await getLastActivityAt(session);
    if (last === null) return 'missing';
    const settings = await getSettings(local);
    return shouldAutoLock(Date.now(), last, settings) ? 'expired' : 'active';
  } catch (error) {
    logger.error(error);
    return 'expired';
  }
}

export function resumeSession(
  session: StorageArea,
  local: StorageArea,
  withLock: WithLock,
  notify: typeof broadcast,
) {
  return withLock(SESSION_LOCK, async () => {
    const { dek } = await session.get('dek');
    if (dek === undefined) return null;
    if (typeof dek === 'string' && (await sessionStatus(session, local)) === 'active') {
      try {
        const raw = fromBase64(dek);
        if (raw.length === 32) return raw;
        raw.fill(0);
      } catch {
        logger.error('Invalid session key encoding');
      }
    }
    await clearSession(session, notify);
    return null;
  });
}

export function recordActivity(
  session: StorageArea = chrome.storage.session,
  withLock: WithLock = withWebLock,
) {
  return withLock(SESSION_LOCK, async () => {
    const status = await sessionStatus(session);
    if (status === 'missing') return;
    if (status === 'expired') return clearSession(session, broadcast);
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
    await clearSession(session, notify);
  });
}

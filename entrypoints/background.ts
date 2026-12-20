import { defineBackground } from 'wxt/utils/define-background';
import { installErrorHandlers, logger } from '../src/logging/logger';
import { createQrCaptureWorker } from '../src/qr/captureWorker';
import {
  assertNever,
  broadcast,
  isFromOffscreen,
  isFromSidePanel,
  isMsg,
  isOwnSender,
} from '../src/messaging/types';
import { withWebLock } from '../src/storage/adapter';
import { shouldLockOnIdle } from '../src/storage/autoLock';
import {
  getLastActivityAt,
  lockVault,
  recordActivity,
  sessionStatus,
} from '../src/storage/session';
import { getSettings } from '../src/storage/settings';

const alarmName = 'autolock';
const RETRY_DELAY_MS = 5000;

async function ensureAlarm() {
  try {
    if (!(await chrome.alarms.get(alarmName))) {
      await chrome.alarms.create(alarmName, { periodInMinutes: 1 });
    }
  } catch (error) {
    logger.error(error);
    setTimeout(() => void ensureAlarm(), RETRY_DELAY_MS);
  }
}

export default defineBackground(() => {
  let pendingIdleLockAt: number | null = null;
  let idleLockRetryTimer: ReturnType<typeof setTimeout> | null = null;

  function clearPendingIdleLock() {
    pendingIdleLockAt = null;
    if (idleLockRetryTimer !== null) {
      clearTimeout(idleLockRetryTimer);
      idleLockRetryTimer = null;
    }
  }

  async function shouldRetryPendingIdleLock(): Promise<boolean> {
    if (pendingIdleLockAt === null) return false;
    try {
      const last = await getLastActivityAt(chrome.storage.session);
      if (last === null) return (await chrome.storage.session.getBytesInUse('dek')) > 0;
      if (last <= pendingIdleLockAt) return true;
      // 画面ロック後に手動で再解除されたセッションは誤ってロックしない。
      clearPendingIdleLock();
      return false;
    } catch (error) {
      logger.error(error);
      return true;
    }
  }

  async function checkAutoLock() {
    if (await shouldRetryPendingIdleLock()) return true;
    try {
      const status = await sessionStatus(chrome.storage.session);
      // 時刻だけが失われたセッションを放置しない。鍵自体はワーカーへ読み出さない。
      if (status === 'missing') return (await chrome.storage.session.getBytesInUse('dek')) > 0;
      return status === 'expired';
    } catch (error) {
      // getBytesInUse に失敗して鍵の有無を確認できない場合もロック側へ倒す。
      logger.error(error);
      return true;
    }
  }

  function scheduleIdleLockRetry() {
    if (idleLockRetryTimer !== null) return;
    idleLockRetryTimer = setTimeout(() => {
      idleLockRetryTimer = null;
      if (pendingIdleLockAt === null) return;
      void lockVault(
        chrome.storage.session,
        broadcast,
        withWebLock,
        shouldRetryPendingIdleLock,
      ).then(clearPendingIdleLock, (error) => {
        logger.error(error);
        if (pendingIdleLockAt !== null) scheduleIdleLockRetry();
      });
    }, RETRY_DELAY_MS);
  }

  installErrorHandlers();
  void chrome.storage.session
    .setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
    .catch(logger.error);
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(logger.error);
  // QR 取り込みのコマンド・右クリックメニュー・タブのリスナーを同期的に登録する。
  const qrCapture = createQrCaptureWorker();
  qrCapture.register();

  chrome.runtime.onMessage.addListener((msg: unknown, sender) => {
    if (!isOwnSender(sender) || !isMsg(msg)) return;
    switch (msg.type) {
      case 'ACTIVITY':
        if (isFromSidePanel(sender)) void recordActivity().catch(logger.error);
        return;
      case 'START_QR_CAPTURE':
      case 'CANCEL_QR_CAPTURE':
      case 'QR_REGION_SELECTED':
      case 'QR_CAPTURE_CANCELLED':
      case 'QR_CAPTURED':
      case 'QR_CAPTURE_FAILED':
        void qrCapture.handleMessage(msg, sender);
        return;
      case 'CLIPBOARD_CLEAR_FAILED':
        // 全パネルが閉じていても、次回表示まで失敗の有無だけを残す。
        if (isFromOffscreen(sender))
          void chrome.storage.session.set({ clipboardClearFailed: true }).catch(logger.error);
        return;
      case 'VAULT_LOCKED':
      case 'GET_PRINT_JOB':
        return;
      default:
        assertNever(msg);
    }
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === alarmName) {
      return lockVault(chrome.storage.session, broadcast, withWebLock, checkAutoLock).then(() => {
        if (pendingIdleLockAt !== null) clearPendingIdleLock();
      }, logger.error);
    }
  });
  chrome.idle.onStateChanged.addListener((state) => {
    if (state !== 'locked') return;
    const lockedAt = Date.now();
    return getSettings()
      .then(
        (settings) => shouldLockOnIdle(state, settings),
        (error) => {
          logger.error(error);
          return true;
        },
      )
      .then((shouldLock) => {
        if (!shouldLock) return;
        pendingIdleLockAt = lockedAt;
        return lockVault().then(clearPendingIdleLock, (error) => {
          logger.error(error);
          scheduleIdleLockRetry();
        });
      })
      .catch(logger.error);
  });
  void ensureAlarm();

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command !== 'open-panel' || tab?.windowId === undefined) return;

    // ユーザー操作として扱われるよう、await を挟まずに開く。
    void chrome.sidePanel.open({ windowId: tab.windowId }).catch(logger.error);
  });
});

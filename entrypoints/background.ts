import { defineBackground } from 'wxt/utils/define-background';
import { installErrorHandlers, logger } from '../src/logging/logger';
import { createQrCaptureWorker } from '../src/qr/captureWorker';
import {
  assertNever,
  broadcast,
  isFromSidePanel,
  isMsg,
  isOwnSender,
} from '../src/messaging/types';
import { withWebLock } from '../src/storage/adapter';
import { shouldAutoLock, shouldLockOnIdle } from '../src/storage/autoLock';
import { getLastActivityAt, lockVault, recordActivity } from '../src/storage/session';
import { getSettings } from '../src/storage/settings';

const alarmName = 'autolock';

async function ensureAlarm() {
  if (!(await chrome.alarms.get(alarmName))) {
    await chrome.alarms.create(alarmName, { periodInMinutes: 1 });
  }
}

async function checkAutoLock() {
  try {
    const last = await getLastActivityAt();
    if (last === null) return false;
    const settings = await getSettings();
    return shouldAutoLock(Date.now(), last, settings);
  } catch (error) {
    logger.error(error);
    return true;
  }
}

export default defineBackground(() => {
  installErrorHandlers();
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  // QR 取り込みのコマンド・右クリックメニュー・タブのリスナーを同期的に登録する。
  const qrCapture = createQrCaptureWorker();
  qrCapture.register();

  chrome.runtime.onMessage.addListener((msg: unknown, sender) => {
    if (!isOwnSender(sender) || !isMsg(msg)) return;
    switch (msg.type) {
      case 'ACTIVITY':
        if (isFromSidePanel(sender)) void recordActivity();
        return;
      case 'START_QR_CAPTURE':
      case 'CANCEL_QR_CAPTURE':
      case 'QR_REGION_SELECTED':
      case 'QR_CAPTURE_CANCELLED':
      case 'QR_CAPTURED':
      case 'QR_CAPTURE_FAILED':
        void qrCapture.handleMessage(msg, sender);
        return;
      case 'VAULT_LOCKED':
      case 'CLIPBOARD_CLEAR_FAILED':
      case 'GET_PRINT_JOB':
        return;
      default:
        assertNever(msg);
    }
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === alarmName) {
      void lockVault(chrome.storage.session, broadcast, withWebLock, checkAutoLock).catch(
        logger.error,
      );
    }
  });
  chrome.idle.onStateChanged.addListener((state) => {
    if (state !== 'locked') return;
    void getSettings()
      .then(
        (settings) => shouldLockOnIdle(state, settings),
        (error) => {
          logger.error(error);
          return true;
        },
      )
      .then((shouldLock) => {
        if (shouldLock) return lockVault();
      })
      .catch(logger.error);
  });
  void ensureAlarm();

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command !== 'open-panel' || tab?.windowId === undefined) return;

    // ユーザー操作として扱われるよう、await を挟まずに開く。
    void chrome.sidePanel.open({ windowId: tab.windowId });
  });
});

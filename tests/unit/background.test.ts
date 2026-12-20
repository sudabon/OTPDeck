import { afterEach, expect, test, vi } from 'vitest';
import background from '../../entrypoints/background';
import { logger } from '../../src/logging/logger';
import { resumeSession } from '../../src/storage/session';
import { fakeLock, fakeStorage } from './fakeStorage';
import { fakeQrChrome } from './helpers/fakeChrome';

afterEach(() => vi.unstubAllGlobals());

function startWorker(options: { existingAlarm?: boolean } = {}) {
  const local = fakeStorage();
  const session = Object.assign(fakeStorage(), {
    setAccessLevel: vi.fn(async () => {}),
    getBytesInUse: vi.fn(async (key: string): Promise<number> => (key in session.values ? 4 : 0)),
  });
  session.values.lastActivityAt = Date.now();
  const onStateChanged = { addListener: vi.fn() };
  const onMessage = { addListener: vi.fn() };
  const onAlarm = { addListener: vi.fn() };
  const create = vi.fn();
  const sendMessage = vi.fn();
  const origin = 'chrome-extension://self';
  const qr = fakeQrChrome();
  vi.stubGlobal('addEventListener', vi.fn());
  vi.stubGlobal('navigator', { locks: { request: vi.fn(fakeLock()) } });
  vi.stubGlobal('chrome', {
    ...qr,
    runtime: {
      id: 'self',
      getURL: (path: string) => origin + path,
      onMessage,
      sendMessage,
      onInstalled: qr.runtime.onInstalled,
      getContexts: qr.runtime.getContexts,
    },
    storage: { local, session },
    alarms: {
      onAlarm,
      get: async () => (options.existingAlarm === false ? undefined : { name: 'autolock' }),
      create,
    },
    idle: { onStateChanged },
  });
  background.main();
  return {
    local,
    session,
    create,
    sendMessage,
    origin,
    qr,
    idle: onStateChanged.addListener.mock.calls[0]![0],
    message: onMessage.addListener.mock.calls[0]![0],
    alarm: onAlarm.addListener.mock.calls[0]![0],
  };
}

test('セッションを信頼済みのコンテキストに限定する', () => {
  const { session } = startWorker();
  expect(session.setAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
});

test('アラーム作成失敗後に再試行する', async () => {
  vi.useFakeTimers();
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    const { create } = startWorker({ existingAlarm: false });
    create.mockRejectedValueOnce(new Error('alarm'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(create).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledOnce();
  } finally {
    log.mockRestore();
    vi.useRealTimers();
  }
});

test.each([-60_000, 60_000])(
  '期限切れ・時計の巻き戻り後の操作で延長しない (%i)',
  async (offset) => {
    const { local, session, message, origin, sendMessage } = startWorker();
    await local.set({ settings: { autoLockMinutes: 1 } });
    session.values.dek = 'AAAA';
    session.values.lastActivityAt = Date.now() + offset;
    message({ type: 'ACTIVITY' }, { id: 'self', url: origin + '/sidepanel.html' });
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith({ type: 'VAULT_LOCKED' }));
    expect(session.set).not.toHaveBeenCalled();
    expect(session.values).toEqual({});
    expect(session.get).not.toHaveBeenCalledWith('dek');
  },
);

test('自動ロックで鍵の削除に失敗してもパネルに通知し、削除エラーを記録する', async () => {
  const { alarm, session, sendMessage } = startWorker();
  session.values.lastActivityAt = Date.now() - 15 * 60_000;
  session.values.dek = 'AAAA';
  const error = new Error('session failure');
  session.remove.mockRejectedValueOnce(error);
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    await alarm({ name: 'autolock' });
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
      type: 'VAULT_LOCKED',
      sessionCleared: false,
    });
    expect(session.values.lastActivityAt).toBeNull();
    expect(log).toHaveBeenCalledWith(error);
  } finally {
    log.mockRestore();
  }
});

test('画面ロック時は設定を毎回読み直し、有効なときだけ削除・通知する', async () => {
  const { local, idle, session, sendMessage } = startWorker();
  await local.set({ settings: { lockOnScreenLock: false } });
  await idle('locked');
  expect(session.remove).not.toHaveBeenCalled();
  await local.set({ settings: { lockOnScreenLock: true } });
  idle('idle');
  idle('locked');
  await vi.waitFor(() =>
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({ type: 'VAULT_LOCKED' }),
  );
  expect(session.remove).toHaveBeenCalledWith(['dek', 'lastActivityAt']);
  expect(session.get).not.toHaveBeenCalled();
});

test('自拡張のパネルからだけ操作通知を受け付け、既存アラームの周期を保つ', async () => {
  const { message, session, create, origin, alarm } = startWorker();
  const activity = { type: 'ACTIVITY' };
  const url = origin + '/sidepanel.html';
  message(activity, { id: 'other', url });
  message(activity, { id: 'self', url: 'https://example.com' });
  message({ type: 'UNKNOWN' }, { id: 'self', url });
  expect(navigator.locks.request).not.toHaveBeenCalled();
  expect(session.set).not.toHaveBeenCalled();
  message(activity, { id: 'self', url });
  await vi.waitFor(() =>
    expect(session.set).toHaveBeenCalledWith({ lastActivityAt: expect.any(Number) }),
  );
  expect(session.get.mock.calls.every(([key]) => key === 'lastActivityAt')).toBe(true);
  session.get.mockClear();
  await alarm({ name: 'autolock' });
  expect(session.get).toHaveBeenCalledWith('lastActivityAt');
  expect(session.get.mock.calls.every(([key]) => key === 'lastActivityAt')).toBe(true);
  expect(session.remove).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

const tab = { id: 3, windowId: 7, title: 'Login' } as chrome.tabs.Tab;

test('パネルが閉じているときも自拡張のオフスクリーン文書の失敗だけを残す', async () => {
  const { message, origin, session } = startWorker();
  const failure = { type: 'CLIPBOARD_CLEAR_FAILED' };
  const url = origin + '/offscreen.html#s=30';
  message(failure, { id: 'other', url });
  message(failure, { id: 'self', url: origin + '/sidepanel.html' });
  expect(session.set).not.toHaveBeenCalled();
  message(failure, { id: 'self', url });
  expect(session.set).toHaveBeenCalledExactlyOnceWith({ clipboardClearFailed: true });
});

test('操作時刻が欠けて鍵が残っていたら、鍵を読み出さずロックする', async () => {
  const { session, alarm, sendMessage } = startWorker();
  delete session.values.lastActivityAt;
  session.values.dek = 'AAAA';
  alarm({ name: 'autolock' });
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith({ type: 'VAULT_LOCKED' }));
  expect(session.get).toHaveBeenCalledExactlyOnceWith('lastActivityAt');
  expect(session.values.dek).toBeUndefined();
});

test('start-qr-capture は await より前にサイドパネルを開いてから注入する', async () => {
  const { qr } = startWorker();
  expect(qr.commands.onCommand.listeners).toHaveLength(2);
  qr.commands.onCommand.fire('start-qr-capture', tab);
  // リスナーを呼んだ直後（どの await よりも前）に開いている。
  expect(qr.sidePanel.open).toHaveBeenCalledExactlyOnceWith({ windowId: 7 });
  expect(qr.scripting.executeScript).not.toHaveBeenCalled();
  await vi.waitFor(() =>
    expect(qr.scripting.executeScript).toHaveBeenCalledExactlyOnceWith({
      target: { tabId: 3 },
      files: ['/content-scripts/qr-overlay.js'],
    }),
  );
});

test('open-panel では撮影を始めず、サイドパネルは 00 のリスナーで1回だけ開く', () => {
  const { qr, session } = startWorker();
  qr.commands.onCommand.fire('open-panel', tab);
  expect(navigator.locks.request).not.toHaveBeenCalled();
  expect(qr.sidePanel.open).toHaveBeenCalledExactlyOnceWith({ windowId: 7 });
  expect(qr.scripting.executeScript).not.toHaveBeenCalled();
  expect(session.set).not.toHaveBeenCalled();
});

test('windowId が無ければ何もしない', () => {
  const { qr, session } = startWorker();
  qr.commands.onCommand.fire('start-qr-capture', { id: 3 } as chrome.tabs.Tab);
  qr.commands.onCommand.fire('start-qr-capture', undefined);
  qr.contextMenus.onClicked.fire({ menuItemId: 'qr-capture' }, undefined);
  expect(navigator.locks.request).not.toHaveBeenCalled();
  expect(qr.sidePanel.open).not.toHaveBeenCalled();
  expect(qr.scripting.executeScript).not.toHaveBeenCalled();
  expect(session.set).not.toHaveBeenCalled();
});

test('右クリックメニューを登録し、選ばれたらサイドパネルを開いてから注入する', async () => {
  const { qr } = startWorker();
  qr.runtime.onInstalled.fire({ reason: 'install' });
  expect(qr.contextMenus.removeAll).toHaveBeenCalledOnce();
  expect(qr.contextMenus.create).toHaveBeenCalledExactlyOnceWith(
    {
      id: 'qr-capture',
      title: 'この画面のQRコードを読み取る',
      contexts: ['all'],
    },
    expect.any(Function),
  );
  qr.contextMenus.onClicked.fire({ menuItemId: 'other' }, tab);
  expect(qr.sidePanel.open).not.toHaveBeenCalled();
  qr.contextMenus.onClicked.fire({ menuItemId: 'qr-capture' }, tab);
  expect(qr.sidePanel.open).toHaveBeenCalledExactlyOnceWith({ windowId: 7 });
  await vi.waitFor(() => expect(qr.scripting.executeScript).toHaveBeenCalledOnce());
});

test('メニュー登録時の削除・作成エラーを記録する', () => {
  const { qr } = startWorker();
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    const error = { message: 'menu error' };
    Object.assign(chrome.runtime, { lastError: error });
    qr.runtime.onInstalled.fire({ reason: 'install' });
    expect(log).toHaveBeenCalledWith(error);
    expect(qr.contextMenus.create).not.toHaveBeenCalled();
    Object.assign(chrome.runtime, { lastError: undefined });
    qr.runtime.onInstalled.fire({ reason: 'install' });
    Object.assign(chrome.runtime, { lastError: error });
    qr.contextMenus.create.mock.calls[0]![1]();
    expect(log).toHaveBeenCalledTimes(2);
  } finally {
    log.mockRestore();
  }
});

test('QR 系メッセージをサービスワーカーの処理へ渡す', async () => {
  const { message, origin, qr } = startWorker();
  qr.tabs.query.mockResolvedValue([{ id: 5, windowId: 7 }]);
  message(
    { type: 'START_QR_CAPTURE', windowId: 7 },
    { id: 'self', url: origin + '/sidepanel.html' },
  );
  await vi.waitFor(() =>
    expect(qr.scripting.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({ target: { tabId: 5 } }),
    ),
  );
  expect(qr.tabs.query).toHaveBeenCalledWith({ active: true, windowId: 7 });
});

test('印刷ジョブの要求にはサービスワーカーから応答しない', () => {
  const { message, origin } = startWorker();
  const reply = vi.fn();
  const sender = { id: 'self', url: origin + '/print.html?job=test' };
  expect(message({ type: 'GET_PRINT_JOB', jobId: 'test' }, sender, reply)).toBeUndefined();
  expect(reply).not.toHaveBeenCalled();
});

test('自動ロックのアラーム未登録時に作成し、無操作時間を超えたら実際にロックして通知する', async () => {
  const { local, session, create, sendMessage, alarm } = startWorker({ existingAlarm: false });
  await vi.waitFor(() =>
    expect(create).toHaveBeenCalledExactlyOnceWith('autolock', { periodInMinutes: 1 }),
  );

  // 無関係なアラーム名では何もしない
  await alarm({ name: 'other' });
  expect(navigator.locks.request).not.toHaveBeenCalled();
  expect(session.remove).not.toHaveBeenCalled();

  // 無操作時間が autoLockMinutes（既定15分）を超えていればロックが掛かる
  session.values.dek = 'AAAA';
  session.values.lastActivityAt = Date.now() - 16 * 60_000;
  await local.set({ settings: { autoLockMinutes: 15 } });

  alarm({ name: 'autolock' });
  await vi.waitFor(() =>
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({ type: 'VAULT_LOCKED' }),
  );
  expect(session.remove).toHaveBeenCalledExactlyOnceWith(['dek', 'lastActivityAt']);
  expect(session.values.dek).toBeUndefined();
  expect(session.values.lastActivityAt).toBeUndefined();

  // lastActivityAt が無い状態（ロック済み）で再発火しても二重ロックしない
  await alarm({ name: 'autolock' });
  expect(session.remove).toHaveBeenCalledTimes(1);
  expect(sendMessage).toHaveBeenCalledTimes(1);
});

test('設定読み取りが失敗した場合は安全側に倒して自動ロック・画面ロックを実行する', async () => {
  const { local, session, sendMessage, alarm, idle } = startWorker();
  const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
  const err = new Error('storage local failed');

  // 1. アラーム発火時に getSettings() が失敗してもロックする
  session.values.dek = 'AAAA';
  session.values.lastActivityAt = Date.now();
  local.get.mockRejectedValueOnce(err);
  alarm({ name: 'autolock' });
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
  expect(session.remove).toHaveBeenCalledWith(['dek', 'lastActivityAt']);
  expect(errorSpy).toHaveBeenCalledWith(err);

  // 2. idle が 'idle' のときは設定失敗してもロックしない
  session.remove.mockClear();
  sendMessage.mockClear();
  errorSpy.mockClear();
  local.get.mockClear();
  await idle('idle');
  expect(local.get).not.toHaveBeenCalled();
  expect(session.remove).not.toHaveBeenCalled();

  // 3. idle が 'locked' のときに getSettings() が失敗しても安全側に倒してロックする
  session.values.dek = 'BBBB';
  session.values.lastActivityAt = Date.now();
  local.get.mockRejectedValueOnce(err);
  idle('locked');
  await vi.waitFor(() =>
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({ type: 'VAULT_LOCKED' }),
  );
  expect(session.remove).toHaveBeenCalledWith(['dek', 'lastActivityAt']);
  expect(errorSpy).toHaveBeenCalledWith(err);
  errorSpy.mockRestore();
});

test('自動ロック判定で getBytesInUse が失敗しても安全側に倒してロックする', async () => {
  const { session, alarm, sendMessage } = startWorker();
  const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    delete session.values.lastActivityAt;
    session.values.dek = 'AAAA';
    const err = new Error('bytes check failed');
    session.getBytesInUse.mockRejectedValueOnce(err);

    await alarm({ name: 'autolock' });

    expect(errorSpy).toHaveBeenCalledWith(err);
    expect(session.remove).toHaveBeenCalledWith(['dek', 'lastActivityAt']);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({ type: 'VAULT_LOCKED' });
  } finally {
    errorSpy.mockRestore();
  }
});

test('画面ロック時のセッション削除に失敗しても次回復元させず、再試行で削除する', async () => {
  vi.useFakeTimers();
  const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    const { local, session, idle, sendMessage } = startWorker();
    await local.set({ settings: { lockOnScreenLock: true, autoLockMinutes: 15 } });
    session.values.dek = Buffer.from(new Uint8Array(32)).toString('base64');
    session.values.lastActivityAt = Date.now();
    const err = new Error('session remove failed');
    session.remove.mockRejectedValueOnce(err);

    await idle('locked');

    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
      type: 'VAULT_LOCKED',
      sessionCleared: false,
    });
    expect(errorSpy).toHaveBeenCalledWith(err);
    expect(session.values.lastActivityAt).toBeNull();

    // 再開を試みてもロック状態のまま復元しない（DEK も削除される）
    const resumed = await resumeSession(
      session,
      local,
      fakeLock(),
      vi.fn(async () => {}),
    );
    expect(resumed).toBeNull();
    expect(session.values.dek).toBeUndefined();

    // session.set まで失敗しても、タイマー再試行で古いセッションを削除する
    session.values.dek = Buffer.from(new Uint8Array(32)).toString('base64');
    session.values.lastActivityAt = Date.now();
    session.remove.mockRejectedValueOnce(err);
    session.set.mockRejectedValueOnce(err);
    await idle('locked');
    expect(session.values.dek).toBeDefined();

    await vi.advanceTimersByTimeAsync(5000);
    expect(session.values.dek).toBeUndefined();
    expect(session.values.lastActivityAt).toBeUndefined();
  } finally {
    errorSpy.mockRestore();
    vi.useRealTimers();
  }
});

test('画面ロックの削除失敗後に手動で再解除されたセッションは再試行で誤ロックしない', async () => {
  vi.useFakeTimers();
  const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    const { local, session, idle } = startWorker();
    await local.set({ settings: { lockOnScreenLock: true, autoLockMinutes: 15 } });
    session.values.dek = Buffer.from(new Uint8Array(32)).toString('base64');
    session.values.lastActivityAt = Date.now();
    const err = new Error('session remove failed');
    session.remove.mockRejectedValueOnce(err);
    session.set.mockRejectedValueOnce(err);

    await idle('locked');
    await vi.advanceTimersByTimeAsync(1000);
    session.values.lastActivityAt = Date.now();
    session.remove.mockClear();

    await vi.advanceTimersByTimeAsync(4000);
    expect(session.remove).not.toHaveBeenCalled();
    expect(session.values.dek).toBeDefined();
  } finally {
    errorSpy.mockRestore();
    vi.useRealTimers();
  }
});

test('sidePanel API の拒否を捕捉してログに記録する', async () => {
  const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    const { qr } = startWorker();
    const openErr = new Error('open failed');
    qr.sidePanel.open.mockRejectedValueOnce(openErr);
    qr.commands.onCommand.fire('open-panel', tab);
    await vi.waitFor(() => expect(errorSpy).toHaveBeenCalledWith(openErr));
  } finally {
    errorSpy.mockRestore();
  }
});

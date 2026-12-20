import { afterEach, expect, test, vi } from 'vitest';
import { createEmptyVault, createFolder } from '../../src/core/tree';
import { ROOT_ID } from '../../src/core/types';
import {
  CorruptedVaultError,
  createVaultBlob,
  WrongPasswordError,
} from '../../src/crypto/vaultCrypto';
import { logger } from '../../src/logging/logger';
import { InvalidVaultMutationError } from '../../src/storage/vaultRepo';
import { createPanelStore, errorMessage } from '../../src/ui/store';
import { fakeLock, fakeStorage } from './fakeStorage';

const password = 'test password';
const origin = 'chrome-extension://self';
function fixture() {
  const messages = new Set<(msg: unknown, sender: chrome.runtime.MessageSender) => void>();
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'self',
      getURL: (path: string) => origin + path,
      onMessage: {
        addListener: (fn: (msg: unknown, sender: chrome.runtime.MessageSender) => void) =>
          messages.add(fn),
        removeListener: (fn: (msg: unknown, sender: chrome.runtime.MessageSender) => void) =>
          messages.delete(fn),
      },
    },
  });
  const local = fakeStorage();
  const session = fakeStorage();
  const withLock = fakeLock();
  const notify = vi.fn<(msg: unknown) => Promise<void>>().mockResolvedValue(undefined);
  const panel = (iterations = 1000) =>
    createPanelStore({ local, session, withLock, iterations, notify });
  return { panel, local, session, messages, notify };
}

afterEach(() => vi.unstubAllGlobals());

test('ロックで全参照を破棄し、すべての後処理を実行してから通知する', async () => {
  const { panel } = fixture();
  const store = panel();
  await store.setup(password);
  expect(store.getSnapshot().dek?.extractable).toBe(false);
  const order: string[] = [];
  store.onLock(() => {
    order.push('one');
    throw new Error();
  });
  store.onLock(() => {
    order.push('two');
  });
  store.onLock(() => order.push('removed'))();
  store.subscribe(() => order.push('render'));
  store.lockLocal();
  store.lockLocal();
  expect(order).toEqual(['one', 'two', 'render']);
  expect(store.getSnapshot()).toMatchObject({
    status: 'locked',
    vault: null,
    rev: null,
    dek: null,
  });
});

test('初期化、競合時の案内、既存セッションでの起動、ロック、未対応版', async () => {
  const { panel, local, session, notify } = fixture();
  const a = panel();
  expect(a.getSnapshot().status).toBe('loading');
  await a.initialize();
  expect(a.getSnapshot().status).toBe('setup');
  await a.setup(password);
  const b = panel();
  await b.initialize();
  expect(b.getSnapshot().status).toBe('unlocked');
  expect(b.getSnapshot().vault).toEqual(a.getSnapshot().vault);
  const c = panel();
  await c.setup('other password');
  expect(c.getSnapshot().notice).toContain('既に');
  expect(c.getSnapshot().status).toBe('unlocked');
  expect(c.browse.getState().toast?.message).toContain('既に');
  await a.lockNow();
  expect(notify).toHaveBeenCalledWith({ type: 'VAULT_LOCKED' });
  expect(Object.keys(session.values)).toEqual([]);
  const d = panel();
  await d.initialize();
  expect(d.getSnapshot().status).toBe('locked');
  local.values.vault = { version: 2, format: 'totp-tree-vault' };
  await d.initialize();
  expect(d.getSnapshot().status).toBe('unsupported');
});

test.each(['expired', 'future', 'missing', 'bad-dek'])(
  '無効なセッションで再開しない (%s)',
  async (reason) => {
    const { panel, session, local, notify } = fixture();
    await panel().setup(password);
    await local.set({ settings: { autoLockMinutes: 1 } });
    if (reason === 'expired') session.values.lastActivityAt = Date.now() - 60_000;
    if (reason === 'future') session.values.lastActivityAt = Date.now() + 60_000;
    if (reason === 'missing') delete session.values.lastActivityAt;
    if (reason === 'bad-dek') session.values.dek = '!';
    const b = panel();
    await b.initialize();
    expect(b.getSnapshot()).toMatchObject({ status: 'locked', dek: null, vault: null });
    expect(session.values).toEqual({});
    expect(notify).toHaveBeenCalledWith({ type: 'VAULT_LOCKED' });
    await b.unlock(password);
    expect(b.getSnapshot().status).toBe('unlocked');
  },
);

test('誤パスワードと破損では DEK を保存しない', async () => {
  const { panel, session, local } = fixture();
  const a = panel();
  const blob = await a.repo.createInitial(password);
  await a.initialize();
  await expect(a.unlock('bad')).rejects.toBeInstanceOf(WrongPasswordError);
  local.values.vault = { ...blob, data: { ...blob.data, ct: 'AAAA' } };
  await expect(a.unlock(password)).rejects.toBeInstanceOf(CorruptedVaultError);
  expect(session.set).not.toHaveBeenCalled();
  expect(a.getSnapshot().status).toBe('locked');
});

test('表示後に既定値まで引き上げる。失敗しても解除したまま次回に再試行する', async () => {
  const { panel, local } = fixture();
  const blob = await createVaultBlob(password, createEmptyVault(), 1000);
  local.values.vault = blob;
  const store = panel(2000);
  local.set.mockRejectedValueOnce(new Error('quota'));
  await store.unlock(password);
  expect(store.getSnapshot().status).toBe('unlocked');
  expect(local.set).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(local.set).toHaveBeenCalledTimes(1));
  expect(store.getSnapshot().status).toBe('unlocked');
  await store.lockNow();
  await store.unlock(password);
  await vi.waitFor(() =>
    expect(local.values.vault).toMatchObject({
      data: blob.data,
      rev: 2,
      kdf: { iterations: 2000 },
    }),
  );
});

test('2画面で作成、変更、DEK の削除と再設定に追従する', async () => {
  const { panel } = fixture();
  const a = panel();
  const b = panel();
  const disconnect = b.connect();
  await b.initialize();
  await a.setup(password);
  await vi.waitFor(() => expect(b.getSnapshot().status).toBe('unlocked'));
  await a.repo.mutate((v) => createFolder(v, ROOT_ID, 'folder'));
  await vi.waitFor(() => expect(b.getSnapshot().vault).toEqual(a.getSnapshot().vault));
  const dek = b.getSnapshot().dek;
  await a.repo.changePassword(password, 'replacement');
  await vi.waitFor(() => expect(b.getSnapshot().rev).toEqual(a.getSnapshot().rev));
  expect(b.getSnapshot().status).toBe('unlocked');
  expect(b.getSnapshot().dek).toBe(dek);
  expect(await b.verifyPassword('replacement')).toBe(true);
  await a.lockNow();
  expect(b.getSnapshot().status).toBe('locked');
  await a.unlock('replacement');
  await vi.waitFor(() => expect(b.getSnapshot().status).toBe('unlocked'));
  disconnect();
});

test('送信元を検証し、自拡張のページからのロック通知のみ受理する', async () => {
  const { panel, messages } = fixture();
  const a = panel();
  const disconnect = a.connect();
  await a.setup(password);
  const send = (id: string, url: string) => {
    for (const fn of messages) fn({ type: 'VAULT_LOCKED' }, { id, url });
  };
  send('other', origin + '/sidepanel.html');
  send('self', 'https://example.com/');
  expect(a.getSnapshot().status).toBe('unlocked');
  send('self', origin + '/background.js');
  expect(a.getSnapshot().status).toBe('locked');
  disconnect();
  expect(messages.size).toBe(0);
});

test('自拡張のオフスクリーン文書からだけクリップボード消去失敗の通知を受け付ける', async () => {
  const { panel, messages } = fixture();
  const store = panel();
  const disconnect = store.connect();
  await store.setup(password);
  const send = (id: string, url: string) => {
    for (const fn of messages) fn({ type: 'CLIPBOARD_CLEAR_FAILED' }, { id, url });
  };
  const url = origin + '/offscreen.html#s=5';
  send('other', url);
  send('self', origin + '/offscreen.html.txt');
  expect(store.getSnapshot().clipboardWarning).toBeNull();
  send('self', url);
  expect(store.getSnapshot().clipboardWarning).toContain('自動消去に失敗');
  await store.lockNow();
  expect(store.getSnapshot().clipboardWarning).toContain('自動消去に失敗');
  disconnect();
});

test.each([true, false])(
  '閉じていた間の消去失敗を明示的に閉じるまで表示する（ロック中 %s）',
  async (locked) => {
    const { panel, session } = fixture();
    const first = panel();
    await first.setup(password);
    if (locked) await first.lockNow();
    await session.set({ clipboardClearFailed: true });
    const next = panel();
    await next.initialize();
    const warning = (store: typeof next) => store.getSnapshot().clipboardWarning;
    expect(warning(next)).toContain('自動消去に失敗');
    expect(session.values.clipboardClearFailed).toBe(true);
    next.connect();
    const last = panel();
    await last.initialize();
    expect(warning(last)).toContain('自動消去に失敗');
    await last.dismissClipboardWarning();
    expect(warning(last)).toBeNull();
    expect(warning(next)).toBeNull();
    expect(session.values.clipboardClearFailed).toBeUndefined();
  },
);

test('起動時の読み込み中にロックが届いても loading に残らない', async () => {
  const { panel, messages } = fixture();
  const a = panel();
  await a.setup(password);
  const b = panel();
  b.connect();
  const starting = b.initialize();
  await a.lockNow();
  for (const fn of messages)
    fn({ type: 'VAULT_LOCKED' }, { id: 'self', url: origin + '/background.js' });
  await starting;
  await vi.waitFor(() => expect(b.getSnapshot().status).toBe('locked'), { timeout: 200 });
  expect(b.getSnapshot().dek).toBeNull();
});

test('作成後の解除だけが失敗した場合は再作成を求めない', async () => {
  const { panel, session, local } = fixture();
  const store = panel();
  session.set.mockRejectedValueOnce(new Error('session unavailable'));
  await store.setup(password);
  expect(store.getSnapshot().status).toBe('locked');
  expect(store.getSnapshot().notice).toContain('作成済み');
  await store.unlock(password);
  expect(store.getSnapshot().status).toBe('unlocked');
  expect(local.set).toHaveBeenCalledOnce();
});

test('設定読み込み失敗を知らせ、再読込で復帰する', async () => {
  const { panel, local } = fixture();
  const store = panel();
  local.get.mockRejectedValueOnce(new Error('settings unavailable'));
  await store.initialize();
  expect(store.getSnapshot().settingsReadFailed).toBe(true);
  await local.set({ settings: { autoLockMinutes: 7 } });
  await store.loadSettings();
  expect(store.getSnapshot()).toMatchObject({
    settingsReadFailed: false,
    settings: { autoLockMinutes: 7 },
  });
});

test('セットアップの保存とロックが重なった場合は解除せず既存のボールトを残す', async () => {
  const { panel, local, messages, session } = fixture();
  const a = panel();
  a.connect();
  await a.initialize();
  const write = local.set.getMockImplementation()!;
  local.set.mockImplementationOnce(async (items) => {
    await write(items);
    for (const fn of messages)
      fn({ type: 'VAULT_LOCKED' }, { id: 'self', url: origin + '/background.js' });
  });
  await a.setup(password);
  expect(local.values.vault).toBeDefined();
  expect(Object.keys(session.values)).toEqual([]);
  expect(a.getSnapshot().status).toBe('locked');
});

test('鍵を削除できなくても手動ロックで復号済みデータを破棄し、他のパネルに通知してエラーを返す', async () => {
  const { panel, session, notify, messages } = fixture();
  const a = panel();
  await a.setup(password);
  const b = panel();
  await b.initialize();
  expect(b.getSnapshot().status).toBe('unlocked');
  const disconnect = b.connect();
  notify.mockImplementationOnce(async (msg) => {
    for (const fn of messages) fn(msg, { id: 'self', url: origin + '/sidepanel.html' });
  });
  const error = new Error('session failure');
  a.browse.setState({ hasImportDraft: true });
  session.remove.mockRejectedValueOnce(error);
  await expect(a.lockNow()).rejects.toBe(error);
  expect(session.values.dek).toBeDefined();
  expect(a.getSnapshot().notice).toContain('鍵が残っている可能性');
  expect(b.getSnapshot().notice).toContain('鍵が残っている可能性');
  expect(a.getSnapshot().importWarning).toContain('取り込みを破棄');
  expect(notify).toHaveBeenCalledExactlyOnceWith({
    type: 'VAULT_LOCKED',
    sessionCleared: false,
  });
  for (const store of [a, b])
    expect(store.getSnapshot()).toMatchObject({
      status: 'locked',
      vault: null,
      dek: null,
      rev: null,
    });
  await a.lockNow();
  expect(session.values.dek).toBeUndefined();
  expect(a.getSnapshot().notice).toBeNull();
  expect(a.getSnapshot().importWarning).toContain('取り込みを破棄');
  disconnect();
});

test('起動中にロック通知を受けたら削除に失敗したセッションの鍵で再開しない', async () => {
  const { panel, messages } = fixture();
  await panel().setup(password);
  const b = panel();
  const disconnect = b.connect();
  const starting = b.initialize();
  for (const fn of messages)
    fn({ type: 'VAULT_LOCKED' }, { id: 'self', url: origin + '/background.js' });
  await starting;
  await vi.waitFor(() => expect(b.getSnapshot().status).toBe('locked'));
  expect(b.getSnapshot().dek).toBeNull();
  disconnect();
});

test('パスワード解除の途中でロックされた場合、DEK を session に書き戻さずロック状態を保つ', async () => {
  const { panel, local, session } = fixture();
  const a = panel();
  await a.setup(password);
  await a.lockNow();
  session.set.mockClear();

  // 1) 復号中（saveSession 呼び出し前）にロックが届いた場合
  const origGet = local.get.getMockImplementation()!;
  local.get.mockImplementationOnce(async (key) => {
    const res = await origGet(key);
    a.lockLocal();
    return res;
  });
  await a.unlock(password);
  expect(session.set).not.toHaveBeenCalled();
  expect(session.values.dek).toBeUndefined();
  expect(a.getSnapshot().status).toBe('locked');

  // 2) saveSession のロック待ち中にロックが届いた場合
  const baseLock = fakeLock();
  let releaseSessionLock!: () => void;
  const sessionLockHeld = new Promise<void>((resolve) => {
    releaseSessionLock = resolve;
  });
  let sessionLockAcquired!: () => void;
  const waitingForSessionLock = new Promise<void>((resolve) => {
    sessionLockAcquired = resolve;
  });

  let holdSession = false;
  const b = createPanelStore({
    local,
    session,
    iterations: 1000,
    withLock: (name, fn) => {
      if (holdSession && name === 'totp-tree-session') {
        return baseLock(name, async () => {
          sessionLockAcquired();
          await sessionLockHeld;
          return fn();
        });
      }
      return baseLock(name, fn);
    },
  });
  await b.initialize();
  expect(b.getSnapshot().status).toBe('locked');

  holdSession = true;
  const unlocking = b.unlock(password);
  await waitingForSessionLock;
  b.lockLocal();
  releaseSessionLock();
  await unlocking;

  expect(session.set).not.toHaveBeenCalled();
  expect(session.values.dek).toBeUndefined();
  expect(b.getSnapshot().status).toBe('locked');
});

test('別ウィンドウが復号できないボールトを書いたとき、セッションから DEK を削除して全ウィンドウをロックする', async () => {
  const { panel, local, session, notify } = fixture();
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    const a = panel();
    const b = panel();
    const disconnectA = a.connect();
    const disconnectB = b.connect();
    await a.setup(password);
    await vi.waitFor(() => expect(b.getSnapshot().status).toBe('unlocked'));
    expect(session.values.dek).toBeDefined();

    // 別の DEK で暗号化されたボールトが書き込まれた状況を再現する
    const foreign = await createVaultBlob('other password', createEmptyVault(), 1000);
    await local.set({ vault: { ...foreign, rev: (a.getSnapshot().rev ?? 1) + 1 } });

    await vi.waitFor(() => {
      expect(a.getSnapshot().status).toBe('locked');
      expect(b.getSnapshot().status).toBe('locked');
      expect(session.values.dek).toBeUndefined();
      expect(session.values.lastActivityAt).toBeUndefined();
    });
    expect(a.getSnapshot().vault).toBeNull();
    expect(a.getSnapshot().dek).toBeNull();
    expect(a.getSnapshot().notice).toContain('復号できませんでした');
    expect(notify).toHaveBeenCalledWith({ type: 'VAULT_LOCKED' });
    expect(log).toHaveBeenCalled();

    disconnectA();
    disconnectB();
  } finally {
    log.mockRestore();
  }
});

test('初期化時にセッションの DEK でボールトを復号できない場合も、DEK を削除してロック状態にする', async () => {
  const { panel, local, session, notify } = fixture();
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    const a = panel();
    await a.setup(password);
    expect(session.values.dek).toBeDefined();

    // セッションに古い DEK が残ったまま、ボールトが別の鍵で上書きされた状況
    local.values.vault = await createVaultBlob('other password', createEmptyVault(), 1000);
    const b = panel();
    await b.initialize();

    expect(b.getSnapshot().status).toBe('locked');
    expect(b.getSnapshot().notice).toContain('復号できませんでした');
    expect(session.values.dek).toBeUndefined();
    expect(session.values.lastActivityAt).toBeUndefined();
    expect(notify).toHaveBeenCalledWith({ type: 'VAULT_LOCKED' });
  } finally {
    log.mockRestore();
  }
});

test('取り込み作業中に破損や未対応形式を検知しても、取り込み破棄の警告を残して DEK を削除する', async () => {
  const { panel, local, session, notify } = fixture();
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    // 1) 破損（null や format 不正）では CorruptedVaultError 扱いとなり破棄警告を併記する
    const a = panel();
    const disconnectA = a.connect();
    await a.setup(password);
    a.browse.setState({ hasImportDraft: true });

    await local.set({ vault: { format: 'unknown', version: 99 } });

    await vi.waitFor(() => {
      expect(a.getSnapshot().status).toBe('locked');
      expect(session.values.dek).toBeUndefined();
    });
    expect(a.getSnapshot().notice).toContain('破損');
    expect(a.getSnapshot().importWarning).toContain('保存前の取り込みを破棄しました');
    expect(notify).toHaveBeenCalledWith({ type: 'VAULT_LOCKED' });
    expect(log).toHaveBeenCalled();
    disconnectA();

    // 2) 未対応バージョン (format 一致かつ version > 1) では cause なしでもログ記録・DEK 削除し破棄警告を残す
    log.mockClear();
    notify.mockClear();
    local.values.vault = undefined;
    const b = panel();
    const disconnectB = b.connect();
    await b.setup(password);
    b.browse.setState({ hasImportDraft: true });
    expect(session.values.dek).toBeDefined();

    await local.set({ vault: { format: 'totp-tree-vault', version: 2 } });

    await vi.waitFor(() => {
      expect(b.getSnapshot().status).toBe('unsupported');
      expect(session.values.dek).toBeUndefined();
    });
    expect(b.getSnapshot().importWarning).toContain('保存前の取り込みを破棄しました');
    expect(notify).toHaveBeenCalledWith({ type: 'VAULT_LOCKED' });
    expect(log).toHaveBeenCalled();
    disconnectB();
  } finally {
    log.mockRestore();
  }
});

test('解除中の一時的な同期エラーではロックせずトーストで知らせる', async () => {
  const { panel, local, session } = fixture();
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    const store = panel();
    const disconnect = store.connect();
    await store.setup(password);
    store.browse.setState({ hasImportDraft: true });

    local.get.mockRejectedValueOnce(new Error('transient storage error'));
    const nextRev = (store.getSnapshot().rev ?? 1) + 1;
    // 別ウィンドウからの変更通知だけを発生させ、同期読み出しで一時失敗を起こす
    await local.set({ vault: { ...(local.values.vault as object), rev: nextRev } });

    await vi.waitFor(() => {
      expect(store.browse.getState().toast).toMatchObject({
        tone: 'error',
        message: expect.stringContaining('処理に失敗しました'),
      });
    });
    expect(store.getSnapshot().status).toBe('unlocked');
    expect(store.browse.getState().hasImportDraft).toBe(true);
    expect(session.values.dek).toBeDefined();
    expect(log).toHaveBeenCalled();
    disconnect();
  } finally {
    log.mockRestore();
  }
});

test('取り込み破棄の警告は別ウィンドウでロック解除しても閉じるまで消えない', async () => {
  const { panel } = fixture();
  const a = panel();
  const disconnectA = a.connect();
  await a.setup(password);

  const b = panel();
  const disconnectB = b.connect();
  await b.initialize();
  expect(b.getSnapshot().status).toBe('unlocked');

  a.browse.setState({ hasImportDraft: true });
  await b.lockNow();
  await vi.waitFor(() => {
    expect(a.getSnapshot().status).toBe('locked');
    expect(a.getSnapshot().importWarning).toContain('保存前の取り込みを破棄しました');
  });

  // 別ウィンドウ b でロック解除しても、a の取り込み破棄警告は残る
  await b.unlock(password);
  await vi.waitFor(() => expect(a.getSnapshot().status).toBe('unlocked'));
  expect(a.getSnapshot().importWarning).toContain('保存前の取り込みを破棄しました');

  a.dismissImportWarning();
  expect(a.getSnapshot().importWarning).toBeNull();

  disconnectA();
  disconnectB();
});

test('破損や未対応形式でのロック時にセッション鍵の削除が失敗したら警告を出す', async () => {
  const { panel, local, session } = fixture();
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    const a = panel();
    const disconnectA = a.connect();
    await a.setup(password);
    session.remove.mockRejectedValueOnce(new Error('session remove failed'));

    await local.set({ vault: { format: 'unknown', version: 99 } });

    await vi.waitFor(() => {
      expect(a.getSnapshot().status).toBe('locked');
      expect(a.getSnapshot().notice).toContain('セッションに鍵が残っている可能性');
      expect(a.getSnapshot().notice).toContain('破損');
    });
    disconnectA();

    local.values.vault = undefined;
    session.values.dek = undefined;
    session.values.lastActivityAt = undefined;

    const b = panel();
    const disconnectB = b.connect();
    await b.setup(password);
    session.remove.mockRejectedValueOnce(new Error('session remove failed'));

    await local.set({ vault: { format: 'totp-tree-vault', version: 2 } });

    await vi.waitFor(() => {
      expect(b.getSnapshot().status).toBe('unsupported');
      expect(b.getSnapshot().notice).toContain('セッションに鍵が残っている可能性');
    });
    disconnectB();
  } finally {
    log.mockRestore();
  }
});

test('容量超過エラーでは再試行を促さず整理を案内する', async () => {
  const { panel, local } = fixture();
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    const store = panel();
    const disconnect = store.connect();
    await store.setup(password);

    local.get.mockRejectedValueOnce(
      new DOMException('QUOTA_BYTES quota exceeded', 'QuotaExceededError'),
    );
    const nextRev = (store.getSnapshot().rev ?? 1) + 1;
    await local.set({ vault: { ...(local.values.vault as object), rev: nextRev } });

    await vi.waitFor(() => {
      expect(store.browse.getState().toast).toMatchObject({
        tone: 'error',
        message: expect.stringContaining('保存容量の上限'),
      });
    });
    expect(store.browse.getState().toast?.message).not.toContain('もう一度お試しください');
    disconnect();
  } finally {
    log.mockRestore();
  }
});

test('変更内容の検証エラーではボールト破損や復元を案内しない', () => {
  const msg = errorMessage(new InvalidVaultMutationError('Invalid vault mutation'));
  expect(msg).toContain('変更内容の検証に失敗');
  expect(msg).not.toContain('破損');
  expect(msg).not.toContain('バックアップ');
});

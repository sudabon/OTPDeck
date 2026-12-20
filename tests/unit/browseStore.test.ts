import { afterEach, describe, expect, test, vi } from 'vitest';
import { dissolveFolder, trash, updateEntry } from '../../src/core/tree';
import { ROOT_ID, type EntryNode } from '../../src/core/types';
import { createBrowseStore, createPanelStore } from '../../src/ui/store';
import { createSmallVault } from '../fixtures/vaults';
import { fakeLock, fakeStorage } from './fakeStorage';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('createBrowseStore (2.1 & 2.2)', () => {
  test('フォルダ移動（開く・1階層上・任意の階層）と初期化で全項目が初期値に戻る', () => {
    const { vault, ids } = createSmallVault();
    const store = createBrowseStore();

    store.getState().openFolder(ids.serviceA, vault);
    expect(store.getState().currentFolderId).toBe(ids.serviceA);

    store.getState().openFolder(ids.prod, vault);
    expect(store.getState().currentFolderId).toBe(ids.prod);
    expect(store.getState().folderTrail).toEqual([ROOT_ID, ids.serviceA, ids.prod]);

    store.getState().setSearchQuery('adm', vault);
    expect(store.getState().searchQuery).toBe('adm');

    const prev = store.getState().goUp(vault);
    expect(prev).toBe(ids.prod);
    expect(store.getState().currentFolderId).toBe(ids.serviceA);
    expect(store.getState().searchQuery).toBe('');

    store.getState().openFolder(ids.prod, vault);
    store.getState().navigateTo(ROOT_ID, vault);
    expect(store.getState().currentFolderId).toBe(ROOT_ID);

    // トースト・オーバーレイ・保存待ち・最近使ったをセットしてから reset
    const onClose = vi.fn();
    store.getState().showToast({ message: 'コピーしました: admin', tone: 'prod' });
    store.getState().pushOverlay({ id: 'breadcrumb-overflow', onClose });
    store.getState().recordLastUsed(ids.prodAdmin, 1000);
    store.getState().refreshRecentSnapshot(vault);
    store.getState().setSearchQuery('test', vault);
    store.getState().openFolder(ids.prod, vault);

    store.getState().reset();
    const state = store.getState();
    expect(state.currentFolderId).toBe(ROOT_ID);
    expect(state.folderTrail).toEqual([ROOT_ID]);
    expect(state.searchQuery).toBe('');
    expect(state.recentSnapshot).toEqual([]);
    expect(state.toast).toBeNull();
    expect(state.overlayStack).toEqual([]);
    expect(state.pendingLastUsed.size).toBe(0);
  });

  test('表示中のフォルダがゴミ箱に入れられたら最も近い存在する祖先フォルダへ移る', () => {
    const { vault, ids } = createSmallVault();
    const store = createBrowseStore();

    store.getState().openFolder(ids.prod, vault);
    expect(store.getState().currentFolderId).toBe(ids.prod);

    const trashed = trash(vault, [ids.prod]);
    if (!trashed.ok) throw new Error('trash failed');
    store.getState().reconcileVault(trashed.value);

    expect(store.getState().currentFolderId).toBe(ids.serviceA);

    // さらにサービスAも消されたらルートへ戻る
    const dissolved = dissolveFolder(trashed.value, ids.serviceA);
    if (!dissolved.ok) throw new Error('dissolve failed');
    store.getState().reconcileVault(dissolved.value);
    expect(store.getState().currentFolderId).toBe(ROOT_ID);
  });
});

describe('VAULT_LOCKED によるクリーンアップと最終使用時刻のデバウンス保存 (2.5 & 4.6)', () => {
  const origin = 'chrome-extension://self';

  function createFixture() {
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
    const notify = vi.fn(async () => {});
    const store = createPanelStore({ local, session, withLock, iterations: 1000, notify });
    return { store, local, session, messages, notify };
  }

  test('VAULT_LOCKED でタイマー停止・コードと鍵キャッシュ破棄・閲覧スライス初期化が行われる', async () => {
    const { store, messages } = createFixture();
    const disconnect = store.connect();
    await store.setup('password1234');
    const { vault, ids } = createSmallVault();
    await store.repo.mutate(() => ({ ok: true, value: vault }));

    store.clock.getState().start();
    expect(store.clock.getState().hasPendingTimer()).toBe(true);

    const entry = vault.nodes[ids.prodAdmin] as EntryNode;
    await store.codeCache.getCodeAt(entry.id, entry.otp, 1_700_000_000_000);
    expect(store.codeCache.entryCount()).toBe(1);

    store.browse.getState().openFolder(ids.prod, store.getSnapshot().vault);
    store.browse.getState().setSearchQuery('adm', store.getSnapshot().vault);
    store.browse.getState().showToast({ message: 'test' });
    store.recordLastUsed(ids.prodAdmin, 1_700_000_000_000);

    for (const fn of messages) {
      fn({ type: 'VAULT_LOCKED' }, { id: 'self', url: `${origin}/background.js` });
    }

    expect(store.getSnapshot().status).toBe('locked');
    expect(store.clock.getState().running).toBe(false);
    expect(store.clock.getState().hasPendingTimer()).toBe(false);
    expect(store.codeCache.entryCount()).toBe(0);
    expect(store.browse.getState().currentFolderId).toBe(ROOT_ID);
    expect(store.browse.getState().searchQuery).toBe('');
    expect(store.browse.getState().toast).toBeNull();
    expect(store.browse.getState().pendingLastUsed.size).toBe(0);

    disconnect();
  });

  test('2秒おきの3回のコピーが最後のコピーから5秒後に1回だけ保存され、3件すべて更新される', async () => {
    const { store, local } = createFixture();
    await store.setup('password1234');
    const { vault, ids } = createSmallVault();
    await store.repo.mutate(() => ({ ok: true, value: vault }));

    vi.useFakeTimers();
    local.set.mockClear();

    store.recordLastUsed(ids.prodAdmin, 1000);
    await vi.advanceTimersByTimeAsync(2000);
    store.recordLastUsed(ids.stgAdmin, 3000);
    await vi.advanceTimersByTimeAsync(2000);
    store.recordLastUsed(ids.devViewer, 5000);

    // まだ5秒経っていないので保存されない
    await vi.advanceTimersByTimeAsync(4999);
    expect(local.set).not.toHaveBeenCalled();

    // 5秒経過で1回だけ保存される
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(local.set).toHaveBeenCalledTimes(1));

    const saved = store.getSnapshot().vault!;
    expect((saved.nodes[ids.prodAdmin] as EntryNode).lastUsedAt).toBe(1000);
    expect((saved.nodes[ids.stgAdmin] as EntryNode).lastUsedAt).toBe(3000);
    expect((saved.nodes[ids.devViewer] as EntryNode).lastUsedAt).toBe(5000);
    expect(store.browse.getState().pendingLastUsed.size).toBe(0);
  });

  test('手動ロック前に保存待ちが保存され、他ウィンドウで消えたエントリは飛ばして残りを保存する', async () => {
    const { store, local } = createFixture();
    await store.setup('password1234');
    const { vault, ids } = createSmallVault();
    await store.repo.mutate(() => ({ ok: true, value: vault }));

    // 1件だけ削除された状態を想定
    store.recordLastUsed('non-existent-entry', 9999);
    store.recordLastUsed(ids.prodAdmin, 7777);

    // 5秒待たずに手動ロック
    const order: string[] = [];
    const origSet = local.set.getMockImplementation()!;
    local.set.mockImplementation(async (items) => {
      order.push('save');
      return origSet(items);
    });
    const origNotify = store.lockNow;
    expect(typeof origNotify).toBe('function');

    await store.lockNow();
    expect(order).toEqual(['save']);

    await store.unlock('password1234');
    const unlocked = store.getSnapshot().vault!;
    expect((unlocked.nodes[ids.prodAdmin] as EntryNode).lastUsedAt).toBe(7777);
    expect(store.browse.getState().recentSnapshot[0]).toBe(ids.prodAdmin);
  });

  test('最終使用時刻の保存が停止しても手動ロックは進む', async () => {
    const { store, session } = createFixture();
    await store.setup('password1234');
    vi.useFakeTimers();
    const mutate = vi.spyOn(store.repo, 'mutate').mockImplementation(() => new Promise(() => {}));
    store.recordLastUsed('id', 1000);
    const locking = store.lockNow();
    expect(mutate).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(500);
    expect(store.getSnapshot().status).toBe('locked');
    expect(session.values.dek).toBeUndefined();
    await locking;
  });

  test('保存済みの lastUsedAt より古い値は上書きしない', async () => {
    const { store } = createFixture();
    await store.setup('password1234');
    const { vault, ids } = createSmallVault();
    const updated = updateEntry(vault, ids.prodAdmin, { lastUsedAt: 9000 });
    if (!updated.ok) throw new Error('update failed');
    await store.repo.mutate(() => ({ ok: true, value: updated.value }));

    store.recordLastUsed(ids.prodAdmin, 5000);
    await store.flushLastUsed();
    expect((store.getSnapshot().vault!.nodes[ids.prodAdmin] as EntryNode).lastUsedAt).toBe(9000);
  });

  test('検索中に startCreatingFolder を呼ぶと検索をクリアしてフォルダ作成状態に入る', async () => {
    const { store } = createFixture();
    await store.setup('password1234');
    const { vault } = createSmallVault();
    await store.repo.mutate(() => ({ ok: true, value: vault }));

    store.browse.getState().setSearchQuery('prod', store.getSnapshot().vault);
    expect(store.browse.getState().searchQuery).toBe('prod');
    expect(store.browse.getState().searchOrder.length).toBeGreaterThan(0);

    store.browse.getState().startCreatingFolder(store.getSnapshot().vault);
    expect(store.browse.getState().searchQuery).toBe('');
    expect(store.browse.getState().searchOrder).toEqual([]);
    expect(store.browse.getState().edit.creatingFolder).toBe(true);
  });
});

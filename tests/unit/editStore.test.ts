import { describe, expect, test } from 'vitest';
import { addEntry, createEmptyVault, createFolder, trash } from '../../src/core/tree';
import { ROOT_ID, type Result, type TreeError, type Vault } from '../../src/core/types';
import { createVaultBlob } from '../../src/crypto/vaultCrypto';
import { createBrowseStore, createPanelStore } from '../../src/ui/store';
import { fakeLock, fakeStorage } from './fakeStorage';

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Tree error: ${res.error.code}`);
  return res.value;
}

function makeVault() {
  let seq = 0;
  const ctx = () => ({ now: 1000 + seq, genId: () => `n${++seq}` });
  let v = createEmptyVault(ctx());
  v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // n1
  v = unwrap(createFolder(v, ROOT_ID, 'サービスB', undefined, undefined, ctx())); // n2
  v = unwrap(
    addEntry(
      v,
      ROOT_ID,
      { name: 'e1', otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 } },
      undefined,
      ctx(),
    ),
  ); // n3
  v = unwrap(
    addEntry(
      v,
      ROOT_ID,
      { name: 'e2', otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 } },
      undefined,
      ctx(),
    ),
  ); // n4
  return v;
}

describe('edit slice in store (2.2)', () => {
  test('検索の開始・変更・解除で名前変更が別の行に引き継がれない', () => {
    const browse = createBrowseStore();
    const vault = makeVault();
    for (const query of ['a', 'ab', '']) {
      browse.getState().startRenaming('n1');
      browse.getState().setSearchQuery(query, vault);
      expect(browse.getState().edit.renaming).toBeNull();
    }
  });

  test('選択・範囲選択・各解除条件（フォルダ変更・検索開始・編集モードOFF）', () => {
    const v = makeVault();
    const browse = createBrowseStore();
    const ordered = ['n1', 'n2', 'n3', 'n4'];

    browse.getState().setEditMode(true);
    expect(browse.getState().edit.editMode).toBe(true);

    // 1件選択 & Shift範囲選択
    browse.getState().toggleSelect('n1');
    expect([...browse.getState().edit.selection]).toEqual(['n1']);
    browse.getState().selectRange('n3', ordered);
    expect([...browse.getState().edit.selection].sort()).toEqual(['n1', 'n2', 'n3']);

    // フォルダを開くと選択が解除される
    browse.getState().openFolder('n1', v);
    expect(browse.getState().edit.selection.size).toBe(0);
    expect(browse.getState().edit.anchorId).toBeNull();

    // 戻って再選択 → 検索語が非空になると選択解除
    browse.getState().goUp(v);
    browse.getState().toggleSelect('n1');
    browse.getState().toggleSelect('n2');
    expect(browse.getState().edit.selection.size).toBe(2);
    browse.getState().setSearchQuery('a', v);
    expect(browse.getState().edit.selection.size).toBe(0);

    // 検索を空に戻して再選択 → 編集モード OFF で選択解除
    browse.getState().setSearchQuery('', v);
    browse.getState().toggleSelect('n1');
    expect(browse.getState().edit.selection.size).toBe(1);
    browse.getState().setEditMode(false);
    expect(browse.getState().edit.editMode).toBe(false);
    expect(browse.getState().edit.selection.size).toBe(0);
  });

  test('ボールト更新の整合: 消えたIDを選択から除き、消えた項目の名前入力を閉じる', () => {
    const v1 = makeVault();
    const browse = createBrowseStore();

    browse.getState().setEditMode(true);
    browse.getState().toggleSelect('n1');
    browse.getState().toggleSelect('n2');
    browse.getState().startRenaming('n1');

    // 他ウィンドウで n1 がゴミ箱に入れられた
    const v2 = unwrap(trash(v1, ['n1'], { now: 2000 }));
    browse.getState().reconcileVault(v2);

    expect([...browse.getState().edit.selection]).toEqual(['n2']);
    expect(browse.getState().edit.renaming).toBeNull();
  });

  test('ロック時に edit スライスとトーストが初期値に戻る', async () => {
    const v = makeVault();
    const local = fakeStorage();
    const session = fakeStorage();
    const blob = await createVaultBlob('test-pass-1234', v, 1000);
    await local.set({ vault: blob });

    const store = createPanelStore({
      local,
      session,
      withLock: fakeLock(),
      iterations: 1000,
      notify: async () => {},
    });

    await store.unlock('test-pass-1234');
    store.browse.getState().setEditMode(true);
    store.browse.getState().toggleSelect('n1');
    store.browse.getState().startRenaming('n2');
    store.browse.getState().setUndo({ kind: 'rename', before: v, after: v });
    store.browse.getState().showToast({ message: '移動しました', durationMs: 6000 });
    store.browse.getState().openTrash();

    store.lockLocal();

    const state = store.browse.getState();
    expect(state.edit.editMode).toBe(false);
    expect(state.edit.selection.size).toBe(0);
    expect(state.edit.anchorId).toBeNull();
    expect(state.edit.renaming).toBeNull();
    expect(state.edit.creatingFolder).toBe(false);
    expect(state.edit.undo).toBeNull();
    expect(state.toast).toBeNull();
    expect(state.trashOpen).toBe(false);
  });
});

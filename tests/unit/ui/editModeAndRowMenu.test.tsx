// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { updateEntry } from '../../../src/core/tree';
import { Panel } from '../../../src/ui/screens/Panel';
import { createSmallVault } from '../../fixtures/vaults';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('編集モードと行メニュー (3.1–3.3)', () => {
  test.each(['recent-list', 'search-results'])(
    '編集モードの %s では行をクリックしてもコピーしない',
    async (list) => {
      const { vault, ids } = createSmallVault();
      const recent = updateEntry(vault, ids.prodAdmin, { lastUsedAt: 1000 });
      if (!recent.ok) throw new Error(recent.error.code);
      const { store, setupUser, clipboardWrite, disconnect } = await createUnlockedHarness(
        recent.value,
      );
      const user = setupUser();
      render(<Panel store={store} />);
      const edit = screen.getByRole('button', { name: '編集モード' });
      await user.click(edit);
      if (list === 'search-results') await user.type(screen.getByRole('searchbox'), 'admin');
      const rows = within(screen.getByTestId(list));
      expect(rows.queryByRole('checkbox')).toBeNull();
      expect(rows.queryByTestId(/^drag-handle-/)).toBeNull();
      const row = rows.getByRole('button', { name: 'サービスA prod admin のコードをコピー' });
      await user.click(row);
      expect(clipboardWrite).not.toHaveBeenCalled();
      expect(screen.queryByTestId('toast')).toBeNull();
      await user.click(edit);
      await user.click(row);
      await screen.findByTestId('toast');
      expect(clipboardWrite).toHaveBeenCalledTimes(1);
      disconnect();
    },
  );

  test('3.1 FolderRow / EntryRow に button の入れ子が存在しない（通常モード・編集モード）', async () => {
    const { vault } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    const assertNoNestedButtons = () => {
      const buttons = document.querySelectorAll('button');
      for (const btn of buttons) {
        expect(btn.querySelector('button')).toBeNull();
      }
    };

    assertNoNestedButtons();

    await user.click(screen.getByRole('button', { name: '編集モード' }));
    assertNoNestedButtons();

    disconnect();
  });

  test('3.2 編集モード ON/OFF、本体クリックでコピー/展開しない、> で開く、検索結果に編集要素なし、ロックでOFF', async () => {
    const { vault, ids } = createSmallVault();
    const { store, clipboardWrite, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    const editBtn = screen.getByRole('button', { name: '編集モード' });
    expect(editBtn.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByTestId(`select-${ids.serviceA}`)).toBeNull();
    expect(screen.queryByTestId(`drag-handle-${ids.serviceA}`)).toBeNull();

    // 編集モード ON
    await user.click(editBtn);
    expect(editBtn.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId(`select-${ids.serviceA}`)).toBeTruthy();
    expect(screen.getByTestId(`drag-handle-${ids.serviceA}`)).toBeTruthy();
    expect(screen.getByTestId(`select-${ids.personal}`)).toBeTruthy();
    expect(screen.getByTestId(`drag-handle-${ids.personal}`)).toBeTruthy();

    // エントリ行の本体クリックではコピーせずトーストも出ない
    await user.click(screen.getByRole('button', { name: 'personal のコードをコピー' }));
    expect(clipboardWrite).not.toHaveBeenCalled();
    expect(screen.queryByTestId('toast')).toBeNull();

    // フォルダ行の本体クリックでは開かないが、右端の > で編集モードのまま開く
    await user.click(screen.getByRole('button', { name: 'サービスA' }));
    expect(store.browse.getState().currentFolderId).toBe('root');
    await user.click(screen.getByTestId(`folder-open-${ids.serviceA}`));
    expect(store.browse.getState().currentFolderId).toBe(ids.serviceA);
    expect(store.browse.getState().edit.editMode).toBe(true);

    // 検索結果にはチェックボックスとドラッグハンドルが出ない
    const searchInput = screen.getByRole('searchbox', { name: '検索' });
    await user.type(searchInput, 'admin');
    const results = screen.getByTestId('search-results');
    expect(within(results).queryAllByRole('checkbox')).toHaveLength(0);
    expect(within(results).queryByTestId(/^drag-handle-/)).toBeNull();
    await user.clear(searchInput);

    // 編集モード OFF で通常動作に戻る
    await user.click(editBtn);
    expect(editBtn.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByTestId(`select-${ids.prod}`)).toBeNull();

    // 再び ON → ロック → ロック解除で編集モードは OFF に戻る
    await user.click(editBtn);
    expect(store.browse.getState().edit.editMode).toBe(true);
    act(() => {
      store.lockLocal();
    });
    expect(store.getSnapshot().status).toBe('locked');
    await store.unlock('password1234');
    expect(store.browse.getState().edit.editMode).toBe(false);

    disconnect();
  });

  test('3.3 行メニュー: フォルダ行とエントリ行の項目、「…」・右クリック・Shift+F10・↑↓Enter・検索結果でも開ける', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // フォルダ行の「…」ボタン
    await user.click(screen.getByTestId(`row-menu-button-${ids.serviceA}`));
    const folderMenu = screen.getByTestId('row-menu');
    const folderLabels = within(folderMenu)
      .getAllByRole('menuitem')
      .map((el) => el.textContent?.replace(/>$/, '').trim());
    expect(folderLabels).toEqual([
      '名前を変更',
      '移動…',
      '環境タグ',
      'フォルダを解除',
      '配下をQRで書き出し',
      '削除',
    ]);
    expect(within(folderMenu).queryByRole('menuitem', { name: '詳細を編集' })).toBeNull();
    expect(store.browse.getState().overlayStack.some((o) => o.id === 'row-menu')).toBe(true);

    // Esc で閉じる（03 のモーダルスタック経由）
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('row-menu')).toBeNull();

    // エントリ行を右クリック
    fireEvent.contextMenu(screen.getByTestId(`entry-row-${ids.personal}`));
    const entryMenu = screen.getByTestId('row-menu');
    const entryLabels = within(entryMenu)
      .getAllByRole('menuitem')
      .map((el) => el.textContent?.trim());
    expect(entryLabels).toEqual([
      '名前を変更',
      '移動…',
      '詳細を編集',
      'QRコードで書き出し',
      '削除',
    ]);
    expect(within(entryMenu).queryByRole('menuitem', { name: '環境タグ' })).toBeNull();
    expect(within(entryMenu).queryByRole('menuitem', { name: 'フォルダを解除' })).toBeNull();

    // ↑↓ で移動して Enter で「名前を変更」を実行できる
    await user.keyboard('{ArrowDown}{ArrowUp}{Enter}');
    expect(screen.queryByTestId('row-menu')).toBeNull();
    expect(store.browse.getState().edit.renaming).toBe(ids.personal);
    act(() => {
      store.browse.getState().stopRenaming();
    });

    // Shift+F10 で行メニューを開ける
    const serviceBtn = screen.getByRole('button', { name: 'サービスA を開く' });
    serviceBtn.focus();
    fireEvent.keyDown(serviceBtn, { key: 'F10', shiftKey: true });
    expect(screen.getByTestId('row-menu')).toBeTruthy();
    await user.keyboard('{Escape}');

    // 検索結果の行でも開ける
    await user.type(screen.getByRole('searchbox', { name: '検索' }), 'personal');
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    expect(screen.getByTestId('row-menu')).toBeTruthy();

    disconnect();
  });
});

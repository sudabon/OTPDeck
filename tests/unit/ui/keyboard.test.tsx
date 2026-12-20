// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { totp } from '../../../src/core/totp';
import { createFolder, updateEntry } from '../../../src/core/tree';
import { ROOT_ID, type EntryNode } from '../../../src/core/types';
import { Browse } from '../../../src/ui/screens/Browse';
import { createScaleVault, createSmallVault } from '../../fixtures/vaults';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('キーボード操作 (6.1–6.7)', () => {
  test('6.1 IME 変換中の Enter とモーダル表示中の ↓ / Enter を無視する', async () => {
    const { vault } = createSmallVault();
    const { store, clipboardWrite, disconnect } = await createUnlockedHarness(vault);
    render(<Browse store={store} />);

    const searchInput = screen.getByRole('searchbox', { name: '検索' });
    fireEvent.change(searchInput, { target: { value: 'personal' } });
    searchInput.focus();

    // 結果1件でも IME 変換確定の Enter（isComposing: true / keyCode: 229）ではコピーしない
    fireEvent.keyDown(searchInput, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(searchInput, { key: 'Enter', keyCode: 229 });
    expect(clipboardWrite).not.toHaveBeenCalled();

    // モーダル（オーバーレイ）表示中は ↓ や Enter が効かない
    act(() => {
      store.browse.getState().pushOverlay({ id: 'test-modal' });
    });
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(searchInput);
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(clipboardWrite).not.toHaveBeenCalled();

    disconnect();
  });

  test('6.2 `/` で検索欄へフォーカス、↑↓ で「最近使った」→ 一覧の順に選択し端で止まる', async () => {
    const small = createSmallVault();
    const withRecent = updateEntry(small.vault, small.ids.prodAdmin, { lastUsedAt: 5000 });
    if (!withRecent.ok) throw new Error('updateEntry failed');
    const { store, disconnect } = await createUnlockedHarness(withRecent.value);
    const user = userEvent.setup();
    render(<Browse store={store} />);

    const searchInput = screen.getByRole('searchbox', { name: '検索' }) as HTMLInputElement;
    const serviceABtn = screen.getByRole('button', { name: 'サービスA を開く' });

    // フォルダ行から `/` で検索欄へフォーカス（`/` は入力されない）
    serviceABtn.focus();
    await user.keyboard('/');
    expect(document.activeElement).toBe(searchInput);
    expect(searchInput.value).toBe('');

    // 検索欄では `/` が通常入力される
    await user.keyboard('/');
    expect(searchInput.value).toBe('/');
    await user.clear(searchInput);

    // ↓ を続けて押すと「最近使った」の行 → ホームの一覧の行の順に進み、末尾で止まる
    const recentBtn = screen.getByRole('button', {
      name: 'サービスA prod admin のコードをコピー',
    });
    const serviceABtnAfterClear = screen.getByRole('button', { name: 'サービスA を開く' });
    const serviceBBtn = screen.getByRole('button', { name: 'サービスB を開く' });
    const personalBtn = screen.getByRole('button', { name: 'personal のコードをコピー' });
    const minimalBtn = screen.getByRole('button', { name: 'minimal のコードをコピー' });

    searchInput.focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(recentBtn);
    expect(recentBtn.tabIndex).toBe(0);
    expect(serviceABtnAfterClear.tabIndex).toBe(-1);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(serviceABtnAfterClear);
    expect(serviceABtnAfterClear.tabIndex).toBe(0);
    expect(recentBtn.tabIndex).toBe(-1);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(serviceBBtn);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(personalBtn);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(minimalBtn);

    // 末尾で ↓ を押しても動かない
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(minimalBtn);

    // 先頭行まで戻って ↑ を押すと検索欄へ戻る
    await user.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}');
    expect(document.activeElement).toBe(recentBtn);
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(searchInput);

    disconnect();
  });

  test('6.3 Enter / → でフォルダを開き先頭行を選択、エントリはコピー、Shift+Enter で次のコード', async () => {
    // 残り20秒（t = 10_000ms）→ 次のコード非表示の時間帯でも Shift+Enter で次のコードをコピーできる
    const { vault, ids } = createSmallVault();
    const { store, clipboardWrite, setupUser, disconnect } = await createUnlockedHarness(vault, {
      nowMs: 10_000,
    });
    vi.spyOn(Date, 'now').mockReturnValue(10_000);
    const user = setupUser();
    render(<Browse store={store} />);

    const prodEntry = store.getSnapshot().vault!.nodes[ids.prodAdmin] as EntryNode;
    const expectedCurrent = await totp(prodEntry.otp, 10_000);
    const expectedNext = await totp(prodEntry.otp, 30_000);

    // サービスA を選択して → で開くと先頭行（prod）が選択される
    const serviceABtn = screen.getByRole('button', { name: 'サービスA を開く' });
    serviceABtn.focus();
    await user.keyboard('{ArrowRight}');
    expect(store.browse.getState().currentFolderId).toBe(ids.serviceA);
    const prodBtn = screen.getByRole('button', { name: 'prod を開く' });
    expect(document.activeElement).toBe(prodBtn);

    // Enter で prod を開くと先頭行（admin）が選択される
    await user.keyboard('{Enter}');
    expect(store.browse.getState().currentFolderId).toBe(ids.prod);
    const adminBtn = screen.getByRole('button', {
      name: 'サービスA prod admin のコードをコピー',
    });
    expect(document.activeElement).toBe(adminBtn);

    // Enter で現在のコードをコピー
    await user.keyboard('{Enter}');
    expect(clipboardWrite).toHaveBeenLastCalledWith(expectedCurrent);
    expect(screen.getByTestId('toast').textContent).toBe(
      'コピーしました: サービスA / prod / admin',
    );

    // 次のコードボタンが出ていない時間帯でも Shift+Enter で次の周期のコードをコピー
    expect(screen.queryByTestId('next-code-button')).toBeNull();
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(clipboardWrite).toHaveBeenLastCalledWith(expectedNext);
    expect(screen.getByTestId('toast').textContent).toBe(
      '次のコードをコピーしました: サービスA / prod / admin',
    );

    disconnect();
  });

  test('6.4 Backspace / ← で1階層上へ移動し直前のフォルダ行を選択、検索語ありやホームでは移動しない', async () => {
    const { vault, ids } = createSmallVault();
    const { store, disconnect } = await createUnlockedHarness(vault);
    const user = userEvent.setup();
    render(<Browse store={store} />);

    const searchInput = screen.getByRole('searchbox', { name: '検索' }) as HTMLInputElement;

    // 1. ホームで空の検索欄にフォーカスがある状態で Backspace → 何も起きない
    searchInput.focus();
    await user.keyboard('{Backspace}');
    expect(store.browse.getState().currentFolderId).toBe(ROOT_ID);

    // サービスA → prod へ移動
    await user.click(screen.getByRole('button', { name: 'サービスA を開く' }));
    await user.click(screen.getByRole('button', { name: 'prod を開く' }));

    // 2. 検索欄に文字があるときの Backspace は文字削除のみで階層移動しない
    await user.type(searchInput, 'adm');
    await user.keyboard('{Backspace}');
    expect(searchInput.value).toBe('ad');
    expect(store.browse.getState().currentFolderId).toBe(ids.prod);
    await user.clear(searchInput);

    // 3. 空の検索欄で Backspace → サービスA へ戻る
    searchInput.focus();
    await user.keyboard('{Backspace}');
    expect(store.browse.getState().currentFolderId).toBe(ids.serviceA);

    // 再度 prod に入って、一覧の行を選択した状態で ← → サービスA へ戻り prod 行が選択される
    await user.click(screen.getByRole('button', { name: 'prod を開く' }));
    const adminBtn = screen.getByRole('button', {
      name: 'サービスA prod admin のコードをコピー',
    });
    adminBtn.focus();
    await user.keyboard('{ArrowLeft}');
    expect(store.browse.getState().currentFolderId).toBe(ids.serviceA);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'prod を開く' }));

    disconnect();
  });

  test('6.5 Esc でパンくず「…」ポップオーバーを先に閉じ、次に検索欄を空にしてフォーカスする', async () => {
    const { vault, ids } = createSmallVault();
    const { store, disconnect } = await createUnlockedHarness(vault);

    let roCallback: ResizeObserverCallback | null = null;
    class FakeResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        roCallback = cb;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);

    const user = userEvent.setup();
    render(<Browse store={store} />);

    await user.click(screen.getByRole('button', { name: 'サービスA を開く' }));
    await user.click(screen.getByRole('button', { name: 'prod を開く' }));

    const nav = screen.getByRole('navigation', { name: 'パンくずリスト' });
    const measure = screen.getByTestId('breadcrumb-measure');
    Object.defineProperty(nav, 'clientWidth', { configurable: true, value: 100 });
    Object.defineProperty(measure, 'scrollWidth', { configurable: true, value: 260 });
    act(() => {
      roCallback?.([], {} as ResizeObserver);
    });

    const searchInput = screen.getByRole('searchbox', { name: '検索' }) as HTMLInputElement;
    await user.type(searchInput, 'adm');

    // ポップオーバーを開く
    await user.click(screen.getByRole('button', { name: '省略された階層を表示' }));
    expect(screen.getByRole('menu', { name: '省略された階層' })).toBeTruthy();

    // 1回目の Esc: ポップオーバーだけが閉じ、検索欄の文字は残る
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu', { name: '省略された階層' })).toBeNull();
    expect(searchInput.value).toBe('adm');

    // 2回目の Esc: 検索欄が空になり、元のフォルダ（prod）に戻り、検索欄にフォーカスがある
    await user.keyboard('{Escape}');
    expect(searchInput.value).toBe('');
    expect(store.browse.getState().currentFolderId).toBe(ids.prod);
    expect(document.activeElement).toBe(searchInput);

    disconnect();
  });

  test('6.6 検索結果が1件のとき検索欄の Enter / Shift+Enter で即コピー、複数・0件では何もしない', async () => {
    const { vault, ids } = createSmallVault();
    const { store, clipboardWrite, setupUser, disconnect } = await createUnlockedHarness(vault, {
      nowMs: 10_000,
    });
    vi.spyOn(Date, 'now').mockReturnValue(10_000);
    const user = setupUser();
    render(<Browse store={store} />);

    const searchInput = screen.getByRole('searchbox', { name: '検索' });

    // 複数件（「admin」で2件）→ Enter で何もしない
    await user.type(searchInput, 'admin');
    expect(within(screen.getByTestId('search-results')).getAllByTestId(/^entry-row-/)).toHaveLength(
      2,
    );
    await user.keyboard('{Enter}');
    expect(clipboardWrite).not.toHaveBeenCalled();

    // 0件 → Enter で何もしない
    await user.clear(searchInput);
    await user.type(searchInput, 'no-such-entry');
    await user.keyboard('{Enter}');
    expect(clipboardWrite).not.toHaveBeenCalled();

    // 1件（「personal」）→ Enter で現在コード、Shift+Enter で次コード
    const personalEntry = store.getSnapshot().vault!.nodes[ids.personal] as EntryNode;
    const currentCode = await totp(personalEntry.otp, 10_000);
    const nextCode = await totp(personalEntry.otp, 30_000);

    await user.clear(searchInput);
    await user.type(searchInput, 'personal');
    await user.keyboard('{Enter}');
    expect(clipboardWrite).toHaveBeenLastCalledWith(currentCode);
    expect(screen.getByTestId('toast').textContent).toBe('コピーしました: personal');

    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(clipboardWrite).toHaveBeenLastCalledWith(nextCode);
    expect(screen.getByTestId('toast').textContent).toBe('次のコードをコピーしました: personal');

    disconnect();
  });

  test('6.7 125件フィクスチャでマウスを使わず `/` →「a pr adm」→ ↓ → Enter でコピーまで完了する', async () => {
    const scaleVault = createScaleVault();
    const { store, clipboardWrite, setupUser, disconnect } = await createUnlockedHarness(
      scaleVault,
      {
        nowMs: 10_000,
      },
    );
    vi.spyOn(Date, 'now').mockReturnValue(10_000);
    const user = setupUser();
    render(<Browse store={store} />);

    // ターゲットのエントリ（サービスA / prod / admin）を特定
    const vault = store.getSnapshot().vault!;
    const targetEntry = Object.values(vault.nodes).find((n): n is EntryNode => {
      if (n.kind !== 'entry' || n.name !== 'admin') return false;
      const parent = n.parentId ? vault.nodes[n.parentId] : undefined;
      const grand = parent?.parentId ? vault.nodes[parent.parentId] : undefined;
      return parent?.name === 'prod' && grand?.name === 'サービスA';
    });
    expect(targetEntry).toBeDefined();
    const expectedCode = await totp(targetEntry!.otp, 10_000);

    // 初期フォーカスは検索欄。外に移ってから / のショートカットを試す。
    await user.tab();
    await user.keyboard('/a pr adm{ArrowDown}{Enter}');

    expect(clipboardWrite).toHaveBeenCalledWith(expectedCode);
    expect(screen.getByTestId('toast').textContent).toBe(
      'コピーしました: サービスA / prod / admin',
    );
    expect(screen.getByTestId('toast').getAttribute('data-tone')).toBe('prod');

    disconnect();
  });

  test('空のフォルダへキーボードで入ったときと、階層 1 から戻るボタンでホームに戻ったときフォーカスを失わない', async () => {
    const { vault } = createSmallVault();
    const withEmpty = createFolder(vault, ROOT_ID, '空フォルダ');
    if (!withEmpty.ok) throw new Error('createFolder failed');
    const { store, disconnect } = await createUnlockedHarness(withEmpty.value);
    const user = userEvent.setup();
    render(<Browse store={store} />);

    // 1. 空フォルダへキーボード（Enter）で入ると検索欄へフォーカスが移る
    const emptyFolderBtn = screen.getByRole('button', { name: '空フォルダ を開く' });
    emptyFolderBtn.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('このフォルダは空です')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: '検索' }));

    // 2. 階層 1 でヘッダーの「戻る」ボタンを押してホームへ戻ると、ボタンが disabled になってもフォーカスが body に落ちない
    const backBtn = screen.getByRole('button', { name: '戻る' }) as HTMLButtonElement;
    backBtn.focus();
    await user.keyboard('{Enter}');
    expect(store.browse.getState().currentFolderId).toBe(ROOT_ID);
    expect(backBtn.disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '空フォルダ を開く' }));

    // 3. 子要素が既に preventDefault 済みの Enter イベントではフォルダを誤って開かない
    const prevented = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    prevented.preventDefault();
    document.activeElement?.dispatchEvent(prevented);
    expect(store.browse.getState().currentFolderId).toBe(ROOT_ID);

    disconnect();
  });
});

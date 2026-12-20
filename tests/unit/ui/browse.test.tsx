// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  addEntry,
  createEmptyVault,
  createFolder,
  restore,
  trash,
  updateEntry,
} from '../../../src/core/tree';
import { ROOT_ID, type EntryNode } from '../../../src/core/types';
import { Panel } from '../../../src/ui/screens/Panel';
import { createSmallVault, generateBase32Secret } from '../../fixtures/vaults';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test.each(['pointerdown', 'keydown', 'wheel'])(
  'ブラウズ中の %s を ACTIVITY として通知し、ロック後は停止する',
  async (type) => {
    const { store, notify } = await createUnlockedHarness();
    render(<Panel store={store} />);
    fireEvent(screen.getByRole('searchbox'), new Event(type, { bubbles: true }));
    expect(notify).toHaveBeenCalledExactlyOnceWith({ type: 'ACTIVITY' });
    act(() => store.lockLocal());
    fireEvent(window, new Event(type));
    expect(notify).toHaveBeenCalledOnce();
  },
);

describe('ブラウズ画面・ドリルダウン・ヘッダー・パンくず・最近使った (3.1–3.7)', () => {
  test('3.1 ロック解除直後はホームの一覧・パンくず「ホーム」だけ・空の検索欄から始まる', async () => {
    const { vault } = createSmallVault();
    const { store, disconnect } = await createUnlockedHarness(vault);

    render(<Panel store={store} />);

    const nav = screen.getByRole('navigation', { name: 'パンくずリスト' });
    expect(
      within(nav)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['ホーム']);
    expect((screen.getByRole('searchbox', { name: '検索' }) as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: '戻る' })).toHaveProperty('disabled', true);

    disconnect();
  });

  test('3.2 ドリルダウン一覧: 保存された表示順、ゴミ箱除外、クリックで1階層下へ', async () => {
    const now = 1_700_000_000_000;
    let seq = 0;
    const ctx = { now, genId: () => `ord-${++seq}` };
    const unwrap = <T,>(res: { ok: true; value: T } | { ok: false; error: unknown }): T => {
      if (!res.ok) throw new Error('tree op failed');
      return res.value;
    };

    let v = createEmptyVault(ctx);
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx));
    const serviceA = (v.nodes[ROOT_ID] as { children: string[] }).children[0]!;

    v = unwrap(createFolder(v, serviceA, 'prod', undefined, 'prod', ctx));
    v = unwrap(
      addEntry(
        v,
        serviceA,
        {
          name: 'readonly',
          otp: { secret: generateBase32Secret(1), algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx,
      ),
    );
    v = unwrap(createFolder(v, serviceA, 'stg', undefined, 'stg', ctx));
    v = unwrap(createFolder(v, serviceA, 'trashed-folder', undefined, undefined, ctx));
    const serviceChildren = (v.nodes[serviceA] as { children: string[] }).children;
    const trashedId = serviceChildren[3]!;
    v = unwrap(trash(v, [trashedId], ctx));

    const { store, setupUser, disconnect } = await createUnlockedHarness(v, { nowMs: 10_000 });
    const user = setupUser();
    render(<Panel store={store} />);

    await user.click(screen.getByRole('button', { name: 'サービスA を開く' }));

    const nav = screen.getByRole('navigation', { name: 'パンくずリスト' });
    expect(
      within(nav)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['ホーム', 'サービスA']);

    const list = screen.getByTestId('folder-list');
    const rowLabels = within(list)
      .getAllByRole('button')
      .map((btn) => btn.getAttribute('aria-label'))
      .filter((label) => label !== null && !label.endsWith('のメニュー'));
    expect(rowLabels).toEqual(['prod を開く', 'サービスA readonly のコードをコピー', 'stg を開く']);
    expect(screen.queryByText('trashed-folder')).toBeNull();

    disconnect();
  });

  test('3.2 空のボールトと空のフォルダの文言を表示する', async () => {
    const emptyVault = createEmptyVault({ now: 1000 });
    const h1 = await createUnlockedHarness(emptyVault);
    render(<Panel store={h1.store} />);
    expect(screen.getByText('まだエントリがありません')).toBeTruthy();
    expect(screen.getByText(/「追加」または「QRを読み取る」/)).toBeTruthy();
    h1.disconnect();
    cleanup();

    const withEmptyFolder = createFolder(emptyVault, ROOT_ID, '空フォルダ');
    if (!withEmptyFolder.ok) throw new Error('createFolder failed');
    const h2 = await createUnlockedHarness(withEmptyFolder.value);
    const user = userEvent.setup();
    render(<Panel store={h2.store} />);
    await user.click(screen.getByRole('button', { name: '空フォルダ を開く' }));
    expect(screen.getByText('このフォルダは空です')).toBeTruthy();
    h2.disconnect();
  });

  test('3.3 FolderRow: 環境タグバッジ（自身・継承・なし）、ゴミ箱外の子孫エントリ数、アクセシブルな名前', async () => {
    let seq = 0;
    const ctx = { now: 1000, genId: () => `f-${++seq}` };
    const unwrap = <T,>(res: { ok: true; value: T } | { ok: false; error: unknown }): T => {
      if (!res.ok) throw new Error('tree op failed');
      return res.value;
    };

    let v = createEmptyVault(ctx);
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx));
    const serviceA = (v.nodes[ROOT_ID] as { children: string[] }).children[0]!;

    v = unwrap(createFolder(v, serviceA, 'prod', undefined, 'prod', ctx));
    const prod = (v.nodes[serviceA] as { children: string[] }).children[0]!;
    for (let i = 0; i < 3; i++) {
      v = unwrap(
        addEntry(
          v,
          prod,
          {
            name: `p${i}`,
            otp: { secret: generateBase32Secret(i), algorithm: 'SHA1', digits: 6, period: 30 },
          },
          undefined,
          ctx,
        ),
      );
    }

    // タグなしの「stg」フォルダ
    v = unwrap(createFolder(v, serviceA, 'stg', undefined, undefined, ctx));
    const untaggedStg = (v.nodes[serviceA] as { children: string[] }).children[1]!;
    v = unwrap(
      addEntry(
        v,
        untaggedStg,
        {
          name: 's1',
          otp: { secret: generateBase32Secret(10), algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx,
      ),
    );
    v = unwrap(
      addEntry(
        v,
        untaggedStg,
        {
          name: 's2-trash',
          otp: { secret: generateBase32Secret(11), algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx,
      ),
    );
    const trashTarget = (v.nodes[untaggedStg] as { children: string[] }).children[1]!;
    v = unwrap(trash(v, [trashTarget], ctx));

    // サービスA 直下のエントリ1件 → サービスA 配下合計は 3 + 1 + 1 = 5
    v = unwrap(
      addEntry(
        v,
        serviceA,
        {
          name: 'direct',
          otp: { secret: generateBase32Secret(12), algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx,
      ),
    );

    // stg タグ付きフォルダの子である blue フォルダ（継承バッジ確認用）
    v = unwrap(createFolder(v, ROOT_ID, 'tagged-stg', undefined, 'stg', ctx));
    const taggedStg = (v.nodes[ROOT_ID] as { children: string[] }).children[1]!;
    v = unwrap(createFolder(v, taggedStg, 'blue', undefined, undefined, ctx));
    const blue = (v.nodes[taggedStg] as { children: string[] }).children[0]!;

    const { store, setupUser, disconnect } = await createUnlockedHarness(v, { nowMs: 10_000 });
    const user = setupUser();
    render(<Panel store={store} />);

    // ホームで サービスA の件数が 5
    const serviceRow = screen.getByRole('button', { name: 'サービスA を開く' });
    expect(within(serviceRow).getByTestId('entry-count').textContent).toBe('5');
    expect(serviceRow.getAttribute('aria-describedby')).toBeTruthy();

    // サービスA の中: prod は赤い prod バッジ、タグなしの stg はバッジなし
    await user.click(serviceRow);
    const prodRow = screen.getByRole('button', { name: 'prod を開く' });
    expect(within(prodRow).getByTestId('env-badge').getAttribute('data-env-tag')).toBe('prod');
    const untaggedStgRow = screen.getByRole('button', { name: 'stg を開く' });
    expect(within(untaggedStgRow).queryByTestId('env-badge')).toBeNull();

    // tagged-stg の中の blue は継承した stg バッジを表示する
    await user.click(screen.getByRole('button', { name: 'ホーム' }));
    await user.click(screen.getByRole('button', { name: 'tagged-stg を開く' }));
    const blueRow = screen.getByTestId(`folder-row-${blue}`);
    expect(within(blueRow).getByTestId('env-badge').getAttribute('data-env-tag')).toBe('stg');

    disconnect();
  });

  test('3.4 ヘッダー1段目: 戻る・パンくず移動・検索中の解除・ロック前の保存順序', async () => {
    const { vault, ids } = createSmallVault();
    const { store, local, notify, disconnect } = await createUnlockedHarness(vault);
    const user = userEvent.setup();
    render(<Panel store={store} />);

    // ホーム → サービスA → prod
    await user.click(screen.getByRole('button', { name: 'サービスA を開く' }));
    await user.click(screen.getByRole('button', { name: 'prod を開く' }));

    // 検索中に戻るボタンを押すと検索欄が空になり サービスA に移動する
    const searchInput = screen.getByRole('searchbox', { name: '検索' }) as HTMLInputElement;
    await user.type(searchInput, 'adm');
    expect(searchInput.value).toBe('adm');
    await user.click(screen.getByRole('button', { name: '戻る' }));
    expect(searchInput.value).toBe('');
    expect(store.browse.getState().currentFolderId).toBe(ids.serviceA);

    // パンくずの「ホーム」でホームへ移動
    await user.click(screen.getByRole('button', { name: 'ホーム' }));
    expect(store.browse.getState().currentFolderId).toBe(ROOT_ID);

    // 保存待ちを積んでロックボタンを押すと、保存がロック通知より先に呼ばれる
    const order: string[] = [];
    const origSet = local.set.getMockImplementation()!;
    local.set.mockImplementation(async (items) => {
      order.push('save');
      return origSet(items);
    });
    notify.mockImplementation(async () => {
      order.push('lock-notify');
    });

    store.recordLastUsed(ids.prodAdmin, 123456);
    await user.click(screen.getByRole('button', { name: 'ロック' }));

    await vi.waitFor(() => expect(store.getSnapshot().status).toBe('locked'));
    expect(order).toEqual(['save', 'lock-notify']);

    disconnect();
  });

  test('3.5 パンくずが幅に収まらないとき「ホーム / … / prod」に縮め、ポップオーバーから移動できる', async () => {
    const { vault, ids } = createSmallVault();
    const { store, disconnect } = await createUnlockedHarness(vault);

    // ResizeObserver と幅の計測を差し替える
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
    render(<Panel store={store} />);

    await user.click(screen.getByRole('button', { name: 'サービスA を開く' }));
    await user.click(screen.getByRole('button', { name: 'prod を開く' }));

    const nav = screen.getByRole('navigation', { name: 'パンくずリスト' });
    const measure = screen.getByTestId('breadcrumb-measure');
    Object.defineProperty(nav, 'clientWidth', { configurable: true, value: 120 });
    Object.defineProperty(measure, 'scrollWidth', { configurable: true, value: 260 });

    act(() => {
      roCallback?.([], {} as ResizeObserver);
    });

    const buttons = within(nav).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['ホーム', '…', 'prod']);

    // 「…」を押すとポップオーバーが開き「サービスA」を選んで移動できる
    await user.click(screen.getByRole('button', { name: '省略された階層を表示' }));
    expect(store.browse.getState().overlayStack.map((o) => o.id)).toEqual(['breadcrumb-overflow']);
    const menu = screen.getByRole('menu', { name: '省略された階層' });
    within(menu).getByRole('menuitem', { name: 'サービスA' }).focus();
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(buttons[1]);
    await user.click(buttons[1]!);
    await user.click(screen.getByRole('menuitem', { name: 'サービスA' }));

    expect(store.browse.getState().currentFolderId).toBe(ids.serviceA);
    expect(store.browse.getState().overlayStack).toEqual([]);

    disconnect();
  });

  test('3.6 ヘッダー2段目の4ボタンの順序・名前・未提供時の無効表示と無操作', async () => {
    const { vault } = createSmallVault();
    const { store, disconnect } = await createUnlockedHarness(vault);
    const user = userEvent.setup();
    render(<Panel store={store} />);

    const actions = screen.getByTestId('header-actions');
    const buttons = within(actions).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'QRを読み取る',
      '追加',
      '編集モード',
      'メニュー',
    ]);

    const vaultBefore = store.getSnapshot().vault;
    const folderBefore = store.browse.getState().currentFolderId;

    // 「追加」「編集モード」「メニュー」は有効化されており、未提供の「QRを読み取る」は準備中表示
    for (const btn of buttons) {
      const label = btn.getAttribute('aria-label');
      if (label === '追加' || label === '編集モード' || label === 'メニュー') {
        expect(btn.getAttribute('aria-disabled')).toBeNull();
        expect(btn.getAttribute('title')).toBe(label);
      } else {
        expect(btn.getAttribute('aria-disabled')).toBe('true');
        expect(btn.getAttribute('title')).toBe('この機能は準備中です');
        await user.click(btn);
      }
    }

    expect(store.getSnapshot().vault).toBe(vaultBefore);
    expect(store.browse.getState().currentFolderId).toBe(folderBefore);

    disconnect();
  });

  test('3.7 「最近使った」: 履歴なしで非表示、最大5件の新しい順、表示中は並びを変えない', async () => {
    // 1. 使用履歴なし → 見出しごと非表示
    const small = createSmallVault();
    const hEmpty = await createUnlockedHarness(small.vault);
    render(<Panel store={hEmpty.store} />);
    expect(screen.queryByText('最近使った')).toBeNull();
    hEmpty.disconnect();
    cleanup();

    // 2. 7件の使用履歴 → 新しい順の5件、パス付き
    let seq = 0;
    const ctx = { now: 1000, genId: () => `r-${++seq}` };
    const unwrap = <T,>(res: { ok: true; value: T } | { ok: false; error: unknown }): T => {
      if (!res.ok) throw new Error('tree op failed');
      return res.value;
    };
    let v = createEmptyVault(ctx);
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx));
    const svc = (v.nodes[ROOT_ID] as { children: string[] }).children[0]!;
    v = unwrap(createFolder(v, svc, 'prod', undefined, 'prod', ctx));
    const prod = (v.nodes[svc] as { children: string[] }).children[0]!;

    const entryIds: string[] = [];
    for (let i = 1; i <= 7; i++) {
      v = unwrap(
        addEntry(
          v,
          prod,
          {
            name: `role${i}`,
            otp: { secret: generateBase32Secret(i), algorithm: 'SHA1', digits: 6, period: 30 },
          },
          undefined,
          ctx,
        ),
      );
      const children = (v.nodes[prod] as { children: string[] }).children;
      const eid = children[children.length - 1]!;
      entryIds.push(eid);
      v = unwrap(updateEntry(v, eid, { lastUsedAt: i * 1000 }));
    }

    const h = await createUnlockedHarness(v);
    const user = userEvent.setup();
    render(<Panel store={h.store} />);

    const recentList = screen.getByTestId('recent-list');
    const initialOrder = within(recentList)
      .getAllByTestId('entry-name')
      .map((el) => el.textContent);
    expect(initialOrder).toEqual(['role7', 'role6', 'role5', 'role4', 'role3']);

    const paths = within(recentList)
      .getAllByTestId('entry-path')
      .map((el) => el.textContent);
    expect(paths[0]).toBe('サービスA / prod');

    // 3件目（role5）をコピーしても、ホーム表示中は並びが変わらない
    await user.click(screen.getByRole('button', { name: 'サービスA prod role5 のコードをコピー' }));
    const afterCopyOrder = within(screen.getByTestId('recent-list'))
      .getAllByTestId('entry-name')
      .map((el) => el.textContent);
    expect(afterCopyOrder).toEqual(['role7', 'role6', 'role5', 'role4', 'role3']);

    // フォルダを開くと「最近使った」は非表示、ホームへ戻ると role5 が先頭になる
    await user.click(screen.getByRole('button', { name: 'サービスA を開く' }));
    expect(screen.queryByText('最近使った')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'ホーム' }));
    const reenteredOrder = within(screen.getByTestId('recent-list'))
      .getAllByTestId('entry-name')
      .map((el) => el.textContent);
    expect(reenteredOrder[0]).toBe('role5');

    // 非表示イベントで保存待ちが即時保存されることも確認 (4.6)
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    fireEvent(document, new Event('visibilitychange'));
    await vi.waitFor(() => {
      const savedEntry = h.store.getSnapshot().vault!.nodes[entryIds[4]!] as EntryNode;
      expect(savedEntry.lastUsedAt).toBeGreaterThan(7000);
    });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });

    h.disconnect();
  });

  test('行メニューを開いた項目が他ウィンドウで削除された後、復元されてもメニューが再表示されない', async () => {
    const { vault, ids } = createSmallVault();
    const h = await createUnlockedHarness(vault);
    const user = h.setupUser();
    render(<Panel store={h.store} />);

    // ホームのエントリ行でコンテキストメニューを開く
    fireEvent.contextMenu(screen.getByTestId(`entry-row-${ids.personal}`));
    expect(screen.getByTestId('row-menu')).toBeTruthy();

    // 対象項目がゴミ箱へ移動されるとメニューが閉じる
    await act(async () => {
      await h.store.repo.mutate((v) => trash(v, [ids.personal]));
    });
    await waitFor(() => expect(screen.queryByTestId('row-menu')).toBeNull());

    // その後復元されても行メニューが突然再表示されない
    await act(async () => {
      await h.store.repo.mutate((v) => restore(v, [ids.personal]));
    });
    await waitFor(() => expect(screen.getByTestId(`entry-row-${ids.personal}`)).toBeTruthy());
    expect(screen.queryByTestId('row-menu')).toBeNull();

    // 検索中に「追加 → フォルダ」を選ぶと検索がクリアされてフォルダ作成入力欄が表示される
    await user.type(screen.getByRole('searchbox', { name: '検索' }), 'prod');
    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: 'フォルダ' }));
    expect((screen.getByRole('searchbox', { name: '検索' }) as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('textbox', { name: '新しいフォルダ名' })).toBeTruthy();

    h.disconnect();
  });
});

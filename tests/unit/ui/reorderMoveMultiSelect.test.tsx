// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { addEntry, createEmptyVault, createFolder } from '../../../src/core/tree';
import {
  ROOT_ID,
  type FolderNode,
  type Result,
  type TreeError,
  type Vault,
} from '../../../src/core/types';
import { Panel } from '../../../src/ui/screens/Panel';
import { createSmallVault, generateBase32Secret } from '../../fixtures/vaults';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Tree error: ${res.error.code}`);
  return res.value;
}

describe('Alt並べ替え・移動ダイアログ・複数選択・まとめる・解除 (6.2, 6.7, 7.1–7.4)', () => {
  test('6.2 Alt+↑/↓ による並べ替え（編集モード中のみ・フォーカス維持・端では無操作）', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // 編集モード OFF では Alt+↓ しても並び順は変わらない
    const serviceABtnNormal = screen.getByRole('button', { name: 'サービスA を開く' });
    serviceABtnNormal.focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect((store.getSnapshot().vault!.nodes[ROOT_ID] as FolderNode).children[0]).toBe(
      ids.serviceA,
    );

    // 編集モード ON
    await user.click(screen.getByRole('button', { name: '編集モード' }));

    // 先頭行で Alt+↑ → 無操作・トーストなし
    const firstBtn = screen.getByRole('button', { name: 'サービスA' });
    firstBtn.focus();
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect((store.getSnapshot().vault!.nodes[ROOT_ID] as FolderNode).children[0]).toBe(
      ids.serviceA,
    );
    expect(screen.queryByTestId('toast')).toBeNull();

    // 2番目の行（サービスB）にフォーカスして Alt+↑ → 先頭へ移動しフォーカスがその行に残る
    const secondBtn = screen.getByRole('button', { name: 'サービスB' });
    secondBtn.focus();
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');

    await waitFor(() => {
      expect((store.getSnapshot().vault!.nodes[ROOT_ID] as FolderNode).children[0]).toBe(
        ids.serviceB,
      );
    });
    expect(screen.getByTestId('toast').textContent).toContain('並べ替えました');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'サービスB' }));

    disconnect();
  });

  test('6.7 行メニュー「移動…」で移動先を選び末尾へ移動、同名があるときは警告付きトースト', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // サービスA / prod へ入り、admin を stg（同名 admin が既に存在する）へ移動する
    await user.click(screen.getByRole('button', { name: 'サービスA を開く' }));
    await user.click(screen.getByRole('button', { name: 'prod を開く' }));

    await user.click(screen.getByTestId(`row-menu-button-${ids.prodAdmin}`));
    await user.click(screen.getByRole('menuitem', { name: '移動…' }));

    const picker = screen.getByRole('dialog', { name: 'フォルダを選択' });
    await user.click(within(picker).getByTestId(`folder-picker-item-${ids.stg}`));
    await user.click(within(picker).getByRole('button', { name: '選択' }));

    await waitFor(() => {
      const stgFolder = store.getSnapshot().vault!.nodes[ids.stg] as FolderNode;
      expect(stgFolder.children[stgFolder.children.length - 1]).toBe(ids.prodAdmin);
    });
    expect(screen.getByTestId('toast').textContent).toContain(
      '移動しました（移動先に同じ名前の項目があります）',
    );

    disconnect();
  });

  test('7.1 & 7.2 複数選択（クリック・Space・Shift範囲選択・各解除条件）とアクションバー・複数移動・深さ3無効', async () => {
    let seq = 0;
    const ctx = () => ({ now: 1000 + seq, genId: () => `ms-${++seq}` });
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'F1', undefined, undefined, ctx())); // ms-1
    v = unwrap(createFolder(v, 'ms-1', 'F2', undefined, undefined, ctx())); // ms-2
    v = unwrap(createFolder(v, 'ms-2', 'F3', undefined, undefined, ctx())); // ms-3 (depth 3)
    v = unwrap(
      addEntry(
        v,
        'ms-3',
        {
          name: 'deep-entry',
          otp: { secret: generateBase32Secret(1), algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx(),
      ),
    ); // ms-4
    for (let i = 1; i <= 5; i++) {
      v = unwrap(
        addEntry(
          v,
          ROOT_ID,
          {
            name: `e${i}`,
            otp: { secret: generateBase32Secret(i + 1), algorithm: 'SHA1', digits: 6, period: 30 },
          },
          undefined,
          ctx(),
        ),
      ); // ms-5 .. ms-9
    }

    const { store, setupUser, disconnect } = await createUnlockedHarness(v);
    const user = setupUser();
    render(<Panel store={store} />);

    await user.click(screen.getByRole('button', { name: '編集モード' }));

    // 1件選択 → アクションバー表示
    await user.click(screen.getByTestId('select-ms-5'));
    expect(screen.getByTestId('selection-count').textContent).toBe('1件選択');

    // チェックボックスを外すとアクションバーが消える
    await user.click(screen.getByTestId('select-ms-5'));
    expect(screen.queryByTestId('selection-action-bar')).toBeNull();

    // 2行目（ms-5）を Space で選択 → 5行目（ms-8）を Shift+クリック → 4件選択
    const cb5 = screen.getByTestId('select-ms-5');
    cb5.focus();
    await user.keyboard(' ');
    expect(screen.getByTestId('selection-count').textContent).toBe('1件選択');

    fireEvent.click(screen.getByTestId('select-ms-8'), { shiftKey: true });
    expect(screen.getByTestId('selection-count').textContent).toBe('4件選択');

    // 「選択解除」で全解除
    await user.click(screen.getByRole('button', { name: '選択解除' }));
    expect(screen.queryByTestId('selection-action-bar')).toBeNull();

    // 2件選択中に検索入力 → 選択解除、チェックボックスもアクションバーも消える
    await user.click(screen.getByTestId('select-ms-5'));
    await user.click(screen.getByTestId('select-ms-6'));
    const searchInput = screen.getByRole('searchbox', { name: '検索' });
    await user.type(searchInput, 'e1');
    expect(screen.queryByTestId('selection-action-bar')).toBeNull();
    await user.clear(searchInput);

    // 2件選択してアクションバー「移動…」→ 元の表示順のまま F1 末尾へ移り選択解除
    await user.click(screen.getByTestId('select-ms-7'));
    await user.click(screen.getByTestId('select-ms-5'));
    await user.click(
      within(screen.getByTestId('selection-action-bar')).getByRole('button', { name: '移動…' }),
    );
    const picker = screen.getByRole('dialog', { name: 'フォルダを選択' });
    await user.click(within(picker).getByTestId('folder-picker-item-ms-1'));
    await user.click(within(picker).getByRole('button', { name: '選択' }));

    await waitFor(() => {
      const f1 = store.getSnapshot().vault!.nodes['ms-1'] as FolderNode;
      expect(f1.children.slice(-2)).toEqual(['ms-5', 'ms-7']);
    });
    expect(screen.queryByTestId('selection-action-bar')).toBeNull();

    // 深さ3のフォルダ F3 へ入ると「まとめる」が無効で理由が出る
    await user.click(screen.getByTestId('folder-open-ms-1'));
    await user.click(screen.getByTestId('folder-open-ms-2'));
    await user.click(screen.getByTestId('folder-open-ms-3'));
    await user.click(screen.getByTestId('select-ms-4'));
    const actionBar = screen.getByTestId('selection-action-bar');
    const wrapBtn = within(actionBar).getByRole('button', {
      name: 'まとめる',
    }) as HTMLButtonElement;
    expect(wrapBtn.disabled).toBe(true);
    expect(within(actionBar).getByTestId('wrap-disabled-reason').textContent).toBe(
      '階層の上限(3段)を超えます',
    );

    disconnect();
  });

  test('7.3 & 7.4 「新しいフォルダにまとめる」（キャンセル含む）と「フォルダを解除」（空フォルダ含む）', async () => {
    let seq = 0;
    const ctx = () => ({ now: 1000 + seq, genId: () => `wd-${++seq}` });
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // wd-1
    for (const name of ['admin', 'viewer', 'ops', 'stg-admin']) {
      v = unwrap(
        addEntry(
          v,
          'wd-1',
          {
            name,
            otp: {
              secret: generateBase32Secret(seq + 1),
              algorithm: 'SHA1',
              digits: 6,
              period: 30,
            },
          },
          undefined,
          ctx(),
        ),
      ); // wd-2, wd-3, wd-4, wd-5
    }
    v = unwrap(createFolder(v, 'wd-1', 'empty-folder', undefined, undefined, ctx())); // wd-6

    const { store, setupUser, disconnect } = await createUnlockedHarness(v);
    const user = setupUser();
    render(<Panel store={store} />);

    await user.click(screen.getByRole('button', { name: 'サービスA を開く' }));
    await user.click(screen.getByRole('button', { name: '編集モード' }));

    // admin (wd-2) と ops (wd-4) を選択
    await user.click(screen.getByTestId('select-wd-2'));
    await user.click(screen.getByTestId('select-wd-4'));

    // まとめる → キャンセルで変わらない
    await user.click(screen.getByRole('button', { name: 'まとめる' }));
    const dialog1 = screen.getByTestId('wrap-folder-dialog');
    await user.type(within(dialog1).getByTestId('wrap-folder-name-input'), 'prod');
    await user.click(within(dialog1).getByRole('button', { name: 'キャンセル' }));
    expect(screen.queryByTestId('wrap-folder-dialog')).toBeNull();
    expect(screen.getByTestId('selection-count').textContent).toBe('2件選択');

    // 再度まとめる → prod を入力（環境タグ提案あり）して確定
    await user.click(screen.getByRole('button', { name: 'まとめる' }));
    const dialog2 = screen.getByTestId('wrap-folder-dialog');
    const nameInput = within(dialog2).getByTestId('wrap-folder-name-input') as HTMLInputElement;
    expect(nameInput.placeholder).toBe('環境');
    await user.type(nameInput, 'prod');
    expect(within(dialog2).getByTestId('suggested-env-tag').getAttribute('data-env-tag')).toBe(
      'prod',
    );
    await user.click(within(dialog2).getByRole('button', { name: 'まとめる' }));

    await waitFor(() => {
      const svc = store.getSnapshot().vault!.nodes['wd-1'] as FolderNode;
      const names = svc.children.map((id) => store.getSnapshot().vault!.nodes[id]?.name);
      expect(names).toEqual(['prod', 'viewer', 'stg-admin', 'empty-folder']);
    });

    const svcAfterWrap = store.getSnapshot().vault!.nodes['wd-1'] as FolderNode;
    const prodId = svcAfterWrap.children[0]!;
    const prodFolder = store.getSnapshot().vault!.nodes[prodId] as FolderNode;
    expect(prodFolder.envTag).toBe('prod');
    expect(prodFolder.children).toEqual(['wd-2', 'wd-4']);

    // 「フォルダを解除」→ admin, ops が元の位置に展開されゴミ箱に入らない
    await user.click(screen.getByTestId(`row-menu-button-${prodId}`));
    await user.click(screen.getByRole('menuitem', { name: 'フォルダを解除' }));

    await waitFor(() => {
      const svc = store.getSnapshot().vault!.nodes['wd-1'] as FolderNode;
      const names = svc.children.map((id) => store.getSnapshot().vault!.nodes[id]?.name);
      expect(names).toEqual(['admin', 'ops', 'viewer', 'stg-admin', 'empty-folder']);
    });
    expect(screen.getByTestId('toast').textContent).toContain('フォルダを解除しました');
    expect(screen.getByTestId('toast').textContent).toContain('環境タグ「prod」も解除されました');
    expect(store.getSnapshot().vault!.nodes[prodId]).toBeUndefined();

    // 空のフォルダの解除
    await user.click(screen.getByTestId('row-menu-button-wd-6'));
    await user.click(screen.getByRole('menuitem', { name: 'フォルダを解除' }));
    await waitFor(() => {
      expect(store.getSnapshot().vault!.nodes['wd-6']).toBeUndefined();
    });

    disconnect();
  });
});

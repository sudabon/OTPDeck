// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  addEntry,
  createEmptyVault,
  createFolder,
  rename,
  updateEntry,
} from '../../../src/core/tree';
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

describe('フォルダ作成・名前変更・環境タグ (4.1–4.4)', () => {
  test.each(['未入力でフォーカス移動', '入力して確定'])(
    '別パネルの改名を上書きしない（%s）',
    async (action) => {
      const { vault, ids } = createSmallVault();
      const { store, setupUser, local, disconnect } = await createUnlockedHarness(vault);
      const user = setupUser();
      render(<Panel store={store} />);
      await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
      await user.click(screen.getByRole('menuitem', { name: '名前を変更' }));
      const input = screen.getByTestId('rename-input');
      await act(async () => {
        await store.repo.mutate((current) => rename(current, ids.personal, 'EditedInB'));
      });
      local.set.mockClear();
      const mutate = vi.spyOn(store.repo, 'mutate');
      if (action === '未入力でフォーカス移動') {
        await user.click(screen.getByRole('searchbox'));
        expect(mutate).not.toHaveBeenCalled();
      } else {
        await user.clear(input);
        await user.type(input, 'EditedInA{Enter}');
        expect((await screen.findByTestId('toast')).textContent).toContain('名前が変更');
      }
      expect(store.getSnapshot().vault?.nodes[ids.personal]?.name).toBe('EditedInB');
      expect(local.set).not.toHaveBeenCalled();
      expect(store.browse.getState().edit.undo).toBeNull();
      disconnect();
    },
  );

  test('最近使った行と一覧の両方にある場合も操作した行だけで名前を変更する', async () => {
    const { vault, ids } = createSmallVault();
    const recent = unwrap(updateEntry(vault, ids.personal, { lastUsedAt: 2000 }));
    const { store, setupUser, disconnect } = await createUnlockedHarness(
      unwrap(updateEntry(recent, ids.prodAdmin, { lastUsedAt: 1000 })),
    );
    const user = setupUser();
    render(<Panel store={store} />);
    for (const [list, id] of [
      ['recent-list', ids.personal],
      ['folder-list', ids.personal],
      ['recent-list', ids.prodAdmin],
    ] as const) {
      const rows = within(screen.getByTestId(list));
      await user.click(rows.getByTestId(`row-menu-button-${id}`));
      await user.click(screen.getByRole('menuitem', { name: '名前を変更' }));
      expect(screen.getByTestId('rename-input')).toBe(rows.getByTestId('rename-input'));
      await user.keyboard('{Escape}');
    }
    const renameAdmin = async () => {
      const rows = within(screen.getByTestId('recent-list'));
      await user.click(rows.getByTestId(`row-menu-button-${ids.prodAdmin}`));
      await user.click(screen.getByRole('menuitem', { name: '名前を変更' }));
      return rows.getByTestId('rename-input');
    };
    await renameAdmin();
    const search = screen.getByRole('searchbox');
    await user.type(search, 'admin');
    expect(document.activeElement).toBe(search);
    expect(screen.queryByTestId('rename-input')).toBeNull();
    expect(store.getSnapshot().vault?.nodes[ids.prodAdmin]?.name).toBe('admin');
    await user.clear(search);
    await user.clear(await renameAdmin());
    await user.keyboard('updated{Enter}');
    await waitFor(() =>
      expect(store.getSnapshot().vault?.nodes[ids.prodAdmin]?.name).toBe('updated'),
    );
    disconnect();
  });

  test('4.1 & 4.2 フォルダ作成・深さ別プレースホルダ・空名禁止・重複警告・環境タグ提案と1回Undo・深さ3無効', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // ホームで「追加」→「フォルダ」: プレースホルダ「サービス」
    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: 'フォルダ' }));
    const input = screen.getByTestId('create-folder-input') as HTMLInputElement;
    expect(input.placeholder).toBe('サービス');

    // 空白だけでは確定できずエラーが出る
    await user.type(input, '   {Enter}');
    expect(screen.getByTestId('inline-name-error').textContent).toBe('名前を入力してください');

    // Esc で取り消し
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('create-folder-input')).toBeNull();

    // 提案が出ない名前「サービスC」を作成
    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: 'フォルダ' }));
    const input2 = screen.getByTestId('create-folder-input');
    await user.type(input2, 'サービスC');
    expect(screen.queryByTestId('suggested-env-tag')).toBeNull();
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'サービスC を開く' })).toBeTruthy();
    });
    const serviceCNode = Object.values(store.getSnapshot().vault!.nodes).find(
      (n) => n.name === 'サービスC',
    ) as FolderNode;
    expect(serviceCNode.envTag).toBeUndefined();

    // 深さ1の「サービスA」を開く → プレースホルダ「環境」・大文字小文字違い重複警告・環境タグ提案
    await user.click(screen.getByRole('button', { name: 'サービスA を開く' }));
    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: 'フォルダ' }));
    const input3 = screen.getByTestId('create-folder-input') as HTMLInputElement;
    expect(input3.placeholder).toBe('環境');

    // 既存の「prod」に対し「Prod」で重複警告が出るが確定でき、環境タグ提案 prod も付く
    await user.type(input3, 'Prod');
    expect(screen.getByTestId('duplicate-name-warning').textContent).toBe(
      '同じ場所に「prod」が既にあります',
    );
    expect(screen.getByTestId('suggested-env-tag').getAttribute('data-env-tag')).toBe('prod');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(screen.getByTestId('toast').textContent).toContain('フォルダを作成しました');
    });
    const createdProd = Object.values(store.getSnapshot().vault!.nodes).find(
      (n) => n.kind === 'folder' && n.name === 'Prod',
    ) as FolderNode;
    expect(createdProd.envTag).toBe('prod');

    // 1回の元に戻すで作成とタグ付けが両方戻る
    await user.click(screen.getByRole('button', { name: '元に戻す' }));
    await waitFor(() => {
      expect(store.getSnapshot().vault!.nodes[createdProd.id]).toBeUndefined();
    });

    // 「本番」で prod 提案が出たあと提案を外して作成 → タグなし
    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: 'フォルダ' }));
    const input4 = screen.getByTestId('create-folder-input');
    await user.type(input4, '本番');
    expect(screen.getByTestId('suggested-env-tag').getAttribute('data-env-tag')).toBe('prod');
    await user.click(screen.getByTestId('dismiss-env-tag'));
    expect(screen.queryByTestId('suggested-env-tag')).toBeNull();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      const honban = Object.values(store.getSnapshot().vault!.nodes).find(
        (n) => n.kind === 'folder' && n.name === '本番',
      ) as FolderNode | undefined;
      expect(honban).toBeTruthy();
      expect(honban?.envTag).toBeUndefined();
    });

    // 深さ3のフォルダを作り、その中では「フォルダ」が無効で理由が出る
    await user.click(screen.getByRole('button', { name: 'prod を開く' }));
    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: 'フォルダ' }));
    const input5 = screen.getByTestId('create-folder-input') as HTMLInputElement;
    expect(input5.placeholder).toBe('ロール');
    await user.type(input5, '運用{Enter}');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '運用 を開く' })).toBeTruthy();
    });
    await user.click(screen.getByRole('button', { name: '運用 を開く' }));

    await user.click(screen.getByRole('button', { name: '追加' }));
    const folderItem = screen.getByRole('menuitem', { name: /フォルダ/ });
    expect(folderItem.getAttribute('aria-disabled')).toBe('true');
    expect(folderItem.textContent).toContain('階層の上限(3段)を超えます');

    void ids;
    disconnect();
  });

  test('4.1 & 4.3 名前変更（行メニュー・編集モードのダブルクリック・空名エラー・Escで検索欄が消えない）', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // 検索結果から行メニューで名前変更を開始し、Esc を押しても検索欄は空にならない
    const searchInput = screen.getByRole('searchbox', { name: '検索' }) as HTMLInputElement;
    await user.type(searchInput, 'personal');
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '名前を変更' }));
    const renameInSearch = screen.getByTestId('rename-input') as HTMLInputElement;
    expect(renameInSearch.value).toBe('personal');
    await user.keyboard('{Escape}');
    expect(screen.queryByTestId('rename-input')).toBeNull();
    expect(searchInput.value).toBe('personal');

    // 行メニューから名前を「personal2」に変更
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '名前を変更' }));
    const renameInSearch2 = screen.getByTestId('rename-input');
    await user.clear(renameInSearch2);
    // 空名ではエラーが出て確定しない
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('inline-name-error').textContent).toBe('名前を入力してください');
    await user.type(renameInSearch2, 'personal2{Enter}');

    await waitFor(() => {
      expect(store.getSnapshot().vault!.nodes[ids.personal]?.name).toBe('personal2');
    });

    await user.clear(searchInput);

    // 編集モード中のフォルダ行ダブルクリック → フォルダは開かず入力欄になる
    await user.click(screen.getByRole('button', { name: '編集モード' }));
    const serviceABtn = screen.getByRole('button', { name: 'サービスA' });
    await user.dblClick(serviceABtn);
    expect(store.browse.getState().currentFolderId).toBe(ROOT_ID);
    const renameFolder = screen.getByTestId('rename-input') as HTMLInputElement;
    expect(renameFolder.value).toBe('サービスA');
    await user.clear(renameFolder);
    await user.type(renameFolder, 'サービスZ{Enter}');

    await waitFor(() => {
      expect(store.getSnapshot().vault!.nodes[ids.serviceA]?.name).toBe('サービスZ');
    });

    // フォルダを開くとパンくずにも反映される
    await user.click(screen.getByTestId(`folder-open-${ids.serviceA}`));
    const nav = screen.getByRole('navigation', { name: 'パンくずリスト' });
    expect(within(nav).getByRole('button', { name: 'サービスZ' })).toBeTruthy();

    disconnect();
  });

  test('4.4 環境タグの設定: prod 設定で配下に赤い縦線、「なし」で祖先の継承表示に戻る', async () => {
    let seq = 0;
    const ctx = () => ({ now: 1000 + seq, genId: () => `et-${++seq}` });
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, '親サービス', undefined, 'stg', ctx())); // et-1 (stg)
    v = unwrap(createFolder(v, 'et-1', '本番環境', undefined, undefined, ctx())); // et-2 (inherits stg)
    v = unwrap(
      addEntry(
        v,
        'et-2',
        {
          name: 'app',
          otp: { secret: generateBase32Secret(1), algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx(),
      ),
    ); // et-3

    const { store, setupUser, disconnect } = await createUnlockedHarness(v);
    const user = setupUser();
    render(<Panel store={store} />);

    // 親サービスを開く
    await user.click(screen.getByRole('button', { name: '親サービス を開く' }));

    // 本番環境の行メニュー → 環境タグ → prod を設定
    await user.click(screen.getByTestId('row-menu-button-et-2'));
    await user.click(screen.getByRole('menuitem', { name: /環境タグ/ }));
    expect(screen.getByRole('menuitemradio', { name: /なし/ }).getAttribute('aria-checked')).toBe(
      'true',
    );
    await user.click(screen.getByRole('menuitemradio', { name: /prod/ }));

    await waitFor(() => {
      const folderRow = screen.getByTestId('folder-row-et-2');
      expect(within(folderRow).getByTestId('env-badge').getAttribute('data-env-tag')).toBe('prod');
    });

    // 本番環境の中を開くと配下のエントリ行に赤い縦線（data-prod="true"）が付く
    await user.click(screen.getByRole('button', { name: '本番環境 を開く' }));
    expect(screen.getByTestId('entry-row-et-3').getAttribute('data-prod')).toBe('true');

    // 戻って環境タグを「なし」にする → 親の stg を継承する表示に戻る
    await user.click(screen.getByRole('button', { name: '親サービス' }));
    await user.click(screen.getByTestId('row-menu-button-et-2'));
    await user.click(screen.getByRole('menuitem', { name: /環境タグ/ }));
    expect(screen.getByRole('menuitemradio', { name: /prod/ }).getAttribute('aria-checked')).toBe(
      'true',
    );
    await user.click(screen.getByRole('menuitemradio', { name: /なし/ }));

    await waitFor(() => {
      const folderRow = screen.getByTestId('folder-row-et-2');
      expect(within(folderRow).getByTestId('env-badge').getAttribute('data-env-tag')).toBe('stg');
    });

    await user.click(screen.getByRole('button', { name: '本番環境 を開く' }));
    expect(screen.getByTestId('entry-row-et-3').getAttribute('data-prod')).toBe('false');

    disconnect();
  });

  test('フォルダ作成と名前変更を Enter で確定したあともフォーカスが body に落ちない', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // フォルダ作成を Enter で確定 → 作成したフォルダ行へフォーカスが移る
    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: 'フォルダ' }));
    await user.type(screen.getByTestId('create-folder-input'), '新規サービス{Enter}');
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: '新規サービス を開く' }),
      );
    });

    // 名前変更を Enter で確定 → 対象行へフォーカスが戻る
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '名前を変更' }));
    const renameInput = screen.getByTestId('rename-input');
    await user.clear(renameInput);
    await user.type(renameInput, 'personal-renamed{Enter}');
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'personal-renamed のコードをコピー' }),
      );
    });

    disconnect();
  });

  test('複数件ヒットした検索結果で先頭以外の名前変更を確定・取消しても対象行へフォーカスが戻る', async () => {
    let seq = 0;
    const ctx = () => ({ now: 1000 + seq, genId: () => `sr-${++seq}` });
    let v = createEmptyVault(ctx());
    for (const name of ['app-stg', 'app-dev', 'app-prod']) {
      v = unwrap(
        addEntry(
          v,
          ROOT_ID,
          {
            name,
            otp: { secret: generateBase32Secret(seq), algorithm: 'SHA1', digits: 6, period: 30 },
          },
          undefined,
          ctx(),
        ),
      );
    }
    const prodId = 'sr-3';
    const { store, setupUser, disconnect } = await createUnlockedHarness(v);
    const user = setupUser();
    render(<Panel store={store} />);

    const searchInput = screen.getByRole('searchbox', { name: '検索' });
    await user.type(searchInput, 'app');
    const results = screen.getByTestId('search-results');
    expect(within(results).getAllByTestId(/^entry-row-/)).toHaveLength(3);

    // 3件目の名前変更を Esc で取り消しても先頭ではなく3件目へ戻る
    await user.click(within(results).getByTestId(`row-menu-button-${prodId}`));
    await user.click(screen.getByRole('menuitem', { name: '名前を変更' }));
    expect(screen.getByTestId('rename-input')).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(results).getByRole('button', { name: 'app-prod のコードをコピー' }),
      );
    });

    // 3件目の名前変更を Enter で確定しても先頭ではなく3件目へ戻る
    await user.click(within(results).getByTestId(`row-menu-button-${prodId}`));
    await user.click(screen.getByRole('menuitem', { name: '名前を変更' }));
    const renameInput = screen.getByTestId('rename-input');
    await user.clear(renameInput);
    await user.type(renameInput, 'app-prod-main{Enter}');
    await waitFor(() => {
      expect(document.activeElement).toBe(
        within(results).getByRole('button', { name: 'app-prod-main のコードをコピー' }),
      );
    });

    disconnect();
  });
});

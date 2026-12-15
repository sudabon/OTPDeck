// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { addEntry, createEmptyVault, createFolder, trash } from '../../../src/core/tree';
import {
  ROOT_ID,
  type FolderNode,
  type Result,
  type TreeError,
  type Vault,
} from '../../../src/core/types';
import { logger } from '../../../src/logging/logger';
import { LockedError } from '../../../src/storage/vaultRepo';
import { FolderPicker } from '../../../src/ui/dialogs/FolderPicker';
import { Panel } from '../../../src/ui/screens/Panel';
import { createSmallVault } from '../../fixtures/vaults';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Tree error: ${res.error.code}`);
  return res.value;
}

describe('FolderPicker (8.1–8.4)', () => {
  test('新規フォルダの保存失敗を表示して再試行でき、ロックによる中断は通知しない', async () => {
    const { store, local, setupUser, disconnect } = await createUnlockedHarness();
    const user = setupUser();
    const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
    render(
      <FolderPicker
        store={store}
        initialFolderId={ROOT_ID}
        placement={{ kind: 'entry' }}
        onSelect={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    await user.click(screen.getByRole('button', { name: '+ 新しいフォルダ' }));
    await user.type(screen.getByLabelText('新しいフォルダ名'), 'test');
    const create = screen.getByRole('button', { name: '作成' });
    const error = new Error('Storage unavailable');
    local.set.mockRejectedValueOnce(error);
    await user.click(create);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'フォルダを作成できませんでした',
    );
    expect(log).toHaveBeenCalledWith(error);
    log.mockClear();
    local.set.mockRejectedValueOnce(new LockedError());
    await user.click(create);
    await waitFor(() => expect(create.hasAttribute('disabled')).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(log).not.toHaveBeenCalled();
    await user.click(create);
    expect(await screen.findByText('test')).toBeTruthy();
    disconnect();
  });

  test('初期フォルダ展開と選択、展開/折りたたみ、ゴミ箱除外、新しいフォルダ作成（同名警告・深さ3禁止・キャンセル後も残る）', async () => {
    let seq = 0;
    const ctx = () => ({ now: 1000 + seq, genId: () => `fp-${++seq}` });
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // fp-1
    v = unwrap(createFolder(v, 'fp-1', 'prod', undefined, 'prod', ctx())); // fp-2
    v = unwrap(createFolder(v, 'fp-2', '管理系', undefined, undefined, ctx())); // fp-3 (depth 3)
    v = unwrap(createFolder(v, ROOT_ID, 'サービスB', undefined, undefined, ctx())); // fp-4
    v = unwrap(createFolder(v, 'fp-4', 'dev', undefined, 'dev', ctx())); // fp-5
    v = unwrap(createFolder(v, ROOT_ID, '削除予定', undefined, undefined, ctx())); // fp-6
    v = unwrap(trash(v, ['fp-6'], ctx()));

    const { store, setupUser, disconnect } = await createUnlockedHarness(v);
    const user = setupUser();
    const onSelect = vi.fn();
    const onCancel = vi.fn();

    render(
      <FolderPicker
        store={store}
        initialFolderId="fp-2"
        placement={{ kind: 'entry' }}
        onSelect={onSelect}
        onCancel={onCancel}
      />,
    );

    // 「ルート」があり、「サービスA」が展開され「prod」が選択状態、ゴミ箱フォルダは非表示
    expect(screen.getByTestId(`folder-picker-item-${ROOT_ID}`).textContent).toBe('ルート');
    expect(screen.getByTestId('folder-picker-item-fp-2').getAttribute('aria-current')).toBe('true');
    expect(screen.queryByText('削除予定')).toBeNull();

    // 「サービスB」を展開すると「dev」が表示され、もう一度押すと隠れる
    expect(screen.queryByTestId('folder-picker-item-fp-5')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'サービスB を展開' }));
    expect(screen.getByTestId('folder-picker-item-fp-5')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'サービスB を折りたたむ' }));
    expect(screen.queryByTestId('folder-picker-item-fp-5')).toBeNull();

    // 深さ3のフォルダ「管理系」を選択して「新しいフォルダ」を押すとエラーになり作られない
    await user.click(screen.getByRole('button', { name: 'prod を展開' }));
    await user.click(screen.getByTestId('folder-picker-item-fp-3'));
    await user.click(screen.getByRole('button', { name: '+ 新しいフォルダ' }));
    expect(screen.getByRole('alert').textContent).toBe('階層の上限(3段)を超えます');

    // 「サービスA」を選択し、新しいフォルダで空名不可、同名警告ありで作成可能、推定タグ付きで保存
    await user.click(screen.getByTestId('folder-picker-item-fp-1'));
    await user.click(screen.getByRole('button', { name: '+ 新しいフォルダ' }));
    const nameInput = screen.getByLabelText('新しいフォルダ名');
    const createBtn = screen.getByRole('button', { name: '作成' }) as HTMLButtonElement;
    expect(createBtn.disabled).toBe(true);

    // 同名「prod」で警告が出る
    await user.type(nameInput, 'prod');
    expect(screen.getByRole('status').textContent).toBe('同じ名前のフォルダが既にあります');
    expect(createBtn.disabled).toBe(false);

    // 「stg」に変更して作成
    await user.clear(nameInput);
    await user.type(nameInput, 'stg');
    await user.click(createBtn);

    await waitFor(() => {
      const serviceA = store.getSnapshot().vault!.nodes['fp-1'] as FolderNode;
      const stgFolder = serviceA.children
        .map((id) => store.getSnapshot().vault!.nodes[id])
        .find((n) => n?.kind === 'folder' && n.name === 'stg') as FolderNode | undefined;
      expect(stgFolder?.envTag).toBe('stg');
    });

    // キャンセルしても作成した「stg」はボールトに残る
    await user.click(screen.getByRole('button', { name: 'キャンセル' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();

    const serviceAAfter = store.getSnapshot().vault!.nodes['fp-1'] as FolderNode;
    expect(
      serviceAAfter.children.some((id) => store.getSnapshot().vault!.nodes[id]?.name === 'stg'),
    ).toBe(true);

    disconnect();
  });

  test('ノード移動時の無効表示（深さ超過・自分自身・子孫）とクリックで選択が変わらないこと', async () => {
    let seq = 0;
    const ctx = () => ({ now: 1000 + seq, genId: () => `mv-${++seq}` });
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // mv-1 (height 2)
    v = unwrap(createFolder(v, 'mv-1', 'sub', undefined, undefined, ctx())); // mv-2
    v = unwrap(createFolder(v, ROOT_ID, 'サービスB', undefined, undefined, ctx())); // mv-3
    v = unwrap(createFolder(v, 'mv-3', 'prod', undefined, 'prod', ctx())); // mv-4 (depth 2)

    const { store, setupUser, disconnect } = await createUnlockedHarness(v);
    const user = setupUser();
    const onSelect = vi.fn();

    render(
      <FolderPicker
        store={store}
        initialFolderId={ROOT_ID}
        placement={{ kind: 'nodes', ids: ['mv-1'] }}
        onSelect={onSelect}
        onCancel={vi.fn()}
      />,
    );

    // 自分自身をクリックしても選択はルートのままで理由が出る
    const selfBtn = screen.getByTestId('folder-picker-item-mv-1');
    expect(selfBtn.getAttribute('aria-disabled')).toBe('true');
    await user.click(selfBtn);
    expect(screen.getByTestId(`folder-picker-item-${ROOT_ID}`).getAttribute('aria-current')).toBe(
      'true',
    );
    expect(screen.getByRole('status').textContent).toBe(
      '移動するフォルダ自身とその中には移動できません',
    );

    // 深さ2のフォルダは深さ超過で無効
    await user.click(screen.getByRole('button', { name: 'サービスB を展開' }));
    const deepBtn = screen.getByTestId('folder-picker-item-mv-4');
    expect(deepBtn.getAttribute('aria-disabled')).toBe('true');
    await user.click(deepBtn);
    expect(screen.getByRole('status').textContent).toBe('階層の上限(3段)を超えます');

    // 有効な「サービスB」を選んで確定できる
    await user.click(screen.getByTestId('folder-picker-item-mv-3'));
    await user.click(screen.getByRole('button', { name: '選択' }));
    expect(onSelect).toHaveBeenCalledWith('mv-3');

    disconnect();
  });

  test('8.4 手動入力 → 取り込みダイアログ → フォルダ選択の順で Esc が1つずつ閉じる', async () => {
    const { vault } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // 1. 手動入力を開く
    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: '手動で追加' }));

    // 2. 取り込みダイアログを開く
    await user.type(
      screen.getByLabelText('otpauth URI または Base32 シークレット'),
      'JBSWY3DPEHPK3PXP',
    );
    await user.click(screen.getByRole('button', { name: '次へ' }));
    expect(screen.getByRole('dialog', { name: '取り込み' })).toBeTruthy();

    // 3. フォルダ選択ダイアログを開く
    await user.click(screen.getByRole('button', { name: 'その他の場所…' }));
    expect(screen.getByRole('dialog', { name: 'フォルダを選択' })).toBeTruthy();

    // 1回目の Esc: フォルダ選択だけが閉じる
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'フォルダを選択' })).toBeNull();
    expect(screen.getByRole('dialog', { name: '取り込み' })).toBeTruthy();

    // 2回目の Esc: 取り込みダイアログが閉じる
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '取り込み' })).toBeNull();
    expect(screen.getByRole('heading', { name: '手動で追加' })).toBeTruthy();

    // 3回目の Esc: 手動入力が閉じる
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('heading', { name: '手動で追加' })).toBeNull();

    disconnect();
  });

  test('2件の移動対象のうち1件だけが置けないフォルダも無効になる', async () => {
    let seq = 0;
    const ctx = () => ({ now: 1000 + seq, genId: () => `mm-${++seq}` });
    let v = createEmptyVault(ctx());
    // 移動対象1: ルート直下のエントリ（どのフォルダへも移動可能）
    v = unwrap(
      addEntry(
        v,
        ROOT_ID,
        {
          name: 'admin',
          otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx(),
      ),
    ); // mm-1
    // 移動対象2: 配下にフォルダを持つフォルダ（高さ2）
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // mm-2
    v = unwrap(createFolder(v, 'mm-2', 'sub', undefined, undefined, ctx())); // mm-3
    // 移動先候補: 深さ1と深さ2のフォルダ
    v = unwrap(createFolder(v, ROOT_ID, 'サービスB', undefined, undefined, ctx())); // mm-4 (depth 1)
    v = unwrap(createFolder(v, 'mm-4', 'prod', undefined, 'prod', ctx())); // mm-5 (depth 2)

    const { store, setupUser, disconnect } = await createUnlockedHarness(v);
    const user = setupUser();
    const onSelect = vi.fn();

    render(
      <FolderPicker
        store={store}
        initialFolderId={ROOT_ID}
        placement={{ kind: 'nodes', ids: ['mm-1', 'mm-2'] }}
        onSelect={onSelect}
        onCancel={vi.fn()}
      />,
    );

    // mm-2 自身とその子孫は mm-1 だけなら置けるが mm-2 が置けないため無効
    const selfBtn = screen.getByTestId('folder-picker-item-mm-2');
    expect(selfBtn.getAttribute('aria-disabled')).toBe('true');
    await user.click(selfBtn);
    expect(screen.getByRole('status').textContent).toBe(
      '移動するフォルダ自身とその中には移動できません',
    );

    // 深さ2の mm-5 は mm-1 なら置けるが mm-2 は深さ超過になるため無効
    await user.click(screen.getByRole('button', { name: 'サービスB を展開' }));
    const deepBtn = screen.getByTestId('folder-picker-item-mm-5');
    expect(deepBtn.getAttribute('aria-disabled')).toBe('true');
    await user.click(deepBtn);
    expect(screen.getByRole('status').textContent).toBe('階層の上限(3段)を超えます');

    // 両方とも置ける mm-4 は有効で選択できる
    const validBtn = screen.getByTestId('folder-picker-item-mm-4');
    expect(validBtn.getAttribute('aria-disabled')).toBeNull();
    await user.click(validBtn);
    await user.click(screen.getByRole('button', { name: '選択' }));
    expect(onSelect).toHaveBeenCalledWith('mm-4');

    disconnect();
  });
});

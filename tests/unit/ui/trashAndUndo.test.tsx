// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createVaultBlob, verifyVaultPassword } from '../../../src/crypto/vaultCrypto';
import {
  createEmptyVault,
  createFolder,
  addEntry,
  rename,
  restore,
  trash,
} from '../../../src/core/tree';
import {
  ROOT_ID,
  type FolderNode,
  type Result,
  type TreeError,
  type Vault,
} from '../../../src/core/types';
import { PasswordPromptDialog } from '../../../src/ui/dialogs/PasswordPromptDialog';
import { Panel } from '../../../src/ui/screens/Panel';
import { createBrowseStore } from '../../../src/ui/store';
import { logger } from '../../../src/logging/logger';
import { createSmallVault, generateBase32Secret } from '../../fixtures/vaults';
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

describe('ゴミ箱・削除・完全削除・元に戻す (8.1–8.5, 9.2)', () => {
  test('8.1 削除確認ダイアログ（単一エントリ・フォルダ・複数）、キャンセル、一覧・検索・最近使ったから除外', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // フォルダ削除確認に配下エントリ数が出る（サービスA は prod/admin + stg/admin = 2件）
    await user.click(screen.getByTestId(`row-menu-button-${ids.serviceA}`));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    const folderConfirm = screen.getByRole('alertdialog', { name: 'ゴミ箱に移動' });
    expect(folderConfirm.textContent).toContain(
      '『サービスA』をゴミ箱に移動しますか？ 配下のエントリ 2 件も移動します',
    );

    // キャンセルで変わらない
    await user.click(within(folderConfirm).getByRole('button', { name: 'キャンセル' }));
    expect(screen.getByTestId(`folder-row-${ids.serviceA}`)).toBeTruthy();

    // 複数選択（サービスA + personal = 2項目、エントリ3件）の削除確認
    await user.click(screen.getByRole('button', { name: '編集モード' }));
    await user.click(screen.getByTestId(`select-${ids.serviceA}`));
    await user.click(screen.getByTestId(`select-${ids.personal}`));
    await user.click(
      within(screen.getByTestId('selection-action-bar')).getByRole('button', { name: '削除' }),
    );

    const multiConfirm = screen.getByRole('alertdialog', { name: 'ゴミ箱に移動' });
    expect(multiConfirm.textContent).toContain(
      '2 項目をゴミ箱に移動しますか？ エントリ 3 件が含まれます',
    );
    // 確認中に他のウィンドウで1件が削除されても、残りの項目は削除できる。
    await act(async () => {
      await store.repo.mutate((v) => trash(v, [ids.personal]));
    });
    expect(multiConfirm.textContent).toContain('『サービスA』');
    await user.click(within(multiConfirm).getByRole('button', { name: 'ゴミ箱に移動' }));

    await waitFor(() => {
      expect(screen.queryByTestId(`folder-row-${ids.serviceA}`)).toBeNull();
      expect(screen.queryByTestId(`entry-row-${ids.personal}`)).toBeNull();
    });

    // 検索結果にも出ない
    await user.type(screen.getByRole('searchbox', { name: '検索' }), 'admin');
    expect(screen.getByText('一致するエントリはありません')).toBeTruthy();

    disconnect();
  });

  test('8.2 & 8.3 & 8.5 ゴミ箱画面（空状態・一覧・コード非表示・復元とホームフォールバック・完全削除・空にする・Undo破棄）', async () => {
    let seq = 0;
    const ctx = () => ({ now: 1000 + seq, genId: () => `tr-${++seq}` });
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // tr-1
    v = unwrap(createFolder(v, 'tr-1', 'prod', undefined, 'prod', ctx())); // tr-2
    v = unwrap(
      addEntry(
        v,
        'tr-2',
        {
          name: 'admin',
          otp: { secret: generateBase32Secret(1), algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx(),
      ),
    ); // tr-3
    v = unwrap(createFolder(v, ROOT_ID, 'サービスC', undefined, undefined, ctx())); // tr-4
    v = unwrap(
      addEntry(
        v,
        'tr-4',
        {
          name: 'sub-entry',
          otp: { secret: generateBase32Secret(2), algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        ctx(),
      ),
    ); // tr-5

    const { store, clipboardWrite, setupUser, disconnect } = await createUnlockedHarness(v);
    const user = setupUser();
    render(<Panel store={store} />);

    // 空の状態でゴミ箱を開く
    await user.click(screen.getByRole('button', { name: 'メニュー' }));
    await user.click(screen.getByRole('menuitem', { name: 'ゴミ箱' }));
    expect(screen.getByTestId('trash-empty').textContent).toBe('ゴミ箱は空です');
    expect(
      (screen.getByRole('button', { name: 'ゴミ箱を空にする' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.click(screen.getByRole('button', { name: '戻る' }));

    // 先に admin (tr-3) をゴミ箱へ、次に サービスC (tr-4) をゴミ箱へ
    await user.click(screen.getByRole('button', { name: 'サービスA を開く' }));
    await user.click(screen.getByRole('button', { name: 'prod を開く' }));
    await user.click(screen.getByTestId('row-menu-button-tr-3'));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'ゴミ箱に移動' }),
    );
    await waitFor(() => expect(screen.queryByTestId('entry-row-tr-3')).toBeNull());

    await user.click(screen.getByRole('button', { name: 'ホーム' }));
    await user.click(screen.getByTestId('row-menu-button-tr-4'));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'ゴミ箱に移動' }),
    );
    await waitFor(() => expect(screen.queryByTestId('folder-row-tr-4')).toBeNull());

    // ゴミ箱を開く → サービスC, admin の順（新しい順）
    await user.click(screen.getByRole('button', { name: 'メニュー' }));
    await user.click(screen.getByRole('menuitem', { name: 'ゴミ箱' }));

    const rows = within(screen.getByTestId('trash-list')).getAllByRole('listitem');
    expect(rows.map((r) => within(r).getByTestId('trash-item-name').textContent)).toEqual([
      'サービスC',
      'admin',
    ]);
    expect(within(rows[0]!).getByTestId('trash-item-count').textContent).toContain('1 件');
    expect(within(rows[1]!).getByTestId('trash-item-path').textContent).toBe(
      'ホーム / サービスA / prod',
    );
    // コードは表示されず、クリックしてもコピーしない
    expect(screen.queryByTestId('current-code')).toBeNull();
    await user.click(rows[1]!);
    expect(clipboardWrite).not.toHaveBeenCalled();

    // admin を復元 → 元の場所のパス付きトースト
    await user.click(within(rows[1]!).getByRole('button', { name: '復元' }));
    await waitFor(() => {
      expect(screen.getByTestId('toast').textContent).toContain(
        '『admin』を復元しました（ホーム / サービスA / prod）',
      );
    });
    expect(store.getSnapshot().vault!.nodes['tr-3']?.parentId).toBe('tr-2');

    // サービスC を完全削除（誤パスワード拒否 → 正パスワード確定 → undo が破棄される）
    const serviceCRow = screen.getByTestId('trash-row-tr-4');
    await user.click(within(serviceCRow).getByRole('button', { name: '完全削除' }));
    const prompt = screen.getByTestId('password-prompt-dialog');
    expect(prompt.textContent).toContain('『サービスC』を完全に削除します');
    expect(prompt.textContent).toContain('この操作は元に戻せません');

    await user.type(within(prompt).getByLabelText('マスターパスワード'), 'wrong-pass');
    await user.click(within(prompt).getByTestId('password-prompt-submit'));
    await waitFor(() => {
      expect(screen.getByTestId('password-prompt-error').textContent).toBe('パスワードが違います');
    });
    expect(store.getSnapshot().vault!.nodes['tr-4']).toBeDefined();

    await user.type(within(prompt).getByLabelText('マスターパスワード'), 'password1234');
    await user.click(within(prompt).getByTestId('password-prompt-submit'));
    await waitFor(() => {
      expect(screen.queryByTestId('password-prompt-dialog')).toBeNull();
    });
    expect(store.getSnapshot().vault!.nodes['tr-4']).toBeUndefined();
    expect(store.getSnapshot().vault!.nodes['tr-5']).toBeUndefined();
    expect(store.browse.getState().edit.undo).toBeNull();

    disconnect();
  });

  test('ゴミ箱を空にする確認中に別ウィンドウでゴミ箱へ移された項目は削除せず、確認時に見えていた項目だけ完全削除する', async () => {
    const { vault, ids } = createSmallVault();
    let v = unwrap(trash(vault, [ids.prodAdmin]));
    v = unwrap(trash(v, [ids.stgAdmin]));

    const { store, setupUser, disconnect } = await createUnlockedHarness(v);
    const user = setupUser();
    render(<Panel store={store} />);

    // ゴミ箱を開くと確認時点では prodAdmin と stgAdmin の 2 項目が見える
    await user.click(screen.getByRole('button', { name: 'メニュー' }));
    await user.click(screen.getByRole('menuitem', { name: 'ゴミ箱' }));
    await user.click(screen.getByRole('button', { name: 'ゴミ箱を空にする' }));

    const prompt = screen.getByTestId('password-prompt-dialog');
    expect(prompt.textContent).toContain('ゴミ箱の 2 項目をすべて完全に削除します');

    // パスワード入力中に別ウィンドウで personal がゴミ箱へ移動される
    await act(async () => {
      await store.repo.mutate((cur) => trash(cur, [ids.personal]));
    });

    await user.type(within(prompt).getByLabelText('マスターパスワード'), 'password1234');
    await user.click(within(prompt).getByTestId('password-prompt-submit'));
    await waitFor(() => {
      expect(screen.queryByTestId('password-prompt-dialog')).toBeNull();
    });

    // 確認時に見えていた 2 項目だけ完全削除され、後からゴミ箱へ入った personal は残る
    const after = store.getSnapshot().vault!;
    expect(after.nodes[ids.prodAdmin]).toBeUndefined();
    expect(after.nodes[ids.stgAdmin]).toBeUndefined();
    expect(after.nodes[ids.personal]?.deletedAt).toBeDefined();

    disconnect();
  });

  test.each([
    ['完全削除', '追加'],
    ['ゴミ箱を空にする', '追加'],
    ['完全削除', '削除日時のみ変更'],
    ['ゴミ箱を空にする', '配下を改名'],
  ])(
    '%s の確認後に同じフォルダが復元・再削除されたら再確認を求める（%s）',
    async (action, change) => {
      const { vault, ids } = createSmallVault();
      const now = Date.now();
      const initial = unwrap(trash(vault, [ids.serviceA, ids.personal], { now }));
      const { store, setupUser, local, disconnect } = await createUnlockedHarness(initial);
      const user = setupUser();
      render(<Panel store={store} />);
      await user.click(screen.getByRole('button', { name: 'メニュー' }));
      await user.click(screen.getByRole('menuitem', { name: 'ゴミ箱' }));
      const row = screen.getByTestId(`trash-row-${ids.serviceA}`);
      await user.click(
        (action === '完全削除' ? within(row) : screen).getByRole('button', { name: action }),
      );
      const prompt = screen.getByTestId('password-prompt-dialog');
      await act(async () => {
        await store.repo.mutate((current) => {
          let next = unwrap(restore(current, [ids.serviceA]));
          if (change === '追加') {
            next = unwrap(
              addEntry(next, ids.prod, {
                name: 'new',
                otp: {
                  secret: generateBase32Secret(201),
                  algorithm: 'SHA1',
                  digits: 6,
                  period: 30,
                },
              }),
            );
          } else if (change === '配下を改名') {
            next = unwrap(rename(next, ids.prodAdmin, 'changed'));
          }
          // 削除日時が一致しても、子孫の変更を検出する。
          return trash(next, [ids.serviceA], {
            now: change === '削除日時のみ変更' ? now + 1 : now,
          });
        });
      });
      const latest = store.getSnapshot().vault;
      local.set.mockClear();
      await user.type(within(prompt).getByLabelText('マスターパスワード'), 'password1234');
      await user.click(within(prompt).getByTestId('password-prompt-submit'));
      expect((await screen.findByTestId('toast')).textContent).toContain('もう一度確認');
      expect(store.getSnapshot().vault).toEqual(latest);
      expect(local.set).not.toHaveBeenCalled();
      disconnect();
    },
  );

  test('8.4 PasswordPromptDialog のスピナー・二重確定防止・入力クリアと verifyVaultPassword の実照合', async () => {
    // 1. 実照合（低反復回数）
    const vault = createEmptyVault({ now: 1000 });
    const blob = await createVaultBlob('correct-pass-99', vault, 1000);
    expect(await verifyVaultPassword(blob, 'correct-pass-99')).toBe(true);
    expect(await verifyVaultPassword(blob, 'wrong-pass-00')).toBe(false);

    // 2. コンポーネントテスト（フェイク照合関数でスピナーと二重確定防止を検証）
    const browse = createBrowseStore();
    let resolveVerify!: (ok: boolean) => void;
    const verify = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveVerify = resolve;
        }),
    );
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <PasswordPromptDialog
        browse={browse}
        title="完全削除"
        targetDescription="『admin』を完全に削除します"
        warningMessage="この操作は元に戻せません"
        confirmLabel="完全削除"
        verifyPassword={verify}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const input = screen.getByLabelText('マスターパスワード') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'secret-pass' } });
    const submitBtn = screen.getByTestId('password-prompt-submit') as HTMLButtonElement;

    fireEvent.click(submitBtn);
    expect(screen.getByTestId('password-prompt-spinner')).toBeTruthy();
    expect(submitBtn.disabled).toBe(true);
    // 二重確定されない
    fireEvent.click(submitBtn);
    expect(verify).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveVerify(false);
    });
    await waitFor(() => {
      expect(screen.getByTestId('password-prompt-error').textContent).toBe('パスワードが違います');
    });
    // 判定後に入力値が消える
    expect(input.value).toBe('');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  test('9.2 元に戻すの実行（トースト・トースト消失後の Ctrl/Cmd+Z・1回だけ・ゴミ箱削除の復元・入力欄と編集モードOFFでの無視）', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // ゴミ箱への削除 → トーストの「元に戻す」で戻る
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'ゴミ箱に移動' }),
    );
    await waitFor(() => expect(screen.queryByTestId(`entry-row-${ids.personal}`)).toBeNull());
    await user.click(screen.getByRole('button', { name: '元に戻す' }));
    await waitFor(() => expect(screen.getByTestId(`entry-row-${ids.personal}`)).toBeTruthy());
    expect(screen.getByTestId('toast').textContent).toBe('元に戻しました');

    // フォルダ解除 → トーストを手動で消した後、編集モード OFF の Ctrl+Z は無視
    await user.click(screen.getByTestId(`row-menu-button-${ids.serviceA}`));
    await user.click(screen.getByRole('menuitem', { name: 'フォルダを解除' }));
    await waitFor(() => expect(store.getSnapshot().vault!.nodes[ids.serviceA]).toBeUndefined());
    act(() => {
      store.browse.getState().dismissToast();
    });

    // 編集モード OFF では Ctrl+Z で戻らない
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    expect(store.getSnapshot().vault!.nodes[ids.serviceA]).toBeUndefined();

    // 編集モード ON でも、入力欄（名前変更中）では Ctrl+Z でボールトは戻らない
    await user.click(screen.getByRole('button', { name: '編集モード' }));
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '名前を変更' }));
    const renameInput = screen.getByTestId('rename-input');
    fireEvent.keyDown(renameInput, { key: 'z', ctrlKey: true });
    expect(store.getSnapshot().vault!.nodes[ids.serviceA]).toBeUndefined();
    await user.keyboard('{Escape}');

    // Shift+Ctrl+Z は無視
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true, shiftKey: true });
    expect(store.getSnapshot().vault!.nodes[ids.serviceA]).toBeUndefined();

    // 編集モード ON・入力欄外での Ctrl+Z（非 macOS の jsdom 環境）で戻る
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    await waitFor(() => {
      expect(store.getSnapshot().vault!.nodes[ids.serviceA]).toBeDefined();
      const svc = store.getSnapshot().vault!.nodes[ids.serviceA] as FolderNode;
      expect(svc.children).toEqual([ids.prod, ids.stg]);
    });

    // 2回目の Ctrl+Z は何もしない
    const revAfterUndo = store.getSnapshot().rev;
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    expect(store.getSnapshot().rev).toBe(revAfterUndo);

    disconnect();
  });

  test('編集モードでドラッグハンドルや選択チェックボックスにフォーカスがあっても Ctrl+Z で元に戻せる', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    await user.click(screen.getByRole('button', { name: '編集モード' }));

    // 1. ドラッグハンドルにフォーカスがある状態で Ctrl+Z
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'ゴミ箱に移動' }),
    );
    await waitFor(() => expect(screen.queryByTestId(`entry-row-${ids.personal}`)).toBeNull());

    const handle = screen.getByTestId(`drag-handle-${ids.minimal}`);
    handle.focus();
    fireEvent.keyDown(handle, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(screen.getByTestId(`entry-row-${ids.personal}`)).toBeTruthy());

    // 2. 選択チェックボックスにフォーカスがある状態で Ctrl+Z
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'ゴミ箱に移動' }),
    );
    await waitFor(() => expect(screen.queryByTestId(`entry-row-${ids.personal}`)).toBeNull());

    const checkbox = screen.getByTestId(`select-${ids.minimal}`);
    checkbox.focus();
    fireEvent.keyDown(checkbox, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(screen.getByTestId(`entry-row-${ids.personal}`)).toBeTruthy());

    disconnect();
  });

  test('PasswordPromptDialog で照合例外が起きたらエラーを記録してメッセージを出す', async () => {
    const browse = createBrowseStore();
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const err = new Error('corrupted vault blob');
    const onConfirm = vi.fn();

    render(
      <PasswordPromptDialog
        browse={browse}
        title="完全削除"
        targetDescription="admin"
        warningMessage="元に戻せません"
        confirmLabel="完全削除"
        verifyPassword={vi.fn(async () => {
          throw err;
        })}
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('マスターパスワード') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'password1234' } });
    fireEvent.click(screen.getByTestId('password-prompt-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('password-prompt-error').textContent).toBe(
        '処理に失敗しました。もう一度お試しください。',
      );
    });
    expect(errorSpy).toHaveBeenCalledWith(err);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(input.value).toBe('');
  });

  test('削除・移動・復元・完全削除・ゴミ箱を空にする後にフォーカスが body に落ちない', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // 1. ブラウズでの単一削除 → 隣の行（minimal）へ移る
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'ゴミ箱に移動' }),
    );
    await waitFor(() => expect(screen.queryByTestId(`entry-row-${ids.personal}`)).toBeNull());
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'minimal のコードをコピー' }),
      );
    });

    // 2. ブラウズでの移動（minimal → サービスA）→ 隣の行（サービスB）へ移る
    await user.click(screen.getByTestId(`row-menu-button-${ids.minimal}`));
    await user.click(screen.getByRole('menuitem', { name: '移動…' }));
    const picker = within(screen.getByRole('dialog', { name: 'フォルダを選択' }));
    await user.click(picker.getByTestId(`folder-picker-item-${ids.serviceA}`));
    await user.click(picker.getByRole('button', { name: '選択' }));
    await waitFor(() => expect(screen.queryByTestId(`entry-row-${ids.minimal}`)).toBeNull());
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'サービスB を開く' }));
    });

    // さらにサービスB とサービスA もゴミ箱へ移してゴミ箱に 3 件作る
    await user.click(screen.getByTestId(`row-menu-button-${ids.serviceB}`));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'ゴミ箱に移動' }),
    );
    await waitFor(() => expect(screen.queryByTestId(`folder-row-${ids.serviceB}`)).toBeNull());

    await user.click(screen.getByTestId(`row-menu-button-${ids.serviceA}`));
    await user.click(screen.getByRole('menuitem', { name: '削除' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'ゴミ箱に移動' }),
    );
    await waitFor(() => expect(screen.queryByTestId(`folder-row-${ids.serviceA}`)).toBeNull());

    // ゴミ箱を開く（サービスA, サービスB, personal の順）
    await user.click(screen.getByRole('button', { name: 'メニュー' }));
    await user.click(screen.getByRole('menuitem', { name: 'ゴミ箱' }));

    // 3. ゴミ箱での復元（サービスA）→ 隣の行（サービスB）の復元ボタンへ移る
    const serviceARow = screen.getByTestId(`trash-row-${ids.serviceA}`);
    await user.click(within(serviceARow).getByRole('button', { name: '復元' }));
    await waitFor(() => expect(screen.queryByTestId(`trash-row-${ids.serviceA}`)).toBeNull());
    await waitFor(() => {
      const serviceBRow = screen.getByTestId(`trash-row-${ids.serviceB}`);
      expect(document.activeElement).toBe(
        within(serviceBRow).getByRole('button', { name: '復元' }),
      );
    });

    // 4. ゴミ箱での完全削除（サービスB）→ 隣の行（personal）の復元ボタンへ移る
    const serviceBRow = screen.getByTestId(`trash-row-${ids.serviceB}`);
    await user.click(within(serviceBRow).getByRole('button', { name: '完全削除' }));
    const purgePrompt = screen.getByTestId('password-prompt-dialog');
    await user.type(within(purgePrompt).getByLabelText('マスターパスワード'), 'password1234');
    await user.click(within(purgePrompt).getByTestId('password-prompt-submit'));
    await waitFor(() => expect(screen.queryByTestId(`trash-row-${ids.serviceB}`)).toBeNull());
    await waitFor(() => {
      const personalRow = screen.getByTestId(`trash-row-${ids.personal}`);
      expect(document.activeElement).toBe(
        within(personalRow).getByRole('button', { name: '復元' }),
      );
    });

    // 5. ゴミ箱を空にする → 戻るボタンへ移る（空にするボタンが無効化されても body に落ちない）
    await user.click(screen.getByRole('button', { name: 'ゴミ箱を空にする' }));
    const prompt = screen.getByTestId('password-prompt-dialog');
    await user.type(within(prompt).getByLabelText('マスターパスワード'), 'password1234');
    await user.click(within(prompt).getByTestId('password-prompt-submit'));
    await waitFor(() => expect(screen.queryByTestId('password-prompt-dialog')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('trash-empty')).toBeTruthy());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '戻る' }));

    disconnect();
  });

  test('トーストの「元に戻す」と Ctrl+Z による Undo 後もフォーカスが body に落ちない', async () => {
    const { vault } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // 1. フォルダ作成 → トーストの「元に戻す」ボタンをキーボードで実行 → フォーカスが body に落ちない
    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: 'フォルダ' }));
    const createInput = screen.getByTestId('create-folder-input');
    await user.type(createInput, '一時フォルダ{Enter}');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '一時フォルダ を開く' })).toBeTruthy();
    });

    const undoButton = within(screen.getByTestId('toast')).getByRole('button', {
      name: '元に戻す',
    });
    undoButton.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '一時フォルダ を開く' })).toBeNull();
    });
    expect(store.browse.getState().currentFolderId).toBe(ROOT_ID);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'サービスA を開く' }));

    // 2. 編集モードでフォルダ作成 → 作成したフォルダにフォーカスした状態で Ctrl+Z → 消えてもフォーカスが body に落ちない
    await user.click(screen.getByRole('button', { name: '編集モード' }));
    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: 'フォルダ' }));
    await user.type(screen.getByTestId('create-folder-input'), '一時フォルダ2{Enter}');
    const createdBtn = await screen.findByRole('button', { name: '一時フォルダ2 を開く' });
    createdBtn.focus();
    expect(document.activeElement).toBe(createdBtn);

    fireEvent.keyDown(createdBtn, { key: 'z', ctrlKey: true });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '一時フォルダ2 を開く' })).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'サービスA' }));
    });

    disconnect();
  });
});

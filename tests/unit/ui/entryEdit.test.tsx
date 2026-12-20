// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { totp } from '../../../src/core/totp';
import { trash, updateEntry } from '../../../src/core/tree';
import type { EntryNode } from '../../../src/core/types';
import { EntryEdit } from '../../../src/ui/dialogs/EntryEdit';
import { Panel } from '../../../src/ui/screens/Panel';
import { createSmallVault } from '../../fixtures/vaults';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('保存中の編集ダイアログは Esc や閉じるボタンで閉じない', async () => {
  const { vault, ids } = createSmallVault();
  const { store, setupUser, local } = await createUnlockedHarness(vault);
  const user = setupUser();
  render(<Panel store={store} />);
  await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
  await user.click(screen.getByRole('menuitem', { name: '詳細を編集' }));
  const dialog = within(screen.getByTestId('entry-edit-dialog'));
  let finish!: () => void;
  local.set.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await user.click(dialog.getByRole('button', { name: '保存' }));
  expect(dialog.getByRole('button', { name: '閉じる' })).toHaveProperty('disabled', true);
  await user.keyboard('{Escape}');
  expect(screen.getByTestId('entry-edit-dialog')).toBeTruthy();
  await act(async () => finish());
  await waitFor(() => expect(screen.queryByTestId('entry-edit-dialog')).toBeNull());
});

test('別の操作で更新されたシークレットに古い周期を上書きしない', async () => {
  const { vault, ids } = createSmallVault();
  const { store, setupUser } = await createUnlockedHarness(vault);
  const user = setupUser();
  render(<Panel store={store} />);
  await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
  await user.click(screen.getByRole('menuitem', { name: '詳細を編集' }));
  await act(async () => {
    await store.repo.mutate((v) =>
      updateEntry(v, ids.personal, {
        otp: { secret: 'GEZDGNBVGY3TQOJQ', algorithm: 'SHA256', digits: 6, period: 60 },
      }),
    );
  });
  expect(screen.getByRole('alert').textContent).toContain('開き直してください');
  expect(screen.getByRole('button', { name: '保存' })).toHaveProperty('disabled', true);
  expect(store.getSnapshot().vault?.nodes[ids.personal]).toMatchObject({ otp: { period: 60 } });
});

describe('エントリ詳細の編集 (5.1–5.4)', () => {
  test('5.1 account・桁数の変更、キャンセルでの破棄、不正シークレットの拒否', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault, { nowMs: 10_000 });
    const user = setupUser();
    render(<Panel store={store} />);

    // サービスA → prod を開く
    await user.click(screen.getByRole('button', { name: 'サービスA を開く' }));
    await user.click(screen.getByRole('button', { name: 'prod を開く' }));

    // 詳細を編集を開く
    await user.click(screen.getByTestId(`row-menu-button-${ids.prodAdmin}`));
    await user.click(screen.getByRole('menuitem', { name: '詳細を編集' }));
    const dialog = screen.getByTestId('entry-edit-dialog');

    // 不正なシークレット（1 や 8 を含む）では保存できずエラーが出る
    const newSecretInput = within(dialog).getByLabelText(
      '新しいシークレット（変更する場合のみ入力）',
    ) as HTMLInputElement;
    await user.type(newSecretInput, 'INVALID18SECRET');
    await user.click(within(dialog).getByRole('button', { name: '保存' }));
    expect(within(dialog).getByTestId('secret-error').textContent).toBe(
      'Base32 で使えない文字が含まれています',
    );
    expect(screen.getByTestId('entry-edit-dialog')).toBeTruthy();

    // キャンセルで破棄
    await user.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
    expect(screen.queryByTestId('entry-edit-dialog')).toBeNull();
    expect((store.getSnapshot().vault!.nodes[ids.prodAdmin] as EntryNode).account).toBe(
      'admin@example.com',
    );

    // 再度開き、account と桁数を 8 に変更して保存
    await user.click(screen.getByTestId(`row-menu-button-${ids.prodAdmin}`));
    await user.click(screen.getByRole('menuitem', { name: '詳細を編集' }));
    const dialog2 = screen.getByTestId('entry-edit-dialog');
    const accountInput = within(dialog2).getByLabelText('account');
    await user.clear(accountInput);
    await user.type(accountInput, 'ops@example.com');
    await user.selectOptions(within(dialog2).getByLabelText('桁数'), '8');
    await user.click(within(dialog2).getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(screen.queryByTestId('entry-edit-dialog')).toBeNull();
    });

    const row = screen.getByTestId(`entry-row-${ids.prodAdmin}`);
    expect(within(row).getByTestId('entry-meta').textContent).toContain('ops@example.com');
    await waitFor(() => {
      const spans = Array.from(
        within(row).getByTestId('current-code').querySelectorAll('span'),
      ).map((s) => s.textContent);
      expect(spans.map((s) => s?.length)).toEqual([4, 4]);
    });

    disconnect();
  });

  test('5.2 「表示」を押している間だけシークレットを表示し、離したら DOM に残らない。新しいシークレットも value 属性に出ない', async () => {
    const { vault, ids } = createSmallVault();
    const entry = vault.nodes[ids.personal] as EntryNode;
    const secret = entry.otp.secret;
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '詳細を編集' }));

    // 押していない間は DOM のどこにもシークレットが含まれない
    expect(document.body.innerHTML).not.toContain(secret);
    expect(screen.getByTestId('current-secret-display').textContent).toBe('••••••••••••');

    const revealBtn = screen.getByTestId('reveal-secret-button');

    // pointerDown で表示、pointerUp で伏字に戻る
    fireEvent.pointerDown(revealBtn);
    expect(screen.getByTestId('current-secret-display').textContent).toBe(secret);
    fireEvent.pointerUp(revealBtn);
    expect(document.body.innerHTML).not.toContain(secret);

    // pointerDown のあと pointerLeave で伏字に戻る
    fireEvent.pointerDown(revealBtn);
    expect(screen.getByTestId('current-secret-display').textContent).toBe(secret);
    fireEvent.pointerLeave(revealBtn);
    expect(document.body.innerHTML).not.toContain(secret);

    // Space キーで表示、keyup で伏字に戻る
    revealBtn.focus();
    fireEvent.keyDown(revealBtn, { key: ' ' });
    expect(screen.getByTestId('current-secret-display').textContent).toBe(secret);
    fireEvent.keyUp(revealBtn, { key: ' ' });
    expect(document.body.innerHTML).not.toContain(secret);

    // 新しいシークレット入力後も value 属性に値が現れない（非制御 input）
    const newSecretInput = screen.getByLabelText(
      '新しいシークレット（変更する場合のみ入力）',
    ) as HTMLInputElement;
    const newVal = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    await user.type(newSecretInput, newVal);
    expect(newSecretInput.getAttribute('value')).toBeNull();
    expect(document.body.innerHTML).not.toContain(newVal);

    disconnect();
  });

  test('5.3 シークレット変更の確認ダイアログ・正規化一致時は確認なし・Esc で確認→詳細の順に閉じる', async () => {
    const { vault, ids } = createSmallVault();
    const entry = vault.nodes[ids.personal] as EntryNode;
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault, { nowMs: 10_000 });
    const user = setupUser();
    render(<Panel store={store} />);

    // 1. シークレットを変更せずメモだけ変更 → 確認ダイアログなしで保存
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '詳細を編集' }));
    await user.type(screen.getByLabelText('メモ'), '新しいメモ');
    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(screen.queryByTestId('entry-edit-dialog')).toBeNull());
    expect((store.getSnapshot().vault!.nodes[ids.personal] as EntryNode).note).toBe('新しいメモ');

    // 2. 正規化後に同じシークレット（小文字+スペース）を入力 → 確認なしで保存
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '詳細を編集' }));
    const sameWithSpaces = `${entry.otp.secret.slice(0, 4).toLowerCase()} ${entry.otp.secret.slice(4).toLowerCase()}`;
    await user.type(
      screen.getByLabelText('新しいシークレット（変更する場合のみ入力）'),
      sameWithSpaces,
    );
    await user.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(screen.queryByTestId('entry-edit-dialog')).toBeNull());

    // 3. 別のシークレットを入力 → 確認ダイアログが出る。1回目 Esc で確認だけ閉じ、2回目 Esc で詳細も閉じる
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '詳細を編集' }));
    const nextSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    await user.type(
      screen.getByLabelText('新しいシークレット（変更する場合のみ入力）'),
      nextSecret,
    );
    await user.click(screen.getByRole('button', { name: '保存' }));

    const confirmDialog = screen.getByRole('alertdialog', { name: 'シークレットを変更' });
    expect(confirmDialog.textContent).toContain(
      'シークレットを変更すると、これまでのコードは生成できなくなります',
    );

    // Esc 1回目: 確認ダイアログだけが閉じ、編集ダイアログは残る
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog', { name: 'シークレットを変更' })).toBeNull();
    expect(screen.getByTestId('entry-edit-dialog')).toBeTruthy();

    // もう一度保存して「変更する」で確定
    await user.click(screen.getByRole('button', { name: '保存' }));
    await user.click(screen.getByRole('button', { name: '変更する' }));

    await waitFor(() => expect(screen.queryByTestId('entry-edit-dialog')).toBeNull());
    const updated = store.getSnapshot().vault!.nodes[ids.personal] as EntryNode;
    expect(updated.otp.secret).toBe(nextSecret);
    const expectedCode = await totp(updated.otp, 10_000);
    await waitFor(() => {
      const row = screen.getByTestId(`entry-row-${ids.personal}`);
      const digits = Array.from(within(row).getByTestId('current-code').querySelectorAll('span'))
        .map((s) => s.textContent)
        .join('');
      expect(digits).toBe(expectedCode);
    });

    disconnect();
  });

  test('5.4 ダイアログからゴミ箱へ移動、およびロック時の破棄', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // 詳細ダイアログから「ゴミ箱に移動」
    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '詳細を編集' }));
    await user.click(
      within(screen.getByTestId('entry-edit-dialog')).getByRole('button', { name: 'ゴミ箱に移動' }),
    );

    const confirm = screen.getByRole('alertdialog', { name: 'ゴミ箱に移動' });
    expect(confirm.textContent).toContain('『personal』をゴミ箱に移動しますか？');
    await user.click(within(confirm).getByRole('button', { name: 'ゴミ箱に移動' }));

    await waitFor(() => expect(screen.queryByTestId('entry-edit-dialog')).toBeNull());
    expect(screen.queryByTestId(`entry-row-${ids.personal}`)).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'minimal のコードをコピー' }),
    );
    expect(store.getSnapshot().vault!.nodes[ids.personal]?.deletedAt).toBeDefined();

    // 別のエントリで編集中にロック → 保存されず閉じる
    await user.click(screen.getByTestId(`row-menu-button-${ids.minimal}`));
    await user.click(screen.getByRole('menuitem', { name: '詳細を編集' }));
    await user.type(screen.getByLabelText('メモ'), '保存前のメモ');
    act(() => {
      store.lockLocal();
    });
    expect(screen.queryByTestId('entry-edit-dialog')).toBeNull();
    await store.unlock('password1234');
    expect((store.getSnapshot().vault!.nodes[ids.minimal] as EntryNode).note).toBeUndefined();

    disconnect();
  });

  test('他ウィンドウで編集対象が削除されたら EntryEdit を閉じ overlayStack に残さない', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '詳細を編集' }));
    expect(screen.getByTestId('entry-edit-dialog')).toBeTruthy();
    expect(store.browse.getState().overlayStack.length).toBeGreaterThan(0);

    await act(async () => {
      await store.repo.mutate((v) => trash(v, [ids.personal]));
    });

    await waitFor(() => {
      expect(screen.queryByTestId('entry-edit-dialog')).toBeNull();
      expect(store.browse.getState().overlayStack).toEqual([]);
    });

    disconnect();
  });

  test('親フォルダがゴミ箱に移されたエントリでは EntryEdit が即座に閉じる', async () => {
    const { vault, ids } = createSmallVault();
    const { store, disconnect } = await createUnlockedHarness(vault);
    const onClose = vi.fn();
    render(<EntryEdit store={store} entryId={ids.prodAdmin} onClose={onClose} />);
    expect(screen.getByTestId('entry-edit-dialog')).toBeTruthy();

    await act(async () => {
      await store.repo.mutate((v) => trash(v, [ids.prod]));
    });

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
      expect(screen.queryByTestId('entry-edit-dialog')).toBeNull();
      expect(store.browse.getState().overlayStack).toEqual([]);
    });

    disconnect();
  });

  test('WrapFolderDialog の表示中に選択対象が他ウィンドウで削除されても、再選択時に勝手に開き直さない', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    await user.click(screen.getByRole('button', { name: '編集モード' }));
    await user.click(screen.getByRole('checkbox', { name: 'personal を選択' }));
    await user.click(screen.getByRole('button', { name: 'まとめる' }));
    expect(screen.getByTestId('wrap-folder-dialog')).toBeTruthy();

    await act(async () => {
      await store.repo.mutate((v) => trash(v, [ids.personal]));
    });

    await waitFor(() => {
      expect(screen.queryByTestId('wrap-folder-dialog')).toBeNull();
    });

    await user.click(screen.getByRole('checkbox', { name: 'minimal を選択' }));
    expect(screen.queryByTestId('wrap-folder-dialog')).toBeNull();

    disconnect();
  });

  test('シークレット変更の確認ダイアログ中に別ウィンドウで変更された場合、上書きせずに拒否する', async () => {
    const { vault, ids } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    await user.click(screen.getByTestId(`row-menu-button-${ids.personal}`));
    await user.click(screen.getByRole('menuitem', { name: '詳細を編集' }));
    await user.type(
      screen.getByLabelText('新しいシークレット（変更する場合のみ入力）'),
      'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
    );
    await user.click(screen.getByRole('button', { name: '保存' }));
    expect(screen.getByRole('alertdialog', { name: 'シークレットを変更' })).toBeTruthy();

    // 確認ダイアログを開いている間に別ウィンドウが同じエントリを更新した状況を再現する
    await act(async () => {
      await store.repo.mutate((v) =>
        updateEntry(v, ids.personal, {
          account: 'other-window@example.com',
          otp: { secret: 'MFRGGZDFMZTWQ2LK', algorithm: 'SHA256', digits: 8, period: 60 },
        }),
      );
    });

    await user.click(screen.getByRole('button', { name: '変更する' }));

    await waitFor(() => {
      expect(store.browse.getState().toast).toMatchObject({
        tone: 'error',
        message: 'この操作は実行できません',
      });
    });
    expect(store.getSnapshot().vault?.nodes[ids.personal]).toMatchObject({
      account: 'other-window@example.com',
      otp: { secret: 'MFRGGZDFMZTWQ2LK', algorithm: 'SHA256', digits: 8, period: 60 },
    });
    expect(screen.getByTestId('entry-edit-dialog')).toBeTruthy();

    disconnect();
  });
});

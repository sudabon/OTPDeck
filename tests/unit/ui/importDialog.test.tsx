// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { totp } from '../../../src/core/totp';
import {
  addEntry,
  countEntries,
  createEmptyVault,
  createFolder,
  trash,
} from '../../../src/core/tree';
import {
  ROOT_ID,
  type EntryNode,
  type FolderNode,
  type Result,
  type TreeError,
  type Vault,
} from '../../../src/core/types';
import { updateSettings } from '../../../src/storage/settings';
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

const request = {
  otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
  account: 'ops',
  openedAt: ROOT_ID,
} as const;

test.each(['default', 'picker', 'edit', 'removed'])(
  '同名フォルダでも保存先の ID を保持する (%s)',
  async (route) => {
    let v = createEmptyVault();
    for (const [parent, id, name] of [
      [ROOT_ID, 'a', 'Service'],
      [ROOT_ID, 'b', 'Service'],
      ['b', 'first', 'prod'],
      ['b', 'second', 'prod'],
    ] as const) {
      v = unwrap(createFolder(v, parent, name, undefined, undefined, { genId: () => id }));
    }
    const { store, setupUser } = await createUnlockedHarness(v);
    store.browse
      .getState()
      .startImport({ ...request, openedAt: route === 'picker' ? ROOT_ID : 'second' });
    const user = setupUser();
    render(<Panel store={store} />);
    if (route === 'picker') {
      await user.click(screen.getByRole('button', { name: 'その他の場所…' }));
      const picker = within(screen.getByRole('dialog', { name: 'フォルダを選択' }));
      await user.click(picker.getByRole('button', { name: 'Service を展開' }));
      await user.click(picker.getByTestId('folder-picker-item-second'));
      await user.click(picker.getByRole('button', { name: '選択' }));
    }
    if (route === 'edit')
      fireEvent.change(screen.getByLabelText('環境'), { target: { value: 'PROD' } });
    if (route === 'removed')
      await act(async () => {
        await store.repo.mutate((cur) => trash(cur, ['second']));
      });
    await user.click(screen.getByRole('button', { name: '保存' }));
    if (route === 'removed') {
      expect((await screen.findByRole('alert')).textContent).toContain(
        '保存先のフォルダが見つかりません',
      );
    } else {
      await waitFor(() =>
        expect(store.browse.getState().currentFolderId).toBe(route === 'edit' ? 'first' : 'second'),
      );
    }
  },
);

test('保存中は閉じられず、保存完了時に後続の取り込みを消さない', async () => {
  const { store, setupUser, local } = await createUnlockedHarness();
  const user = setupUser();
  store.browse.getState().startImport(request);
  render(<Panel store={store} />);
  let finish!: () => void;
  const saving = new Promise<void>((resolve) => {
    finish = resolve;
  });
  local.set.mockReturnValueOnce(saving);
  const dialog = screen.getByRole('dialog', { name: '取り込み' });
  await user.click(within(dialog).getByRole('button', { name: '保存' }));
  await waitFor(() => expect(local.set).toHaveBeenCalledOnce());
  expect(within(dialog).getByRole('button', { name: '閉じる' })).toHaveProperty('disabled', true);
  await user.keyboard('{Escape}');
  expect(store.browse.getState().pendingImport).toBe(request);
  const next = { ...request, account: 'next' };
  act(() => store.browse.getState().startImport(next));
  await act(async () => {
    finish();
    await saving;
  });
  expect(store.browse.getState().pendingImport).toBe(next);
  expect(screen.getByLabelText('ロール')).toHaveProperty('value', 'next');
});

test.each(['NOT_FOUND', 'DEPTH_EXCEEDED', 'exception'] as const)(
  '保存中に次の取り込みで置き換わったあと失敗するとトーストで通知する (%s)',
  async (failureKind) => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, setupUser } = await createUnlockedHarness();
    const user = setupUser();
    store.browse.getState().startImport(request);
    render(<Panel store={store} />);

    let resolveMutate!: (value: { ok: false; error: TreeError }) => void;
    let rejectMutate!: (reason: Error) => void;
    const pendingMutate = new Promise<{ ok: false; error: TreeError }>((resolve, reject) => {
      resolveMutate = resolve;
      rejectMutate = reject;
    });
    vi.spyOn(store.repo, 'mutate').mockReturnValueOnce(pendingMutate);

    const dialog = screen.getByRole('dialog', { name: '取り込み' });
    await user.click(within(dialog).getByRole('button', { name: '保存' }));

    const next = { ...request, account: 'next' };
    act(() => store.browse.getState().startImport(next));

    await act(async () => {
      if (failureKind === 'exception') {
        rejectMutate(new Error('storage write failed'));
      } else {
        resolveMutate({ ok: false, error: { code: failureKind, nodeId: 'private-node' } });
      }
      await pendingMutate.catch(() => {});
    });

    expect(store.browse.getState().pendingImport).toBe(next);
    const warning = screen.getByTestId('import-warning');
    expect(warning.textContent).toContain(
      '前の取り込みを保存できませんでした。サイト側で2段階認証の設定を終えている場合は、QRコードを再表示して登録し直してください。',
    );
    await user.click(within(warning).getByRole('button', { name: '取り込みの警告を閉じる' }));
    expect(screen.queryByTestId('import-warning')).toBeNull();
    if (failureKind === 'NOT_FOUND') expect(consoleError).not.toHaveBeenCalled();
    if (failureKind === 'DEPTH_EXCEEDED') {
      expect(consoleError).toHaveBeenCalledExactlyOnceWith('Import save failed: DEPTH_EXCEEDED');
    }
  },
);

test('モーダルを閉じたときに開いた要素が無効・再生成・body でもフォーカスが body に落ちない', async () => {
  let seq = 0;
  const ctx = () => ({ now: 1000 + seq, genId: () => `f-${++seq}` });
  let v = createEmptyVault(ctx());
  v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // f-1
  v = unwrap(createFolder(v, 'f-1', 'prod', undefined, 'prod', ctx())); // f-2
  v = unwrap(createFolder(v, 'f-2', '管理系', undefined, undefined, ctx())); // f-3

  const { store, setupUser, disconnect } = await createUnlockedHarness(v);
  const user = setupUser();
  render(<Panel store={store} />);

  // 1. 手動入力で「次へ」を押してボタンが無効になった状態で取り込みダイアログをキャンセル → 手動入力の入力欄へ戻る
  await user.click(screen.getByRole('button', { name: '追加' }));
  await user.click(screen.getByRole('menuitem', { name: '手動で追加' }));
  const manualDialog = screen.getByRole('dialog', { name: '手動で追加' });
  const textarea = within(manualDialog).getByRole('textbox');
  await user.type(textarea, 'JBSWY3DPEHPK3PXP');
  await user.click(within(manualDialog).getByRole('button', { name: '次へ' }));
  const importDialog = await screen.findByRole('dialog', { name: '取り込み' });
  await user.click(within(importDialog).getByRole('button', { name: 'キャンセル' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: '取り込み' })).toBeNull();
    expect(document.activeElement).toBe(textarea);
  });
  await user.click(within(manualDialog).getByRole('button', { name: 'キャンセル' }));

  // 2. 取り込みダイアログの「その他の場所…」から深さ3を選びボタンが再生成されても、新しいボタンへフォーカスが戻る
  act(() => {
    store.browse.getState().startImport(request);
  });
  const importDialog2 = await screen.findByRole('dialog', { name: '取り込み' });
  await user.click(within(importDialog2).getByRole('button', { name: 'その他の場所…' }));
  const picker = screen.getByRole('dialog', { name: 'フォルダを選択' });
  await user.click(within(picker).getByRole('button', { name: 'サービスA を展開' }));
  await user.click(within(picker).getByRole('button', { name: 'prod を展開' }));
  await user.click(within(picker).getByTestId('folder-picker-item-f-3'));
  await user.click(within(picker).getByRole('button', { name: '選択' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'フォルダを選択' })).toBeNull();
    expect(document.activeElement).toBe(
      within(importDialog2).getByRole('button', { name: 'その他の場所…' }),
    );
  });
  await user.click(within(importDialog2).getByRole('button', { name: 'キャンセル' }));

  // 3. activeElement が body の状態で取り込みダイアログが開いて閉じても、検索欄へフォーカスが移る
  (document.activeElement as HTMLElement | null)?.blur();
  expect(document.activeElement).toBe(document.body);
  act(() => {
    store.browse.getState().startImport(request);
  });
  const importDialog3 = await screen.findByRole('dialog', { name: '取り込み' });
  await user.click(within(importDialog3).getByRole('button', { name: 'キャンセル' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: '取り込み' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: '検索' }));
  });

  disconnect();
});

describe('ImportDialog (9.1–9.7)', () => {
  test('9.1–9.4 階層ラベル変更、詳細欄（桁数変更で即再計算・周期0で無効）、コンボボックス、その他の場所、保存後ハイライトと sourceOrigin', async () => {
    const fixedNow = 1_700_000_000_000;
    const { vault, ids } = createSmallVault();
    const { store, local, setupUser, disconnect } = await createUnlockedHarness(vault, {
      nowMs: fixedNow,
    });
    await updateSettings({ levelLabels: ['プロダクト', 'ステージ', 'アカウント'] }, local);

    const user = setupUser();
    render(<Panel store={store} />);

    // 検索語を入れた状態で取り込みダイアログを開く（保存後に検索欄が空になることも確認）
    const testSecret = 'MFRGGZDFMZTWQ2LK';
    store.browse.getState().setSearchQuery('prod', store.getSnapshot().vault);
    store.browse.getState().startImport({
      otp: {
        secret: testSecret,
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
      },
      issuer: 'ACME',
      account: 'admin',
      openedAt: ROOT_ID,
      source: { origin: 'https://stg.example.com', host: 'stg.example.com' },
    });

    const dialog = await screen.findByRole('dialog', { name: '取り込み' });

    // カスタム階層ラベルが反映されている
    expect(within(dialog).getByLabelText('プロダクト')).toBeTruthy();
    expect(within(dialog).getByLabelText('ステージ')).toBeTruthy();
    expect(within(dialog).getByLabelText('アカウント')).toBeTruthy();

    // 新規作成バッジが表示される（ACME と stg）
    expect(within(dialog).getByTestId('service-new-badge').textContent).toBe('新規作成');
    expect(within(dialog).getByTestId('env-new-badge').textContent).toBe('新規作成');

    // 現在のコードが totp() と一致する
    const expected6 = await totp(
      { secret: testSecret, algorithm: 'SHA1', digits: 6, period: 30 },
      fixedNow,
    );
    await waitFor(() => {
      const codeText = within(dialog).getByTestId('current-code').textContent?.replace(/\s+/g, '');
      expect(codeText).toBe(expected6);
    });

    // 詳細欄を開いて桁数を 8 に変えるとコードが即座に 8桁になる
    await user.click(within(dialog).getByText('詳細'));
    await user.selectOptions(within(dialog).getByLabelText('桁数'), '8');
    const expected8 = await totp(
      { secret: testSecret, algorithm: 'SHA1', digits: 8, period: 30 },
      fixedNow,
    );
    await waitFor(() => {
      const codeText = within(dialog).getByTestId('current-code').textContent?.replace(/\s+/g, '');
      expect(codeText).toBe(expected8);
    });

    // 周期 0 でエラーが出て保存が無効になる
    const periodInput = within(dialog).getByLabelText('周期（秒）');
    fireEvent.change(periodInput, { target: { value: '0' } });
    expect(within(dialog).getByTestId('period-error')).toBeTruthy();
    expect(
      (within(dialog).getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(periodInput, { target: { value: '30' } });

    // コンボボックス: 既存「サービスA」に小文字・空白違いで一致すると新規バッジが消える
    const serviceInput = within(dialog).getByLabelText('プロダクト') as HTMLInputElement;
    const envInput = within(dialog).getByLabelText('ステージ') as HTMLInputElement;
    await user.clear(serviceInput);
    expect(envInput.disabled).toBe(true); // サービス空で環境無効

    await user.type(serviceInput, 'サービスa');
    expect(within(dialog).queryByTestId('service-new-badge')).toBeNull();
    expect(envInput.disabled).toBe(false);

    // 新規 ACME / prod にして保存
    await user.clear(serviceInput);
    await user.type(serviceInput, 'ACME');
    await user.clear(envInput);
    await user.type(envInput, 'prod');
    await user.click(within(dialog).getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '取り込み' })).toBeNull();
    });

    // 保存先「ACME / prod」が開き、検索欄が空になり、新エントリがハイライトされ、sourceOrigin と prod タグが付く
    const savedVault = store.getSnapshot().vault!;
    const currentFolder = savedVault.nodes[store.browse.getState().currentFolderId] as FolderNode;
    expect(currentFolder.name).toBe('prod');
    expect(currentFolder.envTag).toBe('prod');
    expect(store.browse.getState().searchQuery).toBe('');

    const newEntryId = currentFolder.children[0]!;
    const newEntry = savedVault.nodes[newEntryId] as EntryNode;
    expect(newEntry.name).toBe('admin');
    expect(newEntry.otp.digits).toBe(8);
    expect(newEntry.sourceOrigin).toBe('https://stg.example.com');
    expect(store.browse.getState().highlightedId).toBe(newEntryId);
    expect(screen.getByTestId(`entry-row-${newEntryId}`).getAttribute('data-highlighted')).toBe(
      'true',
    );

    // 「その他の場所…」で既存深さ2を選ぶケースも確認
    store.browse.getState().startImport({
      otp: { secret: 'GEZDGNBVGY3TQOJQ', algorithm: 'SHA1', digits: 6, period: 30 },
      openedAt: ROOT_ID,
    });
    const dialog2 = await screen.findByRole('dialog', { name: '取り込み' });
    await user.click(within(dialog2).getByRole('button', { name: 'その他の場所…' }));
    const picker = screen.getByRole('dialog', { name: 'フォルダを選択' });
    await user.click(within(picker).getByRole('button', { name: 'サービスA を展開' }));
    await user.click(within(picker).getByTestId(`folder-picker-item-${ids.prod}`));
    await user.click(within(picker).getByRole('button', { name: '選択' }));

    expect((within(dialog2).getByLabelText('プロダクト') as HTMLInputElement).value).toBe(
      'サービスA',
    );
    expect((within(dialog2).getByLabelText('ステージ') as HTMLInputElement).value).toBe('prod');

    disconnect();
  });

  test.each(['入力中', '保存待ち'])(
    '%s に他のパネルで登録された重複は入力を残して確認する',
    async (timing) => {
      const { store, setupUser, disconnect } = await createUnlockedHarness();
      const user = setupUser();
      store.browse.getState().startImport(request);
      render(<Panel store={store} />);
      const role = screen.getByLabelText('ロール');
      await user.clear(role);
      await user.type(role, 'edited');
      const save = screen.getByRole('button', { name: '保存' });
      expect(save).toHaveProperty('disabled', false);
      await act(async () => {
        const first = store.repo.mutate((v) =>
          addEntry(v, ROOT_ID, { name: 'other', otp: request.otp }),
        );
        // 先行する保存の反映前に確定すると、ロック内で初めて重複が分かる。
        if (timing === '保存待ち') fireEvent.click(save);
        await first;
      });
      expect((await screen.findByTestId('duplicate-warning')).textContent).toContain('『other』');
      expect(save).toHaveProperty('disabled', true);
      expect(screen.getByLabelText('ロール')).toHaveProperty('value', 'edited');
      expect(countEntries(store.getSnapshot().vault!, ROOT_ID)).toBe(1);
      await user.click(screen.getByRole('button', { name: '両方残す' }));
      await user.click(save);
      await waitFor(() => expect(store.browse.getState().pendingImport).toBeNull());
      expect(countEntries(store.getSnapshot().vault!, ROOT_ID)).toBe(2);
      expect(screen.getByText('edited')).toBeTruthy();
      disconnect();
    },
  );

  test('9.5 重複警告: 「両方残す」「既存を開く」「キャンセル」の3択', async () => {
    const { vault, ids } = createSmallVault();
    const existingEntry = vault.nodes[ids.prodAdmin] as EntryNode;
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // 同じシークレットで開く
    store.browse.getState().startImport({
      otp: { ...existingEntry.otp },
      account: 'dup-admin',
      openedAt: ROOT_ID,
    });

    const dialog = await screen.findByRole('dialog', { name: '取り込み' });
    expect(within(dialog).getByTestId('duplicate-warning').textContent).toContain(
      '既に『サービスA / prod / admin』として登録済みです',
    );
    expect(
      (within(dialog).getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled,
    ).toBe(true);

    // 「既存を開く」でダイアログが閉じ、既存フォルダが開いて2秒ハイライトされる
    await user.click(within(dialog).getByRole('button', { name: '既存を開く' }));
    expect(screen.queryByRole('dialog', { name: '取り込み' })).toBeNull();
    expect(store.browse.getState().currentFolderId).toBe(ids.prod);
    expect(store.browse.getState().highlightedId).toBe(ids.prodAdmin);

    // もう一度開いて「両方残す」で保存できる
    store.browse.getState().startImport({
      otp: { ...existingEntry.otp },
      account: 'dup-admin',
      openedAt: ROOT_ID,
    });
    const dialog2 = await screen.findByRole('dialog', { name: '取り込み' });
    await user.click(within(dialog2).getByRole('button', { name: '両方残す' }));
    expect(
      (within(dialog2).getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled,
    ).toBe(false);
    await user.click(within(dialog2).getByRole('button', { name: '保存' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '取り込み' })).toBeNull();
    });
    const rootChildren = (store.getSnapshot().vault!.nodes[ROOT_ID] as FolderNode).children;
    expect(
      rootChildren.some((id) => store.getSnapshot().vault!.nodes[id]?.name === 'dup-admin'),
    ).toBe(true);

    disconnect();
  });

  test('9.6–9.7 保存先フォルダが他ウィンドウでゴミ箱に入っていた場合のエラーと、ロック時の破棄', async () => {
    let seq = 0;
    const ctx = () => ({ now: 1000 + seq, genId: () => `t-${++seq}` });
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // t-1
    v = unwrap(createFolder(v, 't-1', 'prod', undefined, 'prod', ctx())); // t-2
    v = unwrap(createFolder(v, 't-2', '管理系', undefined, undefined, ctx())); // t-3 (depth 3)

    const { store, setupUser, disconnect } = await createUnlockedHarness(v);
    const user = setupUser();
    render(<Panel store={store} />);

    // 深さ3を開いた状態で取り込みダイアログを開く
    store.browse.getState().startImport({
      otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      account: 'ops',
      openedAt: 't-3',
    });

    const dialog = await screen.findByRole('dialog', { name: '取り込み' });
    expect(within(dialog).getByTestId('import-deep-target').textContent).toContain(
      'サービスA / prod / 管理系',
    );

    // 別の操作で t-3 をゴミ箱に入れる
    await store.repo.mutate((cur) => trash(cur, ['t-3']));

    // 保存を押すと NOT_FOUND 文言が出てダイアログが維持され登録されない
    await user.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(within(dialog).getByTestId('import-save-error').textContent).toBe(
        '保存先のフォルダが見つかりません。選び直してください',
      );
    });
    expect(screen.getByRole('dialog', { name: '取り込み' })).toBeTruthy();

    // ロックするとダイアログが閉じ、解除後も再表示されない
    await store.lockNow();
    await waitFor(() => expect(store.getSnapshot().status).toBe('locked'));
    expect(await screen.findByText(/保存前の取り込みを破棄しました/)).toBeTruthy();
    expect(store.browse.getState().pendingImport).toBeNull();
    expect(document.body.textContent).not.toContain('JBSWY3DPEHPK3PXP');
    await store.unlock('password1234');
    await waitFor(() => expect(store.getSnapshot().status).toBe('unlocked'));
    expect(screen.queryByRole('dialog', { name: '取り込み' })).toBeNull();

    disconnect();
  });

  test('取り込みダイアログ表示中に新しい QR 取り込みが来たとき、前の入力状態と混ざらず再初期化される', async () => {
    const { vault } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // QR A を開いて入力欄を変更する
    store.browse.getState().startImport({
      otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      issuer: 'ServiceA',
      account: 'alice',
      openedAt: ROOT_ID,
    });
    const dialogA = await screen.findByRole('dialog', { name: '取り込み' });
    const roleInputA = within(dialogA).getByLabelText('ロール') as HTMLInputElement;
    await user.clear(roleInputA);
    await user.type(roleInputA, 'edited-a');

    // ダイアログ表示中に QR B が届く
    store.browse.getState().startImport({
      otp: { secret: 'GEZDGNBVGY3TQOJQ', algorithm: 'SHA256', digits: 8, period: 60 },
      issuer: 'ServiceB',
      account: 'bob',
      openedAt: ROOT_ID,
    });

    await waitFor(() => {
      const dialogB = screen.getByRole('dialog', { name: '取り込み' });
      expect((within(dialogB).getByLabelText('ロール') as HTMLInputElement).value).toBe('bob');
      expect((within(dialogB).getByLabelText('サービス') as HTMLInputElement).value).toBe(
        'ServiceB',
      );
      expect((within(dialogB).getByLabelText('アルゴリズム') as HTMLSelectElement).value).toBe(
        'SHA256',
      );
      expect((within(dialogB).getByLabelText('桁数') as HTMLSelectElement).value).toBe('8');
      expect((within(dialogB).getByLabelText('周期（秒）') as HTMLInputElement).value).toBe('60');
    });

    disconnect();
  });

  test('重複警告で「両方残す」を押したあとフォーカスが body に落ちずフォーム内へ移る', async () => {
    const { vault, ids } = createSmallVault();
    const existing = vault.nodes[ids.personal] as EntryNode;
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    store.browse.getState().startImport({
      otp: { ...existing.otp },
      issuer: 'ACME',
      account: 'dup',
      openedAt: ROOT_ID,
    });

    const dialog = await screen.findByRole('dialog', { name: '取り込み' });
    const allowBtn = within(dialog).getByRole('button', { name: '両方残す' });
    await user.click(allowBtn);

    expect(screen.queryByTestId('duplicate-warning')).toBeNull();
    expect(document.activeElement).toBe(within(dialog).getByLabelText('サービス'));

    disconnect();
  });

  test('容量超過エラー時は原因別の文言を表示する', async () => {
    const { store, local, setupUser, disconnect } = await createUnlockedHarness();
    const user = setupUser();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(<Panel store={store} />);
      store.browse.getState().startImport({
        otp: { secret: 'MFRGGZDFMZTWQ2LK', algorithm: 'SHA1', digits: 6, period: 30 },
        issuer: 'ACME',
        account: 'ops',
        openedAt: ROOT_ID,
      });
      const dialog = await screen.findByRole('dialog', { name: '取り込み' });
      local.set.mockRejectedValueOnce(
        new DOMException('QUOTA_BYTES quota exceeded', 'QuotaExceededError'),
      );
      await user.click(within(dialog).getByRole('button', { name: '保存' }));
      expect(await within(dialog).findByText(/保存容量の上限/)).toBeTruthy();
    } finally {
      log.mockRestore();
      disconnect();
    }
  });

  test('保存中にロックが重なっても保存が成功していれば破棄警告を取り下げる', async () => {
    const { store, local, setupUser, disconnect } = await createUnlockedHarness();
    const user = setupUser();
    render(<Panel store={store} />);
    store.browse.getState().startImport({
      otp: { secret: 'MFRGGZDFMZTWQ2LK', algorithm: 'SHA1', digits: 6, period: 30 },
      issuer: 'ACME',
      account: 'ops',
      openedAt: ROOT_ID,
    });
    const dialog = await screen.findByRole('dialog', { name: '取り込み' });
    const origSet = local.set.getMockImplementation()!;
    local.set.mockImplementationOnce(async (items) => {
      await origSet(items);
      store.lockLocal();
    });
    await user.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => {
      expect(store.getSnapshot().status).toBe('locked');
      expect(store.getSnapshot().importWarning).toBeNull();
    });
    disconnect();
  });
});

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { addEntry, countEntries, createEmptyVault } from '../../../src/core/tree';
import { ROOT_ID, type FolderNode } from '../../../src/core/types';
import { Panel } from '../../../src/ui/screens/Panel';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('一括保存中は戻る・キャンセル・Esc で閉じず、後続の取り込みを維持する', async () => {
  const { store, local, setupUser } = await createUnlockedHarness();
  const user = setupUser();
  store.browse.getState().openBulkImport();
  render(<Panel store={store} />);
  const dialog = within(screen.getByRole('dialog', { name: '一括取り込み' }));
  fireEvent.change(dialog.getByRole('textbox'), {
    target: { value: 'otpauth://totp/test?secret=JBSWY3DPEHPK3PXP' },
  });
  await user.click(dialog.getByRole('button', { name: '読み込む' }));
  let finish!: () => void;
  local.set.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await user.click(dialog.getByRole('button', { name: '取り込む' }));
  await waitFor(() => expect(local.set).toHaveBeenCalledOnce());
  for (const name of ['戻る', 'キャンセル'])
    expect(dialog.getByRole('button', { name })).toHaveProperty('disabled', true);
  await user.keyboard('{Escape}');
  expect(store.browse.getState().activeImportScreen).toBe('bulk');
  const next = structuredClone(store.browse.getState().bulkImportResult!);
  act(() => store.browse.getState().openBulkImport(next));
  await act(async () => finish());
  expect(store.browse.getState().bulkImportResult).toBe(next);
  await act(() => store.lockNow());
  expect(screen.getByText(/保存前の取り込みを破棄しました/)).toBeTruthy();
  expect(store.browse.getState().bulkImportResult).toBeNull();
});

describe('BulkImport (10.1–10.4)', () => {
  test('別の一覧を貼り付けたら再読み込みまで古いプレビューを取り込めない', async () => {
    const { store, setupUser, disconnect } = await createUnlockedHarness();
    const user = setupUser();
    store.browse.getState().openBulkImport();
    render(<Panel store={store} />);
    const dialog = within(screen.getByRole('dialog', { name: '一括取り込み' }));
    const input = dialog.getByRole('textbox');
    const read = dialog.getByRole('button', { name: '読み込む' });
    const save = dialog.getByRole('button', { name: '取り込む' });
    await user.click(input);
    await user.paste('otpauth://totp/first?secret=JBSWY3DPEHPK3PXP');
    await user.click(read);
    expect(save).toHaveProperty('disabled', false);
    const second = 'otpauth://totp/second?secret=GEZDGNBVGY3TQOJQ';
    await user.click(input);
    await user.paste(second);
    expect(save).toHaveProperty('disabled', true);
    expect(dialog.queryByTestId('bulk-preview')).toBeNull();
    expect(store.browse.getState().hasImportDraft).toBe(true);
    await user.click(save);
    expect(input).toHaveProperty('value', second);
    expect(countEntries(store.getSnapshot().vault!, ROOT_ID)).toBe(0);
    await user.click(read);
    await user.click(save);
    await screen.findByText('1件を取り込みました');
    expect(
      Object.values(store.getSnapshot().vault!.nodes)
        .filter((n) => n.kind === 'entry')
        .map((n) => n.name),
    ).toEqual(['second']);
    disconnect();
  });

  test('古いファイルの読み込みが完了しても新しい入力を上書きしない', async () => {
    const { store, disconnect } = await createUnlockedHarness();
    store.browse.getState().openBulkImport();
    render(<Panel store={store} />);
    let finish!: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
      finish = resolve;
    });
    fireEvent.change(screen.getByLabelText('.txt ファイルを選択'), {
      target: { files: [{ text: () => pending }] },
    });
    const input = screen.getByLabelText('otpauth URI 一覧（1行に1件）');
    const next = 'otpauth://totp/second?secret=GEZDGNBVGY3TQOJQ';
    fireEvent.change(input, { target: { value: next } });
    await act(async () => {
      finish('otpauth://totp/first?secret=JBSWY3DPEHPK3PXP');
      await pending;
    });
    expect(input).toHaveProperty('value', next);
    expect(store.browse.getState().bulkImportResult).toBeNull();
    disconnect();
  });

  test('入力欄属性、Steam 案内、テキスト読み込み後のクリア、シークレット非描画、一括登録とホーム遷移・トースト', async () => {
    const { store, setupUser, disconnect } = await createUnlockedHarness(
      createEmptyVault({ now: 1000 }),
    );
    const user = setupUser();
    render(<Panel store={store} />);

    // 「追加」→「一括取り込み」
    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: '一括取り込み' }));

    // 10.4 Steam・Blizzard の案内が表示される
    expect(screen.getByText('Steam・Blizzard のアカウントを除いて書き出してください')).toBeTruthy();

    const textarea = screen.getByLabelText('otpauth URI 一覧（1行に1件）') as HTMLTextAreaElement;
    expect(textarea.getAttribute('spellcheck')).toBe('false');
    expect(textarea.getAttribute('autocomplete')).toBe('off');
    expect(textarea.getAttribute('autocapitalize')).toBe('off');

    const secret1 = 'JBSWY3DPEHPK3PXP';
    const secret2 = 'GEZDGNBVGY3TQOJQ';
    fireEvent.change(textarea, {
      target: {
        value: [
          `otpauth://totp/ACME:alice?secret=${secret1}&issuer=ACME`,
          `otpauth://totp/ACME:dup?secret=${secret1}&issuer=ACME`,
          `otpauth://totp/GitHub:bob?secret=${secret2}&issuer=GitHub`,
          'hello invalid',
        ].join('\n'),
      },
    });
    await user.click(screen.getByRole('button', { name: '読み込む' }));

    // 読み込み後に入力欄が空になる
    expect(textarea.value).toBe('');

    // 件数とプレビューが表示され、DOM にシークレットが含まれない
    expect(screen.getByTestId('bulk-counts').textContent).toContain('取り込み可: 2件');
    expect(screen.getByTestId('bulk-counts').textContent).toContain('重複: 1件');
    expect(screen.getByTestId('bulk-counts').textContent).toContain('エラー: 1件');
    expect(document.body.textContent).not.toContain(secret1);
    expect(document.body.textContent).not.toContain(secret2);
    expect(document.body.textContent).toContain('otpauth URI ではありません');

    // 既定のチェックボックス状態
    const perIssuerCb = screen.getByLabelText(
      'issuer ごとにサービスフォルダを作る',
    ) as HTMLInputElement;
    const includeDupCb = screen.getByLabelText('重複も取り込む') as HTMLInputElement;
    expect(perIssuerCb.checked).toBe(true);
    expect(includeDupCb.checked).toBe(false);

    // 「取り込む」で2件が登録され、ホームが開きトーストが出る
    await user.click(screen.getByRole('button', { name: '取り込む' }));
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '一括取り込み' })).toBeNull();
    });

    expect(store.browse.getState().currentFolderId).toBe(ROOT_ID);
    expect(screen.getByRole('status').textContent).toContain('2件を取り込みました');
    const vault = store.getSnapshot().vault!;
    expect(countEntries(vault, ROOT_ID)).toBe(2);
    const rootFolderNames = (vault.nodes[ROOT_ID] as FolderNode).children.map(
      (id) => vault.nodes[id]?.name,
    );
    expect(rootFolderNames).toEqual(['ACME', 'GitHub']);

    disconnect();
  });

  test('.txt フィクスチャファイルの選択と、取り込み対象0件での無効化・保存失敗時の非登録', async () => {
    const { store, setupUser, disconnect } = await createUnlockedHarness(
      createEmptyVault({ now: 1000 }),
    );
    const user = setupUser();
    render(<Panel store={store} />);

    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: '一括取り込み' }));

    // エラー行のみでは「取り込む」が無効
    fireEvent.change(screen.getByLabelText('otpauth URI 一覧（1行に1件）'), {
      target: { value: 'not-a-uri' },
    });
    await user.click(screen.getByRole('button', { name: '読み込む' }));
    expect((screen.getByRole('button', { name: '取り込む' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    // フィクスチャ .txt ファイルを選択
    const fixtureText = readFileSync(
      resolve(process.cwd(), 'tests/fixtures/otpauth/authenticator-backup.txt'),
      'utf8',
    );
    const file = new File([fixtureText], 'authenticator-backup.txt', { type: 'text/plain' });
    Object.defineProperty(file, 'text', { value: async () => fixtureText });

    const fileInput = screen.getByLabelText('.txt ファイルを選択') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByTestId('bulk-counts').textContent).toContain('取り込み可: 5件');
    });

    // 保存失敗時はエラーが出て何も登録されない
    const mutateSpy = vi.spyOn(store.repo, 'mutate').mockResolvedValueOnce({
      ok: false,
      error: { code: 'INVALID_TARGET' },
    });
    await user.click(screen.getByRole('button', { name: '取り込む' }));
    await waitFor(() => {
      expect(screen.getByTestId('bulk-error')).toBeTruthy();
    });
    expect(countEntries(store.getSnapshot().vault!, ROOT_ID)).toBe(0);
    mutateSpy.mockRestore();

    // 正常保存すると5件登録される
    await user.click(screen.getByRole('button', { name: '取り込む' }));
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '一括取り込み' })).toBeNull();
    });
    expect(countEntries(store.getSnapshot().vault!, ROOT_ID)).toBe(5);
    expect(screen.getByRole('status').textContent).toContain('5件を取り込みました');

    disconnect();
  });

  test('ファイル読み込みの待ち中にロックされた場合、復号済みの結果をストアに残さない', async () => {
    const { store, setupUser, disconnect } = await createUnlockedHarness(
      createEmptyVault({ now: 1000 }),
    );
    const user = setupUser();
    render(<Panel store={store} />);

    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: '一括取り込み' }));

    let resolveText!: (value: string) => void;
    const pendingText = new Promise<string>((resolve) => {
      resolveText = resolve;
    });
    const file = new File([''], 'secrets.txt', { type: 'text/plain' });
    Object.defineProperty(file, 'text', { value: () => pendingText });

    const fileInput = screen.getByLabelText('.txt ファイルを選択') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [file] } });

    act(() => {
      store.lockLocal();
    });

    await act(async () => {
      resolveText('otpauth://totp/ACME:alice?secret=JBSWY3DPEHPK3PXP&issuer=ACME');
      await pendingText;
    });

    expect(store.browse.getState().bulkImportResult).toBeNull();
    disconnect();
  });

  test('読み込み後に別経路で同じシークレットが追加された場合、保存時にスキップし実際の取り込み件数を表示する', async () => {
    const { store, setupUser, disconnect } = await createUnlockedHarness(
      createEmptyVault({ now: 1000 }),
    );
    const user = setupUser();
    render(<Panel store={store} />);

    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: '一括取り込み' }));

    fireEvent.change(screen.getByLabelText('otpauth URI 一覧（1行に1件）'), {
      target: {
        value: [
          'otpauth://totp/ACME:alice?secret=JBSWY3DPEHPK3PXP&issuer=ACME',
          'otpauth://totp/GitHub:bob?secret=GEZDGNBVGY3TQOJQ&issuer=GitHub',
        ].join('\n'),
      },
    });
    await user.click(screen.getByRole('button', { name: '読み込む' }));
    expect(screen.getByTestId('bulk-counts').textContent).toContain('取り込み可: 2件');

    await act(async () => {
      await store.repo.mutate((v) =>
        addEntry(v, ROOT_ID, {
          name: 'concurrent',
          otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
        }),
      );
    });

    await user.click(screen.getByRole('button', { name: '取り込む' }));
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '一括取り込み' })).toBeNull();
    });
    expect(countEntries(store.getSnapshot().vault!, ROOT_ID)).toBe(2);
    expect(screen.getByRole('status').textContent).toContain('1件を取り込みました');

    disconnect();
  });

  test('一括取り込みで容量超過やツリーエラーが起きたら原因別の文言とログを出す', async () => {
    const { store, local, setupUser, disconnect } = await createUnlockedHarness(
      createEmptyVault({ now: 1000 }),
    );
    const user = setupUser();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      store.browse.getState().openBulkImport();
      render(<Panel store={store} />);
      const dialog = within(screen.getByRole('dialog', { name: '一括取り込み' }));
      fireEvent.change(dialog.getByRole('textbox'), {
        target: { value: 'otpauth://totp/ACME:alice?secret=JBSWY3DPEHPK3PXP&issuer=ACME' },
      });
      await user.click(dialog.getByRole('button', { name: '読み込む' }));

      local.set.mockRejectedValueOnce(
        new DOMException('QUOTA_BYTES quota exceeded', 'QuotaExceededError'),
      );
      await user.click(dialog.getByRole('button', { name: '取り込む' }));
      expect(await dialog.findByText(/保存容量の上限/)).toBeTruthy();

      vi.spyOn(store.repo, 'mutate').mockResolvedValueOnce({
        ok: false,
        error: { code: 'DEPTH_EXCEEDED' },
      });
      await user.click(dialog.getByRole('button', { name: '取り込む' }));
      expect(await dialog.findByText(/階層の上限/)).toBeTruthy();
      expect(log).toHaveBeenCalledWith(expect.stringContaining('DEPTH_EXCEEDED'));
    } finally {
      log.mockRestore();
      disconnect();
    }
  });

  test('一括保存中にロックが重なっても保存が成功していれば破棄警告を取り下げる', async () => {
    const { store, local, setupUser, disconnect } = await createUnlockedHarness(
      createEmptyVault({ now: 1000 }),
    );
    const user = setupUser();
    store.browse.getState().openBulkImport();
    render(<Panel store={store} />);
    const dialog = within(screen.getByRole('dialog', { name: '一括取り込み' }));
    fireEvent.change(dialog.getByRole('textbox'), {
      target: { value: 'otpauth://totp/ACME:alice?secret=JBSWY3DPEHPK3PXP&issuer=ACME' },
    });
    await user.click(dialog.getByRole('button', { name: '読み込む' }));
    const origSet = local.set.getMockImplementation()!;
    local.set.mockImplementationOnce(async (items) => {
      await origSet(items);
      store.lockLocal();
    });
    await user.click(dialog.getByRole('button', { name: '取り込む' }));
    await waitFor(() => {
      expect(store.getSnapshot().status).toBe('locked');
      expect(store.getSnapshot().importWarning).toBeNull();
    });
    disconnect();
  });
});

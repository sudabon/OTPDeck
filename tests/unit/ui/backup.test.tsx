// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, test, expect, vi } from 'vitest';
import { createSmallVault } from '../../fixtures/vaults';
import { createFolder, trash } from '../../../src/core/tree';
import { buildUriList } from '../../../src/core/uriList';
import { encryptBackup } from '../../../src/crypto/backupCrypto';
import { Panel } from '../../../src/ui/screens/Panel';
import * as download from '../../../src/ui/download';
import { createUnlockedHarness } from './helpers';
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const click = (s: string) => fireEvent.click(screen.getByText(s));
const change = (s: string, value: string) =>
  fireEvent.change(screen.getByLabelText(s), { target: { value } });
const label = 'バックアップ用パスワード';
const password = 'test1234';
const { vault, ids } = createSmallVault();
const removed = trash(vault, [ids.personal]);
if (!removed.ok) throw Error();
const backup = removed.value;
async function auth(value = 'ok') {
  change('マスターパスワード', value);
  await act(async () => {
    click('確認');
  });
}
function open() {
  fireEvent.click(screen.getByRole('button', { name: 'メニュー' }));
  click('バックアップ');
}
async function setup() {
  const h = await createUnlockedHarness(vault);
  h.store.verifyPassword = vi.fn(async (s) => s === 'ok');
  const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {});
  render(<Panel store={h.store} />);
  open();
  return { ...h, save };
}
async function load(v = backup, p = password, invalid = false) {
  const text = invalid
    ? '{}'
    : JSON.stringify(await encryptBackup(v, password, { iterations: 1000 }));
  fireEvent.change(screen.getByLabelText('バックアップファイル'), {
    target: { files: [{ text: async () => text }] },
  });
  change(label, p);
  click('読み込む');
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
}
test('暗号化の照合、不一致、長さ、日付', async () => {
  const { save } = await setup();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 11));
  click('暗号化バックアップを書き出す');
  await auth('no');
  expect(screen.getByText('パスワードが違います')).toBeTruthy();
  await auth();
  change(label, '1234567');
  click('書き出す');
  expect(screen.getByText('8文字以上で入力してください')).toBeTruthy();
  change(label, password);
  click('書き出す');
  expect(screen.getByText('パスワードが一致しません')).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  change(label + '（確認）', password);
  click('書き出す');
  await waitFor(() =>
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.any(Blob),
      'totp-tree-backup-20261211.json',
    ),
  );
});
test('復号失敗、形式、内容エラーでは書き込まない', async () => {
  const { store } = await setup();
  const mutate = vi.spyOn(store.repo, 'mutate');
  click('バックアップから復元');
  await load(backup, 'bad');
  expect(screen.getByText('パスワードが違うか、ファイルが壊れています')).toBeTruthy();
  await load(backup, password, true);
  expect(screen.getByText('TOTP Tree のバックアップファイルではありません')).toBeTruthy();
  await load({ ...backup, nodes: {} });
  expect(screen.getByText('バックアップの内容を読み込めませんでした')).toBeTruthy();
  expect(mutate).not.toHaveBeenCalled();
});
test('置き換えの中止・承認、鍵とゴミ箱、undo', async () => {
  const { store, local } = await setup();
  const before = local.values.vault as { kdf: unknown; wrappedKey: unknown };
  act(() => store.browse.getState().setUndo({ kind: 'rename', before: vault, after: vault }));
  click('バックアップから復元');
  await load();
  expect(screen.getByText(/うちゴミ箱 1 件/)).toBeTruthy();
  click('置き換え');
  click('キャンセル');
  expect(store.getSnapshot().vault).toEqual(vault);
  click('置き換え');
  click('続ける');
  await auth();
  await screen.findByText('バックアップから復元しました');
  expect(store.getSnapshot().vault).toEqual(backup);
  expect(store.browse.getState().edit.undo).toBeNull();
  expect(local.values.vault).toMatchObject({ kdf: before.kdf, wrappedKey: before.wrappedKey });
});
test.each([false, true])('追加 深さ超過 %s', async (deep) => {
  const { store } = await setup();
  const r = createFolder(backup, ids.prod, 'third');
  if (!r.ok) throw Error();
  click('バックアップから復元');
  await load(deep ? r.value : backup);
  fireEvent.click(within(screen.getByRole('dialog')).getByText('追加'));
  if (deep) {
    await screen.findByText(/このバックアップには3段目/);
    expect(store.getSnapshot().vault).toEqual(vault);
  } else {
    await screen.findByText(/件のエントリを「復元/);
    expect(store.getSnapshot().vault!.nodes[store.browse.getState().currentFolderId]?.name).toMatch(
      /^復元 /,
    );
  }
});
test('復号後のロック', async () => {
  const { store } = await setup();
  click('バックアップから復元');
  await load();
  expect(screen.getByText('置き換え')).toBeTruthy();
  act(() => store.lockLocal());
  await act(async () => {
    await store.unlock('password1234');
  });
  open();
  click('バックアップから復元');
  expect(screen.getByLabelText('バックアップファイル')).toBeTruthy();
  expect(screen.queryByText('置き換え')).toBeNull();
});
test('URI 警告、取消、照合、保存内容', async () => {
  const { save } = await setup();
  const list = 'otpauth URI 一覧を書き出す';
  click(list);
  click('キャンセル');
  click(list);
  click('続ける');
  await auth('no');
  expect(save).not.toHaveBeenCalled();
  await auth();
  expect(save).toHaveBeenCalledOnce();
  const [blob, name] = save.mock.calls[0]!;
  expect(name).toMatch(/^totp-tree-otpauth-\d{8}\.txt$/);
  expect(blob.type).toBe('text/plain;charset=utf-8');
  const reader = new FileReader();
  const done = new Promise((resolve) => {
    reader.onload = () => resolve(reader.result);
  });
  reader.readAsText(blob);
  expect(await done).toBe(buildUriList(vault));
});

test('処理中に Esc を押してもオーバーレイスタックから外れず、完了後に Esc で閉じられる', async () => {
  const { store } = await setup();
  click('バックアップから復元');
  let resolveText!: (value: string) => void;
  const pendingText = new Promise<string>((resolve) => {
    resolveText = resolve;
  });
  fireEvent.change(screen.getByLabelText('バックアップファイル'), {
    target: { files: [{ text: () => pendingText }] },
  });
  change(label, password);
  click('読み込む');

  // 処理中に Esc（closeTopOverlay）を押しても閉じず、overlayStack に残る
  expect(store.browse.getState().closeTopOverlay()).toBe(false);
  expect(store.browse.getState().overlayStack.map((o) => o.id)).toContain('export');
  expect(store.browse.getState().backupOpen).toBe(true);

  // 処理完了後は Esc で閉じられる
  await act(async () => {
    resolveText('{}');
    await pendingText;
  });
  await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  act(() => {
    expect(store.browse.getState().closeTopOverlay()).toBe(true);
  });
  expect(store.browse.getState().backupOpen).toBe(false);
  expect(store.browse.getState().overlayStack).toEqual([]);
});

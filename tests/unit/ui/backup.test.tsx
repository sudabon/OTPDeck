// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, test, expect, vi } from 'vitest';
import { createSmallVault } from '../../fixtures/vaults';
import {
  addEntry,
  checkInvariants,
  createFolder,
  folderDepth,
  rename,
  trash,
} from '../../../src/core/tree';
import { ROOT_ID, type FolderNode } from '../../../src/core/types';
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
async function load(v = backup, p = password, fileText?: string) {
  const text = fileText ?? JSON.stringify(await encryptBackup(v, password, { iterations: 1000 }));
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
  change(label, '123456🔒');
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
  expect(screen.getByText(/暗号化バックアップのダウンロードを開始/)).toBeTruthy();
});
test('復号失敗、形式、内容エラーでは書き込まない', async () => {
  const { store } = await setup();
  const mutate = vi.spyOn(store.repo, 'mutate');
  click('バックアップから復元');
  await load(backup, 'bad');
  expect(screen.getByText('パスワードが違うか、ファイルが壊れています')).toBeTruthy();
  await load(backup, password, '{}');
  expect(screen.getByText('TOTP Tree のバックアップファイルではありません')).toBeTruthy();
  const damaged = await encryptBackup(backup, password, { iterations: 1000 });
  damaged.data.iv = '';
  await load(backup, password, JSON.stringify(damaged));
  expect(screen.getByText('パスワードが違うか、ファイルが壊れています')).toBeTruthy();
  await load(backup, password, '{"format":"totp-tree-backup","version":2}');
  expect(screen.getByText(/このバックアップのバージョンには対応していません/)).toBeTruthy();
  await load({ ...backup, nodes: {} });
  expect(screen.getByText('バックアップの内容を読み込めませんでした')).toBeTruthy();
  const output = vi.spyOn(console, 'error').mockImplementation(() => {});
  const decryptSpy = vi
    .spyOn(crypto.subtle, 'decrypt')
    .mockRejectedValueOnce(new DOMException('unexpected', 'NotSupportedError'));
  try {
    await load();
    expect(
      screen.getByText(
        'バックアップの読み込み中に予期しないエラーが発生しました。もう一度お試しください。',
      ),
    ).toBeTruthy();
  } finally {
    decryptSpy.mockRestore();
    output.mockRestore();
  }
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
test.each(['追加', '改名'])(
  '置き換え確認後の%sを上書きせず、最新の件数で再確認する',
  async (change) => {
    const { store, local } = await setup();
    click('バックアップから復元');
    await load();
    click('置き換え');
    expect(screen.getByText(/現在のエントリ5件/)).toBeTruthy();
    click('続ける');
    await act(async () => {
      await store.repo.mutate((current) =>
        change === '改名'
          ? rename(current, ids.personal, 'renamed')
          : addEntry(current, ROOT_ID, {
              name: 'new',
              otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
            }),
      );
    });
    const latest = store.getSnapshot().vault;
    local.set.mockClear();
    await auth();
    const prompt = await screen.findByTestId('confirm-dialog-replace');
    expect(prompt.textContent).toContain('変更');
    expect(prompt.textContent).toContain(
      change === '改名' ? '現在のエントリ5件' : '現在のエントリ6件',
    );
    expect(store.getSnapshot().vault).toEqual(latest);
    expect(local.set).not.toHaveBeenCalled();
    click('続ける');
    await auth();
    await screen.findByText('バックアップから復元しました');
    expect(store.getSnapshot().vault).toEqual(backup);
  },
);

test('追加復元で保留中の最終使用時刻を失わない', async () => {
  const { store } = await setup();
  const now = Date.now();
  store.recordLastUsed(ids.prodAdmin, now);
  click('バックアップから復元');
  await load();
  fireEvent.click(within(screen.getByRole('dialog')).getByText('追加'));
  await screen.findByText(/件のエントリを「復元/);
  expect(store.getSnapshot().vault?.nodes[ids.prodAdmin]).toMatchObject({ lastUsedAt: now });
});

test.each([false, true])('追加 深さ超過 %s', async (deep) => {
  const { store, local } = await setup();
  const r = createFolder(backup, ids.prod, 'third');
  if (!r.ok) throw Error();
  click('バックアップから復元');
  await load(deep ? r.value : backup);
  fireEvent.click(within(screen.getByRole('dialog')).getByText('追加'));
  if (deep) {
    await screen.findByText(/このバックアップには3段目/);
    click('キャンセル');
    expect(local.set).not.toHaveBeenCalled();
    expect(store.getSnapshot().vault).toEqual(vault);
    fireEvent.click(within(screen.getByRole('dialog')).getByText('追加'));
    click('ホーム直下に追加');
    await screen.findByText(/件のエントリをホーム直下に追加しました/);
    expect(local.set).toHaveBeenCalledOnce();
    const next = store.getSnapshot().vault!;
    expect(checkInvariants(next)).toEqual([]);
    expect(store.browse.getState().currentFolderId).toBe(ROOT_ID);
    const original = (vault.nodes[ROOT_ID] as FolderNode).children;
    const source = (r.value.nodes[ROOT_ID] as FolderNode).children;
    const merged = (next.nodes[ROOT_ID] as FolderNode).children;
    expect(merged.slice(0, original.length)).toEqual(original);
    const added = merged.slice(original.length);
    expect(added.map((id) => next.nodes[id]!.name)).toEqual(
      source.map((id) => r.value.nodes[id]!.name),
    );
    for (const id of added) expect(vault.nodes[id]).toBeUndefined();
    for (const [id, node] of Object.entries(vault.nodes)) {
      if (id !== ROOT_ID) expect(next.nodes[id]).toEqual(node);
    }
    const third = Object.values(next.nodes).find((n) => n.name === 'third')!;
    expect(folderDepth(next, third.id)).toBe(3);
    expect(next.nodes[third.parentId!]).toMatchObject({ envTag: 'prod' });
    expect(Object.values(next.nodes).filter((node) => node.deletedAt !== undefined)).toEqual([]);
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

test('手順が進んでもフォーカスが body に落ちず次の操作要素へ移る', async () => {
  await setup();
  const exportBtn = screen.getByRole('button', { name: '暗号化バックアップを書き出す' });
  expect(document.activeElement).toBe(exportBtn);

  // 暗号化バックアップ: 認証通過後にバックアップ用パスワード欄へ移る
  exportBtn.focus();
  click('暗号化バックアップを書き出す');
  await auth();
  expect(document.activeElement).toBe(screen.getByLabelText(label));

  // 書き出し完了後にホームへ戻り、フォーカスが body に落ちない
  change(label, password);
  change(label + '（確認）', password);
  click('書き出す');
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: '暗号化バックアップを書き出す' }),
    ),
  );

  // 復元: ファイル選択欄へ移る
  click('バックアップから復元');
  expect(document.activeElement).toBe(screen.getByLabelText('バックアップファイル'));

  // 復号成功後: 置き換えボタンへ移る
  await load();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '置き換え' }));
});

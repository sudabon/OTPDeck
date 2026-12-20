// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, test, expect, vi } from 'vitest';
import { createSmallVault } from '../../fixtures/vaults';
import { addEntry, trash } from '../../../src/core/tree';
import { Panel } from '../../../src/ui/screens/Panel';
import { logger } from '../../../src/logging/logger';
import * as clear from '../../../src/ui/clipboardClear';
import * as download from '../../../src/ui/download';
import * as qr from '../../../src/qr/render';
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
const key = (target: Element = document.body, key = 'ArrowRight') =>
  fireEvent.keyDown(target, { key });
const advance = (n: number) =>
  act(() => {
    vi.advanceTimersByTime(n * 1000);
  });
const svg = () => document.querySelector('svg[shape-rendering]');
async function auth() {
  change('マスターパスワード', 'ok');
  await act(async () => {
    click('確認');
  });
}
async function setup(mode = 'single') {
  const { ids, vault } = createSmallVault();
  let v = vault;
  const e = v.nodes[ids.prodAdmin]!;
  if (e.kind !== 'entry') throw Error();
  if (mode === 'large') e.issuer = 'あ'.repeat(130);
  if (mode === 'sequence' || mode === 'empty') {
    const removed = trash(v, [ids.stgAdmin, ...(mode === 'empty' ? [ids.prodAdmin] : [])]);
    if (!removed.ok) throw Error();
    v = removed.value;
    if (mode === 'sequence')
      for (let i = 1; i < 12; i++) {
        const r = addEntry(v, ids.prod, { name: 'user' + i, otp: e.otp });
        if (!r.ok) throw Error();
        v = r.value;
      }
  }
  const h = await createUnlockedHarness(v);
  const { store } = h;
  store.verifyPassword = vi.fn(async () => true);
  const single = mode === 'single' || mode === 'personal' || mode === 'other';
  if (mode === 'single' || mode === 'other')
    store.browse.getState().navigateTo(mode === 'single' ? ids.prod : ids.dev, v);
  render(<Panel store={store} />);
  const id =
    mode === 'personal'
      ? ids.personal
      : mode === 'other'
        ? ids.devViewer
        : single
          ? ids.prodAdmin
          : ids.serviceA;
  fireEvent.click(screen.getByTestId('row-menu-button-' + id));
  click(single ? 'QRコードで書き出し' : '配下をQRで書き出し');
  return h;
}
test('1件、再入力、ラベル、容量、コピー、保存、固定期限', async () => {
  const { store, clipboardWrite } = await setup();
  const before = structuredClone(store.getSnapshot().vault);
  const mutate = vi.spyOn(store.repo, 'mutate');
  expect(svg()).toBeNull();
  expect(document.body.innerHTML).not.toContain('otpauth://');
  vi.useFakeTimers();
  await auth();
  expect(svg()).toBeTruthy();
  expect(screen.getByText('サービスA / prod / admin')).toBeTruthy();
  advance(50);
  change('account', '');
  expect(svg()).toBeNull();
  expect(screen.getByText('account を入力してください')).toBeTruthy();
  change('account', 'john');
  change('issuer', 'あ'.repeat(125));
  expect(svg()).toBeNull();
  expect(screen.getByText('PNGで保存').hasAttribute('disabled')).toBe(true);
  change('issuer', 'ACME (stg)');
  const box = screen.getByRole('checkbox');
  expect((box as HTMLInputElement).checked).toBe(false);
  fireEvent.click(box);
  await act(async () => {
    click('URIをコピー');
  });
  expect(clipboardWrite).toHaveBeenCalledWith(
    expect.stringContaining('ACME%20(stg):prod%20%2F%20john?'),
  );
  expect(store.browse.getState().toast?.message).toBe('URIをコピーしました');
  const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {});
  vi.spyOn(qr, 'renderQrPng').mockResolvedValue(new Blob());
  click('PNGで保存');
  click('キャンセル');
  expect(save).not.toHaveBeenCalled();
  click('PNGで保存');
  await act(async () => {
    click('保存');
  });
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.any(Blob),
    expect.stringMatching(/^totp-tree-qr-.*\.png$/),
  );
  advance(9);
  expect(svg()).toBeTruthy();
  advance(1);
  expect(svg()).toBeNull();
  expect(mutate).not.toHaveBeenCalled();
  expect(store.getSnapshot().vault).toEqual(before);
});
test('環境なし', async () => {
  await setup('personal');
  await auth();
  expect(screen.getByRole('checkbox').hasAttribute('disabled')).toBe(true);
});
test('注記', async () => {
  await setup('other');
  await auth();
  expect(screen.getByText('一部の認証アプリはこの設定に対応していません')).toBeTruthy();
});
test('空フォルダ', async () => {
  await setup('empty');
  expect(screen.queryByLabelText('マスターパスワード')).toBeNull();
  expect(screen.getByText('書き出すエントリがありません')).toBeTruthy();
});
test('連続、ゴミ箱除外、ラベル保持、端、操作後60秒', async () => {
  await setup('sequence');
  click('1件ずつ表示');
  vi.useFakeTimers();
  await auth();
  advance(50);
  key();
  advance(59);
  expect(svg()).toBeTruthy();
  key();
  key();
  expect(screen.getByText('4 / 12')).toBeTruthy();
  key();
  change('account', 'edited');
  key(screen.getByLabelText('account'));
  expect(screen.getByText('5 / 12')).toBeTruthy();
  key();
  key(document.body, 'ArrowLeft');
  expect(screen.getByDisplayValue('edited')).toBeTruthy();
  for (let i = 0; i < 8; i++) key();
  expect(screen.getByText('12 / 12')).toBeTruthy();
  expect(screen.getByText('次へ').hasAttribute('disabled')).toBe(true);
  advance(59);
  expect(svg()).toBeTruthy();
  advance(1);
  expect(svg()).toBeNull();
});
test('連続表示を開くとモーダルの最初の操作対象にフォーカスがあり、そのまま → で進める', async () => {
  await setup('sequence');
  click('1件ずつ表示');
  await auth();
  const focused = document.activeElement!;
  expect(focused.tagName).toBe('BUTTON');
  expect(focused.textContent).toBe('ロック');
  key(focused);
  expect(screen.getByText('2 / 12')).toBeTruthy();
});
test.each(['large', 'print'])('印刷前の環境設定と容量検証 %s', async (mode) => {
  const { store } = await setup(mode);
  const create = vi.fn();
  Object.assign(chrome, { tabs: { create } });
  click('印刷用シート');
  expect(create).not.toHaveBeenCalled();
  await auth();
  fireEvent.click(screen.getByRole('checkbox'));
  click('印刷用シートを開く');
  if (mode === 'large') {
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('サービスA / prod / admin');
    return;
  }
  expect(create).toHaveBeenCalledOnce();
  const url = create.mock.calls[0]![0].url;
  const reply = vi.fn();
  store.printJobs.receive(new URL(url).searchParams.get('job')!, { id: 'self', url }, reply);
  expect(reply.mock.calls[0]![0].job.items[0].account).toBe('prod / admin@example.com');
});

test('URIをコピーするとクリップボード自動消去を予約し、失敗時は警告を出す', async () => {
  const { store, local, session } = await setup();
  await local.set({ settings: { clipboardClearSeconds: 15 } });
  const schedule = vi.spyOn(clear, 'scheduleClipboardClear').mockResolvedValueOnce(undefined);
  await auth();
  expect(screen.getByText(/URIにはシークレットが含まれます/)).toBeTruthy();

  await act(async () => {
    click('URIをコピー');
  });
  expect(schedule).toHaveBeenCalledExactlyOnceWith(15);
  expect(store.browse.getState().toast?.message).toBe('URIをコピーしました');

  schedule.mockRejectedValueOnce(new Error('offscreen failed'));
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
  const err = vi.spyOn(logger, 'error').mockImplementation(() => {});
  await act(async () => {
    click('URIをコピー');
  });
  const warning = 'クリップボードの自動消去を予約できませんでした';
  expect(warn).toHaveBeenCalledWith(warning);
  expect(err).toHaveBeenCalledWith(expect.any(Error));
  expect(store.browse.getState().toast?.message).toBe('URIをコピーしました');
  // 警告も最前面の dialog 内に描画され、inert な背後に隠れない
  const dialog = screen.getByRole('dialog', { name: 'QRコードで書き出し' });
  expect(dialog.contains(screen.getByTestId('toast'))).toBe(true);
  expect(dialog.contains(screen.getByRole('alert'))).toBe(true);
  expect(screen.getByRole('alert').textContent).toContain(warning);
  await act(() => store.dismissClipboardWarning());

  // 予約の完了前にロックされても、警告はロック画面とセッションに残る。
  let rejectSchedule!: (error: Error) => void;
  schedule.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectSchedule = reject;
      }),
  );
  await act(async () => {
    click('URIをコピー');
  });
  await act(() => store.lockNow());
  await act(async () => {
    rejectSchedule(new Error('late failure'));
  });
  expect(screen.getByRole('alert').textContent).toContain(warning);
  expect(session.values).toEqual({ clipboardClearFailed: 'schedule' });
});

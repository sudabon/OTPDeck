// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { logger } from '../../../src/logging/logger';
import * as clear from '../../../src/ui/clipboardClear';
import { Panel } from '../../../src/ui/screens/Panel';
import { createSmallVault } from '../../fixtures/vaults';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('現在・次のコード・検索結果の Enter はコピー時点の設定で予約する', async () => {
  const { vault, ids } = createSmallVault();
  const { store, local, setupUser, clipboardWrite } = await createUnlockedHarness(vault, {
    nowMs: 27000,
  });
  const schedule = vi.spyOn(clear, 'scheduleClipboardClear').mockResolvedValue(undefined);
  const user = setupUser();
  store.browse.getState().openFolder(ids.prod, vault);
  render(<Panel store={store} />);
  const current = screen.getByRole('button', { name: 'サービスA prod admin のコードをコピー' });
  await user.click(current);
  await waitFor(() => expect(clipboardWrite).toHaveBeenCalledTimes(1));
  expect(schedule).not.toHaveBeenCalled();
  await act(() => local.set({ settings: { clipboardClearSeconds: 2 } }));
  await user.click(current);
  await waitFor(() => expect(schedule).toHaveBeenCalledTimes(1));
  await user.click(
    screen.getByRole('button', { name: 'サービスA prod admin の次のコードをコピー' }),
  );
  await waitFor(() => expect(schedule).toHaveBeenCalledTimes(2));
  await act(() => local.set({ settings: { clipboardClearSeconds: 5 } }));
  await user.type(screen.getByRole('searchbox'), 'personal{Enter}');
  await waitFor(() => expect(schedule).toHaveBeenCalledTimes(3));
  expect(clipboardWrite).toHaveBeenCalledTimes(4);
  expect(schedule.mock.calls).toEqual([[2], [2], [5]]);
});

test('保存済みの消去秒数が範囲外なら設定を上書きせずにコピー時に警告する', async () => {
  const { store, local, setupUser, clipboardWrite } = await createUnlockedHarness(
    createSmallVault().vault,
  );
  await local.set({ settings: { clipboardClearSeconds: 601 } });
  const user = setupUser();
  render(<Panel store={store} />);
  await user.type(screen.getByRole('searchbox'), 'personal{Enter}');
  await waitFor(() => {
    expect(clipboardWrite).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert').textContent).toContain('消去秒数が不正');
  });
  expect(local.values.settings).toEqual({ clipboardClearSeconds: 601 });
});

test('予約失敗時はパスと配色を保ち、コードを記録せずに警告する', async () => {
  const { vault, ids } = createSmallVault();
  const { store, local, setupUser, clipboardWrite } = await createUnlockedHarness(vault);
  store.browse.getState().openFolder(ids.prod, vault);
  await local.set({ settings: { clipboardClearSeconds: 2 } });
  vi.spyOn(clear, 'scheduleClipboardClear').mockImplementation(async () => {
    throw new Error(String(clipboardWrite.mock.calls[0]?.[0]));
  });
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
  const user = setupUser();
  render(<Panel store={store} />);
  await user.click(screen.getByRole('button', { name: 'サービスA prod admin のコードをコピー' }));
  const warning = 'クリップボードの自動消去を予約できませんでした';
  await waitFor(() => {
    expect(clipboardWrite).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls).toEqual([[warning]]);
    expect(store.browse.getState().toast).toMatchObject({ tone: 'prod' });
    expect(screen.getByTestId('toast').textContent).toBe(
      'コピーしました: サービスA / prod / admin',
    );
    expect(screen.getByRole('alert').textContent).toContain(warning);
  });
});

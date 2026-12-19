// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { Panel, PanelErrorBoundary } from '../../../src/ui/screens/Panel';
import { PasswordForm } from '../../../src/ui/screens/PasswordForm';
import { WrongPasswordError } from '../../../src/crypto/vaultCrypto';
import { logger, reactErrorHandlers } from '../../../src/logging/logger';
import { createPanelStore } from '../../../src/ui/store';
import { fakeLock, fakeStorage } from '../fakeStorage';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('破損時に元のボールトを上書きせず復元手順を案内する', async () => {
  const local = fakeStorage();
  const blob = { format: 'totp-tree-vault', version: 1 };
  local.values.vault = blob;
  const store = createPanelStore({ local, session: fakeStorage(), withLock: fakeLock() });
  vi.spyOn(logger, 'error').mockImplementation(() => {});
  await store.initialize();
  render(<Panel store={store} />);
  expect(screen.getByRole('status').textContent).toContain('破損');
  await userEvent.click(screen.getByText('バックアップから復元する手順'));
  expect(screen.getByText(/別の Chrome プロファイルに TOTP Tree/)).toBeTruthy();
  expect(screen.getByText(/「バックアップから復元」/)).toBeTruthy();
  expect(local.set).not.toHaveBeenCalled();
  expect(local.values.vault).toEqual(blob);
});

test('初期化の読み込み失敗時はパスワードを求めず、再試行でセットアップに戻れる', async () => {
  const local = fakeStorage();
  const store = createPanelStore({ local, session: fakeStorage(), withLock: fakeLock() });
  const error = new Error('read failed');
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  vi.spyOn(store.repo, 'readBlob').mockRejectedValueOnce(error);
  await store.initialize();
  render(<Panel store={store} />);
  expect(screen.queryByLabelText('マスターパスワード')).toBeNull();
  expect(log).toHaveBeenCalledWith(error);
  await userEvent.click(screen.getByRole('button', { name: '再試行' }));
  expect(await screen.findByRole('heading', { name: 'ボールトを作成' })).toBeTruthy();
});

test('描画が失敗してもロックを再試行でき、成功後はパスワード画面に戻る', async () => {
  const { store, session, setupUser, disconnect } = await createUnlockedHarness();
  const user = setupUser();
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  const error = new Error('render failed');
  function BrokenBrowse() {
    if (store.getSnapshot().status === 'unlocked') throw error;
    return <Panel store={store} />;
  }
  render(
    <PanelErrorBoundary store={store}>
      <BrokenBrowse />
    </PanelErrorBoundary>,
    { onCaughtError: reactErrorHandlers.onCaughtError },
  );
  expect(log).toHaveBeenCalledExactlyOnceWith(error);
  session.remove.mockRejectedValueOnce(new Error('storage failed'));
  await user.click(screen.getByRole('button', { name: 'ロックして再試行' }));
  expect(await screen.findByText(/ロックに失敗/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'ロックして再試行' }));
  expect(await screen.findByLabelText('マスターパスワード')).toBeTruthy();
  expect(store.getSnapshot().dek).toBeNull();
  disconnect();
});

test('マスターパスワードを文字単位で検証し、不一致のまま保存しない', async () => {
  const submit = vi.fn(async () => {});
  const user = userEvent.setup();
  render(<PasswordForm mode="setup" submit={submit} />);
  const first = screen.getByLabelText('マスターパスワード');
  const repeat = screen.getByLabelText('マスターパスワード（確認）');
  const save = screen.getByRole('button', { name: '作成する' });
  await user.type(first, '123456🔒');
  await user.type(repeat, '123456🔒');
  expect(screen.getByText(/8文字以上/)).toBeTruthy();
  expect(save.hasAttribute('disabled')).toBe(true);
  await user.type(first, 'a');
  expect(screen.getByText(/パスワードが一致しません/)).toBeTruthy();
  expect(save.hasAttribute('disabled')).toBe(true);
  await user.type(repeat, 'a');
  await user.click(save);
  expect(submit).toHaveBeenCalledWith('123456🔒a', '');
});

test('解除の誤入力は記録せず、予期しない失敗では例外だけを記録する', async () => {
  const error = new Error('storage unavailable');
  const submit = vi
    .fn()
    .mockRejectedValueOnce(new WrongPasswordError())
    .mockRejectedValueOnce(error);
  const user = userEvent.setup();
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  render(<PasswordForm mode="unlock" submit={submit} />);
  const first = screen.getByLabelText('マスターパスワード');
  await user.type(first, 'wrong{Enter}');
  expect((await screen.findByRole('alert')).textContent).toBe('パスワードが違います');
  expect(log).not.toHaveBeenCalled();
  await user.type(first, 'retry{Enter}');
  expect((await screen.findByRole('alert')).textContent).toContain('処理に失敗');
  expect(log.mock.calls).toEqual([[error]]);
});

test('jsdom 環境で Panel コンポーネントを描画できる', () => {
  const local = fakeStorage();
  const session = fakeStorage();
  const withLock = fakeLock();
  const store = createPanelStore({ local, session, withLock, notify: vi.fn(async () => {}) });

  render(<Panel store={store} />);
  expect(screen.getByRole('status').textContent).toBe('読み込み中…');
});

test('取り込み破棄の警告はロック解除後も表示され、閉じるボタンで消せる', async () => {
  const { store, setupUser, disconnect } = await createUnlockedHarness();
  const user = setupUser();
  render(<Panel store={store} />);

  store.browse.setState({ hasImportDraft: true });
  await store.lockNow();
  expect(await screen.findByTestId('import-warning')).toBeTruthy();

  await store.unlock('password1234');
  const warning = await screen.findByTestId('import-warning');
  expect(warning.textContent).toContain('保存前の取り込みを破棄しました');

  await user.click(screen.getByRole('button', { name: '取り込みの警告を閉じる' }));
  expect(screen.queryByTestId('import-warning')).toBeNull();
  disconnect();
});

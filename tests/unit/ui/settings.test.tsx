// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import * as storage from '../../../src/storage/settings';
import { Panel } from '../../../src/ui/screens/Panel';
import { createSmallVault } from '../../fixtures/vaults';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string) => screen.getByRole('button', { name });
const field = (name: RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const warning =
  '指定した秒数が経つとクリップボードを空にします。その間に別の内容をコピーしていた場合も消えます。';

async function setup() {
  const harness = await createUnlockedHarness(createSmallVault().vault);
  const user = harness.setupUser();
  const getAll = vi.fn(async () => [
    { name: 'open-panel', description: 'TOTP Tree を開く', shortcut: 'Alt+Shift+O' },
    {
      name: 'start-qr-capture',
      description: '画面のQRコードを範囲選択で読み取る',
      shortcut: 'Alt+Shift+Q',
    },
  ]);
  const create = vi.fn(async () => ({}));
  Object.assign(chrome, { commands: { getAll }, tabs: { create } });
  const save = vi.spyOn(storage, 'updateSettings');
  render(<Panel store={harness.store} />);
  async function open() {
    await user.click(button('メニュー'));
    expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual([
      'ゴミ箱',
      '設定',
      'バックアップ',
    ]);
    await user.click(screen.getByRole('menuitem', { name: '設定' }));
  }
  return { ...harness, user, getAll, create, save, open };
}

test.each(['追加', 'メニュー'])('%s を開いて上下キーで項目を循環する', async (label) => {
  const { user } = await setup();
  await user.click(button(label));
  const items = screen.getAllByRole('menuitem');
  await user.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(items[0]);
  await user.keyboard('{ArrowUp}');
  expect(document.activeElement).toBe(items.at(-1));
  await user.keyboard('{ArrowDown}{Escape}');
  expect(document.activeElement).toBe(button(label));
});

test('範囲外の消去秒数を警告し、0 を明示的に保存できる', async () => {
  const { open, user, local, save } = await setup();
  await act(() => local.set({ settings: { clipboardClearSeconds: 601 } }));
  await open();
  expect(screen.getByRole('alert').textContent).toContain('消去秒数');
  const input = field(/クリップボード/);
  await user.clear(input);
  await user.type(input, '0{Enter}');
  await waitFor(() => expect(local.values.settings).toMatchObject({ clipboardClearSeconds: 0 }));
  expect(save).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('設定画面で自動消去の失敗を確認するまでセッションに保持する', async () => {
  const { open, session, user } = await setup();
  await open();
  await act(() => session.set({ clipboardClearFailed: true }));
  expect(screen.getByRole('alert').textContent).toContain('手動で消去してください');
  expect(session.values.clipboardClearFailed).toBe(true);
  await user.click(button('自動消去の警告を閉じる'));
  expect(session.values.clipboardClearFailed).toBeUndefined();
  expect(screen.queryByRole('alert')).toBeNull();
});

test('開くと保存済みの値が入り、戻ると元の階層に戻る', async () => {
  const { user, open, local } = await setup();
  await user.click(button('サービスA を開く'));
  await user.click(button('prod を開く'));
  await open();
  expect(document.activeElement).toBe(field(/自動ロックまで/));
  const values = () => screen.getAllByRole('textbox').map((el) => (el as HTMLInputElement).value);
  expect(values()).toEqual(['15', '0', '5', 'サービス', '環境', 'ロール']);
  expect(field(/OSの画面/).checked).toBe(true);
  await user.click(button('戻る'));
  expect(screen.getByRole('navigation').textContent).toMatch(/ホーム.*サービスA.*prod/);
  await act(() =>
    local.set({
      settings: {
        autoLockMinutes: 30,
        lockOnScreenLock: false,
        clipboardClearSeconds: 45,
        showNextCodeWithinSeconds: 10,
        levelLabels: ['a', 'b', 'c'],
      },
    }),
  );
  await open();
  expect(values()).toEqual(['30', '45', '10', 'a', 'b', 'c']);
  expect(field(/OSの画面/).checked).toBe(false);
});

test('入力途中では保存せず、Enter・Tab・切り替え時に変更箇所だけを書き込む', async () => {
  const { user, open, save, local } = await setup();
  await open();
  const lock = field(/自動ロックまで/);
  await user.clear(lock);
  await user.type(lock, '3');
  expect(save).not.toHaveBeenCalled();
  await user.keyboard('0{Enter}');
  expect(save).toHaveBeenCalledWith({ autoLockMinutes: 30 }, local);
  await user.tab();
  await user.keyboard(' ');
  expect(save).toHaveBeenCalledWith({ lockOnScreenLock: false }, local);
  expect(screen.getByText(warning)).toBeTruthy();
  const clear = field(/クリップボード/);
  await user.clear(clear);
  await user.type(clear, '30');
  await user.tab();
  expect(save).toHaveBeenCalledWith({ clipboardClearSeconds: 30 }, local);
  expect(screen.getByText(warning)).toBeTruthy();
  await user.clear(field(/1段目/));
  await user.keyboard(' プロダクト {Enter}');
  expect(field(/1段目/).value).toBe('プロダクト');
  expect(save).toHaveBeenCalledWith({ levelLabels: ['プロダクト', '環境', 'ロール'] }, local);
  await user.keyboard('{Enter}');
  expect(save).toHaveBeenCalledTimes(4);
});

test('不正な値を保存せず欄とエラーを関連付ける。修正と画面遷移で破棄する', async () => {
  const { user, open, save } = await setup();
  await open();
  for (const [name, raw, message] of [
    [/自動ロックまで/, '0', '1〜1440 の整数で入力してください'],
    ...['1.5', 'abc', ''].map(
      (raw) => [/クリップボード/, raw, '0〜600 の整数で入力してください'] as const,
    ),
    [/2段目/, '  ', '空にはできません'],
    [/3段目/, 'あ'.repeat(21), '20 文字以内で入力してください'],
  ] as const) {
    const input = field(name);
    fireEvent.change(input, { target: { value: raw } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')?.split(' ')).toContain(
      screen.getByText(message).id,
    );
  }
  expect(save).not.toHaveBeenCalled();
  await user.clear(field(/クリップボード/));
  await user.keyboard('10{Enter}');
  expect(screen.queryByText('0〜600 の整数で入力してください')).toBeNull();
  expect(save).toHaveBeenCalledTimes(1);
  await user.click(button('戻る'));
  await open();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(field(/自動ロックまで/).value).toBe('15');
  expect(field(/クリップボード/).value).toBe('10');
});

test('外部変更は下書き以外に反映し、範囲外の自動ロック時間は警告して保持しつつ最短値で扱う', async () => {
  const { user, open, local, save, store } = await setup();
  await open();
  await user.clear(field(/2段目/));
  await user.keyboard('編集中');
  await act(() => local.set({ settings: { autoLockMinutes: 2000, levelLabels: ['a', 'b', 'c'] } }));
  expect(field(/2段目/).value).toBe('編集中');
  expect(field(/1段目/).value).toBe('a');
  expect(field(/自動ロックまで/).value).toBe('');
  expect(store.getSnapshot().settings.autoLockMinutes).toBe(1);
  expect(screen.getByRole('alert').textContent).toContain('自動ロック時間が不正');
  expect(save).not.toHaveBeenCalled();
  await user.click(field(/自動ロックまで/));
  await user.tab();
  expect(save).toHaveBeenCalledExactlyOnceWith({ levelLabels: ['a', '編集中', 'c'] }, local);
  // 無関係な保存では不正な autoLockMinutes を上書きしない
  expect(local.values.settings).toMatchObject({ autoLockMinutes: 2000 });
  expect(screen.getByRole('alert').textContent).toContain('自動ロック時間が不正');
  // 明示的に 1 を入力すれば保存され警告も消える
  await user.type(field(/自動ロックまで/), '1{Enter}');
  await waitFor(() => expect(local.values.settings).toMatchObject({ autoLockMinutes: 1 }));
  expect(screen.queryByRole('alert')).toBeNull();
});

test('lockOnScreenLock・showNextCodeWithinSeconds・levelLabels の不正値も警告し再保存で解消する', async () => {
  const { user, open, local } = await setup();
  await act(() =>
    local.set({
      settings: {
        lockOnScreenLock: 'invalid',
        showNextCodeWithinSeconds: 99,
        levelLabels: ['only-one'],
      },
    }),
  );
  await open();

  const alerts = screen.getAllByRole('alert').map((el) => el.textContent);
  expect(alerts).toEqual(
    expect.arrayContaining([
      expect.stringContaining('画面ロック設定が不正'),
      expect.stringContaining('次のコード表示秒数が不正'),
      expect.stringContaining('階層ラベルが不正'),
    ]),
  );

  // 各項目を再保存すると警告がすべて消える
  await user.click(field(/OSの画面/));
  await user.type(field(/次のコード/), '5{Enter}');
  await user.clear(field(/1段目/));
  await user.type(field(/1段目/), 'サービス{Enter}');

  await waitFor(() => {
    expect(screen.queryByRole('alert')).toBeNull();
    expect(local.values.settings).toMatchObject({
      lockOnScreenLock: false,
      showNextCodeWithinSeconds: 5,
      levelLabels: ['サービス', '環境', 'ロール'],
    });
  });
});

test('変更を取りやめても完了しても設定に戻る', async () => {
  const { user, store, open, save } = await setup();
  await open();
  await user.click(button('マスターパスワードを変更'));
  await user.click(button('キャンセル'));
  expect(await store.verifyPassword('password1234')).toBe(true);
  await user.click(button('マスターパスワードを変更'));
  await user.type(field(/現在のパスワード/), 'password1234');
  await user.type(field(/^新しいパスワード$/), 'updated-password');
  await user.type(field(/新しいパスワード（確認）/), 'updated-password{Enter}');
  await waitFor(() => expect(button('マスターパスワードを変更')).toBeTruthy());
  expect(screen.getByText('マスターパスワードを変更しました')).toBeTruthy();
  expect(await store.verifyPassword('updated-password')).toBe(true);
  expect(save).not.toHaveBeenCalled();
});

test('開くたびに割り当てを取得し、未設定と変更先を案内する', async () => {
  const { user, open, getAll, create } = await setup();
  await open();
  expect(screen.getByText('Alt+Shift+Q')).toBeTruthy();
  expect(screen.getByText('Alt+Shift+O')).toBeTruthy();
  await user.click(button('ショートカットを変更'));
  expect(create).toHaveBeenCalledWith({ url: 'chrome://extensions/shortcuts' });
  await user.click(button('戻る'));
  getAll.mockResolvedValueOnce([
    { name: 'open-panel', description: 'TOTP Tree を開く', shortcut: '' },
  ]);
  await open();
  expect(screen.getByText('未設定')).toBeTruthy();
  expect(getAll).toHaveBeenCalledTimes(2);
});

test('ロック時はパスワード欄、解除時は検索欄にフォーカスが移る', async () => {
  const { user } = await setup();
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  await user.click(button('ロック'));
  await waitFor(() => expect(document.activeElement).toBe(field(/^マスターパスワード$/)));
  await user.keyboard('password1234{Enter}');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('searchbox')));
});

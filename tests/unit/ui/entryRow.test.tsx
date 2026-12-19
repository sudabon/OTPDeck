// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { totp } from '../../../src/core/totp';
import { updateEntry } from '../../../src/core/tree';
import type { EntryNode } from '../../../src/core/types';
import { logger } from '../../../src/logging/logger';
import { updateSettings } from '../../../src/storage/settings';
import { Browse } from '../../../src/ui/screens/Browse';
import { createSmallVault } from '../../fixtures/vaults';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('現在・次のコード計算の失敗を表示し、入力値を記録しない', async () => {
  const { vault, ids } = createSmallVault();
  const { store } = await createUnlockedHarness(vault, { nowMs: 27_000 });
  store.browse.getState().openFolder(ids.prod, vault);
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  vi.spyOn(store.codeCache, 'getCodeForCounter').mockRejectedValue(new Error('private'));
  render(<Browse store={store} />);
  expect(await screen.findByText('コード計算失敗')).toBeTruthy();
  expect(screen.getByText('次のコード計算失敗')).toBeTruthy();
  expect(log).toHaveBeenCalled();
  expect(log.mock.calls.flat().map(String).join(' ')).not.toContain('private');
});

describe('エントリ行・コード表示・リング・コピー・トースト (4.1–4.5)', () => {
  test('4.1 button が入れ子にならず、aria-label・赤い縦線・meta行の有無を正しく描画する', async () => {
    const { vault, ids } = createSmallVault();
    // 残り3秒（t = 27_000ms）なので次のコードボタンが出る状態にする
    const { store, disconnect } = await createUnlockedHarness(vault, { nowMs: 27_000 });
    store.browse.getState().openFolder(ids.prod, store.getSnapshot().vault);

    render(<Browse store={store} />);

    const prodContainer = screen.getByTestId(`entry-row-${ids.prodAdmin}`);
    expect(prodContainer.getAttribute('data-prod')).toBe('true');

    const copyBtn = screen.getByRole('button', {
      name: 'サービスA prod admin のコードをコピー',
    });
    const nextBtn = screen.getByRole('button', {
      name: 'サービスA prod admin の次のコードをコピー',
    });
    // 兄弟要素であり入れ子ではない
    expect(copyBtn.contains(nextBtn)).toBe(false);
    expect(nextBtn.contains(copyBtn)).toBe(false);
    expect(nextBtn.tabIndex).toBe(-1);

    const meta = within(prodContainer).getByTestId('entry-meta');
    expect(meta.textContent).toContain('admin@example.com');
    expect(meta.textContent).toContain('ACME');

    // stg のエントリには赤い縦線が付かない
    act(() => {
      store.browse.getState().openFolder(ids.stg, store.getSnapshot().vault);
    });
    const stgContainer = screen.getByTestId(`entry-row-${ids.stgAdmin}`);
    expect(stgContainer.getAttribute('data-prod')).toBe('false');

    // account も issuer もないエントリ（minimal）は2行目を出さない
    act(() => {
      store.browse.getState().navigateTo('root', store.getSnapshot().vault);
    });
    const minimalContainer = screen.getByTestId(`entry-row-${ids.minimal}`);
    expect(within(minimalContainer).queryByTestId('entry-meta')).toBeNull();

    disconnect();
  });

  test('4.2 コード区切り・周期境界の切り替え・次のコード表示・設定値0と即時反映・シークレット変更', async () => {
    vi.useFakeTimers();
    // t = 24_000ms（30秒周期で残り6秒 → まだ次のコードは出ない）
    vi.setSystemTime(24_000);

    const { vault, ids } = createSmallVault();
    const { store, local, disconnect } = await createUnlockedHarness(vault);
    store.browse.getState().openFolder(ids.prod, store.getSnapshot().vault);

    const prodEntry = store.getSnapshot().vault!.nodes[ids.prodAdmin] as EntryNode;
    const expectedCurrent = await totp(prodEntry.otp, 24_000);
    const expectedNext = await totp(prodEntry.otp, 30_000);

    render(<Browse store={store} />);

    // 初回計算が完了し 3+3 で区切って表示される
    await vi.waitFor(() => {
      const codeEl = screen.getByTestId('current-code');
      expect(codeEl.getAttribute('data-ready')).toBe('true');
      const spans = Array.from(codeEl.querySelectorAll('span')).map((s) => s.textContent);
      expect(spans).toEqual([expectedCurrent.slice(0, 3), expectedCurrent.slice(3)]);
    });

    // 残り6秒では警告色ではなく次のコードも出ていないが、高さ確保用の非表示プレースホルダがある
    expect(screen.getByTestId('countdown-ring').getAttribute('data-warning')).toBe('false');
    expect(screen.queryByTestId('next-code-button')).toBeNull();
    const placeholder = screen.getByTestId('next-code-placeholder');
    expect(placeholder.getAttribute('aria-hidden')).toBe('true');

    // 1秒進めて t = 25_005ms（残り5秒）→ リングが赤くなり次のコードが出る（プレースホルダと入れ替わる）
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1010);
    });
    expect(screen.getByTestId('countdown-ring').getAttribute('data-warning')).toBe('true');
    expect(screen.queryByTestId('next-code-placeholder')).toBeNull();
    await vi.waitFor(() => {
      const nextBtn = screen.getByTestId('next-code-button');
      expect(nextBtn.textContent).toContain(expectedNext.slice(0, 3));
      expect(nextBtn.textContent).toContain(expectedNext.slice(3));
    });

    // 設定を 0 に変えると即時に警告と次のコード（および高さ確保スロット）が消える
    await act(async () => {
      await updateSettings({ showNextCodeWithinSeconds: 0 }, local);
    });
    expect(screen.getByTestId('countdown-ring').getAttribute('data-warning')).toBe('false');
    expect(screen.queryByTestId('next-code-button')).toBeNull();
    expect(screen.queryByTestId('next-code-placeholder')).toBeNull();

    // 設定を 5 に戻して周期境界（t = 30_005ms）をまたぐ → 新しいコードになりリングが満タンに戻る
    await act(async () => {
      await updateSettings({ showNextCodeWithinSeconds: 5 }, local);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5010);
    });
    await vi.waitFor(() => {
      const codeEl = screen.getByTestId('current-code');
      const spans = Array.from(codeEl.querySelectorAll('span')).map((s) => s.textContent);
      expect(spans).toEqual([expectedNext.slice(0, 3), expectedNext.slice(3)]);
      expect(screen.getByTestId('countdown-ring').getAttribute('data-remaining')).toBe('30');
      expect(screen.getByTestId('countdown-ring').getAttribute('data-warning')).toBe('false');
      expect(screen.queryByTestId('next-code-button')).toBeNull();
    });

    // シークレットが別ウィンドウで変更されたら次の更新までに新しいコードへ変わる
    const newSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    const expectedChanged = await totp({ ...prodEntry.otp, secret: newSecret }, 30_000);
    await act(async () => {
      await store.repo.mutate((v) =>
        updateEntry(v, ids.prodAdmin, { otp: { ...prodEntry.otp, secret: newSecret } }),
      );
    });
    await vi.waitFor(() => {
      const codeEl = screen.getByTestId('current-code');
      const spans = Array.from(codeEl.querySelectorAll('span')).map((s) => s.textContent);
      expect(spans).toEqual([expectedChanged.slice(0, 3), expectedChanged.slice(3)]);
    });

    // 8桁・60秒周期のエントリ（devViewer）が4+4区切りと60秒基準の残り時間を示す
    act(() => {
      store.browse.getState().openFolder(ids.dev, store.getSnapshot().vault);
    });
    const devEntry = store.getSnapshot().vault!.nodes[ids.devViewer] as EntryNode;
    const expectedDevCode = await totp(devEntry.otp, 30_000);
    await vi.waitFor(() => {
      const codeEl = screen.getByTestId('current-code');
      const spans = Array.from(codeEl.querySelectorAll('span')).map((s) => s.textContent);
      expect(spans).toEqual([expectedDevCode.slice(0, 4), expectedDevCode.slice(4)]);
    });
    expect(screen.getByTestId('countdown-ring').getAttribute('data-period')).toBe('60');
    expect(screen.getByTestId('countdown-ring').getAttribute('data-remaining')).toBe('30');

    disconnect();
  });

  test('4.4 & 4.5 行クリックで現在・次コードボタンで次のコードをコピーし、トーストの5シナリオを満たす', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // t = 27_000ms（残り3秒 → 次のコード表示中）
    vi.setSystemTime(27_000);

    const { vault, ids } = createSmallVault();
    const { store, clipboardWrite, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser({ advanceTimers: vi.advanceTimersByTime });

    const prodEntry = store.getSnapshot().vault!.nodes[ids.prodAdmin] as EntryNode;
    const stgEntry = store.getSnapshot().vault!.nodes[ids.stgAdmin] as EntryNode;
    const personalEntry = store.getSnapshot().vault!.nodes[ids.personal] as EntryNode;

    const prodCode = await totp(prodEntry.otp, 27_000);
    const stgNextCode = await totp(stgEntry.otp, 30_000);
    const personalCode = await totp(personalEntry.otp, 27_000);

    render(<Browse store={store} />);

    // 1. ルート直下の personal をクリック → 通常色トースト「コピーしました: personal」
    await user.click(screen.getByRole('button', { name: 'personal のコードをコピー' }));
    await vi.waitFor(() => expect(clipboardWrite).toHaveBeenLastCalledWith(personalCode));
    expect(screen.getByTestId('toast').textContent).toBe('コピーしました: personal');
    expect(screen.getByTestId('toast').getAttribute('data-tone')).toBe('default');

    // 2. サービスA / prod / admin へ移動してコピー → 赤色トースト、2秒で消える
    await user.click(screen.getByRole('button', { name: 'サービスA を開く' }));
    await user.click(screen.getByRole('button', { name: 'prod を開く' }));
    await user.click(screen.getByRole('button', { name: 'サービスA prod admin のコードをコピー' }));
    await vi.waitFor(() => expect(clipboardWrite).toHaveBeenLastCalledWith(prodCode));
    expect(screen.getByTestId('toast').textContent).toBe(
      'コピーしました: サービスA / prod / admin',
    );
    expect(screen.getByTestId('toast').getAttribute('data-tone')).toBe('prod');

    // 1.5秒後に別のエントリ（stg / admin の次のコード）をコピー → 置き換わりタイマーがリセットされる
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(screen.getByTestId('toast')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'サービスA' }));
    await user.click(screen.getByRole('button', { name: 'stg を開く' }));
    await user.click(
      screen.getByRole('button', { name: 'サービスA stg admin の次のコードをコピー' }),
    );
    await vi.waitFor(() => expect(clipboardWrite).toHaveBeenLastCalledWith(stgNextCode));
    expect(screen.getByTestId('toast').textContent).toBe(
      '次のコードをコピーしました: サービスA / stg / admin',
    );
    expect(screen.getByTestId('toast').getAttribute('data-tone')).toBe('stg');

    // さらに1秒経過（最初のコピーから2.5秒、2回目から1秒）でもまだ残っている
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByTestId('toast').textContent).toBe(
      '次のコードをコピーしました: サービスA / stg / admin',
    );

    // さらに1.1秒経過（2回目から2.1秒）で消える
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    expect(screen.queryByTestId('toast')).toBeNull();

    // 失敗時はエラー文言のみ出し、成功文言を出さない
    clipboardWrite.mockRejectedValueOnce(new Error('denied'));
    await user.click(screen.getByRole('button', { name: 'サービスA stg admin のコードをコピー' }));
    await vi.waitFor(() =>
      expect(screen.getByTestId('toast').textContent).toBe('コピーできませんでした'),
    );
    expect(screen.getByTestId('toast').getAttribute('data-tone')).toBe('error');

    // 任意のアクション付きトースト（将来の元に戻す用 API）
    const onUndo = vi.fn();
    act(() => {
      store.browse.getState().showToast({
        message: '移動しました',
        durationMs: 6000,
        action: { label: '元に戻す', onAction: onUndo },
      });
    });
    await user.click(screen.getByRole('button', { name: '元に戻す' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('toast')).toBeNull();

    disconnect();
  });
});

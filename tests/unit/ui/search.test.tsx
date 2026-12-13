// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Browse } from '../../../src/ui/screens/Browse';
import { createScaleVault, createSmallVault } from '../../fixtures/vaults';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('検索画面とハイライト・性能 (5.1–5.3)', () => {
  test('5.1 & 5.2 全階層横断検索・パスとハイライト・ルート直下・一致なし・空と空白のみ', async () => {
    const { vault, ids } = createSmallVault();
    const { store, disconnect } = await createUnlockedHarness(vault);
    const user = userEvent.setup();
    render(<Browse store={store} />);

    // サービスB へ移動してから検索する
    await user.click(screen.getByRole('button', { name: 'サービスB を開く' }));
    expect(store.browse.getState().currentFolderId).toBe(ids.serviceB);

    const searchInput = screen.getByRole('searchbox', { name: '検索' });

    // 空白だけの入力では検索結果画面に切り替えず、現在のフォルダ（サービスB）のまま
    await user.type(searchInput, '   ');
    expect(screen.queryByTestId('search-results')).toBeNull();
    expect(screen.getByRole('button', { name: 'dev を開く' })).toBeTruthy();

    // 「a pr adm」を入力 → 全階層から サービスA / prod / admin がヒットする
    await user.clear(searchInput);
    await user.type(searchInput, 'a pr adm');
    const results = screen.getByTestId('search-results');
    const prodRow = within(results).getByTestId(`entry-row-${ids.prodAdmin}`);
    expect(within(prodRow).getByTestId('entry-path').textContent).toBe('サービスA / prod');

    // ハイライト検証: 「adm」で admin の「adm」が <mark> になる
    await user.clear(searchInput);
    await user.type(searchInput, 'adm');
    const nameEl = within(screen.getByTestId(`entry-row-${ids.prodAdmin}`)).getByTestId(
      'entry-name',
    );
    const marks = Array.from(nameEl.querySelectorAll('mark')).map((m) => m.textContent);
    expect(marks).toEqual(['adm']);

    // ルート直下のエントリ（personal）はパスの行を出さない
    await user.clear(searchInput);
    await user.type(searchInput, 'personal');
    const personalRow = screen.getByTestId(`entry-row-${ids.personal}`);
    expect(within(personalRow).queryByTestId('entry-path')).toBeNull();

    // 一致なし
    await user.clear(searchInput);
    await user.type(searchInput, 'zzzz-no-match');
    expect(screen.getByText('一致するエントリはありません')).toBeTruthy();

    // 検索を空に戻すと元のフォルダ（サービスB）へ戻る
    await user.clear(searchInput);
    expect(store.browse.getState().currentFolderId).toBe(ids.serviceB);
    expect(screen.getByRole('button', { name: 'dev を開く' })).toBeTruthy();

    disconnect();
  });

  test('5.3 125件のフィクスチャで1文字ずつの入力から DOM 更新までが 50ms 以内に収まる', async () => {
    const scaleVault = createScaleVault();
    const { store, disconnect } = await createUnlockedHarness(scaleVault);
    render(<Browse store={store} />);

    const searchInput = screen.getByRole('searchbox', { name: '検索' });
    const sequence = ['a', 'a ', 'a p', 'a pr', 'a pr ', 'a pr a', 'a pr ad', 'a pr adm'];

    // ウォームアップ（初回レンダーの JIT 分とコードキャッシュ初期化を除外）
    fireEvent.change(searchInput, { target: { value: 'a' } });
    await new Promise((resolve) => setTimeout(resolve, 30));
    fireEvent.change(searchInput, { target: { value: '' } });

    // 並列実行時の GC / OS スケジューラ割り込みによる単発スパイクを避けるため複数回の最小値を取る
    const bestDurations = sequence.map(() => Number.POSITIVE_INFINITY);
    for (let trial = 0; trial < 3; trial++) {
      fireEvent.change(searchInput, { target: { value: '' } });
      for (let i = 0; i < sequence.length; i++) {
        const start = performance.now();
        fireEvent.change(searchInput, { target: { value: sequence[i]! } });
        const elapsed = performance.now() - start;
        if (elapsed < bestDurations[i]!) bestDurations[i] = elapsed;
      }
    }

    // 1文字ずつの入力から検索結果 DOM 更新までが 50ms 以内
    const maxElapsed = Math.max(...bestDurations);
    const detail = sequence
      .map((q, i) => `${JSON.stringify(q)}:${bestDurations[i]!.toFixed(1)}ms`)
      .join(', ');
    expect(maxElapsed, detail).toBeLessThan(50);
    expect(screen.getByTestId('search-results').children.length).toBeGreaterThan(0);

    disconnect();
  });
});

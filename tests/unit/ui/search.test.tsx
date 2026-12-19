// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { search } from '../../../src/core/search';
import { addEntry } from '../../../src/core/tree';
import { ROOT_ID } from '../../../src/core/types';
import { Browse } from '../../../src/ui/screens/Browse';
import { createScaleVault, createSmallVault, generateBase32Secret } from '../../fixtures/vaults';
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

  test('5.3 125件のフィクスチャで1文字ずつの入力に応じて検索結果 DOM が正しく絞り込まれる', async () => {
    const scaleVault = createScaleVault();
    const { store, disconnect } = await createUnlockedHarness(scaleVault);
    render(<Browse store={store} />);

    const searchInput = screen.getByRole('searchbox', { name: '検索' });
    const sequence = ['a', 'a ', 'a p', 'a pr', 'a pr ', 'a pr a', 'a pr ad', 'a pr adm'];

    for (const query of sequence) {
      fireEvent.change(searchInput, { target: { value: query } });
      const expected = search(scaleVault, query);
      expect(expected.length).toBeGreaterThan(0);
      const renderedRows = screen
        .getByTestId('search-results')
        .querySelectorAll('[data-testid^="entry-row-"]');
      expect(renderedRows.length).toBe(expected.length);
    }

    fireEvent.change(searchInput, { target: { value: '' } });
    expect(screen.queryByTestId('search-results')).toBeNull();

    disconnect();
  });

  test('検索開始後に増えた行もコピー後の並び順を維持する', async () => {
    const { store, setupUser, disconnect } = await createUnlockedHarness();
    const user = setupUser();
    render(<Browse store={store} />);
    await user.type(screen.getByRole('searchbox'), 'fresh');
    expect(screen.getByText('一致するエントリはありません')).toBeTruthy();
    await act(async () => {
      for (const [index, name] of ['freshA', 'freshB'].entries()) {
        await store.repo.mutate((current) =>
          addEntry(current, ROOT_ID, {
            name,
            otp: { secret: generateBase32Secret(index), algorithm: 'SHA1', digits: 6, period: 30 },
          }),
        );
      }
    });
    const names = () => screen.getAllByTestId('entry-name').map((el) => el.textContent);
    expect(names()).toEqual(['freshA', 'freshB']);
    await user.click(screen.getByRole('button', { name: 'freshB のコードをコピー' }));
    await screen.findByTestId('toast');
    await act(() => store.flushLastUsed());
    expect(search(store.getSnapshot().vault!, 'fresh')[0]?.entry.name).toBe('freshB');
    expect(names()).toEqual(['freshA', 'freshB']);
    disconnect();
  });

  test('検索結果でコピー後に lastUsedAt が保存されても、検索語が変わるまで並び順を固定する', async () => {
    const { vault, ids } = createSmallVault();
    const { store, disconnect } = await createUnlockedHarness(vault);
    const user = userEvent.setup();
    render(<Browse store={store} />);

    const searchInput = screen.getByRole('searchbox', { name: '検索' });
    await user.type(searchInput, 'admin');

    const renderedIds = () =>
      Array.from(
        screen.getByTestId('search-results').querySelectorAll('[data-testid^="entry-row-"]'),
      ).map((el) => el.getAttribute('data-testid')?.replace('entry-row-', ''));

    const initialOrder = renderedIds();
    expect(initialOrder).toEqual([ids.prodAdmin, ids.stgAdmin]);

    // 2行目（stgAdmin）をコピーし、5秒後の lastUsedAt 保存を即時フラッシュする
    await user.click(screen.getByRole('button', { name: 'サービスA stg admin のコードをコピー' }));
    await store.flushLastUsed();

    // 検索語が変わっていないため並び順は変わらない
    expect(renderedIds()).toEqual([ids.prodAdmin, ids.stgAdmin]);

    // 検索を一旦クリアして再検索すると、最新の lastUsedAt に基づく順へ更新される
    await user.clear(searchInput);
    await user.type(searchInput, 'admin');
    expect(renderedIds()).toEqual([ids.stgAdmin, ids.prodAdmin]);

    disconnect();
  });
});

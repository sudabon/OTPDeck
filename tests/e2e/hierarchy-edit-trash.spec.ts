import { chromium } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { E2E_PASSWORD } from './constants';
import { expect, test, VIEWPORT } from './fixtures';
import {
  UNDO_SHORTCUT,
  addEntryViaUi,
  createFolderViaUi,
  getFolderListNames,
  getRowIdByName,
  setEditMode,
  waitForVaultWrites,
} from './editHelpers';

const extensionDir = resolve(import.meta.dirname, '../../.output/chrome-mv3-e2e');

test.describe('名前変更・まとめる・フォルダ解除・環境タグ・エントリ編集・ゴミ箱 (4.3, 7.3, 7.4, 8.3, 8.5, 8.6, 11.2)', () => {
  test.beforeEach(({ dpr }) => {
    test.skip(dpr !== 1, 'DPR-independent edit E2E');
  });

  test('4.3 & 11.2 名前変更（パンくず・検索パス・コピートースト反映）、環境タグ、エントリ詳細編集', async ({
    panel,
  }) => {
    await createFolderViaUi(panel, 'サービスA');
    await panel.getByRole('button', { name: 'サービスA を開く' }).click();
    await createFolderViaUi(panel, '本番環境');
    await panel.getByRole('button', { name: '本番環境 を開く' }).click();
    await addEntryViaUi(panel, 'admin');

    // エントリ詳細の編集（account と 桁数 8）
    const adminId = await getRowIdByName(panel, 'admin');
    await panel.getByTestId(`row-menu-button-${adminId}`).click();
    await panel.getByRole('menuitem', { name: '詳細を編集' }).click();
    const editDialog = panel.getByTestId('entry-edit-dialog');
    await editDialog.getByLabel('account').fill('edited@example.test');
    await editDialog.getByLabel('桁数').selectOption('8');
    await editDialog.getByRole('button', { name: '保存' }).click();
    await expect(editDialog).toHaveCount(0);
    await expect(panel.getByTestId(`entry-row-${adminId}`)).toContainText('edited@example.test');

    // エントリの名前を「admin2」へ変更 → コピートーストと検索結果に反映
    await panel.getByTestId(`row-menu-button-${adminId}`).click();
    await panel.getByRole('menuitem', { name: '名前を変更' }).click();
    const renameInput = panel.getByTestId('rename-input');
    await renameInput.fill('admin2');
    await renameInput.press('Enter');
    await expect(panel.getByTestId('toast')).toContainText('名前を変更しました');

    // 親フォルダに戻って環境タグを prod に設定、さらにフォルダ名も編集モードダブルクリックで変更
    await panel.getByRole('button', { name: 'サービスA', exact: true }).click();
    const honbanId = await getRowIdByName(panel, '本番環境');
    await panel.getByTestId(`row-menu-button-${honbanId}`).click();
    await panel.getByRole('menuitem', { name: /環境タグ/ }).click();
    await panel.getByRole('menuitemradio', { name: /prod/ }).click();
    await expect(panel.getByTestId(`folder-row-${honbanId}`).getByTestId('env-badge')).toHaveText(
      'prod',
    );

    await setEditMode(panel, true);
    await panel.getByRole('button', { name: '本番環境', exact: true }).dblclick();
    await panel.getByTestId('rename-input').fill('prod-renamed');
    await panel.getByTestId('rename-input').press('Enter');
    await setEditMode(panel, false);

    // パンくず確認
    await panel.getByRole('button', { name: 'prod-renamed を開く' }).click();
    await expect(panel.getByRole('navigation', { name: 'パンくずリスト' })).toContainText(
      'prod-renamed',
    );

    // コピートーストに新しいフォルダ名とエントリ名が反映される
    await panel.getByRole('button', { name: /admin2 のコードをコピー/ }).click();
    await expect(panel.getByTestId('toast')).toContainText('サービスA / prod-renamed / admin2');

    // 検索結果のパスにも反映される
    await panel.getByRole('searchbox', { name: '検索' }).fill('admin2');
    await expect(panel.getByTestId('search-results')).toContainText('サービスA / prod-renamed');
  });

  test('7.3 & 7.4 「まとめる」と「フォルダを解除」（空フォルダ含む）', async ({ panel }) => {
    await createFolderViaUi(panel, 'サービスA');
    await panel.getByRole('button', { name: 'サービスA を開く' }).click();
    await addEntryViaUi(panel, 'admin');
    await addEntryViaUi(panel, 'viewer');
    await addEntryViaUi(panel, 'ops');
    await addEntryViaUi(panel, 'stg-admin');

    await setEditMode(panel, true);
    const adminId = await getRowIdByName(panel, 'admin');
    const opsId = await getRowIdByName(panel, 'ops');

    // admin と ops を選択して「まとめる」→「prod」
    await panel.getByTestId(`select-${adminId}`).click();
    await panel.getByTestId(`select-${opsId}`).click();
    await panel.getByRole('button', { name: 'まとめる' }).click();
    const wrapDialog = panel.getByTestId('wrap-folder-dialog');
    await wrapDialog.getByTestId('wrap-folder-name-input').fill('prod');
    await expect(wrapDialog.getByTestId('suggested-env-tag')).toHaveText(/prod/);
    await wrapDialog.getByRole('button', { name: 'まとめる' }).click();

    await expect.poll(() => getFolderListNames(panel)).toEqual(['prod', 'viewer', 'stg-admin']);
    const prodId = await getRowIdByName(panel, 'prod');
    await expect(panel.getByTestId(`folder-row-${prodId}`).getByTestId('env-badge')).toHaveText(
      'prod',
    );

    // 中が admin, ops の順
    await panel.getByTestId(`folder-open-${prodId}`).click();
    await expect.poll(() => getFolderListNames(panel)).toEqual(['admin', 'ops']);

    // サービスA に戻って prod を解除 → admin, ops, viewer, stg-admin に展開され、ゴミ箱には入らない
    await panel.getByRole('button', { name: 'サービスA', exact: true }).click();
    await panel.getByTestId(`row-menu-button-${prodId}`).click();
    await panel.getByRole('menuitem', { name: 'フォルダを解除' }).click();

    await expect
      .poll(() => getFolderListNames(panel))
      .toEqual(['admin', 'ops', 'viewer', 'stg-admin']);
    await expect(panel.getByTestId('toast')).toContainText('フォルダを解除しました');
    await expect(panel.getByRole('button', { name: '元に戻す' })).toBeVisible();

    // ゴミ箱が空であることを確認
    await panel.getByRole('button', { name: 'メニュー', exact: true }).click();
    await panel.getByRole('menuitem', { name: 'ゴミ箱' }).click();
    await expect(panel.getByTestId('trash-empty')).toBeVisible();
    await panel.getByRole('button', { name: '戻る' }).click();

    // 空のフォルダの解除で行が消える
    await createFolderViaUi(panel, 'empty-dir');
    const emptyId = await getRowIdByName(panel, 'empty-dir');
    await panel.getByTestId(`row-menu-button-${emptyId}`).click();
    await panel.getByRole('menuitem', { name: 'フォルダを解除' }).click();
    await expect(panel.getByTestId(`folder-row-${emptyId}`)).toHaveCount(0);
  });

  test('8.3 & 8.5 復元（元の場所・親完全削除後のホーム復元・配下ごと復元）と完全削除・ゴミ箱を空にする・Undo破棄', async ({
    panel,
  }) => {
    await createFolderViaUi(panel, 'サービスA');
    await panel.getByRole('button', { name: 'サービスA を開く' }).click();
    await createFolderViaUi(panel, 'prod');
    await panel.getByRole('button', { name: 'prod を開く' }).click();
    await addEntryViaUi(panel, 'admin');
    await addEntryViaUi(panel, 'orphan-entry');

    const adminId = await getRowIdByName(panel, 'admin');
    const orphanId = await getRowIdByName(panel, 'orphan-entry');

    // admin と orphan-entry をゴミ箱へ移す
    for (const id of [adminId, orphanId]) {
      await panel.getByTestId(`row-menu-button-${id}`).click();
      await panel.getByRole('menuitem', { name: '削除' }).click();
      await panel.getByRole('alertdialog').getByRole('button', { name: 'ゴミ箱に移動' }).click();
      await expect(panel.getByTestId(`entry-row-${id}`)).toHaveCount(0);
    }

    // ゴミ箱を開いて admin を復元 → 元の場所のパス付きトースト
    await panel.getByRole('button', { name: 'メニュー', exact: true }).click();
    await panel.getByRole('menuitem', { name: 'ゴミ箱' }).click();
    await panel.getByTestId(`trash-row-${adminId}`).getByRole('button', { name: '復元' }).click();
    await expect(panel.getByTestId('toast')).toContainText(
      '『admin』を復元しました（ホーム / サービスA / prod）',
    );
    await panel.getByRole('button', { name: '戻る' }).click();

    // 親フォルダ prod をゴミ箱へ移して完全削除（パスワード誤り → 正解）
    await panel.getByRole('button', { name: 'サービスA', exact: true }).click();
    const prodId = await getRowIdByName(panel, 'prod');
    await panel.getByTestId(`row-menu-button-${prodId}`).click();
    await panel.getByRole('menuitem', { name: '削除' }).click();
    await panel.getByRole('alertdialog').getByRole('button', { name: 'ゴミ箱に移動' }).click();
    await expect(panel.getByTestId(`folder-row-${prodId}`)).toHaveCount(0);

    await panel.getByRole('button', { name: 'メニュー', exact: true }).click();
    await panel.getByRole('menuitem', { name: 'ゴミ箱' }).click();

    // フォルダごと復元できることを先に確認（サービスA の中の prod を復元 → 配下の admin も戻る）
    await panel.getByTestId(`trash-row-${prodId}`).getByRole('button', { name: '復元' }).click();
    await panel.getByRole('button', { name: '戻る' }).click();
    await expect(panel.getByTestId(`folder-row-${prodId}`)).toBeVisible();
    await expect(panel.getByTestId(`folder-row-${prodId}`).getByTestId('entry-count')).toHaveText(
      '1',
    );

    // 再度 prod をゴミ箱へ移して完全削除
    await panel.getByTestId(`row-menu-button-${prodId}`).click();
    await panel.getByRole('menuitem', { name: '削除' }).click();
    await panel.getByRole('alertdialog').getByRole('button', { name: 'ゴミ箱に移動' }).click();

    await panel.getByRole('button', { name: 'メニュー', exact: true }).click();
    await panel.getByRole('menuitem', { name: 'ゴミ箱' }).click();
    await panel
      .getByTestId(`trash-row-${prodId}`)
      .getByRole('button', { name: '完全削除' })
      .click();

    const prompt = panel.getByTestId('password-prompt-dialog');
    await prompt.getByLabel('マスターパスワード').fill('wrong-password');
    await prompt.getByTestId('password-prompt-submit').click();
    await expect(panel.getByTestId('password-prompt-error')).toHaveText('パスワードが違います');

    await prompt.getByLabel('マスターパスワード').fill(E2E_PASSWORD);
    await prompt.getByTestId('password-prompt-submit').click();
    await expect(prompt).toHaveCount(0);
    await expect(panel.getByTestId(`trash-row-${prodId}`)).toHaveCount(0);

    // 親 prod が完全削除された後に orphan-entry を復元 → ホームに復元
    await panel.getByTestId(`trash-row-${orphanId}`).getByRole('button', { name: '復元' }).click();
    await expect(panel.getByTestId('toast')).toContainText(
      '元の場所に戻せないため、ホームに復元しました',
    );

    // ゴミ箱を空にする + 完全削除後に元に戻すで復活しないことの確認
    await panel.getByRole('button', { name: '戻る' }).click();
    await panel.getByRole('button', { name: 'ホーム' }).click();
    await expect(panel.getByTestId(`entry-row-${orphanId}`)).toBeVisible();

    await addEntryViaUi(panel, 'to-empty-1');
    await addEntryViaUi(panel, 'to-empty-2');
    const e1 = await getRowIdByName(panel, 'to-empty-1');
    const e2 = await getRowIdByName(panel, 'to-empty-2');
    for (const id of [e1, e2]) {
      await panel.getByTestId(`row-menu-button-${id}`).click();
      await panel.getByRole('menuitem', { name: '削除' }).click();
      await panel.getByRole('alertdialog').getByRole('button', { name: 'ゴミ箱に移動' }).click();
    }

    await panel.getByRole('button', { name: 'メニュー', exact: true }).click();
    await panel.getByRole('menuitem', { name: 'ゴミ箱' }).click();
    await panel.getByRole('button', { name: 'ゴミ箱を空にする' }).click();
    const emptyPrompt = panel.getByTestId('password-prompt-dialog');
    await expect(emptyPrompt).toContainText('ゴミ箱の 2 項目をすべて完全に削除します');
    await emptyPrompt.getByLabel('マスターパスワード').fill(E2E_PASSWORD);
    await emptyPrompt.getByTestId('password-prompt-submit').click();
    await expect(panel.getByTestId('trash-empty')).toBeVisible();

    // 戻って編集モード ON → Cmd/Ctrl+Z しても完全削除された項目は復活しない
    await panel.getByRole('button', { name: '戻る' }).click();
    await setEditMode(panel, true);
    await panel.keyboard.press(UNDO_SHORTCUT);
    await waitForVaultWrites(panel);
    await expect(panel.getByTestId(`entry-row-${e1}`)).toHaveCount(0);
    await expect(panel.getByTestId(`entry-row-${e2}`)).toHaveCount(0);
  });

  test('8.6 ブラウザを再起動してもゴミ箱に項目が残り復元できる', async () => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'totp-tree-trash-persist-'));
    const launch = () =>
      chromium.launchPersistentContext(userDataDir, {
        channel: 'chromium',
        viewport: null,
        args: [
          `--disable-extensions-except=${extensionDir}`,
          `--load-extension=${extensionDir}`,
          `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
        ],
      });

    try {
      // 1回目の起動: セットアップ → エントリ作成 → ゴミ箱へ移す → ブラウザ終了
      const ctx1 = await launch();
      const sw1 = ctx1.serviceWorkers()[0] ?? (await ctx1.waitForEvent('serviceworker'));
      const extId = new URL(sw1.url()).host;
      const p1 = await ctx1.newPage();
      await p1.goto(`chrome-extension://${extId}/sidepanel.html`);
      await p1.getByLabel('マスターパスワード', { exact: true }).fill(E2E_PASSWORD);
      await p1.getByLabel('マスターパスワード（確認）').fill(E2E_PASSWORD);
      await p1.getByRole('button', { name: '作成する' }).click();
      await expect(p1.getByRole('searchbox', { name: '検索' })).toBeVisible();

      await addEntryViaUi(p1, 'persisted-entry');
      const entryId = await getRowIdByName(p1, 'persisted-entry');
      await p1.getByTestId(`row-menu-button-${entryId}`).click();
      await p1.getByRole('menuitem', { name: '削除' }).click();
      await p1.getByRole('alertdialog').getByRole('button', { name: 'ゴミ箱に移動' }).click();
      await expect(p1.getByTestId(`entry-row-${entryId}`)).toHaveCount(0);
      await ctx1.close();

      // 2回目の起動: 同じプロファイルでロック解除 → ゴミ箱に残っており復元できる
      const ctx2 = await launch();
      const sw2 = ctx2.serviceWorkers()[0] ?? (await ctx2.waitForEvent('serviceworker'));
      const extId2 = new URL(sw2.url()).host;
      const p2 = await ctx2.newPage();
      await p2.goto(`chrome-extension://${extId2}/sidepanel.html`);
      await p2.getByLabel('マスターパスワード', { exact: true }).fill(E2E_PASSWORD);
      await p2.getByRole('button', { name: 'ロック解除' }).click();
      await expect(p2.getByRole('searchbox', { name: '検索' })).toBeVisible();

      await p2.getByRole('button', { name: 'メニュー' }).click();
      await p2.getByRole('menuitem', { name: 'ゴミ箱' }).click();
      await expect(p2.getByTestId(`trash-row-${entryId}`)).toBeVisible();
      await p2.getByTestId(`trash-row-${entryId}`).getByRole('button', { name: '復元' }).click();
      await expect(p2.getByTestId('trash-empty')).toBeVisible();
      await p2.getByRole('button', { name: '戻る' }).click();
      await expect(p2.getByTestId(`entry-row-${entryId}`)).toBeVisible();
      await ctx2.close();
    } finally {
      rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});

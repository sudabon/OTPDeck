import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures';
import { E2E_PASSWORD, E2E_SECRET } from './constants';

for (const colorScheme of ['light', 'dark'] as const) {
  test('主要画面の WCAG 2.1 A/AA 検査 ' + colorScheme, async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 360, height: 720 });
    await page.emulateMedia({ colorScheme });
    await page.goto('chrome-extension://' + extensionId + '/sidepanel.html');
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const menu = async (name: string, trigger = 'メニュー') => {
      await button(trigger).click();
      await page.getByRole('menuitem', { name, exact: true }).click();
    };
    // モーダルを閉じるボタンの名前は「閉じる」に統一する（accessibility の spec）。
    const closeButton = () =>
      page.getByRole('dialog').getByRole('button', { name: '閉じる', exact: true });
    async function audit(screen: string) {
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect
        .soft(
          violations.map(({ id, nodes }) => ({
            id,
            issues: nodes.map((n) => [n.target, n.failureSummary]),
          })),
          screen,
        )
        .toEqual([]);
    }
    const password = page.getByLabel('マスターパスワード', { exact: true });
    await expect(password).toBeVisible();
    await audit('セットアップ');
    await password.fill(E2E_PASSWORD);
    await page.getByLabel('マスターパスワード（確認）').fill(E2E_PASSWORD);
    await button('作成する').click();
    await button('ロック').click();
    await expect(button('ロック解除')).toBeVisible();
    await audit('ロック');
    await password.fill(E2E_PASSWORD);
    await password.press('Enter');
    await menu('手動で追加', '追加');
    await page.getByLabel(/otpauth URI または/).fill(E2E_SECRET);
    await button('次へ').click();
    await page.locator('#import-role').fill('sample');
    await expect(closeButton()).toBeVisible();
    await audit('取り込み');
    await button('保存').click();
    await expect(button('sample のメニュー')).toBeVisible();
    await page.clock.setFixedTime(new Date('2026-01-01T00:00:28Z'));
    await expect(page.getByTestId('next-code-button')).toBeVisible();
    await audit('ブラウズ');
    const search = page.getByRole('searchbox');
    await search.fill('sam');
    await expect(page.getByTestId('search-results')).toBeVisible();
    await audit('検索結果');
    await search.clear();
    await menu('一括取り込み', '追加');
    await audit('一括取り込み');
    await page.keyboard.press('Escape');
    for (const action of ['移動…', '詳細を編集', 'QRコードで書き出し']) {
      await menu(action, 'sample のメニュー');
      if (action === 'QRコードで書き出し') {
        await password.fill(E2E_PASSWORD);
        await password.press('Enter');
        await expect(page.locator('svg[shape-rendering]')).toBeVisible();
      }
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(closeButton()).toBeVisible();
      await audit(action);
      await page.keyboard.press('Escape');
    }
    await menu('ゴミ箱');
    await audit('ゴミ箱');
    await button('戻る').click();
    await menu('バックアップ');
    await audit('バックアップ');
    await page.keyboard.press('Escape');
    await menu('設定');
    await expect(page.locator('kbd')).toHaveCount(2);
    await audit('設定');
    if (colorScheme === 'light') {
      await page.emulateMedia({ colorScheme: 'dark' });
      await audit('設定の配色切り替え直後');
    }
  });
}

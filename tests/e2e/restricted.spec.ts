import { expect, startCapture, test } from './fixtures';

const RESTRICTED = 'このページでは範囲選択できません。スクリーンショットを貼り付けてください';

test('chrome:// のページでは範囲選択を始めず、スクリーンショットの貼り付けを案内する', async ({
  context,
  panel,
}) => {
  const page = await context.newPage();
  await page.goto('chrome://version');
  await page.bringToFront();
  await startCapture(panel);
  await expect(panel.getByRole('alert').filter({ hasText: RESTRICTED })).toBeVisible();
  // 読み取り待ちの表示にはならない。
  await expect(
    panel.getByRole('status').filter({ hasText: 'ページ上でQRコードを囲んでください' }),
  ).toHaveCount(0);

  // 案内を表示したら保存済みの失敗は消え、開き直しても出し直さない。
  await panel.reload();
  await expect(panel.getByRole('searchbox', { name: '検索' })).toBeVisible();
  await expect(panel.getByRole('alert').filter({ hasText: RESTRICTED })).toHaveCount(0);
});

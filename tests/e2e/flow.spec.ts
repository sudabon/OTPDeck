import type { BrowserContext, Page } from '@playwright/test';
import { totp } from '../../src/core/totp';
import { E2E_ACCOUNT, E2E_ISSUER, E2E_SECRET, E2E_URI, PAGE_ORIGIN } from './constants';
import { dragBox, expect, openFixture, startCapture, test, waitForOverlay } from './fixtures';

/** 白背景のフィクスチャを囲んで、取り込みダイアログを開く。 */
async function captureWhiteFixture(context: BrowserContext, panel: Page) {
  const page = await openFixture(context, 'white-200');
  await startCapture(panel);
  await waitForOverlay(page);
  await dragBox(page, (await page.locator('#qr').boundingBox())!, 4);
  // 撮影は表示中のタブを写すので、結果が届くまではフィクスチャのタブを前面に置いておく。
  const dialog = panel.getByRole('dialog', { name: '取り込み' });
  await expect(dialog).toBeVisible();
  await expect(panel.locator('#import-issuer')).toHaveValue(E2E_ISSUER);
  await panel.bringToFront();
  return { dialog, page };
}

test('QRを囲んで登録し、コピーできる', async ({ context, panel }) => {
  // 拡張のオリジンには権限を付与できないので、クリップボードはフィクスチャのページで読む。
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: PAGE_ORIGIN });
  const { dialog, page } = await captureWhiteFixture(context, panel);
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toHaveCount(0);

  const row = panel.locator('[data-testid^="entry-row-"]').first();
  await expect(row.getByTestId('entry-name')).toHaveText(E2E_ACCOUNT);
  await row.getByRole('button').first().click();
  await expect(panel.getByTestId('toast')).toBeVisible();

  await page.bringToFront();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const now = Date.now();
  const otp = { secret: E2E_SECRET, algorithm: 'SHA1', digits: 6, period: 30 } as const;
  // 周期の境目をまたいだ場合に備えて、直前の周期のコードも許す。
  const accepted = [await totp(otp, now), await totp(otp, now - 30_000)];
  expect(copied).toMatch(/^\d{6}$/);
  expect(accepted).toContain(copied);
});

test('登録後も chrome.storage.local に平文が残らない', async ({ context, panel, sw }) => {
  const folderName = 'E2E漏えい確認フォルダ';
  const { dialog } = await captureWhiteFixture(context, panel);
  await panel.locator('#import-service').fill(folderName);
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    panel
      .getByRole('navigation', { name: 'パンくずリスト' })
      .getByRole('button', { name: folderName }),
  ).toBeVisible();

  const stored = await sw.evaluate(async () =>
    JSON.stringify(await chrome.storage.local.get(null)),
  );
  expect(stored.length).toBeGreaterThan(0);
  for (const plain of [E2E_SECRET, E2E_URI, 'otpauth', folderName, E2E_ACCOUNT, 'data:image']) {
    expect(stored).not.toContain(plain);
  }
});

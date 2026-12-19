import { expect, openFixture, startCapture, tabIdOf, test, waitForOverlay } from './fixtures';

test('サイドパネルのブラウズ画面まで進み、撮影画像の幅がビューポート幅 × DPR になる', async ({
  context,
  panel,
  sw,
  dpr,
}) => {
  await expect(panel.getByRole('button', { name: 'QRを読み取る' })).toBeVisible();
  const page = await openFixture(context, 'white-200');
  const tabId = await tabIdOf(sw, page.url());
  const captured = await sw.evaluate(async (tabId) => {
    const tab = await chrome.tabs.get(tabId);
    const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    // CSP（connect-src 'none'）で fetch(dataURL) は通らないので、PNG のヘッダから大きさを読む。
    const start = url.indexOf(',') + 1;
    const head = atob(url.slice(start, start + 44));
    const u32 = (i: number) =>
      ((head.charCodeAt(i) << 24) |
        (head.charCodeAt(i + 1) << 16) |
        (head.charCodeAt(i + 2) << 8) |
        head.charCodeAt(i + 3)) >>>
      0;
    return { width: u32(16), height: u32(20) };
  }, tabId);
  const viewport = await page.evaluate(() => ({
    w: innerWidth,
    h: innerHeight,
    dpr: devicePixelRatio,
  }));
  expect(viewport.dpr).toBe(dpr);
  expect(captured).toEqual({ width: viewport.w * dpr, height: viewport.h * dpr });

  await startCapture(panel);
  await waitForOverlay(page);
});

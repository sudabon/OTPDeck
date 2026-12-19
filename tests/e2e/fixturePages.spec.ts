import type { Frame, Page } from '@playwright/test';
import { expect, openFixture, test } from './fixtures';

// 各フィクスチャで、QR が想定の大きさと位置に描かれていることを確かめる。
const expected: Array<[name: string, x: number, y: number, size: number]> = [
  ['white-200', 100, 100, 200],
  ['small-120', 300, 150, 120],
  ['inverted', 160, 120, 200],
  ['iframe', 141, 141, 200],
  ['canvas', 140, 110, 200],
  ['hostile', 100, 100, 200],
];

async function qrDrawn(target: Page | Frame) {
  return target.evaluate(() => {
    const el = document.getElementById('qr');
    if (el instanceof HTMLImageElement) return el.complete && el.naturalWidth > 0;
    if (el instanceof HTMLCanvasElement) return el.dataset.ready === 'true';
    return false;
  });
}

for (const [name, x, y, size] of expected) {
  test(`${name}: QR が ${size} px で (${x}, ${y}) に描かれる`, async ({
    context,
    dpr,
  }, testInfo) => {
    const page = await openFixture(context, name);
    await page.waitForLoadState('load');
    const isFrame = name === 'iframe';
    const locator = isFrame ? page.frameLocator('#frame').locator('#qr') : page.locator('#qr');
    await expect(locator).toBeVisible();
    const frame = isFrame ? page.frames().find((f) => f.url().includes('iframe-inner'))! : page;
    await expect.poll(() => qrDrawn(frame)).toBe(true);
    const box = (await locator.boundingBox())!;
    // iframe は枠線のぶん 1 px ずれうるので、位置は ±1 px まで許す。
    expect(Math.abs(box.x - x)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.y - y)).toBeLessThanOrEqual(1);
    expect(box.width).toBe(size);
    expect(box.height).toBe(size);
    await page.screenshot({ path: testInfo.outputPath(`${name}-dpr${dpr}.png`) });
  });
}

test('zoom-scroll: QR はページ上部より下（スクロールが必要な位置）にある', async ({ context }) => {
  const page = await openFixture(context, 'zoom-scroll');
  await page.waitForLoadState('load');
  await expect.poll(() => qrDrawn(page)).toBe(true);
  const top = await page.evaluate(() => document.getElementById('qr')!.getBoundingClientRect().top);
  const height = await page.evaluate(() => innerHeight);
  expect(top).toBeGreaterThan(height);
});

import type { Page, Worker } from '@playwright/test';
import { E2E_ACCOUNT, E2E_ISSUER, PAGE_ORIGIN } from './constants';
import {
  dragBox,
  expect,
  openFixture,
  startCapture,
  tabIdOf,
  test,
  waitForOverlay,
  type Box,
} from './fixtures';

interface FixtureCase {
  name: string;
  prepare?: (page: Page, sw: Worker) => Promise<void>;
  qrBox: (page: Page) => Promise<Box>;
}

const boxOf = async (page: Page) => (await page.locator('#qr').boundingBox())!;

const ZOOM = 1.5;

const cases: FixtureCase[] = [
  { name: 'white-200', qrBox: boxOf },
  { name: 'small-120', qrBox: boxOf },
  { name: 'inverted', qrBox: boxOf },
  {
    name: 'zoom-scroll',
    prepare: async (page, sw) => {
      const tabId = await tabIdOf(sw, `${PAGE_ORIGIN}/qr-pages/zoom-scroll.html`);
      await sw.evaluate(({ tabId, zoom }) => chrome.tabs.setZoom(tabId, zoom), {
        tabId,
        zoom: ZOOM,
      });
      // ズームが反映されると、ビューポートの CSS px 幅が 1 / 1.5 になる。
      await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(900);
      await page.evaluate(() =>
        document.getElementById('qr')!.scrollIntoView({ block: 'center', inline: 'center' }),
      );
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    },
    // ズーム中も Playwright のマウス座標はページの CSS px なので、換算せずに使う（design の Risks）。
    qrBox: boxOf,
  },
  {
    name: 'iframe',
    prepare: async (page) => {
      await expect(page.frameLocator('#frame').locator('#qr')).toBeVisible();
    },
    qrBox: async (page) => (await page.frameLocator('#frame').locator('#qr').boundingBox())!,
  },
  {
    name: 'canvas',
    prepare: async (page) => {
      await expect(page.locator('#qr')).toHaveAttribute('data-ready', 'true');
    },
    qrBox: boxOf,
  },
];

// 6種に加え、ページ側のモーダル（top layer）の中の QR も読めること。
const extraCases: FixtureCase[] = [{ name: 'modal', qrBox: boxOf }];

for (const { name, prepare, qrBox } of [...cases, ...extraCases]) {
  test(`${name}: QR を囲んで取り込みダイアログを開く`, async ({ context, panel, sw }) => {
    const page = await openFixture(context, name);
    await page.waitForLoadState('load');
    await prepare?.(page, sw);
    const box = await qrBox(page);

    await startCapture(panel);
    await waitForOverlay(page);
    await dragBox(page, box, 4);

    const dialog = panel.getByRole('dialog', { name: '取り込み' });
    await expect(dialog).toBeVisible();
    await expect(panel.locator('#import-issuer')).toHaveValue(E2E_ISSUER);
    await expect(panel.locator('#import-account')).toHaveValue(E2E_ACCOUNT);
  });
}

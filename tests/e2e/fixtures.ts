import {
  test as base,
  chromium,
  expect,
  type BrowserContext,
  type Page,
  type Worker,
} from '@playwright/test';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { E2E_PASSWORD, PAGE_ORIGIN } from './constants';

const extensionDir = resolve(import.meta.dirname, '../../.output/chrome-mv3-e2e');
export const VIEWPORT = { width: 1280, height: 720 };

export interface E2EOptions {
  /** デバイスピクセル比。起動引数 --force-device-scale-factor で与える。 */
  dpr: number;
  auditClipboard: boolean | 'fail';
}

interface Fixtures {
  context: BrowserContext;
  sw: Worker;
  extensionId: string;
  /** サイドパネル（sidepanel.html）を通常のタブで開き、セットアップしてロック解除した状態。 */
  panel: Page;
}

export const test = base.extend<Fixtures & E2EOptions>({
  dpr: [1, { option: true }],
  auditClipboard: [false, { option: true }],
  context: async ({ dpr, auditClipboard }, provide) => {
    const userDataDir = mkdtempSync(join(tmpdir(), 'totp-tree-e2e-'));
    let dir = extensionDir;
    if (auditClipboard) {
      // オフスクリーン文書は Page から操作できないため、検査用コピーだけに観測スクリプトを足す。
      dir = join(userDataDir, 'extension');
      cpSync(extensionDir, dir, { recursive: true });
      const html = join(dir, 'offscreen.html');
      writeFileSync(
        html,
        readFileSync(html, 'utf8').replace('<head>', '<head><script src="audit.js"></script>'),
      );
      writeFileSync(
        join(dir, 'audit.js'),
        `
        ${auditClipboard === 'fail' ? 'document.execCommand = () => false;' : ''}
        const channel = new BroadcastChannel('clipboard-audit');
        chrome.runtime.onMessage.addListener(message => { channel.postMessage({message}); });
        window.addEventListener('copy', e => {
          channel.postMessage({empty: e.defaultPrevented && e.clipboardData.getData('text/plain') === ''});
        }, {once:true});
        channel.postMessage({url:location.href});
      `,
      );
    }
    // deviceScaleFactor のエミュレーションは captureVisibleTab の撮影画像に反映されないため、
    // 起動引数でデバイスピクセル比を変え、ビューポートはウィンドウの大きさで決める（tasks 8.5）。
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      viewport: null,
      args: [
        `--disable-extensions-except=${dir}`,
        `--load-extension=${dir}`,
        `--force-device-scale-factor=${dpr}`,
        `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
      ],
    });
    await provide(context);
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  },
  sw: async ({ context }, provide) => {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await provide(sw);
  },
  extensionId: async ({ sw }, provide) => {
    await provide(new URL(sw.url()).host);
  },
  panel: async ({ context, extensionId }, provide) => {
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await panel.getByLabel('マスターパスワード', { exact: true }).fill(E2E_PASSWORD);
    await panel.getByLabel('マスターパスワード（確認）').fill(E2E_PASSWORD);
    await panel.getByRole('button', { name: '作成する' }).click();
    await expect(panel.getByRole('searchbox', { name: '検索' })).toBeVisible();
    await provide(panel);
  },
});

export { expect };

/** フィクスチャのページを開いて前面に出す。 */
export async function openFixture(context: BrowserContext, name: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${PAGE_ORIGIN}/qr-pages/${name}.html`);
  await page.bringToFront();
  return page;
}

/** サイドパネルのタブから、パネルと同じウィンドウの表示中のタブで範囲選択を始める。 */
export async function startCapture(panel: Page): Promise<void> {
  await panel.evaluate(async () => {
    const win = await chrome.windows.getCurrent();
    await chrome.runtime.sendMessage({ type: 'START_QR_CAPTURE', windowId: win.id });
  });
}

/** オーバーレイのホスト要素の数（ページの DOM から見える）。 */
export function overlayHostCount(page: Page): Promise<number> {
  return page.evaluate(() => document.querySelectorAll('[data-totp-tree-qr-overlay]').length);
}

export async function waitForOverlay(page: Page): Promise<void> {
  await expect.poll(() => overlayHostCount(page)).toBe(1);
  // 別プロセスの iframe へ入力を振り分ける当たり判定は描画で更新されるので、
  // オーバーレイが描画されるまで待ってから操作する。
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 矩形の左上から右下へ、何段階かに分けてドラッグする。 */
export async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

export async function dragBox(page: Page, box: Box, pad = 0) {
  await drag(
    page,
    { x: box.x - pad, y: box.y - pad },
    { x: box.x + box.width + pad, y: box.y + box.height + pad },
  );
}

/** サービスワーカーから、フィクスチャのページのタブ ID を得る。 */
export async function tabIdOf(sw: Worker, url: string): Promise<number> {
  return sw.evaluate(async (target) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url === target);
    if (tab?.id === undefined) throw new Error('tab not found: ' + target);
    return tab.id;
  }, url);
}

/** オーバーレイの隔離ワールドで、closed の Shadow DOM の中身を読む（ページからは見えない）。 */
export async function overlayText(
  sw: Worker,
  tabId: number,
  selector: string,
): Promise<string | null> {
  return sw.evaluate(
    async ({ tabId, selector }) => {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId },
        func: (sel: string) => {
          const g = globalThis as unknown as {
            __totpTreeQrOverlay?: { overlay: { shadow: ShadowRoot } | null };
          };
          const el = g.__totpTreeQrOverlay?.overlay?.shadow.querySelector<HTMLElement>(sel);
          return el && getComputedStyle(el).display !== 'none' ? (el.textContent ?? '') : null;
        },
        args: [selector],
      });
      return (result?.result as string | null | undefined) ?? null;
    },
    { tabId, selector },
  );
}

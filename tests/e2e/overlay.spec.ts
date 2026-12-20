import type { Page } from '@playwright/test';
import { E2E_ACCOUNT, E2E_ISSUER, E2E_PASSWORD, E2E_SECRET, PAGE_ORIGIN } from './constants';
import {
  drag,
  dragBox,
  expect,
  openFixture,
  overlayHostCount,
  overlayText,
  startCapture,
  tabIdOf,
  test,
  waitForOverlay,
} from './fixtures';

const WAITING = 'ページ上でQRコードを囲んでください';
const PENDING = 'ロック解除すると登録を続けます';
const QR_NOT_FOUND = 'QRコードを検出できませんでした。少し広めに囲ってください';

/** サイドパネルのタブで、サービスワーカーから届く QR_CAPTURED を記録する。 */
async function recordCaptures(panel: Page) {
  await panel.evaluate(() => {
    const w = window as unknown as { __captures: string[] };
    w.__captures = [];
    chrome.runtime.onMessage.addListener((msg: { type?: string; imageDataUrl?: string }) => {
      if (msg?.type === 'QR_CAPTURED') w.__captures.push(msg.imageDataUrl ?? '');
    });
  });
}
const captureCount = (panel: Page) =>
  panel.evaluate(() => (window as unknown as { __captures: string[] }).__captures.length);

const waitingBanner = (panel: Page) => panel.getByRole('status').filter({ hasText: WAITING });

test('ロック解除中もコンテンツスクリプトからセッションの DEK を読めない', async ({
  context,
  panel,
  sw,
}) => {
  expect(
    await panel.evaluate(async () => (await chrome.storage.session.getBytesInUse('dek')) > 0),
  ).toBe(true);
  const page = await openFixture(context, 'white-200');
  const tabId = await tabIdOf(sw, page.url());
  const readable = await sw.evaluate(async (tabId) => {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: async () => {
        if (!chrome.runtime.id || !chrome.storage.local)
          throw new Error('Missing extension context');
        try {
          return !!chrome.storage.session && 'dek' in (await chrome.storage.session.get('dek'));
        } catch {
          return false;
        }
      },
    });
    return injection?.result;
  }, tabId);
  expect(readable).toBe(false);
});

test('ドラッグ中に矩形の横へ「180 × 160」を出し、操作案内を表示する', async ({
  context,
  panel,
  sw,
}) => {
  const page = await openFixture(context, 'white-200');
  const tabId = await tabIdOf(sw, page.url());
  await startCapture(panel);
  await waitForOverlay(page);
  expect(await overlayText(sw, tabId, '.hint')).toBe('ドラッグでQRコードを囲む / Escでキャンセル');
  expect(await overlayText(sw, tabId, '.size')).toBeNull();

  await page.mouse.move(500, 300);
  await page.mouse.down();
  await page.mouse.move(680, 460, { steps: 5 });
  await expect.poll(() => overlayText(sw, tabId, '.size')).toBe('180 × 160');
  // 逆向き（右下から左上）でも同じ大きさになる。
  await page.mouse.move(320, 140, { steps: 5 });
  await expect.poll(() => overlayText(sw, tabId, '.size')).toBe('180 × 160');
  await page.mouse.up();
  // QR を含まない範囲なので、貼り付けて検出できなかったときと同じ案内が出て、待ちの表示は消える。
  await expect(panel.getByRole('alert').filter({ hasText: QR_NOT_FOUND })).toBeVisible();
  await expect(waitingBanner(panel)).toHaveCount(0);
});

test('小さすぎる選択とクリックは無視して、選び直せる', async ({ context, panel }) => {
  await recordCaptures(panel);
  const page = await openFixture(context, 'white-200');
  await startCapture(panel);
  await waitForOverlay(page);
  await drag(page, { x: 600, y: 200 }, { x: 615, y: 300 });
  await page.mouse.click(700, 400);
  await waitForOverlay(page);
  expect(await captureCount(panel)).toBe(0);
  await expect(waitingBanner(panel)).toBeVisible();

  await dragBox(page, (await page.locator('#qr').boundingBox())!, 4);
  await expect(panel.getByRole('dialog', { name: '取り込み' })).toBeVisible();
  expect(await captureCount(panel)).toBe(1);
});

test('Esc でオーバーレイを外し、サイドパネルの読み取り待ちを終える', async ({ context, panel }) => {
  await recordCaptures(panel);
  const page = await openFixture(context, 'white-200');
  await startCapture(panel);
  await waitForOverlay(page);
  await expect(waitingBanner(panel)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => overlayHostCount(page)).toBe(0);
  await expect(waitingBanner(panel)).toHaveCount(0);
  expect(await captureCount(panel)).toBe(0);
});

test('右クリックでオーバーレイを外し、ページの右クリックメニューを開かせない', async ({
  context,
  panel,
}) => {
  const page = await openFixture(context, 'white-200');
  await page.evaluate(() => {
    const w = window as unknown as { __menuEvents: Event[]; __reachedPage: boolean };
    w.__menuEvents = [];
    w.__reachedPage = false;
    // オーバーレイより先に登録したリスナーでイベントを保持し、配送後に既定動作が止められたかを見る。
    window.addEventListener('contextmenu', (e) => w.__menuEvents.push(e), true);
    document.addEventListener('contextmenu', () => (w.__reachedPage = true));
  });
  await startCapture(panel);
  await waitForOverlay(page);
  // ドラッグ中の右クリックでも中止する。
  await page.mouse.move(500, 300);
  await page.mouse.down();
  await page.mouse.move(600, 400, { steps: 3 });
  await page.mouse.click(600, 400, { button: 'right' });
  await expect.poll(() => overlayHostCount(page)).toBe(0);
  await page.mouse.up();
  await expect(waitingBanner(panel)).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = window as unknown as { __menuEvents: Event[]; __reachedPage: boolean };
        return {
          prevented: w.__menuEvents.map((e) => e.defaultPrevented),
          reachedPage: w.__reachedPage,
        };
      }),
    )
    .toEqual({ prevented: [true], reachedPage: false });
});

test('二重に始めてもオーバーレイは1つで、撮影は1回だけ', async ({ context, panel }) => {
  await recordCaptures(panel);
  const page = await openFixture(context, 'white-200');
  const startedAt = () =>
    panel.evaluate(async () => {
      const { qrCapture } = await chrome.storage.session.get('qrCapture');
      return (qrCapture as { startedAt: number } | undefined)?.startedAt;
    });
  await startCapture(panel);
  await waitForOverlay(page);
  await expect(waitingBanner(panel)).toBeVisible();
  const first = await startedAt();
  await startCapture(panel);
  await expect.poll(startedAt).toBeGreaterThan(first!);
  expect(await overlayHostCount(page)).toBe(1);
  await dragBox(page, (await page.locator('#qr').boundingBox())!, 4);
  await expect(panel.getByRole('dialog', { name: '取り込み' })).toBeVisible();
  await expect.poll(startedAt).toBeUndefined();
  expect(await captureCount(panel)).toBe(1);
});

test('別のタブで始めると、先のタブのオーバーレイを外す', async ({ context, panel }) => {
  const first = await openFixture(context, 'white-200');
  await startCapture(panel);
  await waitForOverlay(first);
  const second = await openFixture(context, 'small-120');
  await startCapture(panel);
  await waitForOverlay(second);
  await expect.poll(() => overlayHostCount(first)).toBe(0);
});

test('サイドパネルの「キャンセル」でページのオーバーレイを外す', async ({ context, panel }) => {
  const page = await openFixture(context, 'white-200');
  await startCapture(panel);
  await waitForOverlay(page);
  await waitingBanner(panel).getByRole('button', { name: 'キャンセル' }).click();
  await expect.poll(() => overlayHostCount(page)).toBe(0);
  await expect(waitingBanner(panel)).toHaveCount(0);
});

test('対象のタブが別ページへ移動したら読み取り待ちを終える', async ({ context, panel }) => {
  const page = await openFixture(context, 'white-200');
  await startCapture(panel);
  await waitForOverlay(page);
  await expect(waitingBanner(panel)).toBeVisible();
  await page.goto(`${PAGE_ORIGIN}/qr-pages/small-120.html`);
  await expect(waitingBanner(panel)).toHaveCount(0);
});

test('対象のタブが閉じられたら読み取り待ちを終える', async ({ context, panel }) => {
  const page = await openFixture(context, 'white-200');
  await startCapture(panel);
  await waitForOverlay(page);
  await expect(waitingBanner(panel)).toBeVisible();
  await page.close();
  await expect(waitingBanner(panel)).toHaveCount(0);
});

test('撮影画像にオーバーレイが写り込まない', async ({ context, panel, dpr }) => {
  await recordCaptures(panel);
  const page = await openFixture(context, 'white-200');
  await startCapture(panel);
  await waitForOverlay(page);
  await dragBox(page, (await page.locator('#qr').boundingBox())!, 20);
  await expect.poll(() => captureCount(panel)).toBe(1);
  const pixels = await panel.evaluate(async (dpr) => {
    const url = (window as unknown as { __captures: string[] }).__captures[0]!;
    const binary = atob(url.slice(url.indexOf(',') + 1));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const { width: w, height: h } = bitmap;
    const at = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
    return {
      corners: [at(1, 1), at(w - 2, 1), at(1, h - 2), at(w - 2, h - 2)],
      // 操作案内（画面下部の中央）・サイズ表示（矩形の右側）・矩形の枠があった位置
      hint: at(Math.round(w / 2), h - Math.round(40 * dpr)),
      sizeLabel: at(Math.round(340 * dpr), Math.round(90 * dpr)),
      frame: at(Math.round(80 * dpr), Math.round(200 * dpr)),
    };
  }, dpr);
  const white = [255, 255, 255];
  expect(pixels).toEqual({
    corners: [white, white, white, white],
    hint: white,
    sizeLabel: white,
    frame: white,
  });
});

test('スタイルの強いページでも最前面に表示され、ページ側は操作を受けない', async ({
  context,
  panel,
  sw,
}) => {
  const page = await openFixture(context, 'hostile');
  const tabId = await tabIdOf(sw, page.url());
  await startCapture(panel);
  await waitForOverlay(page);
  const host = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-totp-tree-qr-overlay]')!;
    const cs = getComputedStyle(el);
    const top = document.elementFromPoint(150, 150);
    return {
      lastChild: document.documentElement.lastElementChild === el,
      position: cs.position,
      zIndex: cs.zIndex,
      display: cs.display,
      visibility: cs.visibility,
      opacity: cs.opacity,
      cursor: cs.cursor,
      transform: cs.transform,
      topmost: top === el,
    };
  });
  expect(host).toEqual({
    lastChild: true,
    position: 'fixed',
    zIndex: '2147483647',
    display: 'block',
    visibility: 'visible',
    opacity: '1',
    cursor: 'crosshair',
    transform: 'none',
    topmost: true,
  });
  expect(await overlayText(sw, tabId, '.hint')).toBe('ドラッグでQRコードを囲む / Escでキャンセル');

  // リンクと文字の上をドラッグしても、リンクは開かれず文字も選択されない。
  await drag(page, { x: 25, y: 25 }, { x: 330, y: 380 });
  await expect(panel.getByRole('dialog', { name: '取り込み' })).toBeVisible();
  expect(page.url()).toBe(`${PAGE_ORIGIN}/qr-pages/hostile.html`);
  expect(
    await page.evaluate(() => ({
      selection: getSelection()?.toString() ?? '',
      coverClicked: (window as unknown as { coverClicked?: boolean }).coverClicked ?? false,
    })),
  ).toEqual({ selection: '', coverClicked: false });
});

test('ロック中に読み取った結果は保留し、ロック解除後に取り込みダイアログを開く', async ({
  context,
  panel,
  sw,
}) => {
  await panel.getByRole('button', { name: 'ロック' }).click();
  await expect(panel.getByRole('button', { name: 'ロック解除' })).toBeVisible();

  const page = await openFixture(context, 'white-200');
  await startCapture(panel);
  await waitForOverlay(page);
  // ロック画面にも読み取り待ちを出す。
  await expect(waitingBanner(panel)).toBeVisible();
  await dragBox(page, (await page.locator('#qr').boundingBox())!, 4);

  const pending = panel.getByRole('status').filter({ hasText: PENDING });
  await expect(pending).toBeVisible();
  await expect(panel.getByRole('dialog', { name: '取り込み' })).toHaveCount(0);

  // 保留中も、拡張が保存しているデータに QR の内容は含まれない（7.4）。
  const stored = await sw.evaluate(async () =>
    JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.session.get(null)]),
  );
  expect(stored).not.toContain(E2E_SECRET);
  expect(stored).not.toContain('otpauth');
  expect(stored).not.toContain('data:image');

  await panel.getByLabel('マスターパスワード', { exact: true }).fill(E2E_PASSWORD);
  await panel.getByRole('button', { name: 'ロック解除' }).click();
  await expect(panel.getByRole('dialog', { name: '取り込み' })).toBeVisible();
  await expect(panel.locator('#import-issuer')).toHaveValue(E2E_ISSUER);
  await expect(panel.locator('#import-account')).toHaveValue(E2E_ACCOUNT);
  await expect(pending).toHaveCount(0);
  await panel
    .getByRole('dialog', { name: '取り込み' })
    .getByRole('button', { name: 'キャンセル' })
    .click();
  await expect(panel.getByRole('searchbox', { name: '検索' })).toBeFocused();
});

test('保留はサイドパネルを開き直すと消える', async ({ context, panel }) => {
  await panel.getByRole('button', { name: 'ロック' }).click();
  const page = await openFixture(context, 'white-200');
  await startCapture(panel);
  await waitForOverlay(page);
  await dragBox(page, (await page.locator('#qr').boundingBox())!, 4);
  const pending = panel.getByRole('status').filter({ hasText: PENDING });
  await expect(pending).toBeVisible();

  await panel.reload();
  await expect(panel.getByRole('button', { name: 'ロック解除' })).toBeVisible();
  await expect(pending).toHaveCount(0);
  await panel.getByLabel('マスターパスワード', { exact: true }).fill(E2E_PASSWORD);
  await panel.getByRole('button', { name: 'ロック解除' }).click();
  await expect(panel.getByRole('searchbox', { name: '検索' })).toBeVisible();
  await expect(panel.getByRole('dialog', { name: '取り込み' })).toHaveCount(0);
});

test('ページのスクリプトが作った偽のイベントでは、範囲の確定も中止もしない', async ({
  context,
  panel,
}) => {
  await recordCaptures(panel);
  const page = await openFixture(context, 'white-200');
  await startCapture(panel);
  await waitForOverlay(page);
  await page.evaluate(() => {
    const host = document.querySelector('[data-totp-tree-qr-overlay]')!;
    const init = { bubbles: true, composed: true, pointerId: 1, button: 0, isPrimary: true };
    host.dispatchEvent(new PointerEvent('pointerdown', { ...init, clientX: 10, clientY: 10 }));
    host.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: 400, clientY: 400 }));
    host.dispatchEvent(new PointerEvent('pointerup', { ...init, clientX: 400, clientY: 400 }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    host.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, composed: true }));
  });
  await waitForOverlay(page);
  expect(await captureCount(panel)).toBe(0);
  await expect(waitingBanner(panel)).toBeVisible();
});

test('待ちの間に iframe が読み込み直されても、範囲選択を続けられる', async ({ context, panel }) => {
  const page = await openFixture(context, 'iframe');
  const frame = page.frameLocator('#frame').locator('#qr');
  await expect(frame).toBeVisible();
  await startCapture(panel);
  await waitForOverlay(page);
  // iframe の読み込みでタブは読み込み中になるが、オーバーレイを置いた文書は残っている。
  await page.evaluate(() => {
    const iframe = document.getElementById('frame') as HTMLIFrameElement;
    iframe.src = iframe.src + '?reload=1';
  });
  await expect.poll(() => page.frames().some((f) => f.url().includes('reload=1'))).toBe(true);
  await page.waitForLoadState('load');
  await waitForOverlay(page);
  await expect(waitingBanner(panel)).toBeVisible();
  await dragBox(page, (await frame.boundingBox())!, 4);
  await expect(panel.getByRole('dialog', { name: '取り込み' })).toBeVisible();
});

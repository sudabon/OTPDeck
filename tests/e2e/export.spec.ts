import { chromium, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { totp } from '../../src/core/totp';
import { decodeQr } from '../../src/qr/decode';
import { test, expect } from './fixtures';
import { E2E_PASSWORD, E2E_SECRET } from './constants';
import {
  createFolderViaUi,
  addEntryViaUi,
  getRowIdByName,
  getVaultRev,
  openSecondPanelTab,
} from './editHelpers';
const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).click();
const menu = (p: Page, name: string) => p.getByRole('menuitem', { name, exact: true }).click();
async function row(p: Page, name: string, action: string) {
  await p.getByTestId('row-menu-button-' + (await getRowIdByName(p, name))).click();
  await menu(p, action);
}
async function auth(p: Page, password = E2E_PASSWORD) {
  await p.getByLabel('マスターパスワード', { exact: true }).fill(password);
  await p.getByTestId('password-prompt-submit').click();
}
async function seed(p: Page, n: number) {
  await createFolderViaUi(p, 'ServiceTest');
  await btn(p, 'ServiceTest を開く');
  await addEntryViaUi(p, 'admin', { secret: E2E_SECRET });
  for (let i = 1; i < n; i++) await addEntryViaUi(p, 'user' + i);
}
async function folder(p: Page, mode: string) {
  await row(p, 'ServiceTest', '配下をQRで書き出し');
  await btn(p, mode);
  await auth(p);
}
const qr = 'svg[shape-rendering]';
test.beforeEach(({ dpr }) => {
  test.skip(dpr !== 1, 'DPR-independent export E2E');
});
test('10.1 1件と連続、再照合と期限・ロック', async ({ panel: p }) => {
  await seed(p, 12);
  await p.clock.install();
  await row(p, 'admin', 'QRコードで書き出し');
  await auth(p, 'incorrect');
  await expect(p.getByText('パスワードが違います')).toBeVisible();
  await expect(p.locator(qr)).toHaveCount(0);
  await auth(p);
  const { pixels, width } = await p.locator(qr).evaluate(async (node) => {
    const image = new Image();
    image.src =
      'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(node));
    await image.decode();
    const canvas = document.createElement('canvas');
    const width = 512;
    canvas.width = canvas.height = width;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0, width, width);
    return { pixels: Array.from(ctx.getImageData(0, 0, width, width).data), width };
  });
  expect(await decodeQr({ data: new Uint8ClampedArray(pixels), width, height: width })).toEqual({
    ok: true,
    text: `otpauth://totp/ServiceTest:admin?secret=${E2E_SECRET}&issuer=ServiceTest&algorithm=SHA1&digits=6&period=30`,
  });
  await p.clock.fastForward(60000);
  await expect(p.locator(qr)).toHaveCount(0);
  await btn(p, '戻る');
  await folder(p, '1件ずつ表示');
  await expect(p.locator(qr)).toHaveCount(1);
  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowRight', 'ArrowRight'])
    await p.keyboard.press(key);
  await expect(p.getByText('3 / 12')).toBeVisible();
  await p.getByRole('dialog').getByText('ロック').click();
  await expect(p.getByText('ボールトはロック中です')).toBeVisible();
  await expect(p.locator(qr)).toHaveCount(0);
});
test('10.2 PNG 保存', async ({ panel: p }) => {
  await seed(p, 1);
  await row(p, 'admin', 'QRコードで書き出し');
  await auth(p);
  let count = 0;
  p.on('download', () => count++);
  await btn(p, 'PNGで保存');
  await btn(p, 'キャンセル');
  await btn(p, 'PNGで保存');
  expect(count).toBe(0);
  const download = p.waitForEvent('download');
  await btn(p, '保存');
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^totp-tree-qr-.*\.png$/);
  expect((await readFile(await file.path())).subarray(0, 8).toString('hex')).toBe(
    '89504e470d0a1a0a',
  );
  expect(count).toBe(1);
});
test('10.3 印刷のページ分割・一度限り・消去', async ({ panel: p, context, extensionId }) => {
  await context.addInitScript(() => {
    window.print = () => {
      document.body.dataset.prints = String(Number(document.body.dataset.prints ?? 0) + 1);
    };
  });
  await seed(p, 13);
  await btn(p, '戻る');
  await openSecondPanelTab(context, extensionId);
  async function open() {
    await p.bringToFront();
    await folder(p, '印刷用シート');
    const tab = context.waitForEvent('page');
    await btn(p, '印刷用シートを開く');
    const page = await tab;
    await expect(page.locator('body')).toHaveAttribute('data-prints', '1');
    expect(page.url()).toMatch(/^chrome-extension:\/\/[^/]+\/print\.html\?job=[a-f0-9-]+$/);
    expect(page.url()).not.toContain(E2E_SECRET);
    await expect(page.locator('section').first().locator('article')).toHaveCount(12);
    await expect(page.locator('section').last().locator('article')).toHaveCount(1);
    await expect(
      page.getByText('このシートは秘密情報です。保管場所に注意してください'),
    ).toHaveCount(2);
    return page;
  }
  const first = await open();
  // DOM の分割に加え、実際の印刷時に余分なページが生じないことも確認する。
  const pdf = await first.pdf({ preferCSSPageSize: true });
  expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
  await first.reload();
  await expect(first.getByText(/印刷データがありません/)).toBeVisible();
  const second = await open();
  await second.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(second.locator('body')).toHaveText('このタブを閉じてください');
  const third = await open();
  await btn(p, 'ロック');
  await expect(third.locator('body')).toHaveText('このタブを閉じてください');
});
async function backup(p: Page) {
  await btn(p, 'メニュー');
  await menu(p, 'バックアップ');
}
const otherPassword = 'other-master-password';
const label = 'バックアップ用パスワード';
const password = 'backup-password';
async function otherProfile(run: (page: Page) => Promise<void>) {
  const dir = resolve(import.meta.dirname, '../../.output/chrome-mv3-e2e');
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir],
  });
  try {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const p = await context.newPage();
    await p.goto(new URL('sidepanel.html', sw.url()).href);
    await p.getByLabel('マスターパスワード', { exact: true }).fill(otherPassword);
    await p.getByLabel('マスターパスワード（確認）').fill(otherPassword);
    await btn(p, '作成する');
    await run(p);
  } finally {
    await context.close();
  }
}
async function downloadBackup(p: Page) {
  await backup(p);
  await btn(p, '暗号化バックアップを書き出す');
  await auth(p);
  await p.getByLabel(label, { exact: true }).fill(password);
  await p.getByLabel(label + '（確認）').fill(password);
  const download = p.waitForEvent('download');
  await btn(p, '書き出す');
  return download;
}

test('3段のバックアップは確認後にだけホーム直下に追加される', async ({ panel: p, sw }) => {
  for (const name of ['ServiceTest', 'prod', 'team']) {
    await createFolderViaUi(p, name);
    await btn(p, name + ' を開く');
  }
  await addEntryViaUi(p, 'admin');
  const file = await downloadBackup(p);
  const rev = await getVaultRev(sw);
  await btn(p, 'バックアップから復元');
  await p.getByLabel('バックアップファイル').setInputFiles(await file.path());
  await p.getByLabel(label).fill(password);
  await btn(p, '読み込む');
  const add = p.getByRole('dialog').getByRole('button', { name: '追加', exact: true });
  await add.click();
  await btn(p, 'キャンセル');
  expect(await getVaultRev(sw)).toBe(rev);
  await add.click();
  await btn(p, 'ホーム直下に追加');
  const folders = p.getByRole('button', { name: 'ServiceTest を開く' });
  await expect(folders).toHaveCount(2);
  expect(await getVaultRev(sw)).toBe(rev + 1);
  await folders.last().click();
  await btn(p, 'prod を開く');
  await btn(p, 'team を開く');
  await expect(p.getByTestId('folder-list')).toContainText('admin');
});

test('置き換え確認後に別パネルで追加されたエントリは再読み込み後も残る', async ({
  panel,
  context,
  extensionId,
  sw,
}) => {
  await addEntryViaUi(panel, 'original');
  const file = await downloadBackup(panel);
  await btn(panel, 'バックアップから復元');
  await panel.getByLabel('バックアップファイル').setInputFiles(await file.path());
  await panel.getByLabel(label).fill(password);
  await btn(panel, '読み込む');
  await btn(panel, '置き換え');
  const confirm = panel.getByTestId('confirm-dialog-replace');
  await expect(confirm).toContainText('現在のエントリ1件');
  await btn(panel, '続ける');
  const other = await openSecondPanelTab(context, extensionId);
  await addEntryViaUi(other, 'added');
  const rev = await getVaultRev(sw);
  await auth(panel);
  await expect(confirm).toContainText('現在のエントリ2件');
  expect(await getVaultRev(sw)).toBe(rev);
  await panel.reload();
  await expect(panel.getByTestId('folder-list')).toContainText('added');
});

test('10.4 別プロファイルへの置き換え', async ({ panel: p }) => {
  await seed(p, 1);
  const file = await downloadBackup(p);
  const text = await readFile(await file.path(), 'utf8');
  expect(text).not.toContain(E2E_SECRET);
  expect(text).not.toContain('ServiceTest');
  await otherProfile(async (b) => {
    await backup(b);
    await btn(b, 'バックアップから復元');
    const sw = b.context().serviceWorkers()[0]!;
    const rev = await getVaultRev(sw);
    await b.getByLabel('バックアップファイル').setInputFiles({
      name: file.suggestedFilename(),
      mimeType: 'application/json',
      buffer: Buffer.from(text),
    });
    await b.getByLabel(label).fill('wrong');
    await btn(b, '読み込む');
    await expect(b.getByText('パスワードが違うか、ファイルが壊れています')).toBeVisible();
    expect(await getVaultRev(sw)).toBe(rev);
    await b.getByLabel(label).fill(password);
    await btn(b, '読み込む');
    await btn(b, '置き換え');
    await btn(b, '続ける');
    await auth(b, otherPassword);
    await btn(b, 'ServiceTest を開く');
    await expect(b.getByTestId('folder-list')).toContainText('admin');
    await expect
      .poll(async () => {
        const code = await totp(
          { secret: E2E_SECRET, algorithm: 'SHA1', period: 30, digits: 6 },
          Date.now(),
        );
        return (
          (await b.getByTestId('folder-list').getByTestId('current-code').textContent())?.replace(
            /\s/g,
            '',
          ) === code
        );
      })
      .toBe(true);
    await btn(b, 'ロック');
    await b.getByLabel('マスターパスワード', { exact: true }).fill(otherPassword);
    await btn(b, 'ロック解除');
    await expect(b.getByTestId('folder-list')).toContainText('ServiceTest');
  });
});
test('10.5 URI 一覧・別プロファイルで一括取り込み', async ({ panel: p, sw }) => {
  await seed(p, 3);
  await row(p, 'user2', '削除');
  await btn(p, 'ゴミ箱に移動');
  await backup(p);
  await btn(p, 'otpauth URI 一覧を書き出す');
  await btn(p, '続ける');
  const dl = p.waitForEvent('download');
  await auth(p);
  const text = await readFile(await (await dl).path(), 'utf8');
  expect(text.match(/^otpauth:\/\/totp\//gm)).toHaveLength(2);
  expect(
    await sw.evaluate(async (secret) => {
      const all = JSON.stringify(
        await Promise.all([chrome.storage.local.get(null), chrome.storage.session.get(null)]),
      );
      return all.includes(secret) || all.includes('otpauth://');
    }, E2E_SECRET),
  ).toBe(false);
  await otherProfile(async (b) => {
    await btn(b, '追加');
    await menu(b, '一括取り込み');
    await b.locator('#bulk-import-input').fill(text);
    await btn(b, '読み込む');
    await expect(b.getByText('取り込み可: 2件')).toBeVisible();
  });
});

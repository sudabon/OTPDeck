import type { Locator, Page } from '@playwright/test';
import { E2E_PASSWORD, E2E_SECRET, PAGE_ORIGIN, E2E_ISSUER } from './constants';
import { getFolderListNames, UNDO_SHORTCUT } from './editHelpers';
import { expect, openFixture, test } from './fixtures';

async function outline(page: Page) {
  const info = await page.evaluate(() => {
    const el = document.activeElement!;
    const style = getComputedStyle(el);
    return {
      element: el.getAttribute('aria-label') ?? el.tagName,
      width: parseFloat(style.outlineWidth),
      style: style.outlineStyle,
    };
  });
  expect(info.style, info.element).not.toBe('none');
  expect(info.width, info.element).toBeGreaterThanOrEqual(2);
}

async function reach(page: Page, target: Locator, reverse = false) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 35; i++) {
    if (await target.evaluate((el) => document.activeElement === el)) {
      await outline(page);
      return;
    }
    await page.keyboard.press(reverse ? 'Shift+Tab' : 'Tab');
    if (await page.evaluate(() => document.activeElement !== document.body)) await outline(page);
  }
  await expect(target).toBeFocused();
}

test('キーボードだけでロック解除、手動取り込み、編集、書き出し、設定変更、再ロック', async ({
  panel: p,
  sw,
}) => {
  const key = (value: string) => p.keyboard.press(value);
  const button = (name: string) => p.getByRole('button', { name, exact: true });
  const activate = async (target: Locator, reverse = false) => {
    await reach(p, target, reverse);
    await key('Enter');
  };
  const menu = async (trigger: string, action: string) => {
    await activate(button(trigger));
    await activate(p.getByRole('menuitem', { name: action, exact: true }));
  };
  const folder = () => getFolderListNames(p);
  async function add(uri: string) {
    await menu('追加', '手動で追加');
    await expect(p.locator('#manual-import-input')).toBeFocused();
    await p.keyboard.insertText(uri);
    await activate(button('次へ'));
    const dialog = p.getByRole('dialog', { name: '取り込み', exact: true });
    const close = dialog.getByRole('button', { name: '閉じる' });
    await expect(close).toBeFocused();
    await key('Shift+Tab');
    await expect(button('保存')).toBeFocused();
    await key('Tab');
    await expect(close).toBeFocused();
    await activate(button('保存'));
    await expect(dialog).toHaveCount(0);
    await expect(button('追加')).toBeFocused();
  }
  await activate(button('ロック'), true);
  await expect(p.getByLabel('マスターパスワード', { exact: true })).toBeFocused();
  await p.keyboard.type(E2E_PASSWORD);
  await key('Enter');
  await expect(p.getByRole('searchbox')).toBeFocused();
  await add('otpauth://totp/Work:seed?secret=' + E2E_SECRET + '&issuer=Work');
  await activate(button('ホーム'), true);
  await add('otpauth://totp/original?secret=GEZDGNBVGY3TQOJQ');
  await expect.poll(folder).toEqual(['Work', 'original']);
  await activate(button('編集モード'));
  await menu('original のメニュー', '名前を変更');
  await expect(p.getByTestId('rename-input')).toBeFocused();
  await p.keyboard.type('renamed');
  await key('Enter');
  await expect.poll(folder).toEqual(['Work', 'renamed']);
  await menu('renamed のメニュー', '移動…');
  await activate(p.getByRole('dialog').getByRole('button', { name: 'Work', exact: true }));
  await activate(button('選択'));
  await expect.poll(folder).toEqual(['Work']);
  await activate(button('Work を開く'));
  await expect.poll(folder).toEqual(['seed', 'renamed']);
  await reach(p, button('Work renamed のコードをコピー'));
  await key('Alt+ArrowUp');
  await expect.poll(folder).toEqual(['renamed', 'seed']);
  await menu('renamed のメニュー', '削除');
  await activate(button('ゴミ箱に移動'));
  await expect.poll(folder).toEqual(['seed']);
  await key(UNDO_SHORTCUT);
  await expect.poll(folder).toEqual(['renamed', 'seed']);
  await menu('renamed のメニュー', 'QRコードで書き出し');
  await expect(p.getByTestId('password-prompt-dialog').locator('input')).toBeFocused();
  await p.keyboard.type(E2E_PASSWORD);
  await key('Enter');
  await expect(p.locator('svg[shape-rendering]')).toBeVisible();
  await activate(button('閉じる'));
  await expect(button('renamed のメニュー')).toBeFocused();
  await menu('メニュー', '設定');
  const minutes = p.getByLabel(/自動ロックまで/);
  await expect(minutes).toBeFocused();
  await key('ControlOrMeta+a');
  await p.keyboard.type('30');
  await key('Enter');
  await reach(p, p.getByRole('checkbox'));
  await key('Space');
  await expect
    .poll(() => sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings))
    .toMatchObject({ autoLockMinutes: 30, lockOnScreenLock: false });
  await activate(button('戻る'), true);
  await activate(button('ロック'), true);
  await expect(button('ロック解除')).toBeVisible();
});

test('画像を貼り付けて取り込める', async ({ panel, context }) => {
  await context.grantPermissions(['clipboard-write'], { origin: PAGE_ORIGIN });
  const fixture = await openFixture(context, 'white-200');
  await fixture.evaluate(async () => {
    const image = document.querySelector('img')!;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d')!.drawImage(image, 0, 0);
    const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
  });
  await panel.bringToFront();
  await panel.keyboard.press('ControlOrMeta+v');
  await expect(panel.getByRole('dialog', { name: '取り込み' })).toBeVisible();
  await expect(panel.locator('#import-issuer')).toHaveValue(E2E_ISSUER);
});

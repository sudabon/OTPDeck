import type { Page, Worker } from '@playwright/test';
import { PAGE_ORIGIN } from './constants';
import { addEntryViaUi } from './editHelpers';
import { expect, openFixture, test } from './fixtures';

async function setSeconds(panel: Page, seconds: number) {
  await panel.getByRole('button', { name: 'メニュー', exact: true }).click();
  await panel.getByRole('menuitem', { name: '設定' }).click();
  const field = panel.getByLabel(/クリップボードを自動消去/);
  await field.fill(String(seconds));
  await field.press('Enter');
  await expect
    .poll(() =>
      panel.evaluate(async () => {
        const { settings } = await chrome.storage.local.get('settings');
        return (settings as { clipboardClearSeconds: number })?.clipboardClearSeconds;
      }),
    )
    .toBe(seconds);
  await panel.getByRole('button', { name: '戻る' }).click();
}

function contexts(sw: Worker) {
  return sw.evaluate(() =>
    chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT] }),
  );
}

async function prepare(panel: Page) {
  const context = panel.context();
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: PAGE_ORIGIN });
  const other = await openFixture(context, 'white-200');
  await panel.bringToFront();
  await addEntryViaUi(panel, 'clear-test');
  const read = async () => {
    await other.bringToFront();
    return other.evaluate(() => navigator.clipboard.readText());
  };
  const copy = async (name = 'clear-test') => {
    await panel.bringToFront();
    await panel
      .getByTestId('folder-list')
      .getByRole('button', { name: name + ' のコードをコピー' })
      .click();
    await expect(panel.getByTestId('toast')).toHaveText('コピーしました: ' + name);
    return Date.now();
  };
  const at = async (start: number, ms: number) => {
    await other.waitForTimeout(Math.max(0, start + ms - Date.now()));
    return read();
  };
  return { other, read, copy, at };
}

test('0 秒では3回コピーしても文書を作らずコードが残る', async ({ panel, sw }) => {
  const { copy, at, read } = await prepare(panel);
  await copy();
  await copy();
  const start = await copy();
  const code = await read();
  expect(code).toMatch(/^\d{6}$/);
  expect(await at(start, 5000)).toBe(code);
  expect(await contexts(sw)).toHaveLength(0);
});

test('最後のコピーから数え直す', async ({ panel, sw }) => {
  const { copy, read } = await prepare(panel);
  await addEntryViaUi(panel, 'second');
  await setSeconds(panel, 3);
  await copy();
  await expect.poll(() => contexts(sw)).toHaveLength(1);
  const [first] = await contexts(sw);
  // 古いタイマーが破棄され、新しい文書で同じ秒数の予約が始まることを確認する。
  await copy('second');
  await expect
    .poll(async () => {
      const [current] = await contexts(sw);
      return (
        current && current.documentId !== first!.documentId && current.documentUrl?.endsWith('#s=3')
      );
    })
    .toBe(true);
  const second = await read();
  expect(second).toMatch(/^\d{6}$/);
  await expect.poll(read, { timeout: 6500 }).toBe('');
});

test('0秒に変更して再コピーしても元の予約で消去する', async ({ panel, sw }) => {
  const { copy, read } = await prepare(panel);
  await addEntryViaUi(panel, 'second');
  await setSeconds(panel, 5);
  await copy();
  await expect.poll(() => contexts(sw)).toHaveLength(1);
  const [first] = await contexts(sw);
  await setSeconds(panel, 0);
  await copy('second');
  expect(await read()).toMatch(/^\d{6}$/);
  expect((await contexts(sw))[0]?.documentId).toBe(first!.documentId);
  await expect.poll(read, { timeout: 7000 }).toBe('');
});

for (const action of ['パネルを閉じる', 'ロック', '0秒に変更', '別の内容をコピー']) {
  test(action + '操作の後も消去する', async ({ panel }) => {
    const { copy, read, other } = await prepare(panel);
    await setSeconds(panel, 2);
    await copy();
    if (action === 'パネルを閉じる') await panel.close();
    if (action === 'ロック')
      await panel.getByRole('button', { name: 'ロック', exact: true }).click();
    if (action === '0秒に変更') await setSeconds(panel, 0);
    if (action === '別の内容をコピー') {
      await other.bringToFront();
      await other.evaluate(() => navigator.clipboard.writeText('other text'));
    }
    await expect.poll(read, { timeout: 5000 }).toBe('');
  });
}

test.describe('自動消去の失敗', () => {
  test.use({ auditClipboard: 'fail' });
  test('パネルを閉じている間の消去失敗を次回表示時に通知する', async ({ panel, context, sw }) => {
    const url = panel.url();
    await panel.close();
    await sw.evaluate(() =>
      chrome.offscreen.createDocument({
        url: 'offscreen.html#s=1',
        reasons: [chrome.offscreen.Reason.CLIPBOARD],
        justification: '消去失敗の通知を確認する',
      }),
    );
    const pending = () =>
      sw.evaluate(
        async () => (await chrome.storage.session.get('clipboardClearFailed')).clipboardClearFailed,
      );
    await expect.poll(pending).toBe(true);
    const reopened = await context.newPage();
    await reopened.goto(url);
    await expect(reopened.getByRole('alert')).toContainText('手動で消去してください');
    expect(await pending()).toBe(true);
    await reopened.getByRole('button', { name: '自動消去の警告を閉じる' }).click();
    await expect(reopened.getByRole('alert')).toHaveCount(0);
    await expect.poll(pending).toBeUndefined();
  });
});

test.describe('消去時の情報の受け渡し', () => {
  test.use({ auditClipboard: true });
  test('コピー直後はコード、4秒後は空、文書には秒数だけを伝える', async ({
    panel,
    sw,
    extensionId,
  }) => {
    const { copy, read, at } = await prepare(panel);
    await setSeconds(panel, 2);
    await sw.evaluate(() => {
      const messages: unknown[] = [];
      Object.assign(globalThis, { messages });
      chrome.runtime.onMessage.addListener((message) => {
        messages.push(message);
      });
    });
    await panel.evaluate(() => {
      const audit: unknown[] = [];
      const channel = new BroadcastChannel('clipboard-audit');
      channel.onmessage = (event) => audit.push(event.data);
      Object.assign(window, { audit, channel });
    });
    const start = await copy();
    const code = await read();
    expect(code).toMatch(/^\d{6}$/);
    const url = 'chrome-extension://' + extensionId + '/offscreen.html#s=2';
    await expect.poll(async () => (await contexts(sw)).map((c) => c.documentUrl)).toEqual([url]);
    expect(await at(start, 4000)).toBe('');
    const audit = await panel.evaluate(() => (window as unknown as { audit: unknown[] }).audit);
    const messages = await sw.evaluate(
      () => (globalThis as unknown as { messages: unknown[] }).messages,
    );
    expect(audit).toContainEqual({ url });
    expect(audit).toContainEqual({ empty: true });
    for (const value of [code, 'clear-test', 'ホーム'])
      expect(JSON.stringify([audit, messages])).not.toContain(value);
  });
});

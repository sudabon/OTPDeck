import { E2E_ISSUER } from './constants';
import { addEntryViaUi, createFolderViaUi, getRowIdByName } from './editHelpers';
import { dragBox, expect, openFixture, startCapture, test, waitForOverlay } from './fixtures';

test('結果は範囲選択を始めたウィンドウのサイドパネルにだけ届く', async ({
  context,
  panel,
  sw,
  extensionId,
}) => {
  // 別のウィンドウにもサイドパネル（sidepanel.html）を開く。ロック解除の状態は共有される。
  const [other] = await Promise.all([
    context.waitForEvent('page'),
    sw.evaluate(
      (url) => chrome.windows.create({ url, focused: false }),
      `chrome-extension://${extensionId}/sidepanel.html`,
    ),
  ]);
  await expect(other.getByRole('searchbox', { name: '検索' })).toBeVisible();
  const [a, b] = await Promise.all(
    [panel, other].map((p) => p.evaluate(async () => (await chrome.windows.getCurrent()).id)),
  );
  expect(a).not.toBe(b);

  const page = await openFixture(context, 'white-200');
  await startCapture(panel);
  await waitForOverlay(page);
  await expect(
    panel.getByRole('status').filter({ hasText: 'ページ上でQRコードを囲んでください' }),
  ).toBeVisible();
  const delivered = other.evaluate(
    () =>
      new Promise<number>((resolve) => {
        chrome.runtime.onMessage.addListener(function onMessage(message) {
          if (message.type !== 'QR_CAPTURED') return;
          chrome.runtime.onMessage.removeListener(onMessage);
          resolve(message.windowId);
        });
      }),
  );
  await dragBox(page, (await page.locator('#qr').boundingBox())!, 4);

  await expect(panel.getByRole('dialog', { name: '取り込み' })).toBeVisible();
  await expect(panel.locator('#import-issuer')).toHaveValue(E2E_ISSUER);
  expect(await delivered).toBe(a);
  await expect(other.getByRole('dialog', { name: '取り込み' })).toHaveCount(0);
  await expect(other.getByTestId('qr-capture-banner')).toHaveCount(0);
});

test('2つのウィンドウで名前変更・移動・設定変更が開き直さずに反映される', async ({
  context,
  panel,
  sw,
  extensionId,
  dpr,
}) => {
  test.skip(dpr !== 1, 'DPR-independent sync E2E');

  await createFolderViaUi(panel, '移動先フォルダ');
  await addEntryViaUi(panel, '同期対象');
  const folderId = await getRowIdByName(panel, '移動先フォルダ');
  const entryId = await getRowIdByName(panel, '同期対象');

  const [other] = await Promise.all([
    context.waitForEvent('page'),
    sw.evaluate(
      (url) => chrome.windows.create({ url, focused: false }),
      `chrome-extension://${extensionId}/sidepanel.html`,
    ),
  ]);
  await expect(other.getByRole('searchbox', { name: '検索' })).toBeVisible();
  const [winA, winB] = await Promise.all(
    [panel, other].map((p) => p.evaluate(async () => (await chrome.windows.getCurrent()).id)),
  );
  expect(winA).not.toBe(winB);

  await expect(other.getByTestId(`entry-row-${entryId}`)).toContainText('同期対象');

  // 1. 名前変更がもう片方のウィンドウに開き直さずに反映される
  await panel.getByTestId(`row-menu-button-${entryId}`).click();
  await panel.getByRole('menuitem', { name: '名前を変更' }).click();
  await panel.getByTestId('rename-input').fill('変更後エントリ');
  await panel.getByTestId('rename-input').press('Enter');
  await expect(other.getByTestId(`entry-row-${entryId}`)).toContainText('変更後エントリ');

  // 2. 移動がもう片方のウィンドウに開き直さずに反映される
  await panel.getByTestId(`row-menu-button-${entryId}`).click();
  await panel.getByRole('menuitem', { name: '移動…' }).click();
  await panel.getByTestId(`folder-picker-item-${folderId}`).click();
  await panel.getByRole('button', { name: '選択' }).click();
  await expect(other.getByTestId(`entry-row-${entryId}`)).toHaveCount(0);
  await expect(other.getByTestId(`folder-row-${folderId}`).getByTestId('entry-count')).toHaveText(
    '1',
  );

  // 3. 設定変更がもう片方の開いたままの設定画面に反映される
  await other.getByRole('button', { name: 'メニュー', exact: true }).click();
  await other.getByRole('menuitem', { name: '設定' }).click();
  await expect(other.getByLabel(/自動ロックまで/)).toHaveValue('15');
  await expect(other.getByRole('checkbox')).toBeChecked();

  await panel.getByRole('button', { name: 'メニュー', exact: true }).click();
  await panel.getByRole('menuitem', { name: '設定' }).click();
  await panel.getByLabel(/自動ロックまで/).fill('45');
  await panel.getByLabel(/自動ロックまで/).press('Enter');
  await panel.getByRole('checkbox').uncheck();
  await panel.getByLabel(/クリップボードを自動消去/).fill('20');
  await panel.getByLabel(/クリップボードを自動消去/).press('Enter');
  await panel.getByLabel('1段目').fill('プロダクト');
  await panel.getByLabel('1段目').press('Enter');

  await expect(other.getByLabel(/自動ロックまで/)).toHaveValue('45');
  await expect(other.getByRole('checkbox')).not.toBeChecked();
  await expect(other.getByLabel(/クリップボードを自動消去/)).toHaveValue('20');
  await expect(other.getByLabel('1段目')).toHaveValue('プロダクト');
});

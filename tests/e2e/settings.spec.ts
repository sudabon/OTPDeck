import { test, expect } from './fixtures';
import type { VaultBlob } from '../../src/crypto/vaultCrypto';
import { addEntryViaUi } from './editHelpers';

test('すべての設定を変更してもボールトの rev と暗号文は変わらない', async ({ panel, sw }) => {
  const read = () =>
    sw.evaluate(async () => {
      const { vault } = (await chrome.storage.local.get('vault')) as { vault: VaultBlob };
      return { rev: vault.rev, ct: vault.data.ct };
    });
  const before = await read();
  expect(before.rev).toBeDefined();
  expect(before.ct).toBeTruthy();
  await panel.getByRole('button', { name: 'メニュー', exact: true }).click();
  await panel.getByRole('menuitem', { name: '設定' }).click();
  await panel.getByRole('checkbox').uncheck();
  for (const [i, value] of ['30', '45', '10', '事業', '区分', '役割'].entries()) {
    const input = panel.getByRole('textbox').nth(i);
    await input.fill(value);
    await input.press('Tab');
  }
  await expect
    .poll(() => sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings))
    .toEqual({
      autoLockMinutes: 30,
      lockOnScreenLock: false,
      clipboardClearSeconds: 45,
      showNextCodeWithinSeconds: 10,
      levelLabels: ['事業', '区分', '役割'],
    });
  expect(await read()).toEqual(before);
});

test('残り10秒で次のコードを表示する変更がすぐに反映される', async ({ panel }) => {
  await addEntryViaUi(panel, 'sample');
  await panel.clock.setFixedTime(new Date('2026-01-01T00:00:20Z'));
  await expect(panel.getByTestId('countdown-ring')).toHaveAttribute('data-remaining', '10');
  await expect(panel.getByTestId('next-code-button')).toHaveCount(0);
  await panel.getByRole('button', { name: 'メニュー', exact: true }).click();
  await panel.getByRole('menuitem', { name: '設定' }).click();
  const input = panel.getByLabel(/次のコード/);
  await input.fill('10');
  await input.press('Enter');
  await panel.getByRole('button', { name: '戻る' }).click();
  await expect(panel.getByTestId('next-code-button')).toBeVisible();
});

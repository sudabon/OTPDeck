import { test, expect, drag } from './fixtures';
import {
  addEntryViaUi,
  createFolderViaUi,
  getFolderListNames,
  getRowIdByName,
  setEditMode,
} from './editHelpers';

test('ドラッグとキー操作で並び順と移動先の親が一致する', async ({ panel }) => {
  await createFolderViaUi(panel, 'Work');
  await addEntryViaUi(panel, 'first');
  await addEntryViaUi(panel, 'second');
  await setEditMode(panel, true);
  const names = () => getFolderListNames(panel);
  const key = (k: string) => panel.keyboard.press(k);
  const id = await getRowIdByName(panel, 'second');
  const folder = await getRowIdByName(panel, 'Work');
  const first = await getRowIdByName(panel, 'first');
  async function drop(target: string) {
    const from = (await panel.getByTestId('drag-handle-' + id).boundingBox())!;
    const to = (await panel.getByTestId(target).boundingBox())!;
    await drag(
      panel,
      { x: from.x + from.width / 2, y: from.y + from.height / 2 },
      { x: to.x + to.width / 2, y: to.y + to.height / 2 },
    );
  }
  async function focusSecond() {
    await key('Escape');
    for (let i = 0; i < 3; i++) await key('ArrowDown');
    await expect(panel.getByRole('button', { name: 'second のコードをコピー' })).toBeFocused();
  }
  const initial = await names();
  // ドラッグ終了から Enter までにタイマーが進まない場合も、操作を取り消せること。
  await panel.clock.install();
  await panel.clock.pauseAt(Date.now() + 1_000);
  await drop('entry-row-' + first);
  await expect.poll(names).toEqual(['Work', 'second', 'first']);
  const reordered = await names();
  await panel.getByRole('button', { name: '元に戻す' }).press('Enter');
  await panel.clock.resume();
  await expect.poll(names).toEqual(initial);
  await focusSecond();
  await key('Alt+ArrowUp');
  await expect.poll(names).toEqual(reordered);
  await panel.getByRole('button', { name: '元に戻す' }).press('Enter');
  await expect.poll(names).toEqual(initial);

  const parent = panel.getByTestId('folder-row-' + folder);
  await drop('folder-row-' + folder);
  await expect.poll(names).toEqual(['Work', 'first']);
  await expect(parent.getByTestId('entry-count')).toHaveText('1');
  const moved = await names();
  await panel.getByRole('button', { name: '元に戻す' }).press('Enter');
  await expect.poll(names).toEqual(initial);
  await focusSecond();
  await key('Shift+F10');
  await expect(panel.getByRole('menuitem', { name: '名前を変更' })).toBeFocused();
  await key('ArrowDown');
  await key('Enter');
  const picker = panel.getByRole('dialog', { name: 'フォルダを選択' });
  for (const target of [
    picker.getByTestId('folder-picker-item-' + folder),
    picker.getByRole('button', { name: '選択', exact: true }),
  ]) {
    await expect(target).toBeVisible();
    for (let i = 0; i < 10 && !(await target.evaluate((el) => el === document.activeElement)); i++)
      await key('Tab');
    await expect(target).toBeFocused();
    await key('Enter');
  }
  await expect.poll(names).toEqual(moved);
  await expect(parent.getByTestId('entry-count')).toHaveText('1');
  await key('Escape');
  await key('ArrowDown');
  await key('ArrowRight');
  await expect.poll(names).toEqual(['second']);
});

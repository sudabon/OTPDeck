import { E2E_PASSWORD } from './constants';
import { expect, test } from './fixtures';
import {
  UNDO_SHORTCUT,
  addEntryViaUi,
  createFolderViaUi,
  getFolderListNames,
  getRowIdByName,
  getVaultRev,
  openSecondPanelTab,
  setEditMode,
  waitForVaultWrites,
} from './editHelpers';

test.describe('元に戻す・他ウィンドウとの整合・交互編集 (9.1, 9.3–9.6, 10.1–10.3)', () => {
  test.beforeEach(({ dpr }) => {
    test.skip(dpr !== 1, 'DPR-independent edit E2E');
  });

  test('完全削除の確認中に別パネルで復元・再削除されたフォルダの中身を保つ', async ({
    panel,
    context,
    extensionId,
    sw,
  }) => {
    await createFolderViaUi(panel, 'Work');
    const id = await getRowIdByName(panel, 'Work');
    const other = await openSecondPanelTab(context, extensionId);
    const moveToTrash = async () => {
      await other.getByTestId(`row-menu-button-${id}`).click();
      await other.getByRole('menuitem', { name: '削除' }).click();
      await other.getByRole('button', { name: 'ゴミ箱に移動' }).click();
      await expect(other.getByTestId(`folder-row-${id}`)).toHaveCount(0);
    };
    await moveToTrash();
    await panel.getByRole('button', { name: 'メニュー', exact: true }).click();
    await panel.getByRole('menuitem', { name: 'ゴミ箱' }).click();
    await panel.getByRole('button', { name: '完全削除' }).click();
    await other.getByRole('button', { name: 'メニュー', exact: true }).click();
    await other.getByRole('menuitem', { name: 'ゴミ箱' }).click();
    await other.getByRole('button', { name: '復元' }).click();
    await other.getByRole('button', { name: '戻る' }).click();
    await other.getByRole('button', { name: 'Work を開く' }).click();
    await addEntryViaUi(other, 'added');
    await other.getByRole('button', { name: 'ホーム' }).click();
    await moveToTrash();
    const rev = await getVaultRev(sw);
    await panel.getByLabel('マスターパスワード').fill(E2E_PASSWORD);
    await panel.getByTestId('password-prompt-submit').click();
    await expect(panel.getByTestId('toast')).toContainText('もう一度確認');
    expect(await getVaultRev(sw)).toBe(rev);
    await panel.getByRole('button', { name: '復元' }).click();
    await panel.getByRole('button', { name: '戻る' }).click();
    await panel.getByRole('button', { name: 'Work を開く' }).click();
    await expect(panel.getByTestId('folder-list')).toContainText('added');
  });

  test('9.1 & 9.5 & 9.6 6秒トースト・次の操作で置換・ロック破棄・ストレージ非保存・作成フォルダ内からのUndoで親へ戻る', async ({
    panel,
    sw,
  }) => {
    await createFolderViaUi(panel, 'フォルダ1');
    await createFolderViaUi(panel, 'フォルダ2');
    await addEntryViaUi(panel, 'item1');

    const f1 = await getRowIdByName(panel, 'フォルダ1');
    const f2 = await getRowIdByName(panel, 'フォルダ2');
    const item1 = await getRowIdByName(panel, 'item1');

    // 9.1 移動後に「移動しました [元に戻す]」が出て、表示中に名前変更すると置き換わり、元に戻す対象が名前変更になる
    await panel.getByTestId(`row-menu-button-${item1}`).click();
    await panel.getByRole('menuitem', { name: '移動…' }).click();
    await panel.getByTestId(`folder-picker-item-${f1}`).click();
    await panel.getByRole('button', { name: '選択' }).click();
    await expect(panel.getByTestId('toast')).toContainText('移動しました');
    await expect(panel.getByRole('button', { name: '元に戻す' })).toBeVisible();

    // 9.5 移動直後に local / session ストレージに undo 用キーや値が無いことを確認
    const storageDump = await sw.evaluate(async () => {
      const local = await chrome.storage.local.get(null);
      const session = await chrome.storage.session.get(null);
      return { localKeys: Object.keys(local), sessionKeys: Object.keys(session) };
    });
    expect(storageDump.localKeys.some((k) => /undo/i.test(k))).toBe(false);
    expect(storageDump.sessionKeys.some((k) => /undo/i.test(k))).toBe(false);

    // トースト表示中にフォルダ2を名前変更 → トーストが置換される
    await panel.getByTestId(`row-menu-button-${f2}`).click();
    await panel.getByRole('menuitem', { name: '名前を変更' }).click();
    await panel.getByTestId('rename-input').fill('フォルダ2改');
    await panel.getByTestId('rename-input').press('Enter');
    await expect(panel.getByTestId('toast')).toContainText('名前を変更しました');

    // 元に戻す → 名前変更だけが戻り、item1 の移動はそのまま
    await panel.getByRole('button', { name: '元に戻す' }).click();
    await expect(panel.getByTestId('folder-list')).toContainText('フォルダ2');
    await expect(panel.getByTestId(`entry-row-${item1}`)).toHaveCount(0);

    // 6秒後にトーストが消えることを確認
    await panel.getByTestId(`row-menu-button-${f2}`).click();
    await panel.getByRole('menuitem', { name: '名前を変更' }).click();
    await panel.getByTestId('rename-input').fill('フォルダ2再');
    await panel.getByTestId('rename-input').press('Enter');
    await expect(panel.getByTestId('toast')).toContainText('名前を変更しました');
    await expect(panel.getByTestId('toast')).toHaveCount(0, { timeout: 8500 });

    // 9.6 フォルダを作成して開き、その中から作成を元に戻すと親フォルダ（ホーム）の一覧に戻る
    await createFolderViaUi(panel, '一時フォルダ');
    await panel.getByRole('button', { name: '一時フォルダ を開く' }).click();
    await expect(panel.getByText('このフォルダは空です')).toBeVisible();
    await panel.getByRole('button', { name: '元に戻す' }).click();
    await expect(panel.getByTestId(`folder-row-${f1}`)).toBeVisible();

    // 9.5 移動 → ロック → ロック解除後は Cmd/Ctrl+Z で戻らない
    await panel.getByTestId(`row-menu-button-${f2}`).click();
    await panel.getByRole('menuitem', { name: '移動…' }).click();
    await panel.getByTestId(`folder-picker-item-${f1}`).click();
    await panel.getByRole('button', { name: '選択' }).click();
    await expect(panel.getByTestId(`folder-row-${f2}`)).toHaveCount(0);

    await panel.getByRole('button', { name: 'ロック' }).click();
    await expect(panel.getByRole('button', { name: 'ロック解除' })).toBeVisible();
    await panel.getByLabel('マスターパスワード', { exact: true }).fill(E2E_PASSWORD);
    await panel.getByRole('button', { name: 'ロック解除' }).click();
    await expect(panel.getByRole('searchbox', { name: '検索' })).toBeVisible();
    await expect(panel.getByTestId('toast')).toHaveCount(0);

    await setEditMode(panel, true);
    await panel.keyboard.press(UNDO_SHORTCUT);
    await waitForVaultWrites(panel);
    await expect(panel.getByTestId(`folder-row-${f2}`)).toHaveCount(0);
  });

  test('9.3 & 9.4 コピー後のデバウンス保存を挟んでも元に戻せ、他タブ変更・取り込み後は OUTDATED になる', async ({
    context,
    panel,
    extensionId,
    sw,
  }) => {
    await createFolderViaUi(panel, 'dest');
    await addEntryViaUi(panel, 'mover');
    await addEntryViaUi(panel, 'copiedA');
    await addEntryViaUi(panel, 'copiedB');

    const destId = await getRowIdByName(panel, 'dest');
    const moverId = await getRowIdByName(panel, 'mover');

    // 先に copiedA をコピーして最近使ったを作り、デバウンスを待たず移動へ
    await panel.getByRole('button', { name: 'copiedA のコードをコピー' }).click();
    await panel.getByRole('button', { name: 'dest を開く' }).click();
    await panel.getByRole('button', { name: 'ホーム' }).click();
    await expect(panel.getByTestId('recent-list')).toContainText('copiedA');

    // 9.4 移動 → 編集モード OFF → copiedB をコピー → 5秒デバウンス保存 → 編集モード ON → Cmd/Ctrl+Z
    await setEditMode(panel, true);
    await panel.getByTestId(`row-menu-button-${moverId}`).click();
    await panel.getByRole('menuitem', { name: '移動…' }).click();
    await panel.getByTestId(`folder-picker-item-${destId}`).click();
    await panel.getByRole('button', { name: '選択' }).click();
    await expect(panel.getByTestId(`entry-row-${moverId}`)).toHaveCount(0);

    await setEditMode(panel, false);
    const revBeforeCopySave = await getVaultRev(sw);
    await panel.getByRole('button', { name: 'copiedB のコードをコピー' }).click();
    // 5秒のデバウンス保存が完了して rev が増えるまで待つ
    await expect
      .poll(() => getVaultRev(sw), { timeout: 10_000 })
      .toBeGreaterThan(revBeforeCopySave);

    await setEditMode(panel, true);
    await panel.keyboard.press(UNDO_SHORTCUT);
    await expect(panel.getByTestId('toast')).toContainText('元に戻しました');
    await expect(panel.getByTestId(`entry-row-${moverId}`)).toBeVisible();

    // ホームに入り直して「最近使った」の先頭が copiedB のままであることを確認
    await setEditMode(panel, false);
    await panel.getByRole('button', { name: 'dest を開く' }).click();
    await panel.getByRole('button', { name: 'ホーム' }).click();
    const firstRecent = panel.getByTestId('recent-list').getByTestId('entry-name').first();
    await expect(firstRecent).toHaveText('copiedB');

    // 9.3 (a) 同じタブで移動 → 取り込み → Cmd/Ctrl+Z で「ほかの変更が保存されたため元に戻せません」
    await panel.getByTestId(`row-menu-button-${moverId}`).click();
    await panel.getByRole('menuitem', { name: '移動…' }).click();
    await panel.getByTestId(`folder-picker-item-${destId}`).click();
    await panel.getByRole('button', { name: '選択' }).click();
    await expect(panel.getByTestId(`entry-row-${moverId}`)).toHaveCount(0);

    await addEntryViaUi(panel, 'importedNew');
    await setEditMode(panel, true);
    await panel.keyboard.press(UNDO_SHORTCUT);
    await expect(panel.getByTestId('toast')).toContainText(
      'ほかの変更が保存されたため元に戻せません',
    );
    await expect(panel.getByTestId(`entry-row-${moverId}`)).toHaveCount(0);
    await expect(panel.getByTestId('folder-list')).toContainText('importedNew');

    // 9.3 (b) 2つのタブ: A の移動 → B の名前変更 → A の元に戻す → 変わらずメッセージが出る
    const tabB = await openSecondPanelTab(context, extensionId);
    const copiedAId = await getRowIdByName(panel, 'copiedA');
    const copiedBId = await getRowIdByName(panel, 'copiedB');

    await panel.getByTestId('folder-list').getByTestId(`row-menu-button-${copiedAId}`).click();
    await panel.getByRole('menuitem', { name: '移動…' }).click();
    await panel.getByTestId(`folder-picker-item-${destId}`).click();
    await panel.getByRole('button', { name: '選択' }).click();
    await expect(panel.getByRole('button', { name: '元に戻す' })).toBeVisible();

    await tabB.getByTestId('folder-list').getByTestId(`row-menu-button-${copiedBId}`).click();
    await tabB.getByRole('menuitem', { name: '名前を変更' }).click();
    await tabB.getByTestId('rename-input').fill('copiedB-tabB');
    await tabB.getByTestId('rename-input').press('Enter');
    await expect(tabB.getByTestId('folder-list')).toContainText('copiedB-tabB');

    await panel.getByRole('button', { name: '元に戻す' }).click();
    await expect(panel.getByTestId('toast')).toContainText(
      'ほかの変更が保存されたため元に戻せません',
    );
    await expect(panel.getByTestId('folder-list')).toContainText('copiedB-tabB');
    await expect(
      panel.getByTestId('folder-list').getByTestId(`entry-row-${copiedAId}`),
    ).toHaveCount(0);
  });

  test('10.1 & 10.2 & 10.3 他ウィンドウとの選択/ドラッグ整合・移動先削除のエラー表示・交互編集', async ({
    context,
    panel,
    extensionId,
    sw,
  }) => {
    await createFolderViaUi(panel, 'targetDir');
    await addEntryViaUi(panel, 'entry1');
    await addEntryViaUi(panel, 'entry2');
    await addEntryViaUi(panel, 'entry3');

    const targetDirId = await getRowIdByName(panel, 'targetDir');
    const entry1Id = await getRowIdByName(panel, 'entry1');
    const entry2Id = await getRowIdByName(panel, 'entry2');
    const entry3Id = await getRowIdByName(panel, 'entry3');

    const tabB = await openSecondPanelTab(context, extensionId);

    // 10.1 (a) B で2件選択中に A で1件をゴミ箱に入れる → B が「1件選択」になる
    await setEditMode(tabB, true);
    await tabB.getByTestId(`select-${entry1Id}`).click();
    await tabB.getByTestId(`select-${entry2Id}`).click();
    await expect(tabB.getByTestId('selection-count')).toHaveText('2件選択');

    await panel.getByTestId(`row-menu-button-${entry1Id}`).click();
    await panel.getByRole('menuitem', { name: '削除' }).click();
    await panel.getByRole('alertdialog').getByRole('button', { name: 'ゴミ箱に移動' }).click();

    await expect(tabB.getByTestId('selection-count')).toHaveText('1件選択');
    await tabB.getByRole('button', { name: '選択解除' }).click();

    // 10.1 (b) B で entry2 をドラッグ中に A で entry2 をゴミ箱に入れる → B のドロップで何も起きずトーストも出ない
    const dragHandle2 = (await tabB.getByTestId(`drag-handle-${entry2Id}`).boundingBox())!;
    const targetBox = (await tabB.getByTestId(`folder-row-${targetDirId}`).boundingBox())!;
    await tabB.mouse.move(
      dragHandle2.x + dragHandle2.width / 2,
      dragHandle2.y + dragHandle2.height / 2,
    );
    await tabB.mouse.down();
    await tabB.mouse.move(
      dragHandle2.x + dragHandle2.width / 2,
      dragHandle2.y + dragHandle2.height / 2 - 10,
      { steps: 3 },
    );
    await expect(tabB.getByTestId('drag-overlay')).toBeVisible();

    await panel.getByTestId(`row-menu-button-${entry2Id}`).click();
    await panel.getByRole('menuitem', { name: '削除' }).click();
    await panel.getByRole('alertdialog').getByRole('button', { name: 'ゴミ箱に移動' }).click();
    await expect(tabB.getByTestId(`entry-row-${entry2Id}`)).toHaveCount(0);

    const revBeforeDrop = await getVaultRev(sw);
    await tabB.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, {
      steps: 4,
    });
    await tabB.mouse.up();
    await expect(tabB.getByTestId('drag-overlay')).toHaveCount(0);
    await waitForVaultWrites(tabB);
    expect(await getVaultRev(sw)).toBe(revBeforeDrop);
    await expect(tabB.getByTestId('toast')).toHaveCount(0);

    // 10.2 B の移動先ダイアログで targetDir を選択中に A で targetDir をゴミ箱に入れ、B で確定 → エラー＆rev不変
    await tabB.getByTestId(`row-menu-button-${entry3Id}`).click();
    await tabB.getByRole('menuitem', { name: '移動…' }).click();
    await tabB.getByTestId(`folder-picker-item-${targetDirId}`).click();

    await panel.getByTestId(`row-menu-button-${targetDirId}`).click();
    await panel.getByRole('menuitem', { name: '削除' }).click();
    await panel.getByRole('alertdialog').getByRole('button', { name: 'ゴミ箱に移動' }).click();
    await expect(panel.getByTestId(`folder-row-${targetDirId}`)).toHaveCount(0);

    const revBeforeConfirm = await getVaultRev(sw);
    await tabB
      .getByRole('dialog', { name: 'フォルダを選択' })
      .getByRole('button', { name: '選択' })
      .click();
    await expect(tabB.getByTestId('toast')).toContainText(
      '対象が見つかりません。他のウィンドウで変更された可能性があります',
    );
    expect(await getVaultRev(sw)).toBe(revBeforeConfirm);

    // 10.3 2つのタブで交互に編集: A 移動 → B 名前変更 → A フォルダ作成 → B ゴミ箱削除 → A 復元
    await createFolderViaUi(panel, 'boxA');
    await addEntryViaUi(panel, 'entryX');
    await addEntryViaUi(panel, 'entryY');
    await addEntryViaUi(panel, 'entryDel');

    const boxAId = await getRowIdByName(panel, 'boxA');
    const entryXId = await getRowIdByName(panel, 'entryX');
    const entryYId = await getRowIdByName(panel, 'entryY');
    const entryDelId = await getRowIdByName(panel, 'entryDel');

    // (1) A: entryX を boxA へ移動
    await panel.getByTestId(`row-menu-button-${entryXId}`).click();
    await panel.getByRole('menuitem', { name: '移動…' }).click();
    await panel.getByTestId(`folder-picker-item-${boxAId}`).click();
    await panel.getByRole('button', { name: '選択' }).click();
    await expect(panel.getByTestId(`entry-row-${entryXId}`)).toHaveCount(0);

    // (2) B: entryY を entryY-renamed に名前変更
    await tabB.getByTestId(`row-menu-button-${entryYId}`).click();
    await tabB.getByRole('menuitem', { name: '名前を変更' }).click();
    await tabB.getByTestId('rename-input').fill('entryY-renamed');
    await tabB.getByTestId('rename-input').press('Enter');
    await expect(tabB.getByTestId('folder-list')).toContainText('entryY-renamed');

    // (3) A: folderZ を作成
    await createFolderViaUi(panel, 'folderZ');

    // (4) B: entryDel をゴミ箱へ削除
    await tabB.getByTestId(`row-menu-button-${entryDelId}`).click();
    await tabB.getByRole('menuitem', { name: '削除' }).click();
    await tabB.getByRole('alertdialog').getByRole('button', { name: 'ゴミ箱に移動' }).click();
    await expect(tabB.getByTestId(`entry-row-${entryDelId}`)).toHaveCount(0);

    // (5) A: entryDel をゴミ箱から復元
    await panel.getByRole('button', { name: 'メニュー', exact: true }).click();
    await panel.getByRole('menuitem', { name: 'ゴミ箱' }).click();
    await panel
      .getByTestId(`trash-row-${entryDelId}`)
      .getByRole('button', { name: '復元' })
      .click();
    await panel.getByRole('button', { name: '戻る' }).click();

    // 両方のタブに全変更が残っていることを確認
    for (const p of [panel, tabB]) {
      await expect
        .poll(() => getFolderListNames(p))
        .toEqual(expect.arrayContaining(['boxA', 'entryY-renamed', 'folderZ', 'entryDel']));
      await expect(p.getByTestId(`folder-row-${boxAId}`).getByTestId('entry-count')).toHaveText(
        '1',
      );
    }
  });
});

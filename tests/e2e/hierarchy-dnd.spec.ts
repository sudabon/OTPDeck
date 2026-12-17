import { expect, test } from './fixtures';
import {
  addEntryViaUi,
  createFolderViaUi,
  getFolderListNames,
  getRowIdByName,
  getVaultRev,
  setEditMode,
  waitForVaultWrites,
} from './editHelpers';

test.describe('DnD 並べ替え・別階層移動・無効ドロップ先・自動展開・キーボードドラッグ (6.1, 6.3–6.6)', () => {
  test.beforeEach(({ dpr }) => {
    test.skip(dpr !== 1, 'DPR-independent edit E2E');
  });

  test('6.1 5pxではドラッグ開始せず、6px以上で開始し、3番目の行を先頭へ並べ替える', async ({
    panel,
  }) => {
    await addEntryViaUi(panel, 'first');
    await addEntryViaUi(panel, 'second');
    await addEntryViaUi(panel, 'third');
    await setEditMode(panel, true);

    expect(await getFolderListNames(panel)).toEqual(['first', 'second', 'third']);

    const thirdId = await getRowIdByName(panel, 'third');
    const firstId = await getRowIdByName(panel, 'first');
    const handle3 = (await panel.getByTestId(`drag-handle-${thirdId}`).boundingBox())!;

    // 5px 未満（5px移動）ではドラッグが始まらない
    await panel.mouse.move(handle3.x + handle3.width / 2, handle3.y + handle3.height / 2);
    await panel.mouse.down();
    await panel.mouse.move(handle3.x + handle3.width / 2, handle3.y + handle3.height / 2 - 5, {
      steps: 2,
    });
    await expect(panel.getByTestId('drag-overlay')).toHaveCount(0);
    await panel.mouse.up();
    expect(await getFolderListNames(panel)).toEqual(['first', 'second', 'third']);

    // 6px 以上動かすとドラッグが始まり DragOverlay が表示され、先頭へ並べ替えられる
    const row1 = (await panel.getByTestId(`entry-row-${firstId}`).boundingBox())!;
    await panel.mouse.move(handle3.x + handle3.width / 2, handle3.y + handle3.height / 2);
    await panel.mouse.down();
    await panel.mouse.move(handle3.x + handle3.width / 2, handle3.y + handle3.height / 2 - 10, {
      steps: 3,
    });
    await expect(panel.getByTestId('drag-overlay')).toBeVisible();
    await panel.mouse.move(row1.x + row1.width / 2, row1.y + 4, { steps: 6 });
    await panel.mouse.up();

    await expect.poll(() => getFolderListNames(panel)).toEqual(['third', 'first', 'second']);
  });

  test('6.3 フォルダ行の中央50%へのドロップ、上端25%での並べ替え、パンくずへのドロップ', async ({
    panel,
  }) => {
    await createFolderViaUi(panel, 'サービスA');
    await panel.getByRole('button', { name: 'サービスA を開く' }).click();
    await createFolderViaUi(panel, 'stg');
    await addEntryViaUi(panel, 'admin');
    await addEntryViaUi(panel, 'viewer');
    await setEditMode(panel, true);

    const stgId = await getRowIdByName(panel, 'stg');
    const adminId = await getRowIdByName(panel, 'admin');
    const viewerId = await getRowIdByName(panel, 'viewer');

    // 1. viewer を stg 行の上端25%以内へドロップ → フォルダ内に入らず直前へ並べ替え
    const viewerHandle = (await panel.getByTestId(`drag-handle-${viewerId}`).boundingBox())!;
    const stgRow = (await panel.getByTestId(`folder-row-${stgId}`).boundingBox())!;
    await panel.mouse.move(
      viewerHandle.x + viewerHandle.width / 2,
      viewerHandle.y + viewerHandle.height / 2,
    );
    await panel.mouse.down();
    await panel.mouse.move(
      viewerHandle.x + viewerHandle.width / 2,
      viewerHandle.y + viewerHandle.height / 2 - 10,
      { steps: 3 },
    );
    await panel.mouse.move(stgRow.x + stgRow.width / 2, stgRow.y + 3, { steps: 6 });
    await panel.mouse.up();
    await expect.poll(() => getFolderListNames(panel)).toEqual(['viewer', 'stg', 'admin']);

    // 2. admin を stg 行の中央50%へドロップ → stg の中の末尾に入り配下エントリ数が 1 になる
    const adminHandle = (await panel.getByTestId(`drag-handle-${adminId}`).boundingBox())!;
    const stgRow2 = (await panel.getByTestId(`folder-row-${stgId}`).boundingBox())!;
    await panel.mouse.move(
      adminHandle.x + adminHandle.width / 2,
      adminHandle.y + adminHandle.height / 2,
    );
    await panel.mouse.down();
    await panel.mouse.move(
      adminHandle.x + adminHandle.width / 2,
      adminHandle.y + adminHandle.height / 2 - 10,
      { steps: 3 },
    );
    await panel.mouse.move(stgRow2.x + stgRow2.width / 2, stgRow2.y + stgRow2.height / 2, {
      steps: 6,
    });
    await panel.mouse.up();

    await expect.poll(() => getFolderListNames(panel)).toEqual(['viewer', 'stg']);
    await expect(panel.getByTestId(`folder-row-${stgId}`).getByTestId('entry-count')).toHaveText(
      '1',
    );

    // 3. stg を開き、中の admin をパンくず「サービスA」へドロップ → サービスA 直下の末尾へ移る
    await panel.getByTestId(`folder-open-${stgId}`).click();
    await expect.poll(() => getFolderListNames(panel)).toEqual(['admin']);

    const adminHandleInStg = (await panel.getByTestId(`drag-handle-${adminId}`).boundingBox())!;
    const crumbServiceA = (await panel
      .getByRole('button', { name: 'サービスA', exact: true })
      .boundingBox())!;
    await panel.mouse.move(
      adminHandleInStg.x + adminHandleInStg.width / 2,
      adminHandleInStg.y + adminHandleInStg.height / 2,
    );
    await panel.mouse.down();
    await panel.mouse.move(
      adminHandleInStg.x + adminHandleInStg.width / 2,
      adminHandleInStg.y + adminHandleInStg.height / 2 - 10,
      { steps: 3 },
    );
    await panel.mouse.move(
      crumbServiceA.x + crumbServiceA.width / 2,
      crumbServiceA.y + crumbServiceA.height / 2,
      { steps: 6 },
    );
    await panel.mouse.up();

    await expect(panel.getByText('このフォルダは空です')).toBeVisible();
    // ドロップ直後は PointerSensor がクリックを抑止するので、移動先の表示を確認する。
    await expect(async () => {
      await panel.getByRole('button', { name: 'サービスA', exact: true }).click({ timeout: 500 });
      expect(await getFolderListNames(panel)).toEqual(['viewer', 'stg', 'admin']);
    }).toPass({ timeout: 5000 });
  });

  test('6.4 & 6.5 無効ドロップ先（薄表示・ツールチップ・rev不変・自動展開しない）と800ms自動展開', async ({
    panel,
    sw,
  }) => {
    // 構造:
    // - サービスA (depth 1) -> prod (depth 2)
    // - サービスB (depth 1) -> sub1 (depth 2) -> sub2 (depth 3)
    // - deepMovable (depth 1) -> child (depth 2) [height 2]
    // - admin (root entry)
    await createFolderViaUi(panel, 'サービスA');
    await panel.getByRole('button', { name: 'サービスA を開く' }).click();
    await createFolderViaUi(panel, 'prod');
    await panel.getByRole('button', { name: 'ホーム' }).click();

    await createFolderViaUi(panel, 'サービスB');
    await panel.getByRole('button', { name: 'サービスB を開く' }).click();
    await createFolderViaUi(panel, 'sub1');
    await panel.getByRole('button', { name: 'sub1 を開く' }).click();
    await createFolderViaUi(panel, 'sub2');
    await panel.getByRole('button', { name: 'ホーム' }).click();

    await createFolderViaUi(panel, 'deepMovable');
    await panel.getByRole('button', { name: 'deepMovable を開く' }).click();
    await createFolderViaUi(panel, 'child');
    await panel.getByRole('button', { name: 'ホーム' }).click();

    await addEntryViaUi(panel, 'admin');

    // サービスB の中（深さ2の sub1 の隣）へ移動して、高さ2の deepMovable を sub1（深さ2）へ重ねる → 深さ上限超過！
    // まず deepMovable を サービスB へ移動してから確認する
    await setEditMode(panel, true);
    const serviceAId = await getRowIdByName(panel, 'サービスA');
    const serviceBId = await getRowIdByName(panel, 'サービスB');
    const deepId = await getRowIdByName(panel, 'deepMovable');
    const adminId = await getRowIdByName(panel, 'admin');

    // 6.5 (a) 800ms 未満（300ms）留まって離れてもフォルダは開かない
    await panel.clock.install();
    const adminHandle = (await panel.getByTestId(`drag-handle-${adminId}`).boundingBox())!;
    const svcABox = (await panel.getByTestId(`folder-row-${serviceAId}`).boundingBox())!;
    await panel.mouse.move(
      adminHandle.x + adminHandle.width / 2,
      adminHandle.y + adminHandle.height / 2,
    );
    await panel.mouse.down();
    await panel.mouse.move(
      adminHandle.x + adminHandle.width / 2,
      adminHandle.y + adminHandle.height / 2 - 10,
      { steps: 3 },
    );
    await panel.mouse.move(svcABox.x + svcABox.width / 2, svcABox.y + svcABox.height / 2, {
      steps: 5,
    });
    await panel.clock.fastForward(300);
    // まだホームのまま
    await expect(panel.getByTestId(`folder-row-${serviceBId}`)).toBeVisible();

    // 6.5 (b) 800ms 以上留まるとサービスAが開き、中の prod へそのままドロップできる
    await expect.poll(() => getFolderListNames(panel)).toEqual(['prod']);
    const prodId = await getRowIdByName(panel, 'prod');
    const prodBox = (await panel.getByTestId(`folder-row-${prodId}`).boundingBox())!;
    await panel.mouse.move(prodBox.x + prodBox.width / 2, prodBox.y + prodBox.height / 2, {
      steps: 5,
    });
    await panel.mouse.up();
    await expect(panel.getByTestId(`folder-row-${prodId}`).getByTestId('entry-count')).toHaveText(
      '1',
    );

    // ホームへ戻り、deepMovable（高さ2）をドラッグして サービスB の中へ自動展開で入り、sub1（深さ2）に重ねる → 無効（2+2>3）
    await expect(async () => {
      await panel.getByRole('button', { name: 'ホーム' }).click({ timeout: 500 });
      expect(await panel.getByTestId(`row-menu-button-${deepId}`).isVisible()).toBe(true);
    }).toPass({ timeout: 5000 });
    await panel.getByTestId(`row-menu-button-${deepId}`).click();
    await panel.getByRole('menuitem', { name: '移動…' }).click();
    await panel.getByTestId(`folder-picker-item-${serviceBId}`).click();
    await panel.getByRole('button', { name: '選択' }).click();
    await panel.getByTestId(`folder-open-${serviceBId}`).click();

    const sub1Id = await getRowIdByName(panel, 'sub1');
    const revBefore = await getVaultRev(sw);
    const deepHandle = (await panel.getByTestId(`drag-handle-${deepId}`).boundingBox())!;
    const sub1Box = (await panel.getByTestId(`folder-row-${sub1Id}`).boundingBox())!;

    await panel.mouse.move(
      deepHandle.x + deepHandle.width / 2,
      deepHandle.y + deepHandle.height / 2,
    );
    await panel.mouse.down();
    await panel.mouse.move(
      deepHandle.x + deepHandle.width / 2,
      deepHandle.y + deepHandle.height / 2 - 10,
      { steps: 3 },
    );
    await panel.mouse.move(sub1Box.x + sub1Box.width / 2, sub1Box.y + sub1Box.height / 2, {
      steps: 5,
    });

    // 無効マーク・ツールチップ確認 + 900ms 留まっても開かない
    await expect(panel.getByTestId(`folder-row-${sub1Id}`)).toHaveAttribute('data-invalid', 'true');
    await expect(panel.getByTestId('invalid-drop-tooltip')).toHaveText('階層の上限(3段)を超えます');
    await panel.clock.fastForward(950);
    await expect(panel.getByTestId(`folder-row-${sub1Id}`)).toBeVisible();

    // 離しても移動されず rev が変わらない
    await panel.mouse.up();
    await expect(panel.getByTestId('drag-overlay')).toHaveCount(0);
    await waitForVaultWrites(panel);
    expect(await getVaultRev(sw)).toBe(revBefore);

    // 11.2 (2) 移動先選択ダイアログ（FolderPicker）でも不正な移動先が理由付きで無効になる
    await panel.getByTestId(`row-menu-button-${deepId}`).click();
    await panel.getByRole('menuitem', { name: '移動…' }).click();
    const pickerDialog = panel.getByRole('dialog');
    await expect(pickerDialog).toBeVisible();
    await pickerDialog.getByRole('button', { name: 'サービスB を展開' }).click();

    const sub1PickerBtn = pickerDialog.getByTestId(`folder-picker-item-${sub1Id}`);
    await expect(sub1PickerBtn).toHaveAttribute('aria-disabled', 'true');
    await sub1PickerBtn.click({ force: true });
    await expect(pickerDialog).toContainText('階層の上限(3段)を超えます');

    const selfPickerBtn = pickerDialog.getByTestId(`folder-picker-item-${deepId}`);
    await expect(selfPickerBtn).toHaveAttribute('aria-disabled', 'true');
    await selfPickerBtn.click({ force: true });
    await expect(pickerDialog).toContainText('移動するフォルダ自身とその中には移動できません');

    await panel.keyboard.press('Escape');
    await expect(pickerDialog).toBeHidden();
    expect(await getVaultRev(sw)).toBe(revBefore);
  });

  test('6.6 キーボードによるドラッグ（Space → ↓↓ → Space、Esc 取り消し、日本語ライブリージョン）', async ({
    panel,
  }) => {
    await addEntryViaUi(panel, 'alpha');
    await addEntryViaUi(panel, 'beta');
    await addEntryViaUi(panel, 'gamma');
    await setEditMode(panel, true);

    const alphaId = await getRowIdByName(panel, 'alpha');
    const handle = panel.getByTestId(`drag-handle-${alphaId}`);
    await handle.focus();

    // Space で持ち上げ → ライブリージョンに開始文
    await panel.keyboard.press('Space');
    const liveRegion = panel.locator('[id^="DndLiveRegion"]');
    await expect(liveRegion).toContainText('持ち上げました');
    await expect(panel.getByTestId('drag-overlay').filter({ hasText: 'alpha' })).toBeVisible();
    // KeyboardSensor は attach() 内で setTimeout 後に keydown リスナーを登録する
    await panel.waitForTimeout(50);

    // ↓ を2回押して Space で置く → 2つ下へ移る
    await panel.keyboard.press('ArrowDown');
    await expect(liveRegion).toContainText('beta');
    await panel.keyboard.press('ArrowDown');
    await expect(liveRegion).toContainText('gamma');
    await panel.keyboard.press('Space');

    await expect.poll(() => getFolderListNames(panel)).toEqual(['beta', 'gamma', 'alpha']);
    await expect(liveRegion).toContainText('移動しました');

    // もう一度持ち上げて ↓ → Esc で取り消し
    const betaId = await getRowIdByName(panel, 'beta');
    await panel.getByTestId(`drag-handle-${betaId}`).focus();
    await panel.keyboard.press('Space');
    await expect(liveRegion).toContainText('「beta」を持ち上げました');
    await expect(panel.getByTestId('drag-overlay').filter({ hasText: 'beta' })).toBeVisible();
    await panel.waitForTimeout(50);
    await panel.keyboard.press('ArrowDown');
    await expect(liveRegion).toContainText('gamma');
    await panel.keyboard.press('Escape');

    await expect(liveRegion).toContainText('取り消しました');
    expect(await getFolderListNames(panel)).toEqual(['beta', 'gamma', 'alpha']);
  });
});

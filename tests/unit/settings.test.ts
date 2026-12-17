import { expect, test } from 'vitest';
import {
  DEFAULT_SETTINGS,
  getCopySettings,
  getSettings,
  sanitizeSettings,
  updateSettings,
} from '../../src/storage/settings';
import { fakeStorage } from './fakeStorage';

const valid = {
  autoLockMinutes: 1,
  lockOnScreenLock: false,
  clipboardClearSeconds: 30,
  showNextCodeWithinSeconds: 0,
  levelLabels: ['A', 'B', 'C'],
};

test.each([undefined, null, true, 'bad', 1, [], {}])('設定がない場合の既定値 %j', (raw) => {
  expect(sanitizeSettings(raw)).toEqual({
    autoLockMinutes: 15,
    lockOnScreenLock: true,
    clipboardClearSeconds: 0,
    showNextCodeWithinSeconds: 5,
    levelLabels: ['サービス', '環境', 'ロール'],
  });
});

test.each([
  ['autoLockMinutes', 0],
  ['autoLockMinutes', 1441],
  ['autoLockMinutes', 1.5],
  ['autoLockMinutes', '15'],
  ['lockOnScreenLock', 0],
  ['clipboardClearSeconds', -1],
  ['clipboardClearSeconds', 601],
  ['clipboardClearSeconds', '30'],
  ['showNextCodeWithinSeconds', -1],
  ['showNextCodeWithinSeconds', 31],
  ['showNextCodeWithinSeconds', 1.2],
  ['levelLabels', ['A', 'B']],
  ['levelLabels', ['A', '', 'C']],
  ['levelLabels', ['A', 'B', 0]],
] as const)('不正な項目だけ既定値に戻す %s %j', (key, value) => {
  expect(sanitizeSettings({ ...valid, [key]: value })).toEqual({
    ...valid,
    [key]: DEFAULT_SETTINGS[key],
  });
});

test('上限値は保存し、上限を超える値は項目ごとの既定値に戻す', async () => {
  const local = fakeStorage();
  const max = { autoLockMinutes: 1440, clipboardClearSeconds: 600, showNextCodeWithinSeconds: 30 };
  await updateSettings(max, local);
  expect(await getSettings(local)).toMatchObject(max);
  await updateSettings(
    { autoLockMinutes: 1441, clipboardClearSeconds: 601, showNextCodeWithinSeconds: 31 },
    local,
  );
  expect(local.values.settings).toEqual(DEFAULT_SETTINGS);
});

test('読み直して部分更新し、設定以外の値を保存しない', async () => {
  const local = fakeStorage();
  expect(await getSettings(local)).toEqual(DEFAULT_SETTINGS);
  await local.set({ settings: { ...valid, unknown: 'extra' } });
  expect(await getSettings(local)).toEqual(valid);
  await updateSettings({ autoLockMinutes: 10 }, local);
  const expected = { ...valid, autoLockMinutes: 10 };
  expect(await getSettings(local)).toEqual(expected);
  expect(local.values).toEqual({ settings: expected });
});

test('無関係な設定の保存で範囲外のクリップボード消去秒数を黙って 0 に上書きしない', async () => {
  const local = fakeStorage();
  await local.set({ settings: { ...valid, clipboardClearSeconds: 601 } });

  await updateSettings({ autoLockMinutes: 10 }, local);
  expect(local.values.settings).toMatchObject({
    autoLockMinutes: 10,
    clipboardClearSeconds: 601,
  });
  await expect(getCopySettings(local)).rejects.toThrow(RangeError);

  // 明示的にクリップボード消去秒数を更新すれば上書きされる
  await updateSettings({ clipboardClearSeconds: 30 }, local);
  expect(await getCopySettings(local)).toMatchObject({
    autoLockMinutes: 10,
    clipboardClearSeconds: 30,
  });
});

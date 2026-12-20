import { expect, test } from 'vitest';
import {
  DEFAULT_SETTINGS,
  NO_INVALID_SETTINGS,
  getCopySettings,
  getSettings,
  readSettings,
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

test.each([undefined, {}])('設定がない場合の既定値 %j', (raw) => {
  expect(sanitizeSettings(raw)).toEqual({
    autoLockMinutes: 15,
    lockOnScreenLock: true,
    clipboardClearSeconds: 0,
    showNextCodeWithinSeconds: 5,
    levelLabels: ['サービス', '環境', 'ロール'],
  });
  expect(readSettings(raw).invalidSettings).toEqual(NO_INVALID_SETTINGS);
});

test.each([null, true, 'bad', 1, []])(
  '設定全体が非オブジェクトなら全項目を不正とし自動ロック時間は最短へ戻す %j',
  (raw) => {
    expect(sanitizeSettings(raw)).toEqual({
      ...DEFAULT_SETTINGS,
      autoLockMinutes: 1,
    });
    expect(readSettings(raw).invalidSettings).toEqual({
      autoLockMinutes: true,
      lockOnScreenLock: true,
      clipboardClearSeconds: true,
      showNextCodeWithinSeconds: true,
      levelLabels: true,
    });
  },
);

test.each([
  ['autoLockMinutes', 0, 1],
  ['autoLockMinutes', 1441, 1],
  ['autoLockMinutes', 1.5, 1],
  ['autoLockMinutes', '15', 1],
  ['lockOnScreenLock', 0, DEFAULT_SETTINGS.lockOnScreenLock],
  ['clipboardClearSeconds', -1, DEFAULT_SETTINGS.clipboardClearSeconds],
  ['clipboardClearSeconds', 601, DEFAULT_SETTINGS.clipboardClearSeconds],
  ['clipboardClearSeconds', '30', DEFAULT_SETTINGS.clipboardClearSeconds],
  ['showNextCodeWithinSeconds', -1, DEFAULT_SETTINGS.showNextCodeWithinSeconds],
  ['showNextCodeWithinSeconds', 31, DEFAULT_SETTINGS.showNextCodeWithinSeconds],
  ['showNextCodeWithinSeconds', 1.2, DEFAULT_SETTINGS.showNextCodeWithinSeconds],
  ['levelLabels', ['A', 'B'], DEFAULT_SETTINGS.levelLabels],
  ['levelLabels', ['A', '', 'C'], DEFAULT_SETTINGS.levelLabels],
  ['levelLabels', ['A', 'B', 0], DEFAULT_SETTINGS.levelLabels],
] as const)('不正な項目だけ安全な値へ戻して不正として検出する %s %j', (key, value, fallback) => {
  const { settings, invalidSettings } = readSettings({ ...valid, [key]: value });
  expect(settings).toEqual({
    ...valid,
    [key]: fallback,
  });
  expect(invalidSettings).toEqual({
    ...NO_INVALID_SETTINGS,
    [key]: true,
  });
});

test('上限値は保存し、上限を超える値は安全なフォールバック値に戻す', async () => {
  const local = fakeStorage();
  const max = { autoLockMinutes: 1440, clipboardClearSeconds: 600, showNextCodeWithinSeconds: 30 };
  await updateSettings(max, local);
  expect(await getSettings(local)).toMatchObject(max);
  await updateSettings(
    { autoLockMinutes: 1441, clipboardClearSeconds: 601, showNextCodeWithinSeconds: 31 },
    local,
  );
  expect(local.values.settings).toEqual({ ...DEFAULT_SETTINGS, autoLockMinutes: 1 });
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

test('無関係な設定の保存で全項目の不正な値を黙って上書きしない', async () => {
  const local = fakeStorage();
  await local.set({
    settings: {
      autoLockMinutes: 2000,
      lockOnScreenLock: 'yes',
      clipboardClearSeconds: 601,
      showNextCodeWithinSeconds: 99,
      levelLabels: ['A', ''],
    },
  });

  // showNextCodeWithinSeconds だけ更新しても他の不正値は保持される
  await updateSettings({ showNextCodeWithinSeconds: 10 }, local);
  expect(local.values.settings).toEqual({
    autoLockMinutes: 2000,
    lockOnScreenLock: 'yes',
    clipboardClearSeconds: 601,
    showNextCodeWithinSeconds: 10,
    levelLabels: ['A', ''],
  });
  await expect(getCopySettings(local)).rejects.toThrow(RangeError);
  expect(await getSettings(local)).toMatchObject({
    autoLockMinutes: 1,
    lockOnScreenLock: true,
    clipboardClearSeconds: 0,
    showNextCodeWithinSeconds: 10,
    levelLabels: DEFAULT_SETTINGS.levelLabels,
  });

  // 明示的に更新すれば上書きされる
  await updateSettings(
    {
      autoLockMinutes: 5,
      lockOnScreenLock: false,
      clipboardClearSeconds: 30,
      levelLabels: ['X', 'Y', 'Z'],
    },
    local,
  );
  expect(await getCopySettings(local)).toEqual({
    autoLockMinutes: 5,
    lockOnScreenLock: false,
    clipboardClearSeconds: 30,
    showNextCodeWithinSeconds: 10,
    levelLabels: ['X', 'Y', 'Z'],
  });
});

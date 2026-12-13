import { expect, test } from 'vitest';
import { parseSettingInput } from '../../../src/core/settingsInput';

test.each([
  ['autoLockMinutes', 1, 1440],
  ['clipboardClearSeconds', 0, 600],
  ['showNextCodeWithinSeconds', 0, 30],
] as const)('%s は範囲内の整数だけを受け付ける', (key, min, max) => {
  for (const value of [min, max]) {
    expect(parseSettingInput(key, String(value))).toEqual({ ok: true, value });
  }
  expect(parseSettingInput(key, ' １５ ')).toEqual({ ok: true, value: 15 });
  for (const raw of [String(min - 1), String(max + 1), '1.5', '1e3', '+5', '-1', 'abc', '', ' ']) {
    expect(parseSettingInput(key, raw)).toEqual({
      ok: false,
      error: `${min}〜${max} の整数で入力してください`,
    });
  }
});

test('階層ラベルは前後の空白を除いてコードポイントで数える', () => {
  const parse = (raw: string) => parseSettingInput('levelLabels', raw);
  expect(parse(' プロダクト ')).toEqual({ ok: true, value: 'プロダクト' });
  expect(parse('　 ')).toEqual({ ok: false, error: '空にはできません' });
  const value = 'あ'.repeat(19) + '🌳';
  expect(parse(value)).toEqual({ ok: true, value });
  expect(parse(value + 'あ')).toEqual({ ok: false, error: '20 文字以内で入力してください' });
});

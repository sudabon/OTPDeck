import type { Result } from './types';

export const settingRanges = {
  autoLockMinutes: [1, 1440],
  clipboardClearSeconds: [0, 600],
  showNextCodeWithinSeconds: [0, 30],
} as const;

export type SettingInputKey = keyof typeof settingRanges | 'levelLabels';

export function parseSettingInput(
  key: SettingInputKey,
  raw: string,
): Result<string | number, string> {
  if (key === 'levelLabels') {
    const value = raw.trim();
    if (!value) return { ok: false, error: '空にはできません' };
    if ([...value].length > 20) return { ok: false, error: '20 文字以内で入力してください' };
    return { ok: true, value };
  }

  const [min, max] = settingRanges[key];
  const digits = raw.normalize('NFKC').trim();
  const value = Number(digits);
  if (!/^[0-9]+$/.test(digits) || value < min || value > max) {
    return { ok: false, error: `${min}〜${max} の整数で入力してください` };
  }
  return { ok: true, value };
}

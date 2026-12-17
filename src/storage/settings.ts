import { settingRanges } from '../core/settingsInput';
import type { StorageArea } from './adapter';

export interface Settings {
  autoLockMinutes: number;
  lockOnScreenLock: boolean;
  clipboardClearSeconds: number;
  showNextCodeWithinSeconds: number;
  levelLabels: [string, string, string];
}

export const DEFAULT_SETTINGS: Settings = {
  autoLockMinutes: 15,
  lockOnScreenLock: true,
  clipboardClearSeconds: 0,
  showNextCodeWithinSeconds: 5,
  levelLabels: ['サービス', '環境', 'ロール'],
};

function integer(key: keyof typeof settingRanges, value: unknown): number {
  const [min, max] = settingRanges[key];
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : DEFAULT_SETTINGS[key];
}

function isLabels(value: unknown): value is Settings['levelLabels'] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    [...value].every((label) => typeof label === 'string' && label.length > 0)
  );
}

export function sanitizeSettings(raw: unknown): Settings {
  const s = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<
    string,
    unknown
  >;
  const d = DEFAULT_SETTINGS;
  return {
    autoLockMinutes: integer('autoLockMinutes', s.autoLockMinutes),
    lockOnScreenLock:
      typeof s.lockOnScreenLock === 'boolean' ? s.lockOnScreenLock : d.lockOnScreenLock,
    clipboardClearSeconds: integer('clipboardClearSeconds', s.clipboardClearSeconds),
    showNextCodeWithinSeconds: integer('showNextCodeWithinSeconds', s.showNextCodeWithinSeconds),
    levelLabels: [...(isLabels(s.levelLabels) ? s.levelLabels : d.levelLabels)],
  };
}

export async function getSettings(local: StorageArea = chrome.storage.local): Promise<Settings> {
  return sanitizeSettings((await local.get('settings')).settings);
}

function rawClipboardClearSeconds(raw: unknown): unknown {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>).clipboardClearSeconds
    : undefined;
}

export function readSettings(raw: unknown) {
  const settings = sanitizeSettings(raw);
  // 旧版の範囲外の値を、利用者が明示的に消去を無効にした設定と区別する。
  const delay = rawClipboardClearSeconds(raw);
  return {
    settings,
    invalidClipboardDelay: delay !== undefined && delay !== settings.clipboardClearSeconds,
  };
}

export async function getCopySettings(local: StorageArea): Promise<Settings> {
  const { settings, invalidClipboardDelay } = readSettings((await local.get('settings')).settings);
  if (invalidClipboardDelay) throw new RangeError('Invalid clipboard delay');
  return settings;
}

export async function updateSettings(
  partial: Partial<Settings>,
  local: StorageArea = chrome.storage.local,
): Promise<void> {
  const { settings: raw } = await local.get('settings');
  const { settings: current, invalidClipboardDelay } = readSettings(raw);
  const sanitized = sanitizeSettings({ ...current, ...partial });
  // 他の設定を保存したときに、範囲外の消去秒数を黙って無効 (0) へ上書きしない。
  const preserveInvalidDelay = partial.clipboardClearSeconds === undefined && invalidClipboardDelay;
  await local.set({
    settings: preserveInvalidDelay
      ? { ...sanitized, clipboardClearSeconds: rawClipboardClearSeconds(raw) }
      : sanitized,
  });
}

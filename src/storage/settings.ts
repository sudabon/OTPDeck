import { settingRanges } from '../core/settingsInput';
import type { StorageArea } from './adapter';

export interface Settings {
  autoLockMinutes: number;
  lockOnScreenLock: boolean;
  clipboardClearSeconds: number;
  showNextCodeWithinSeconds: number;
  levelLabels: [string, string, string];
}

export type SettingKey = keyof Settings;
export type InvalidSettings = Record<SettingKey, boolean>;

const SETTING_KEYS: readonly SettingKey[] = [
  'autoLockMinutes',
  'lockOnScreenLock',
  'clipboardClearSeconds',
  'showNextCodeWithinSeconds',
  'levelLabels',
];

export const DEFAULT_SETTINGS: Settings = {
  autoLockMinutes: 15,
  lockOnScreenLock: true,
  clipboardClearSeconds: 0,
  showNextCodeWithinSeconds: 5,
  levelLabels: ['サービス', '環境', 'ロール'],
};

export const NO_INVALID_SETTINGS: InvalidSettings = {
  autoLockMinutes: false,
  lockOnScreenLock: false,
  clipboardClearSeconds: false,
  showNextCodeWithinSeconds: false,
  levelLabels: false,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isValidInteger(key: keyof typeof settingRanges, value: unknown): value is number {
  const [min, max] = settingRanges[key];
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function integer(key: keyof typeof settingRanges, value: unknown): number {
  if (isValidInteger(key, value)) return value;
  // 自動ロック時間は不正値で緩めないよう、未設定時以外は範囲内で厳しい側（最短）へ戻す。
  if (key === 'autoLockMinutes' && value !== undefined) return settingRanges.autoLockMinutes[0];
  return DEFAULT_SETTINGS[key];
}

function isLabels(value: unknown): value is Settings['levelLabels'] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    [...value].every((label) => typeof label === 'string' && label.length > 0)
  );
}

export function sanitizeSettings(raw: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  if (raw === undefined) {
    return { ...d, levelLabels: [...d.levelLabels] };
  }
  if (!isRecord(raw)) {
    return {
      ...d,
      autoLockMinutes: settingRanges.autoLockMinutes[0],
      levelLabels: [...d.levelLabels],
    };
  }
  return {
    autoLockMinutes: integer('autoLockMinutes', raw.autoLockMinutes),
    lockOnScreenLock:
      typeof raw.lockOnScreenLock === 'boolean' ? raw.lockOnScreenLock : d.lockOnScreenLock,
    clipboardClearSeconds: integer('clipboardClearSeconds', raw.clipboardClearSeconds),
    showNextCodeWithinSeconds: integer('showNextCodeWithinSeconds', raw.showNextCodeWithinSeconds),
    levelLabels: [...(isLabels(raw.levelLabels) ? raw.levelLabels : d.levelLabels)],
  };
}

export async function getSettings(local: StorageArea = chrome.storage.local): Promise<Settings> {
  return sanitizeSettings((await local.get('settings')).settings);
}

export function readSettings(raw: unknown) {
  const settings = sanitizeSettings(raw);
  let invalidSettings: InvalidSettings;
  if (raw === undefined) {
    invalidSettings = { ...NO_INVALID_SETTINGS };
  } else if (!isRecord(raw)) {
    invalidSettings = {
      autoLockMinutes: true,
      lockOnScreenLock: true,
      clipboardClearSeconds: true,
      showNextCodeWithinSeconds: true,
      levelLabels: true,
    };
  } else {
    invalidSettings = {
      autoLockMinutes:
        raw.autoLockMinutes !== undefined &&
        !isValidInteger('autoLockMinutes', raw.autoLockMinutes),
      lockOnScreenLock:
        raw.lockOnScreenLock !== undefined && typeof raw.lockOnScreenLock !== 'boolean',
      clipboardClearSeconds:
        raw.clipboardClearSeconds !== undefined &&
        !isValidInteger('clipboardClearSeconds', raw.clipboardClearSeconds),
      showNextCodeWithinSeconds:
        raw.showNextCodeWithinSeconds !== undefined &&
        !isValidInteger('showNextCodeWithinSeconds', raw.showNextCodeWithinSeconds),
      levelLabels: raw.levelLabels !== undefined && !isLabels(raw.levelLabels),
    };
  }
  return {
    settings,
    invalidSettings,
    invalidClipboardDelay: invalidSettings.clipboardClearSeconds,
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
  const { settings: current, invalidSettings } = readSettings(raw);
  const sanitized = sanitizeSettings({ ...current, ...partial });
  // 保存済みの設定がオブジェクトなら、他の設定を保存したときに不正な項目を黙って既定値やフォールバック値へ上書きしない。
  // 設定自体がオブジェクトでない場合は、正規化した設定で全体を作り直す。
  const next: Record<string, unknown> = { ...sanitized };
  if (isRecord(raw)) {
    for (const key of SETTING_KEYS) {
      if (partial[key] === undefined && invalidSettings[key]) {
        next[key] = raw[key];
      }
    }
  }
  await local.set({ settings: next });
}

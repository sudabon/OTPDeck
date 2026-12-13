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

function integer(value: unknown, min: number, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min ? value : fallback;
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
    autoLockMinutes: integer(s.autoLockMinutes, 1, d.autoLockMinutes),
    lockOnScreenLock:
      typeof s.lockOnScreenLock === 'boolean' ? s.lockOnScreenLock : d.lockOnScreenLock,
    clipboardClearSeconds: integer(s.clipboardClearSeconds, 0, d.clipboardClearSeconds),
    showNextCodeWithinSeconds: integer(s.showNextCodeWithinSeconds, 0, d.showNextCodeWithinSeconds),
    levelLabels: [...(isLabels(s.levelLabels) ? s.levelLabels : d.levelLabels)],
  };
}

export async function getSettings(local: StorageArea = chrome.storage.local): Promise<Settings> {
  return sanitizeSettings((await local.get('settings')).settings);
}

export async function updateSettings(
  partial: Partial<Settings>,
  local: StorageArea = chrome.storage.local,
): Promise<void> {
  const settings = sanitizeSettings({ ...(await getSettings(local)), ...partial });
  await local.set({ settings });
}

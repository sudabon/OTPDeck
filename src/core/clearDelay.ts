import { settingRanges } from './settingsInput';

export function parseClearDelay(hash: string): number | null {
  const match = /^#s=([0-9]+)$/.exec(hash);
  const seconds = Number(match?.[1]);
  return seconds >= 1 && seconds <= settingRanges.clipboardClearSeconds[1] ? seconds : null;
}

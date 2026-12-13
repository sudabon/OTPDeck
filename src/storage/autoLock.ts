import type { Settings } from './settings';

export function shouldAutoLock(now: number, lastActivityAt: number | null, settings: Settings) {
  return lastActivityAt !== null && now - lastActivityAt >= settings.autoLockMinutes * 60_000;
}

export function shouldLockOnIdle(state: 'active' | 'idle' | 'locked', settings: Settings) {
  return state === 'locked' && settings.lockOnScreenLock;
}

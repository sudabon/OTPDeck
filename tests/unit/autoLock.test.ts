import { afterEach, expect, test, vi } from 'vitest';
import { shouldAutoLock, shouldLockOnIdle } from '../../src/storage/autoLock';
import { DEFAULT_SETTINGS } from '../../src/storage/settings';
import { trackActivity } from '../../src/ui/activity';

afterEach(() => vi.useRealTimers());

test.each([
  [900_000, 0, true],
  [899_999, 0, false],
  [900_000, null, false],
  [900_001, 1, true],
  [1, 2, true],
] as const)('無操作の境界 %i %s', (now, last, expected) => {
  expect(shouldAutoLock(now, last, DEFAULT_SETTINGS)).toBe(expected);
});

test.each([
  ['locked', true, true],
  ['locked', false, false],
  ['active', true, false],
  ['idle', true, false],
] as const)('画面ロック %s %s', (state, lockOnScreenLock, expected) => {
  expect(shouldLockOnIdle(state, { ...DEFAULT_SETTINGS, lockOnScreenLock })).toBe(expected);
});

test('先頭と末尾の操作を10秒間隔で送り、ロック後は送らない', () => {
  vi.useFakeTimers();
  const target = new EventTarget();
  const send = vi.fn(async () => {});
  const stop = trackActivity(target, send);
  target.dispatchEvent(new Event('pointerdown'));
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'ACTIVITY' });
  for (let i = 0; i < 12; i++) {
    vi.advanceTimersByTime(1000);
    target.dispatchEvent(new Event('keydown'));
  }
  expect(send).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(8000);
  expect(send).toHaveBeenCalledTimes(3);
  target.dispatchEvent(new Event('wheel'));
  vi.advanceTimersByTime(10_000);
  expect(send).toHaveBeenCalledTimes(4);
  target.dispatchEvent(new Event('wheel'));
  stop();
  vi.advanceTimersByTime(20_000);
  target.dispatchEvent(new Event('keydown'));
  expect(send).toHaveBeenCalledTimes(4);
});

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

test('ACTIVITY の送信失敗を警告し、次の操作も通知する', async () => {
  vi.useFakeTimers();
  const target = new EventTarget();
  const send = vi.fn(async () => {}).mockRejectedValueOnce(new Error('send failed'));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const stop = trackActivity(target, send);
  try {
    target.dispatchEvent(new Event('keydown'));
    target.dispatchEvent(new Event('wheel'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(warn).toHaveBeenCalledExactlyOnceWith('ACTIVITY を送信できませんでした');
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    warn.mockRestore();
  }
});

test('hidden または pagehide で予約中の ACTIVITY を即時に1回だけ送り、予約が無ければ送らない', () => {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), {
    visibilityState: 'visible' as DocumentVisibilityState,
  });
  const target = Object.assign(new EventTarget(), { document: doc });
  const send = vi.fn(async () => {});
  const stop = trackActivity(target, send);

  // 予約が無い状態で hidden / pagehide が起きても余分に送らない
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  target.dispatchEvent(new Event('pagehide'));
  expect(send).not.toHaveBeenCalled();

  // 先頭操作の直後に次の操作が予約された状態で hidden になると即時に送る
  doc.visibilityState = 'visible';
  target.dispatchEvent(new Event('pointerdown'));
  expect(send).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(2_000);
  target.dispatchEvent(new Event('keydown'));
  expect(send).toHaveBeenCalledTimes(1);

  // visible のまま visibilitychange が起きても送らない
  doc.dispatchEvent(new Event('visibilitychange'));
  expect(send).toHaveBeenCalledTimes(1);

  // hidden で即時送信され、直後の pagehide やタイマー満了では重複送信されない
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  expect(send).toHaveBeenCalledTimes(2);
  target.dispatchEvent(new Event('pagehide'));
  vi.advanceTimersByTime(10_000);
  expect(send).toHaveBeenCalledTimes(2);

  // pagehide だけでも予約中なら即時に送る
  doc.visibilityState = 'visible';
  target.dispatchEvent(new Event('pointerdown'));
  expect(send).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(3_000);
  target.dispatchEvent(new Event('wheel'));
  target.dispatchEvent(new Event('pagehide'));
  expect(send).toHaveBeenCalledTimes(4);

  // stop 後は hidden / pagehide でも送らない
  vi.advanceTimersByTime(10_000);
  target.dispatchEvent(new Event('pointerdown'));
  expect(send).toHaveBeenCalledTimes(5);
  vi.advanceTimersByTime(1_000);
  target.dispatchEvent(new Event('keydown'));
  stop();
  doc.visibilityState = 'hidden';
  doc.dispatchEvent(new Event('visibilitychange'));
  target.dispatchEvent(new Event('pagehide'));
  expect(send).toHaveBeenCalledTimes(5);
});

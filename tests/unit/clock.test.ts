import { afterEach, expect, test, vi } from 'vitest';
import { createClockStore, delayUntilNextSecond } from '../../src/ui/clock';

afterEach(() => {
  vi.useRealTimers();
});

test('次の1秒境界までの待ち時間を計算する', () => {
  expect(delayUntilNextSecond(1000)).toBe(1005);
  expect(delayUntilNextSecond(1250)).toBe(755);
  expect(delayUntilNextSecond(1999)).toBe(6);
});

test('1本だけタイマーを予約し、1秒境界ごとに nowMs を更新し、停止と非表示・再開で制御する', () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_250);

  const clock = createClockStore();
  clock.getState().start();
  expect(clock.getState().nowMs).toBe(1_700_000_000_250);
  expect(vi.getTimerCount()).toBe(1);
  expect(clock.getState().hasPendingTimer()).toBe(true);

  // start を重ねて呼んでもタイマーは1本のまま
  clock.getState().start();
  expect(vi.getTimerCount()).toBe(1);

  // 754ms ではまだ発火しない
  vi.advanceTimersByTime(754);
  expect(clock.getState().nowMs).toBe(1_700_000_000_250);

  // 755ms（境界 + 5ms）で発火し次の1本を予約する
  vi.advanceTimersByTime(1);
  expect(clock.getState().nowMs).toBe(1_700_000_001_005);
  expect(vi.getTimerCount()).toBe(1);

  // 非表示にするとタイマーが止まる
  clock.getState().setHidden(true);
  expect(vi.getTimerCount()).toBe(0);
  expect(clock.getState().hasPendingTimer()).toBe(false);

  // 非表示中に時間が進んでも更新されない
  vi.advanceTimersByTime(5000);
  expect(clock.getState().nowMs).toBe(1_700_000_001_005);

  // 表示に戻ると即座に更新されて再開する
  clock.getState().setHidden(false);
  expect(clock.getState().nowMs).toBe(1_700_000_006_005);
  expect(vi.getTimerCount()).toBe(1);

  // stop で完全に停止する
  clock.getState().stop();
  expect(vi.getTimerCount()).toBe(0);
  expect(clock.getState().hasPendingTimer()).toBe(false);
});

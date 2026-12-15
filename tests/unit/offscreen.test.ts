// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { logger } from '../../src/logging/logger';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetModules();
  window.location.hash = '';
});

test('offscreen の execCommand("copy") が失敗したら警告ログを出す', async () => {
  vi.useFakeTimers();
  window.location.hash = '#s=5';
  const execCommand = vi.fn(() => false);
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: execCommand,
  });
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});

  await import('../../entrypoints/offscreen/main');
  vi.advanceTimersByTime(5000);

  expect(execCommand).toHaveBeenCalledWith('copy');
  expect(warn).toHaveBeenCalledWith('クリップボードの消去に失敗しました');
});

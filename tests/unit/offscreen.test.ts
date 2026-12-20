// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { logger } from '../../src/logging/logger';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
  window.location.hash = '';
});

test('offscreen の execCommand("copy") が失敗したら警告ログを出し文書を閉じる', async () => {
  vi.useFakeTimers();
  window.location.hash = '#s=5';
  const close = vi.spyOn(window, 'close').mockImplementation(() => {});
  const execCommand = vi.fn(() => false);
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: execCommand,
  });
  const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
  const sendMessage = vi.fn(async () => {});
  vi.stubGlobal('chrome', { runtime: { sendMessage } });

  await import('../../entrypoints/offscreen/main');
  await vi.advanceTimersByTimeAsync(5000);

  expect(execCommand).toHaveBeenCalledWith('copy');
  expect(warn).toHaveBeenCalledWith('クリップボードの消去に失敗しました');
  expect(sendMessage).toHaveBeenCalledWith({ type: 'CLIPBOARD_CLEAR_FAILED' });
  expect(close).toHaveBeenCalledOnce();
});

test('空のテキストを書き込めたら消去失敗を通知せず文書を閉じる', async () => {
  vi.useFakeTimers();
  window.location.hash = '#s=5';
  const close = vi.spyOn(window, 'close').mockImplementation(() => {});
  const setData = vi.fn();
  const event = new Event('copy', { cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { setData } });
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: () => {
      document.dispatchEvent(event);
      return true;
    },
  });
  const sendMessage = vi.fn();
  vi.stubGlobal('chrome', { runtime: { sendMessage } });
  await import('../../entrypoints/offscreen/main');
  await vi.advanceTimersByTimeAsync(5000);
  expect(event.defaultPrevented).toBe(true);
  expect(setData).toHaveBeenCalledWith('text/plain', '');
  expect(sendMessage).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});

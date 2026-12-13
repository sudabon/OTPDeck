import { afterEach, expect, test, vi } from 'vitest';
import { scheduleClipboardClear } from '../../src/ui/clipboardClear';

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const request = vi.fn((_name, job) => job());
  const getContexts = vi.fn(async () => [{}]);
  const closeDocument = vi.fn(async () => {});
  const createDocument = vi.fn(async () => {});
  vi.stubGlobal('navigator', { locks: { request } });
  vi.stubGlobal('chrome', {
    runtime: { ContextType: { OFFSCREEN_DOCUMENT: 'OFFSCREEN_DOCUMENT' }, getContexts },
    offscreen: { Reason: { CLIPBOARD: 'CLIPBOARD' }, closeDocument, createDocument },
  });
  return { request, getContexts, closeDocument, createDocument };
}

test('無効なら文書に触れず、範囲外の予約は失敗する', async () => {
  const { request, getContexts } = setup();
  await scheduleClipboardClear(0);
  await expect(scheduleClipboardClear(601)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  expect(getContexts).not.toHaveBeenCalled();
});

test('ロック内で既存文書を閉じ、秒数だけを引き渡す', async () => {
  const { request, getContexts, closeDocument, createDocument } = setup();
  await scheduleClipboardClear(30);
  expect(request).toHaveBeenCalledWith('totp-tree:clipboard-clear', expect.any(Function));
  expect(getContexts).toHaveBeenCalledWith({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  expect(closeDocument).toHaveBeenCalledBefore(createDocument);
  expect(createDocument).toHaveBeenCalledWith({
    url: 'offscreen.html#s=30',
    reasons: ['CLIPBOARD'],
    justification: expect.any(String),
  });
});

test('競合なら一度だけ作り直し、再度失敗したら伝える', async () => {
  const { getContexts, closeDocument, createDocument } = setup();
  const error = new Error('Only a single offscreen document may be created.');
  getContexts.mockResolvedValueOnce([]);
  createDocument.mockRejectedValue(error);
  await expect(scheduleClipboardClear(2)).rejects.toBe(error);
  expect(closeDocument).toHaveBeenCalledTimes(1);
  expect(createDocument).toHaveBeenCalledTimes(2);
});

test('競合以外では再試行しない', async () => {
  const { createDocument } = setup();
  createDocument.mockRejectedValue(new Error('permission'));
  await expect(scheduleClipboardClear(2)).rejects.toThrow('permission');
  expect(createDocument).toHaveBeenCalledTimes(1);
});

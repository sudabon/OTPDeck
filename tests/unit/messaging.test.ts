import { afterEach, expect, test, vi } from 'vitest';
import {
  broadcast,
  isFromExtensionPage,
  isFromSidePanel,
  isMsg,
  isOwnSender,
} from '../../src/messaging/types';

afterEach(() => vi.unstubAllGlobals());

test.each([undefined, null, 1, 'ACTIVITY', {}, { type: 'OTHER' }, { type: 'QR_CAPTURED' }])(
  '不明または不完全なメッセージを無視する (%j)',
  (raw) => {
    expect(isMsg(raw)).toBe(false);
  },
);

test('既知の通知と矩形を判定する', () => {
  expect(isMsg({ type: 'VAULT_LOCKED' })).toBe(true);
  expect(isMsg({ type: 'ACTIVITY' })).toBe(true);
  expect(
    isMsg({
      type: 'QR_REGION_SELECTED',
      rect: { x: 0, y: 1, w: 2, h: 3 },
      viewport: { w: 10, h: 20 },
    }),
  ).toBe(true);
});

const captured = {
  type: 'QR_CAPTURED',
  imageDataUrl: 'data:image/png;base64,AAAA',
  rect: { x: 0, y: 1, w: 2, h: 3 },
  viewport: { w: 10, h: 20 },
  source: { origin: 'https://example.com' },
  windowId: 7,
};

test.each([
  [{ type: 'START_QR_CAPTURE', windowId: 7 }, true],
  [{ type: 'START_QR_CAPTURE' }, false],
  [{ type: 'START_QR_CAPTURE', windowId: '7' }, false],
  [{ type: 'CANCEL_QR_CAPTURE' }, true],
  [{ type: 'CANCEL_QR_CAPTURE', windowId: 7 }, true],
  [{ type: 'CANCEL_QR_CAPTURE', windowId: 'x' }, false],
  [{ type: 'QR_CAPTURE_CANCELLED' }, true],
  [{ type: 'QR_CAPTURE_CANCELLED', windowId: 7 }, true],
  [{ type: 'QR_CAPTURE_CANCELLED', windowId: 1.5 }, false],
  [{ type: 'QR_CAPTURE_FAILED', reason: 'restricted', windowId: 7 }, true],
  [{ type: 'QR_CAPTURE_FAILED', reason: 'restricted' }, false],
  [{ type: 'QR_CAPTURE_FAILED', reason: 'other', windowId: 7 }, false],
  [captured, true],
  [{ ...captured, windowId: undefined }, false],
  [{ ...captured, imageDataUrl: 1 }, false],
])('QR 系メッセージの windowId と中身を検証する (%j)', (raw, expected) => {
  expect(isMsg(raw)).toBe(expected);
});

const origin = 'chrome-extension://own';
test.each([
  ['other', origin + '/sidepanel.html', false, false, false],
  ['own', 'https://example.org/sidepanel.html', true, false, false],
  ['own', origin + '/sidepanel.html?x=1', true, true, true],
  ['own', origin + '/sidepanel.html.txt', true, false, true],
  ['own', origin + '/print.html', true, false, true],
  ['own', origin + '/background.js', true, false, true],
  ['own', undefined, true, false, false],
] as const)('送信元 %s %s', (id, url, own, panel, page) => {
  vi.stubGlobal('chrome', { runtime: { id: 'own', getURL: (path: string) => origin + path } });
  const sender = { id, url, tab: url?.startsWith('https:') ? ({} as chrome.tabs.Tab) : undefined };
  expect(isOwnSender(sender)).toBe(own);
  expect(isFromSidePanel(sender)).toBe(panel);
  expect(isFromExtensionPage(sender)).toBe(page);
});

test('通知先がないときだけエラーを無視する', async () => {
  const sendMessage = vi
    .fn()
    .mockRejectedValueOnce(
      new Error('Could not establish connection. Receiving end does not exist.'),
    )
    .mockRejectedValueOnce(new Error('unexpected'));
  vi.stubGlobal('chrome', { runtime: { sendMessage } });
  await expect(broadcast({ type: 'VAULT_LOCKED' })).resolves.toBeUndefined();
  await expect(broadcast({ type: 'VAULT_LOCKED' })).rejects.toThrow('unexpected');
});

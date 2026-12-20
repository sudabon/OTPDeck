import { expect, test } from 'vitest';
import {
  QR_CAPTURE_KEY,
  clearQrCapture,
  getQrCapture,
  sanitizeQrCapture,
  setQrCapture,
  type QrCaptureState,
} from '../../src/storage/qrCapture';
import { fakeStorage } from './fakeStorage';

const waiting: QrCaptureState = {
  state: 'waiting',
  tabId: 3,
  windowId: 7,
  route: 'shortcut',
  startedAt: 1000,
};

test('待ちと失敗を書き込んで読み戻せる', async () => {
  const session = fakeStorage();
  await setQrCapture(waiting, session);
  expect(await getQrCapture(session)).toEqual(waiting);

  const failed: QrCaptureState = {
    state: 'failed',
    reason: 'restricted',
    tabId: 3,
    windowId: 7,
    route: 'shortcut',
    startedAt: 1000,
    failedAt: 2000,
  };
  await setQrCapture(failed, session);
  expect(await getQrCapture(session)).toEqual(failed);
});

test('書き込む値に画像や dataURL のフィールドが含まれない', async () => {
  const session = fakeStorage();
  const withImage = {
    ...waiting,
    imageDataUrl: 'data:image/png;base64,AAAA',
    image: new Uint8Array([1, 2, 3]),
  } as QrCaptureState;
  await setQrCapture(withImage, session);
  const stored = session.values[QR_CAPTURE_KEY] as Record<string, unknown>;
  expect(Object.keys(stored).sort()).toEqual(['route', 'startedAt', 'state', 'tabId', 'windowId']);
  expect(JSON.stringify(session.values)).not.toMatch(/data:|image/);
});

test('消去後に読むと空になる', async () => {
  const session = fakeStorage();
  await setQrCapture(waiting, session);
  await clearQrCapture(session);
  expect(session.values).toEqual({});
  expect(await getQrCapture(session)).toBeNull();
});

test.each([
  null,
  'waiting',
  { ...waiting, state: 'other' },
  { ...waiting, tabId: '3' },
  { ...waiting, route: 'popup' },
  { ...waiting, state: 'failed' },
  { ...waiting, state: 'failed', reason: 'unknown' },
])('壊れた値は読み込まない (%j)', async (raw) => {
  expect(sanitizeQrCapture(raw)).toBeNull();
  const session = fakeStorage();
  await session.set({ [QR_CAPTURE_KEY]: raw });
  expect(await getQrCapture(session)).toBeNull();
});

test('壊れた値は書き込まない', async () => {
  const session = fakeStorage();
  await expect(
    setQrCapture({ ...waiting, tabId: Number.NaN } as QrCaptureState, session),
  ).rejects.toThrow();
  expect(session.set).not.toHaveBeenCalled();
});

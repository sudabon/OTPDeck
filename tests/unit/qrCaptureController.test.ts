import { afterEach, describe, expect, test, vi } from 'vitest';
import { createEmptyVault, createFolder } from '../../src/core/tree';
import { ROOT_ID, type Vault } from '../../src/core/types';
import { logger } from '../../src/logging/logger';
import type { Msg } from '../../src/messaging/types';
import type { DecodeOutcome } from '../../src/qr/decode';
import { QR_CAPTURE_KEY, type QrCaptureState } from '../../src/storage/qrCapture';
import { QR_LOAD_FAILED_MESSAGE, QR_NOT_FOUND_MESSAGE } from '../../src/ui/importMessages';
import {
  QR_CAPTURE_ERROR_MESSAGE,
  QR_RESTRICTED_MESSAGE,
  createQrCaptureController,
  formatPermissionDeniedMessage,
  type QrCaptureDeps,
} from '../../src/ui/qrCapture';
import { fakeLock } from './fakeStorage';
import { createUnlockedHarness } from './ui/helpers';

afterEach(() => vi.unstubAllGlobals());

const SECRET = 'JBSWY3DPEHPK3PXP';
const TOTP_URI = `otpauth://totp/Example:alice@example.com?secret=${SECRET}&issuer=Example`;
const TOTP_URI_2 = `otpauth://totp/Other:bob@example.com?secret=${SECRET}KQ&issuer=Other`;
const origin = 'chrome-extension://self';
const sw = { id: 'self', url: origin + '/background.js' } as chrome.runtime.MessageSender;
const page = {
  id: 'self',
  url: 'https://evil.example/',
  origin: 'https://evil.example',
  tab: { id: 3 } as chrome.tabs.Tab,
} as chrome.runtime.MessageSender;

function vaultWithFolder(): Vault {
  let seq = 0;
  const ctx = () => ({ now: 1000 + seq, genId: () => `f-${++seq}` });
  const result = createFolder(
    createEmptyVault(ctx()),
    ROOT_ID,
    'サービスA',
    undefined,
    undefined,
    ctx(),
  );
  if (!result.ok) throw new Error('fixture');
  return result.value;
}

function captured(
  windowId = 7,
  originOfPage = 'https://stg.example.com',
): Extract<Msg, { type: 'QR_CAPTURED' }> {
  return {
    type: 'QR_CAPTURED',
    imageDataUrl: 'data:image/png;base64,AAAA',
    rect: { x: 10, y: 20, w: 200, h: 200 },
    viewport: { w: 1280, h: 720 },
    source: { origin: originOfPage, title: 'MFA' },
    windowId,
  };
}

async function setup(overrides: QrCaptureDeps = {}, vault: Vault = vaultWithFolder()) {
  const harness = await createUnlockedHarness(vault);
  const decode = vi.fn(async (): Promise<DecodeOutcome> => ({ ok: true, text: TOTP_URI }));
  const crop = vi.fn(
    async () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }) as ImageData,
  );
  const send = vi.fn(async () => undefined);
  const requestPermission = vi.fn(async () => true);
  const getShortcut = vi.fn(async () => '⌥⇧Q');
  const qr = createQrCaptureController(harness.store, {
    session: harness.session,
    withLock: fakeLock(),
    getWindowId: async () => 7,
    decode,
    crop,
    send,
    requestPermission,
    getShortcut,
    ...overrides,
  });
  const disconnect = qr.connect();
  await vi.waitFor(() => expect(harness.session.get).toHaveBeenCalledWith(QR_CAPTURE_KEY));
  return {
    ...harness,
    qr,
    decode,
    crop,
    send,
    requestPermission,
    getShortcut,
    disconnectQr: disconnect,
  };
}

const waitingState = (windowId = 7): QrCaptureState => ({
  state: 'waiting',
  tabId: 3,
  windowId,
  route: 'shortcut',
  startedAt: 1,
});

const failedState = (
  windowId: number,
  reason: 'restricted' | 'permission' | 'capture_error',
  failedAt = Date.now(),
): QrCaptureState => ({
  state: 'failed',
  reason,
  tabId: 3,
  windowId,
  route: 'shortcut',
  startedAt: 1,
  failedAt,
});

describe('ウィンドウの特定（5.1）', () => {
  test('別ウィンドウ宛ての結果は無視し、自分のウィンドウ宛てだけ処理する', async () => {
    const { qr, crop, store } = await setup();
    await qr.handleMessage(captured(8), sw);
    expect(crop).not.toHaveBeenCalled();
    expect(store.browse.getState().pendingImport).toBeNull();

    await qr.handleMessage(captured(7), sw);
    expect(crop).toHaveBeenCalledOnce();
    expect(store.browse.getState().pendingImport).not.toBeNull();
  });

  test('サービスワーカー以外（ページ側）から届いた結果は無視する', async () => {
    const { qr, crop } = await setup();
    await qr.handleMessage(captured(7), page);
    await qr.handleMessage({ type: 'QR_CAPTURE_FAILED', reason: 'restricted', windowId: 7 }, page);
    expect(crop).not.toHaveBeenCalled();
    expect(qr.ui.getState().notice).toBeNull();
  });

  test('ウィンドウ ID を得られなければ何も処理しない', async () => {
    const { qr, crop } = await setup({ getWindowId: async () => undefined });
    await qr.handleMessage(captured(7), sw);
    expect(crop).not.toHaveBeenCalled();
  });

  test('ウィンドウ ID の取得に一度失敗しても undefined を固定せず次回再取得する', async () => {
    const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const getWindowId = vi
      .fn<() => Promise<number | undefined>>()
      .mockRejectedValueOnce(new Error('temporary'))
      .mockResolvedValueOnce(7);
    const { qr, crop, store } = await setup({ getWindowId });
    // 起動時の取得失敗が確定するのを待つ
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith(expect.objectContaining({ message: 'temporary' })),
    );
    log.mockRestore();
    expect(getWindowId).toHaveBeenCalledTimes(1);
    await qr.handleMessage(captured(7), sw);
    expect(crop).toHaveBeenCalledOnce();
    expect(store.browse.getState().pendingImport).not.toBeNull();
    expect(getWindowId).toHaveBeenCalledTimes(2);
  });
});

describe('ボタン経路（5.2）', () => {
  test('await を挟まずに許可を求め、許可されたら開始を送って読み取り待ちにする', async () => {
    const { qr, requestPermission, send } = await setup();
    const done = qr.startFromButton();
    // 呼び出しの中で同期的に許可を求めている。
    expect(requestPermission).toHaveBeenCalledOnce();
    await done;
    expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'START_QR_CAPTURE', windowId: 7 });
    expect(qr.ui.getState().waiting).toBe(true);
  });

  test.each([
    ['⌥⇧Q', 'ページへのアクセスが許可されませんでした。ショートカット（⌥⇧Q）で読み取れます'],
    [
      'Alt+Shift+Q',
      'ページへのアクセスが許可されませんでした。ショートカット（Alt+Shift+Q）で読み取れます',
    ],
    ['', 'ページへのアクセスが許可されませんでした。ショートカット（未設定）で読み取れます'],
  ])('拒否されたら現在のキー（%j）で案内し、開始しない', async (shortcut, message) => {
    const { qr, send } = await setup({
      requestPermission: vi.fn(async () => false),
      getShortcut: vi.fn(async () => shortcut),
    });
    await qr.startFromButton();
    expect(qr.ui.getState().notice).toBe(message);
    expect(qr.ui.getState().waiting).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  test('許可の要求が例外でもエラーを記録して拒否と同じ案内を出す', async () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const err = new Error('not in user gesture');
    const { qr, send } = await setup({
      requestPermission: vi.fn(() => {
        throw err;
      }),
    });
    await qr.startFromButton();
    expect(errorSpy).toHaveBeenCalledWith(err);
    expect(qr.ui.getState().notice).toBe(formatPermissionDeniedMessage('⌥⇧Q'));
    expect(send).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  test('ボタン開始時にウィンドウ ID を取得できなければエラーを記録して案内を出す', async () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    const err = new Error('window lookup failed');
    const { qr, send } = await setup({
      getWindowId: vi.fn(async () => {
        throw err;
      }),
    });
    await qr.startFromButton();
    expect(errorSpy).toHaveBeenCalledWith(err);
    expect(qr.ui.getState()).toMatchObject({
      waiting: false,
      notice: QR_CAPTURE_ERROR_MESSAGE,
    });
    expect(send).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  test('開始メッセージの送信に失敗したら待ち表示を解除してエラー案内を出す', async () => {
    const { qr } = await setup({
      send: vi.fn(async () => {
        throw new Error('worker unavailable');
      }),
    });
    await qr.startFromButton();
    expect(qr.ui.getState()).toMatchObject({
      waiting: false,
      notice: QR_CAPTURE_ERROR_MESSAGE,
    });
  });
});

describe('読み取り待ちとキャンセル（5.3）', () => {
  test('起動時に自分のウィンドウの待ちを読み込む', async () => {
    const harness = await createUnlockedHarness(vaultWithFolder());
    await harness.session.set({ [QR_CAPTURE_KEY]: waitingState(7) });
    const qr = createQrCaptureController(harness.store, {
      session: harness.session,
      withLock: fakeLock(),
      getWindowId: async () => 7,
    });
    qr.connect();
    await vi.waitFor(() => expect(qr.ui.getState().waiting).toBe(true));
  });

  test('パネルを開いたまま別の経路で始まった待ちを表示し、開始時の場所を記録する', async () => {
    const { qr, session, store } = await setup();
    store.browse.getState().openFolder('f-1', store.getSnapshot().vault);
    await session.set({ [QR_CAPTURE_KEY]: waitingState(8) });
    await Promise.resolve();
    expect(qr.ui.getState().waiting).toBe(false);
    await session.set({ [QR_CAPTURE_KEY]: waitingState(7) });
    await vi.waitFor(() => expect(qr.ui.getState().waiting).toBe(true));
    expect(qr.ui.getState().openedAt).toBe('f-1');
  });

  test('キャンセルで中止を送り、待ちを終える', async () => {
    const { qr, send } = await setup();
    await qr.startFromButton();
    await qr.cancel();
    expect(send).toHaveBeenLastCalledWith({ type: 'CANCEL_QR_CAPTURE', windowId: 7 });
    expect(qr.ui.getState().waiting).toBe(false);
  });

  test('別のウィンドウで始まったら、こちらの待ちを終える', async () => {
    const { qr, session } = await setup();
    await qr.startFromButton();
    expect(qr.ui.getState().waiting).toBe(true);
    await session.set({ [QR_CAPTURE_KEY]: waitingState(8) });
    await vi.waitFor(() => expect(qr.ui.getState().waiting).toBe(false));
  });

  test('ページ側の中止が中継されたら待ちを終える', async () => {
    const { qr } = await setup();
    await qr.startFromButton();
    await qr.handleMessage({ type: 'QR_CAPTURE_CANCELLED', windowId: 8 }, sw);
    expect(qr.ui.getState().waiting).toBe(true);
    await qr.handleMessage({ type: 'QR_CAPTURE_CANCELLED', windowId: 7 }, sw);
    expect(qr.ui.getState().waiting).toBe(false);
    expect(qr.ui.getState().notice).toBeNull();
  });
});

describe('失敗の案内（5.4）', () => {
  test.each([
    ['restricted', QR_RESTRICTED_MESSAGE],
    ['capture_error', QR_CAPTURE_ERROR_MESSAGE],
    ['permission', formatPermissionDeniedMessage('⌥⇧Q')],
  ] as const)('%s の案内を出し、待ちを終えて保存済みの失敗を消す', async (reason, message) => {
    const { qr, session } = await setup();
    await qr.startFromButton();
    await session.set({ [QR_CAPTURE_KEY]: failedState(7, reason) });
    await qr.handleMessage({ type: 'QR_CAPTURE_FAILED', reason, windowId: 7 }, sw);
    expect(qr.ui.getState()).toMatchObject({ waiting: false, notice: message });
    expect(session.values[QR_CAPTURE_KEY]).toBeUndefined();
  });

  test('起動前に確定した失敗を起動時に表示して消す', async () => {
    const harness = await createUnlockedHarness(vaultWithFolder());
    await harness.session.set({ [QR_CAPTURE_KEY]: failedState(7, 'restricted', 50_000) });
    const qr = createQrCaptureController(harness.store, {
      session: harness.session,
      withLock: fakeLock(),
      getWindowId: async () => 7,
      now: () => 60_000,
    });
    qr.connect();
    await vi.waitFor(() => expect(qr.ui.getState().notice).toBe(QR_RESTRICTED_MESSAGE));
    await vi.waitFor(() => expect(harness.session.values[QR_CAPTURE_KEY]).toBeUndefined());
  });

  test('古い失敗は起動時に表示せず消す', async () => {
    const harness = await createUnlockedHarness(vaultWithFolder());
    await harness.session.set({ [QR_CAPTURE_KEY]: failedState(7, 'capture_error', 1_000) });
    const qr = createQrCaptureController(harness.store, {
      session: harness.session,
      withLock: fakeLock(),
      getWindowId: async () => 7,
      now: () => 1_000 + 60_001,
    });
    qr.connect();
    await vi.waitFor(() => expect(harness.session.values[QR_CAPTURE_KEY]).toBeUndefined());
    expect(qr.ui.getState().notice).toBeNull();
  });

  test('別ウィンドウの失敗は表示も消去もしない', async () => {
    const harness = await createUnlockedHarness(vaultWithFolder());
    const failed = failedState(8, 'restricted', Date.now());
    await harness.session.set({ [QR_CAPTURE_KEY]: failed });
    const getWindowId = vi.fn(async () => 7);
    const qr = createQrCaptureController(harness.store, {
      session: harness.session,
      withLock: fakeLock(),
      getWindowId,
    });
    qr.connect();
    await vi.waitFor(() => expect(getWindowId).toHaveBeenCalledOnce());
    expect(qr.ui.getState().notice).toBeNull();
    expect(harness.session.values[QR_CAPTURE_KEY]).toEqual(failed);
  });
});

describe('結果の受け取り（6.4）', () => {
  test('TOTP なら読み取り元オリジンと開始時の場所を付けて取り込みダイアログを開く', async () => {
    const { qr, store, crop, decode } = await setup();
    store.browse.getState().openFolder('f-1', store.getSnapshot().vault);
    await qr.startFromButton();
    // 待ちの間に別の場所へ移っても、開始時の場所を使う。
    store.browse.getState().navigateTo(ROOT_ID, store.getSnapshot().vault);
    const msg = captured(7);
    await qr.handleMessage(msg, sw);

    expect(crop).toHaveBeenCalledExactlyOnceWith(
      'data:image/png;base64,AAAA',
      msg.rect,
      msg.viewport,
    );
    expect(decode).toHaveBeenCalledOnce();
    expect(msg.imageDataUrl).toBe('');
    expect(store.browse.getState().pendingImport).toEqual({
      otp: expect.objectContaining({ secret: SECRET }),
      issuer: 'Example',
      account: 'alice@example.com',
      openedAt: 'f-1',
      source: { origin: 'https://stg.example.com', host: 'stg.example.com' },
    });
    expect(qr.ui.getState()).toMatchObject({ waiting: false, notice: null });
  });

  test.each([undefined, 'null', 'file://', 'chrome-extension://x'])(
    'http(s) 以外のオリジン（%j）は渡さない',
    async (pageOrigin) => {
      const { qr, store } = await setup();
      await qr.handleMessage(
        { ...captured(7), source: pageOrigin === undefined ? {} : { origin: pageOrigin } },
        sw,
      );
      expect(store.browse.getState().pendingImport?.source).toBeUndefined();
    },
  );

  test('QR が無い画像では貼り付けと同じ案内を出す', async () => {
    const { qr, store } = await setup({
      decode: vi.fn(async () => ({ ok: false, reason: 'not_found' }) as const),
    });
    await qr.startFromButton();
    await qr.handleMessage(captured(7), sw);
    expect(qr.ui.getState()).toMatchObject({ waiting: false, notice: QR_NOT_FOUND_MESSAGE });
    expect(store.browse.getState().pendingImport).toBeNull();
  });

  test('HOTP と TOTP 以外は 04 と同じ文言で案内する', async () => {
    const decode = vi.fn<() => Promise<DecodeOutcome>>();
    const { qr } = await setup({ decode });
    decode.mockResolvedValueOnce({ ok: true, text: `otpauth://hotp/x?secret=${SECRET}` });
    await qr.handleMessage(captured(7), sw);
    expect(qr.ui.getState().notice).toBe('HOTPは未対応です');
    decode.mockResolvedValueOnce({ ok: true, text: 'https://example.com/' });
    await qr.handleMessage(captured(7), sw);
    expect(qr.ui.getState().notice).toBe('TOTP用のQRコードではありません: https://example.com/');
  });

  test('切り抜きに失敗したら読み込めなかった旨を出す', async () => {
    const { qr } = await setup({ crop: vi.fn(async () => Promise.reject(new Error('bad'))) });
    await qr.handleMessage(captured(7), sw);
    expect(qr.ui.getState().notice).toBe(QR_LOAD_FAILED_MESSAGE);
  });
});

describe('ロック中の保留（7.1）', () => {
  test('保留した QR の取り込みを開始できないときは再読み取りを案内する', async () => {
    const { qr, store } = await setup();
    await store.lockNow();
    await qr.handleMessage(captured(), sw);
    store.browse.setState({
      startImport: () => {
        throw new Error('import failed');
      },
    });
    await store.unlock('password1234');
    expect(qr.ui.getState().pendingCapture).toBeNull();
    expect(qr.ui.getState().notice).toContain('もう一度QRコードを読み取ってください');
  });

  test('ロック中の TOTP は保持し、2回目で上書き、読み取れなければ保持しない', async () => {
    const decode = vi.fn<() => Promise<DecodeOutcome>>();
    const { qr, store } = await setup({ decode });
    await store.lockNow();
    expect(store.getSnapshot().status).toBe('locked');

    decode.mockResolvedValueOnce({ ok: true, text: TOTP_URI });
    await qr.handleMessage(captured(7), sw);
    expect(qr.ui.getState().pendingCapture).toMatchObject({ issuer: 'Example', openedAt: ROOT_ID });
    expect(store.browse.getState().pendingImport).toBeNull();

    decode.mockResolvedValueOnce({ ok: true, text: TOTP_URI_2 });
    await qr.handleMessage(captured(7), sw);
    expect(qr.ui.getState().pendingCapture).toMatchObject({ issuer: 'Other' });

    decode.mockResolvedValueOnce({ ok: false, reason: 'not_found' });
    await qr.handleMessage(captured(7), sw);
    expect(qr.ui.getState().pendingCapture).toMatchObject({ issuer: 'Other' });
    expect(qr.ui.getState().notice).toBe(QR_NOT_FOUND_MESSAGE);
  });

  test('ロック中に読み取れなければ何も保持しない', async () => {
    const { qr, store } = await setup({
      decode: vi.fn(async () => ({ ok: false, reason: 'not_found' }) as const),
    });
    await store.lockNow();
    await qr.handleMessage(captured(7), sw);
    expect(qr.ui.getState().pendingCapture).toBeNull();
  });

  test('ロック解除中は保持せずにダイアログを開く', async () => {
    const { qr, store } = await setup();
    await qr.handleMessage(captured(7), sw);
    expect(qr.ui.getState().pendingCapture).toBeNull();
    expect(store.browse.getState().pendingImport).toMatchObject({ issuer: 'Example' });
  });

  test('ロック解除に成功したら保持した結果でダイアログを開き、保持をやめる（7.3）', async () => {
    const { qr, store } = await setup();
    await store.lockNow();
    await qr.handleMessage(captured(7), sw);
    await store.unlock('password1234');
    expect(store.getSnapshot().status).toBe('unlocked');
    expect(store.browse.getState().pendingImport).toMatchObject({
      issuer: 'Example',
      account: 'alice@example.com',
      source: { origin: 'https://stg.example.com', host: 'stg.example.com' },
    });
    expect(qr.ui.getState().pendingCapture).toBeNull();
  });

  test('保持した結果はストレージに書き込まない', async () => {
    const { qr, store, local, session } = await setup();
    await store.lockNow();
    local.set.mockClear();
    session.set.mockClear();
    await qr.handleMessage(captured(7), sw);
    expect(qr.ui.getState().pendingCapture).not.toBeNull();
    for (const area of [local, session]) {
      for (const [items] of area.set.mock.calls) {
        expect(JSON.stringify(items)).not.toContain(SECRET);
      }
    }
    expect(JSON.stringify([local.values, session.values])).not.toMatch(
      new RegExp(`${SECRET}|otpauth|data:image`),
    );
  });
});

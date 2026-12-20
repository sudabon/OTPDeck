import jsQR from 'jsqr';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  decodeQr,
  decodeQrFromBlob,
  ImageLoadError,
  isNativeBarcodeDetectorSupported,
  loadImageDataFromBlob,
  MAX_DECODE_LONG_EDGE,
  MAX_UPSCALE_LONG_EDGE,
  resetNativeDetectorCache,
  upscale2xNearest,
  type QrDetector,
} from '../../src/qr/decode';
import { composeHorizontal, makeQrRgba, makeSolidImage } from './helpers/qrImage';

const TOTP_URI = 'otpauth://totp/ACME:john?secret=JBSWY3DPEHPK3PXP&issuer=ACME';
const OTHER_URL = 'https://example.com/landing';

afterEach(() => {
  resetNativeDetectorCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('decodeQr (4.2 - 4.4)', () => {
  test('白背景の QR を読み取れる', async () => {
    const img = makeQrRgba(TOTP_URI, { scale: 4, margin: 4 });
    const res = await decodeQr(img, { nativeDetector: null });
    expect(res).toEqual({ ok: true, text: TOTP_URI });
  });

  test('白黒反転した QR を読み取れる', async () => {
    const img = makeQrRgba(TOTP_URI, { scale: 4, margin: 4, inverted: true });
    const res = await decodeQr(img, { nativeDetector: null });
    expect(res).toEqual({ ok: true, text: TOTP_URI });
  });

  test('等倍では読み取れない小さい QR を 2倍最近傍拡大で読み取れる', async () => {
    const shortTotp = 'otpauth://totp/a?secret=JBSWY3DPEHPK3PXP';
    const tiny = makeQrRgba(shortTotp, { scale: 1, margin: 1 });
    const directResult = jsQR(tiny.data, tiny.width, tiny.height, {
      inversionAttempts: 'attemptBoth',
    });
    expect(directResult).toBeNull();

    const upscaled = upscale2xNearest(tiny);
    expect(upscaled.width).toBe(tiny.width * 2);
    expect(upscaled.height).toBe(tiny.height * 2);

    const res = await decodeQr(tiny, { nativeDetector: null });
    expect(res).toEqual({ ok: true, text: shortTotp });
  });

  test('長辺 2048px 超の画像では 2倍拡大の段を省く', async () => {
    const spyJsQr = vi.fn(() => null);
    const large = makeSolidImage(MAX_UPSCALE_LONG_EDGE + 1, 10);
    const res = await decodeQr(large, {
      nativeDetector: null,
      jsQrFn: spyJsQr as unknown as typeof jsQR,
    });
    expect(res).toEqual({ ok: false, reason: 'not_found' });
    // 等倍の1回だけ呼ばれ、2倍拡大では呼ばれない
    expect(spyJsQr).toHaveBeenCalledTimes(1);
  });

  test('組み込み検出器モックが先に使われ、成功時は後段の jsQR が呼ばれない', async () => {
    const spyJsQr = vi.fn(jsQR);
    const detector: QrDetector = {
      detect: vi.fn(async () => [{ rawValue: TOTP_URI }]),
    };
    const img = makeQrRgba(TOTP_URI, { scale: 4 });

    const withNative = await decodeQr(img, {
      nativeDetector: detector,
      jsQrFn: spyJsQr as unknown as typeof jsQR,
    });
    const withoutNative = await decodeQr(img, { nativeDetector: null });

    expect(withNative).toEqual({ ok: true, text: TOTP_URI });
    expect(withNative).toEqual(withoutNative);
    expect(detector.detect).toHaveBeenCalledTimes(1);
    expect(spyJsQr).not.toHaveBeenCalled();
  });

  test('4.3 URL の QR と otpauth の QR が並んだ画像から、検出器あり・なしの両方で otpauth を選ぶ', async () => {
    const urlQr = makeQrRgba(OTHER_URL, { scale: 4, margin: 4 });
    const totpQr = makeQrRgba(TOTP_URI, { scale: 4, margin: 4 });
    const combined = composeHorizontal([urlQr, totpQr], 24);

    // 検出器あり（URL が先頭でも otpauth を優先）
    const detector: QrDetector = {
      detect: vi.fn(async () => [{ rawValue: OTHER_URL }, { rawValue: TOTP_URI }]),
    };
    expect(await decodeQr(combined, { nativeDetector: detector })).toEqual({
      ok: true,
      text: TOTP_URI,
    });

    // 検出器なし（jsQR で塗りつぶし再走査して otpauth を採用）
    expect(await decodeQr(combined, { nativeDetector: null })).toEqual({
      ok: true,
      text: TOTP_URI,
    });
  });

  test('QR が含まれない画像は not_found を返す', async () => {
    const blank = makeSolidImage(64, 64);
    expect(await decodeQr(blank, { nativeDetector: null })).toEqual({
      ok: false,
      reason: 'not_found',
    });
  });

  test('4.4 BarcodeDetector の有無と qr_code の有無を判定しキャッシュする', async () => {
    // 1. BarcodeDetector なし
    vi.stubGlobal('BarcodeDetector', undefined);
    expect(await isNativeBarcodeDetectorSupported()).toBe(false);

    // 2. BarcodeDetector あり、qr_code なし
    resetNativeDetectorCache();
    const getFormatsNoQr = vi.fn(async () => ['ean_13']);
    class FakeNoQr {
      static getSupportedFormats = getFormatsNoQr;
      detect = vi.fn(async () => []);
    }
    vi.stubGlobal('BarcodeDetector', FakeNoQr);
    expect(await isNativeBarcodeDetectorSupported()).toBe(false);
    expect(await isNativeBarcodeDetectorSupported()).toBe(false);
    expect(getFormatsNoQr).toHaveBeenCalledTimes(1);

    // 3. BarcodeDetector あり、qr_code あり
    resetNativeDetectorCache();
    const detectMock = vi.fn(async () => [{ rawValue: TOTP_URI }]);
    const getFormatsWithQr = vi.fn(async () => ['ean_13', 'qr_code']);
    class FakeWithQr {
      static getSupportedFormats = getFormatsWithQr;
      detect = detectMock;
    }
    vi.stubGlobal('BarcodeDetector', FakeWithQr);
    expect(await isNativeBarcodeDetectorSupported()).toBe(true);
    expect(await isNativeBarcodeDetectorSupported()).toBe(true);
    expect(getFormatsWithQr).toHaveBeenCalledTimes(1);

    // useNativeDetector: false なら使われない
    const spyJsQr = vi.fn(jsQR);
    const img = makeQrRgba(TOTP_URI, { scale: 4 });
    await decodeQr(img, { useNativeDetector: false, jsQrFn: spyJsQr as unknown as typeof jsQR });
    expect(detectMock).not.toHaveBeenCalled();
    expect(spyJsQr).toHaveBeenCalled();

    // useNativeDetector: true なら使われる
    const res = await decodeQr(img, { useNativeDetector: true });
    expect(res).toEqual({ ok: true, text: TOTP_URI });
    expect(detectMock).toHaveBeenCalledTimes(1);
  });

  test('4.5 decodeQrFromBlob は bitmap.close() を呼び、読み込み失敗時は ImageLoadError を投げる', async () => {
    const closeSpy = vi.fn();
    const qrImg = makeQrRgba(TOTP_URI, { scale: 4 });
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({
        width: qrImg.width,
        height: qrImg.height,
        close: closeSpy,
      })),
    );
    vi.stubGlobal(
      'OffscreenCanvas',
      class FakeOffscreenCanvas {
        constructor(
          public width: number,
          public height: number,
        ) {}
        getContext() {
          return {
            drawImage: vi.fn(),
            getImageData: () => qrImg,
          };
        }
      },
    );

    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const res = await decodeQrFromBlob(blob, { nativeDetector: null });
    expect(res).toEqual({ ok: true, text: TOTP_URI });
    expect(closeSpy).toHaveBeenCalledTimes(1);

    // 壊れた画像の読み込み失敗
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        throw new Error('Invalid image');
      }),
    );
    await expect(decodeQrFromBlob(blob, { nativeDetector: null })).rejects.toBeInstanceOf(
      ImageLoadError,
    );
  });

  test('長辺が上限を超える画像は縦横比を保って縮小してから読み取る', async () => {
    const drawCalls: unknown[][] = [];
    const canvasSizes: Array<[number, number]> = [];
    vi.stubGlobal(
      'OffscreenCanvas',
      class FakeOffscreenCanvas {
        constructor(
          public width: number,
          public height: number,
        ) {
          canvasSizes.push([width, height]);
        }
        getContext() {
          return {
            drawImage: (...args: unknown[]) => drawCalls.push(args),
            getImageData: (_x: number, _y: number, w: number, h: number) => ({
              width: w,
              height: h,
              data: new Uint8ClampedArray(w * h * 4),
            }),
          };
        }
      },
    );

    // 横長 4800x2400 -> 2400x1200
    const closeLandscape = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 4800, height: 2400, close: closeLandscape })),
    );
    const landscape = await loadImageDataFromBlob(new Blob([new Uint8Array([1])]));
    expect(landscape.width).toBe(MAX_DECODE_LONG_EDGE);
    expect(landscape.height).toBe(MAX_DECODE_LONG_EDGE / 2);
    expect(closeLandscape).toHaveBeenCalledOnce();

    // 縦長 3000x6000 -> 1200x2400
    const closePortrait = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 3000, height: 6000, close: closePortrait })),
    );
    const portrait = await loadImageDataFromBlob(new Blob([new Uint8Array([1])]));
    expect(portrait.width).toBe(MAX_DECODE_LONG_EDGE / 2);
    expect(portrait.height).toBe(MAX_DECODE_LONG_EDGE);
    expect(closePortrait).toHaveBeenCalledOnce();
    expect(canvasSizes).toEqual([
      [MAX_DECODE_LONG_EDGE, MAX_DECODE_LONG_EDGE / 2],
      [MAX_DECODE_LONG_EDGE / 2, MAX_DECODE_LONG_EDGE],
    ]);
    expect(drawCalls).toHaveLength(2);
  });
});

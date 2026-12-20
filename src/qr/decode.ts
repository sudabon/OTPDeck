import jsQR, { type QRCode as JsQrCode } from 'jsqr';

// 利用可能な環境では jsQR の前に BarcodeDetector を試す。
export const USE_NATIVE_BARCODE_DETECTOR = true;
export const MAX_UPSCALE_LONG_EDGE = 2048;
export const MAX_DECODE_LONG_EDGE = 2400;
const MAX_JSQR_SCANS = 4;
const OTPAUTH_PREFIX_RE = /^otpauth:\/\//i;

export interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface DetectedBarcode {
  rawValue: string;
}

export interface QrDetector {
  detect(image: RgbaImage): Promise<DetectedBarcode[]>;
}

export type DecodeOutcome = { ok: true; text: string } | { ok: false; reason: 'not_found' };

export interface DecodeDeps {
  nativeDetector?: QrDetector | null;
  useNativeDetector?: boolean;
  jsQrFn?: typeof jsQR;
}

export class ImageLoadError extends Error {
  constructor(message = 'Failed to load image') {
    super(message);
    this.name = 'ImageLoadError';
  }
}

interface BarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): QrDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

let cachedNativeSupport: Promise<boolean> | null = null;
let cachedNativeInstance: QrDetector | null = null;

export function resetNativeDetectorCache(): void {
  cachedNativeSupport = null;
  cachedNativeInstance = null;
}

function getBarcodeDetectorCtor(): BarcodeDetectorConstructor | undefined {
  const ctor = (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector;
  return typeof ctor === 'function' ? (ctor as BarcodeDetectorConstructor) : undefined;
}

export function isNativeBarcodeDetectorSupported(): Promise<boolean> {
  if (cachedNativeSupport !== null) return cachedNativeSupport;

  const ctor = getBarcodeDetectorCtor();
  if (!ctor || typeof ctor.getSupportedFormats !== 'function') {
    cachedNativeSupport = Promise.resolve(false);
    return cachedNativeSupport;
  }

  cachedNativeSupport = ctor
    .getSupportedFormats()
    .then((formats) => Array.isArray(formats) && formats.includes('qr_code'))
    .catch(() => false);
  return cachedNativeSupport;
}

async function getDefaultNativeDetector(): Promise<QrDetector | null> {
  if (!(await isNativeBarcodeDetectorSupported())) return null;
  if (cachedNativeInstance) return cachedNativeInstance;

  const ctor = getBarcodeDetectorCtor();
  if (!ctor) return null;
  try {
    cachedNativeInstance = new ctor({ formats: ['qr_code'] });
    return cachedNativeInstance;
  } catch {
    return null;
  }
}

export function selectPreferredQr(values: readonly string[]): string | null {
  const nonEmpty = values.filter((v) => v.length > 0);
  if (nonEmpty.length === 0) return null;
  const otpauth = nonEmpty.find((v) => OTPAUTH_PREFIX_RE.test(v));
  return otpauth ?? nonEmpty[0]!;
}

export function upscale2xNearest(image: RgbaImage): RgbaImage {
  const { width, height, data } = image;
  const outWidth = width * 2;
  const outHeight = height * 2;
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);

  for (let y = 0; y < height; y++) {
    const srcRowOffset = y * width * 4;
    const dstRow0 = y * 2 * outWidth * 4;
    const dstRow1 = (y * 2 + 1) * outWidth * 4;
    for (let x = 0; x < width; x++) {
      const s = srcRowOffset + x * 4;
      const r = data[s]!;
      const g = data[s + 1]!;
      const b = data[s + 2]!;
      const a = data[s + 3]!;

      const d0 = dstRow0 + x * 8;
      const d1 = dstRow1 + x * 8;

      out[d0] = r;
      out[d0 + 1] = g;
      out[d0 + 2] = b;
      out[d0 + 3] = a;
      out[d0 + 4] = r;
      out[d0 + 5] = g;
      out[d0 + 6] = b;
      out[d0 + 7] = a;

      out[d1] = r;
      out[d1 + 1] = g;
      out[d1 + 2] = b;
      out[d1 + 3] = a;
      out[d1 + 4] = r;
      out[d1 + 5] = g;
      out[d1 + 6] = b;
      out[d1 + 7] = a;
    }
  }

  return { data: out, width: outWidth, height: outHeight };
}

function maskQrRegionWhite(
  buffer: Uint8ClampedArray,
  width: number,
  height: number,
  code: JsQrCode,
): void {
  const { topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner } = code.location;
  const xs = [topLeftCorner.x, topRightCorner.x, bottomRightCorner.x, bottomLeftCorner.x];
  const ys = [topLeftCorner.y, topRightCorner.y, bottomRightCorner.y, bottomLeftCorner.y];

  const pad = 2;
  const minX = Math.max(0, Math.floor(Math.min(...xs)) - pad);
  const maxX = Math.min(width - 1, Math.ceil(Math.max(...xs)) + pad);
  const minY = Math.max(0, Math.floor(Math.min(...ys)) - pad);
  const maxY = Math.min(height - 1, Math.ceil(Math.max(...ys)) + pad);

  for (let y = minY; y <= maxY; y++) {
    let idx = (y * width + minX) * 4;
    for (let x = minX; x <= maxX; x++) {
      buffer[idx] = 255;
      buffer[idx + 1] = 255;
      buffer[idx + 2] = 255;
      buffer[idx + 3] = 255;
      idx += 4;
    }
  }
}

function cropRgba(
  image: RgbaImage,
  x0: number,
  y0: number,
  cropWidth: number,
  cropHeight: number,
): RgbaImage {
  const out = new Uint8ClampedArray(cropWidth * cropHeight * 4);
  for (let y = 0; y < cropHeight; y++) {
    const srcStart = ((y0 + y) * image.width + x0) * 4;
    const srcEnd = srcStart + cropWidth * 4;
    out.set(image.data.subarray(srcStart, srcEnd), y * cropWidth * 4);
  }
  return { data: out, width: cropWidth, height: cropHeight };
}

function scanRegionWithMasking(image: RgbaImage, jsQrFn: typeof jsQR): string[] {
  const first = jsQrFn(image.data, image.width, image.height, {
    inversionAttempts: 'attemptBoth',
  });
  if (!first || first.data.length === 0) return [];
  if (OTPAUTH_PREFIX_RE.test(first.data)) {
    return [first.data];
  }

  const found: string[] = [first.data];
  const work = new Uint8ClampedArray(image.data);
  maskQrRegionWhite(work, image.width, image.height, first);

  for (let attempt = 1; attempt < MAX_JSQR_SCANS; attempt++) {
    const next = jsQrFn(work, image.width, image.height, {
      inversionAttempts: 'attemptBoth',
    });
    if (!next || next.data.length === 0) break;
    if (OTPAUTH_PREFIX_RE.test(next.data)) {
      found.push(next.data);
      return found;
    }
    found.push(next.data);
    maskQrRegionWhite(work, image.width, image.height, next);
  }

  return found;
}

function scanWithJsQr(image: RgbaImage, jsQrFn: typeof jsQR): string | null {
  const found = scanRegionWithMasking(image, jsQrFn);
  const directPreferred = selectPreferredQr(found);
  if (directPreferred !== null && OTPAUTH_PREFIX_RE.test(directPreferred)) {
    return directPreferred;
  }

  // 複数の QR が並ぶ画像では jsQR のロケータが 6 個以上のファインダパターンで失敗しうるため、
  // 細長い画像では左右（または上下）に分割して再走査する。
  if (image.width >= 64 && image.height >= 64) {
    const subRegions: RgbaImage[] = [];
    if (image.width >= image.height * 1.2) {
      const leftWidth = Math.ceil(image.width * 0.55);
      const rightStart = Math.floor(image.width * 0.45);
      subRegions.push(
        cropRgba(image, 0, 0, leftWidth, image.height),
        cropRgba(image, rightStart, 0, image.width - rightStart, image.height),
      );
    } else if (image.height >= image.width * 1.2) {
      const topHeight = Math.ceil(image.height * 0.55);
      const bottomStart = Math.floor(image.height * 0.45);
      subRegions.push(
        cropRgba(image, 0, 0, image.width, topHeight),
        cropRgba(image, 0, bottomStart, image.width, image.height - bottomStart),
      );
    }

    for (const region of subRegions) {
      const regionFound = scanRegionWithMasking(region, jsQrFn);
      for (const value of regionFound) {
        if (OTPAUTH_PREFIX_RE.test(value)) {
          return value;
        }
        found.push(value);
      }
    }
  }

  return selectPreferredQr(found);
}

export async function decodeQr(image: RgbaImage, deps: DecodeDeps = {}): Promise<DecodeOutcome> {
  const jsQrFn = deps.jsQrFn ?? jsQR;
  const useNative = deps.useNativeDetector ?? USE_NATIVE_BARCODE_DETECTOR;

  let detector: QrDetector | null = null;
  if (deps.nativeDetector !== undefined) {
    detector = deps.nativeDetector;
  } else if (useNative) {
    detector = await getDefaultNativeDetector();
  }

  if (detector) {
    try {
      const detected = await detector.detect(image);
      const preferred = selectPreferredQr(detected.map((item) => item.rawValue));
      if (preferred !== null) {
        return { ok: true, text: preferred };
      }
    } catch {
      // 組み込み検出器が失敗した場合は同梱デコーダへフォールバックする
    }
  }

  const direct = scanWithJsQr(image, jsQrFn);
  if (direct !== null) {
    return { ok: true, text: direct };
  }

  if (Math.max(image.width, image.height) <= MAX_UPSCALE_LONG_EDGE) {
    const upscaled = upscale2xNearest(image);
    const second = scanWithJsQr(upscaled, jsQrFn);
    if (second !== null) {
      return { ok: true, text: second };
    }
  }

  return { ok: false, reason: 'not_found' };
}

export async function loadImageDataFromBlob(blob: Blob): Promise<ImageData> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new ImageLoadError('Could not decode image blob');
  }

  try {
    const { width, height } = bitmap;
    if (width <= 0 || height <= 0) {
      throw new ImageLoadError('Image has invalid dimensions');
    }
    const longEdge = Math.max(width, height);
    const scale = longEdge > MAX_DECODE_LONG_EDGE ? MAX_DECODE_LONG_EDGE / longEdge : 1;
    const targetWidth = scale < 1 ? Math.max(1, Math.round(width * scale)) : width;
    const targetHeight = scale < 1 ? Math.max(1, Math.round(height * scale)) : height;
    const canvas = new OffscreenCanvas(targetWidth, targetHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new ImageLoadError('2D context unavailable');
    }
    ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    return ctx.getImageData(0, 0, targetWidth, targetHeight);
  } finally {
    bitmap.close();
  }
}

export async function decodeQrFromBlob(blob: Blob, deps?: DecodeDeps): Promise<DecodeOutcome> {
  const refs: { blob: Blob | null; imageData: ImageData | null } = {
    blob,
    imageData: null,
  };
  try {
    refs.imageData = await loadImageDataFromBlob(refs.blob!);
    refs.blob = null;
    return await decodeQr(refs.imageData, deps);
  } finally {
    refs.imageData = null;
    refs.blob = null;
  }
}

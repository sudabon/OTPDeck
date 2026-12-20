import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { computeCropRect, cropCapturedImage, dataUrlToBlob } from '../../src/qr/crop';
import { ImageLoadError } from '../../src/qr/decode';

afterEach(() => vi.unstubAllGlobals());

const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const size = (w: number, h: number) => ({ w, h });

test.each([
  [
    'デバイスピクセル比 1',
    size(1280, 720),
    size(1280, 720),
    rect(100, 100, 200, 200),
    rect(92, 92, 216, 216),
  ],
  [
    'デバイスピクセル比 2',
    size(1280, 720),
    size(2560, 1440),
    rect(100, 100, 200, 200),
    rect(184, 184, 432, 432),
  ],
  [
    'ページズーム 150%',
    size(800, 450),
    size(1200, 675),
    rect(100, 100, 200, 200),
    rect(138, 138, 324, 324),
  ],
  [
    '左上の端で切り詰める',
    size(1280, 720),
    size(1280, 720),
    rect(4, 4, 100, 100),
    rect(0, 0, 112, 112),
  ],
  [
    '右下の端で切り詰める',
    size(1280, 720),
    size(1280, 720),
    rect(1200, 650, 76, 66),
    rect(1192, 642, 88, 78),
  ],
])('%s', (_name, viewport, image, selection, expected) => {
  expect(computeCropRect(selection, viewport, image)).toEqual(expected);
});

// 端数のある倍率: 開始は切り下げ、終了は切り上げ。
test.each([
  // ズーム 110%（1280 → 1164 CSS px 相当で画像 1280 px）
  [size(1164, 655), size(1280, 720), rect(100, 100, 120, 120), rect(101, 101, 150, 150)],
  // DPR 1.25
  [size(1280, 720), size(1600, 900), rect(101, 33, 77, 50), rect(116, 31, 117, 83)],
  // DPR 1.5 かつ ズーム 90%
  [size(1422, 800), size(1920, 1080), rect(10.5, 20.25, 99.5, 60), rect(3, 16, 157, 104)],
  // DPR 3
  [size(390, 844), size(1170, 2532), rect(95, 300, 200, 200), rect(261, 876, 648, 648)],
])('端数のある倍率 %j → %j', (viewport, image, selection, expected) => {
  const crop = computeCropRect(selection, viewport, image);
  expect(crop).toEqual(expected);
  const s = image.w / viewport.w;
  // 余白込みの選択範囲を必ず含み、画像からははみ出さない。
  expect(crop.x).toBeLessThanOrEqual((selection.x - 8) * s + 1e-9);
  expect(crop.x + crop.w).toBeGreaterThanOrEqual(
    Math.min((selection.x + selection.w + 8) * s, image.w) - 1e-9,
  );
  expect(crop.x + crop.w).toBeLessThanOrEqual(image.w);
  expect(crop.y + crop.h).toBeLessThanOrEqual(image.h);
});

test('整数になるはずの値が浮動小数の誤差で1画素ずれない', () => {
  // (32 + 50 + 8) * 1.1 は 99.00000000000001 になるが、切り上げは 99 にする。
  expect(computeCropRect(rect(32, 32, 50, 50), size(1000, 1000), size(1100, 1100))).toEqual(
    rect(26, 26, 73, 73),
  );
});

test('ビューポートの幅が 0 なら例外', () => {
  expect(() => computeCropRect(rect(0, 0, 10, 10), size(0, 0), size(10, 10))).toThrow(RangeError);
});

test('dataURL を Blob に変換し、バイト列と MIME が往復する', async () => {
  const bytes = new Uint8Array(256).map((_, i) => i);
  const base64 = Buffer.from(bytes).toString('base64');
  const blob = dataUrlToBlob(`data:image/png;base64,${base64}`);
  expect(blob.type).toBe('image/png');
  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
  expect(dataUrlToBlob('data:image/jpeg;base64,').type).toBe('image/jpeg');
});

test.each([
  'data:text/plain;base64,AAAA',
  'data:image/png,%89PNG',
  'https://example.com/a.png',
  'data:image/png;base64,@@@@',
  'data:image/png;base64,A',
])('対応しない dataURL は ImageLoadError (%s)', (url) => {
  expect(() => dataUrlToBlob(url)).toThrow(ImageLoadError);
});

test('src/qr/ は dataURL の変換に fetch を使わない', () => {
  for (const file of ['crop.ts', 'decode.ts']) {
    const source = readFileSync(new URL(`../../src/qr/${file}`, import.meta.url), 'utf8');
    expect(source).not.toMatch(/\bfetch\s*\(/);
  }
});

function stubCanvas(bitmapSize: { width: number; height: number }) {
  const bitmap = { ...bitmapSize, close: vi.fn() };
  const drawImage = vi.fn();
  const getImageData = vi.fn((x: number, y: number, w: number, h: number) => ({
    x,
    y,
    width: w,
    height: h,
  }));
  const canvases: Array<{ width: number; height: number }> = [];
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => bitmap),
  );
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      constructor(
        public width: number,
        public height: number,
      ) {
        canvases.push(this);
      }
      getContext() {
        return { drawImage, getImageData };
      }
    },
  );
  return { bitmap, drawImage, getImageData, canvases };
}

test('撮影画像の倍率で切り抜き、終わったら ImageBitmap を閉じる', async () => {
  const { bitmap, drawImage, canvases } = stubCanvas({ width: 2560, height: 1440 });
  const data = await cropCapturedImage(
    'data:image/png;base64,AAAA',
    rect(100, 100, 200, 200),
    size(1280, 720),
  );
  expect(data).toMatchObject({ width: 432, height: 432 });
  expect(canvases).toEqual([expect.objectContaining({ width: 432, height: 432 })]);
  expect(drawImage).toHaveBeenCalledExactlyOnceWith(bitmap, 184, 184, 432, 432, 0, 0, 432, 432);
  expect(bitmap.close).toHaveBeenCalledOnce();
});

test('画像の外を選んだら ImageLoadError で、ImageBitmap は閉じる', async () => {
  const { bitmap } = stubCanvas({ width: 100, height: 100 });
  await expect(
    cropCapturedImage('data:image/png;base64,AAAA', rect(500, 500, 50, 50), size(100, 100)),
  ).rejects.toThrow(ImageLoadError);
  expect(bitmap.close).toHaveBeenCalledOnce();
});

test('画像として読めなければ ImageLoadError', async () => {
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => Promise.reject(new DOMException('bad'))),
  );
  await expect(
    cropCapturedImage('data:image/png;base64,AAAA', rect(0, 0, 50, 50), size(100, 100)),
  ).rejects.toThrow(ImageLoadError);
});

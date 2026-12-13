import type { Rect, Size } from '../messaging/types';
import { ImageLoadError } from './decode';

export const CROP_MARGIN_CSS_PX = 8;

// 浮動小数の誤差で切り下げ・切り上げが1画素ずれないよう、十分小さい桁で丸める。
const snap = (value: number) => Math.round(value * 1e6) / 1e6;
const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);

/**
 * 選択範囲（ビューポート基準の CSS px）を撮影画像の画素座標に換算する。
 * 倍率は撮影画像の幅 ÷ ビューポートの幅で、デバイスピクセル比とページズームをまとめて吸収する。
 * 開始は切り下げ、終了は切り上げにして、端数で QR の端を削らない。
 */
export function computeCropRect(
  rect: Rect,
  viewport: Size,
  imageSize: Size,
  margin = CROP_MARGIN_CSS_PX,
): Rect {
  if (!(viewport.w > 0)) throw new RangeError('ビューポートの幅が正しくありません');
  const scale = imageSize.w / viewport.w;
  const x0 = clamp(Math.floor(snap((rect.x - margin) * scale)), imageSize.w);
  const y0 = clamp(Math.floor(snap((rect.y - margin) * scale)), imageSize.h);
  const x1 = clamp(Math.ceil(snap((rect.x + rect.w + margin) * scale)), imageSize.w);
  const y1 = clamp(Math.ceil(snap((rect.y + rect.h + margin) * scale)), imageSize.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const DATA_URL_RE = /^data:(image\/[\w.+-]+);base64,([A-Za-z0-9+/]*={0,2})$/;

// CSP の connect-src 'none' では dataURL を fetch で読めないので、atob で変換する。
export function dataUrlToBlob(dataUrl: string): Blob {
  const match = DATA_URL_RE.exec(dataUrl);
  if (!match) throw new ImageLoadError('Unsupported data URL');
  let binary: string;
  try {
    binary = atob(match[2]!);
  } catch {
    throw new ImageLoadError('Invalid base64 data');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: match[1] });
}

/** 撮影画像から選択範囲（余白付き）を切り抜いた画素を返す。 */
export async function cropCapturedImage(
  imageDataUrl: string,
  rect: Rect,
  viewport: Size,
): Promise<ImageData> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(dataUrlToBlob(imageDataUrl));
  } catch (error) {
    if (error instanceof ImageLoadError) throw error;
    throw new ImageLoadError('Could not decode captured image');
  }
  try {
    const crop = computeCropRect(rect, viewport, { w: bitmap.width, h: bitmap.height });
    if (crop.w <= 0 || crop.h <= 0) throw new ImageLoadError('Selection is outside the image');
    const canvas = new OffscreenCanvas(crop.w, crop.h);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new ImageLoadError('2D context unavailable');
    ctx.drawImage(bitmap, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
    return ctx.getImageData(0, 0, crop.w, crop.h);
  } finally {
    bitmap.close();
  }
}

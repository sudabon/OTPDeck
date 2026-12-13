import QRCode from 'qrcode';
import type { RgbaImage } from '../../../src/qr/decode';

export interface MakeQrImageOptions {
  scale?: number;
  margin?: number;
  inverted?: boolean;
  errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
}

export function makeQrRgba(text: string, options: MakeQrImageOptions = {}): RgbaImage {
  const scale = options.scale ?? 4;
  const margin = options.margin ?? 4;
  const inverted = options.inverted ?? false;
  const qr = QRCode.create(text, {
    errorCorrectionLevel: options.errorCorrectionLevel ?? 'M',
  });

  const moduleCount = qr.modules.size;
  const totalModules = moduleCount + margin * 2;
  const size = totalModules * scale;
  const data = new Uint8ClampedArray(size * size * 4);

  const dark = inverted ? 255 : 0;
  const light = inverted ? 0 : 255;

  for (let py = 0; py < size; py++) {
    const my = Math.floor(py / scale) - margin;
    for (let px = 0; px < size; px++) {
      const mx = Math.floor(px / scale) - margin;
      const isDark =
        mx >= 0 && mx < moduleCount && my >= 0 && my < moduleCount
          ? Boolean(qr.modules.get(my, mx))
          : false;
      const color = isDark ? dark : light;
      const idx = (py * size + px) * 4;
      data[idx] = color;
      data[idx + 1] = color;
      data[idx + 2] = color;
      data[idx + 3] = 255;
    }
  }

  return { data, width: size, height: size };
}

export function composeHorizontal(images: readonly RgbaImage[], gap = 20, bg = 255): RgbaImage {
  if (images.length === 0) {
    return { data: new Uint8ClampedArray(0), width: 0, height: 0 };
  }

  const width =
    images.reduce((sum, img) => sum + img.width, 0) + gap * Math.max(0, images.length - 1);
  const height = Math.max(...images.map((img) => img.height));
  const data = new Uint8ClampedArray(width * height * 4);

  for (let i = 0; i < data.length; i += 4) {
    data[i] = bg;
    data[i + 1] = bg;
    data[i + 2] = bg;
    data[i + 3] = 255;
  }

  let offsetX = 0;
  for (const img of images) {
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        const s = (y * img.width + x) * 4;
        const d = (y * width + (offsetX + x)) * 4;
        data[d] = img.data[s]!;
        data[d + 1] = img.data[s + 1]!;
        data[d + 2] = img.data[s + 2]!;
        data[d + 3] = img.data[s + 3]!;
      }
    }
    offsetX += img.width + gap;
  }

  return { data, width, height };
}

export function makeSolidImage(
  width: number,
  height: number,
  rgb: readonly [number, number, number] = [255, 255, 255],
): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = 255;
  }
  return { data, width, height };
}

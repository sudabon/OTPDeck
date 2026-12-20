import qrcode from 'qrcode-generator';

// Version 40 / M / Byte。buildOtpauth の出力は ASCII。
export const fitsQr = (uri: string) => uri.length <= 2331;
export function qrMatrix(text: string) {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const length = qr.getModuleCount();
  return Array.from({ length }, (_, y) => Array.from({ length }, (_, x) => qr.isDark(y, x)));
}
export function renderQrSvg(text: string) {
  const matrix = qrMatrix(text),
    size = matrix.length + 8;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(ns, 'rect');
  bg.setAttribute('width', '100%');
  bg.setAttribute('height', '100%');
  bg.setAttribute('fill', 'white');
  const path = document.createElementNS(ns, 'path');
  let d = '';
  matrix.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    }),
  );
  path.setAttribute('d', d);
  path.setAttribute('fill', 'black');
  svg.append(bg, path);
  return svg;
}
export function qrPixels(matrix: boolean[][], scale = 8) {
  const width = (matrix.length + 8) * scale;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  matrix.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let i = 0; i < scale; i++) {
        let offset = (((y + 4) * scale + i) * width + (x + 4) * scale) * 4;
        for (let j = 0; j < scale; j++, offset += 4) data.fill(0, offset, offset + 3);
      }
    }),
  );
  return { width, height: width, data };
}
export async function renderQrPng(text: string, scale = 8) {
  const { width, data } = qrPixels(qrMatrix(text), scale);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = width;
  canvas.getContext('2d')!.putImageData(new ImageData(data, width, width), 0, 0);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG'))), 'image/png'),
  );
}

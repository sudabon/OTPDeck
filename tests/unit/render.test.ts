// @vitest-environment jsdom
import { test, expect } from 'vitest';
import { decodeQr } from '../../src/qr/decode';
import { fitsQr, qrMatrix, qrPixels, renderQrSvg } from '../../src/qr/render';
test('QR M の形式情報と余白、画素の往復', async () => {
  const text =
    'otpauth://totp/ACME:john?secret=JBSWY3DPEHPK3PXP&issuer=ACME&algorithm=SHA1&digits=6&period=30';
  const matrix = qrMatrix(text),
    size = matrix.length + 8;
  expect([matrix[8]![0], matrix[8]![1]]).toEqual([true, false]);
  const svg = renderQrSvg(text);
  expect(svg.getAttribute('viewBox')).toBe(`0 0 ${size} ${size}`);
  expect(svg.firstElementChild?.getAttribute('fill')).toBe('white');
  const coords = Array.from(
    svg
      .querySelector('path')!
      .getAttribute('d')!
      .matchAll(/M(\d+) (\d+)/g),
    (m) => [Number(m[1]), Number(m[2])],
  ).flat();
  expect(Math.min(...coords)).toBe(4);
  expect(Math.max(...coords)).toBe(size - 5);
  expect(await decodeQr(qrPixels(matrix))).toEqual({ ok: true, text });
});
test('M の容量境界', () => {
  expect(fitsQr('a'.repeat(2331))).toBe(true);
  expect(qrMatrix('a'.repeat(2331))).toHaveLength(177);
  expect(fitsQr('a'.repeat(2332))).toBe(false);
  expect(() => qrMatrix('a'.repeat(2332))).toThrow();
});

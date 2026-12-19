import { describe, expect, test } from 'vitest';
import { composeHorizontal, makeQrRgba, makeSolidImage } from './helpers/qrImage';

describe('qrImage test helper (4.1)', () => {
  test('倍率・余白・白黒反転に応じた寸法と色の RGBA 配列を生成する', () => {
    const normal = makeQrRgba('hello', { scale: 2, margin: 4, inverted: false });
    // Version 1 QR = 21 modules; (21 + 8) * 2 = 58
    expect(normal.width).toBe(58);
    expect(normal.height).toBe(58);
    expect(normal.data.length).toBe(58 * 58 * 4);
    // 左上の余白は白
    expect([normal.data[0], normal.data[1], normal.data[2], normal.data[3]]).toEqual([
      255, 255, 255, 255,
    ]);

    const inverted = makeQrRgba('hello', { scale: 2, margin: 4, inverted: true });
    expect(inverted.width).toBe(58);
    // 左上の余白は黒
    expect([inverted.data[0], inverted.data[1], inverted.data[2], inverted.data[3]]).toEqual([
      0, 0, 0, 255,
    ]);
    // ファインダパターンの左上角 (margin=4, scale=2 -> px=8, py=8) は反転で白
    const cornerIdx = (8 * inverted.width + 8) * 4;
    expect(inverted.data[cornerIdx]).toBe(255);
  });

  test('composeHorizontal で複数画像を横並びに合成する', () => {
    const a = makeSolidImage(10, 12, [10, 20, 30]);
    const b = makeSolidImage(8, 16, [40, 50, 60]);
    const combined = composeHorizontal([a, b], 5, 255);
    expect(combined.width).toBe(10 + 5 + 8);
    expect(combined.height).toBe(16);
    // 左側ピクセルは a
    expect([combined.data[0], combined.data[1], combined.data[2]]).toEqual([10, 20, 30]);
    // 隙間は白
    const gapIdx = 11 * 4;
    expect([combined.data[gapIdx], combined.data[gapIdx + 1], combined.data[gapIdx + 2]]).toEqual([
      255, 255, 255,
    ]);
    // 右側は b
    const bIdx = 15 * 4;
    expect([combined.data[bIdx], combined.data[bIdx + 1], combined.data[bIdx + 2]]).toEqual([
      40, 50, 60,
    ]);
  });
});

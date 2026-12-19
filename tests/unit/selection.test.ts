import { expect, test } from 'vitest';
import { isTooSmall, normalizeRect } from '../../src/qr/selection';

test('逆向きのドラッグでも同じ矩形になる', () => {
  const forward = normalizeRect({ x: 100, y: 100 }, { x: 300, y: 300 });
  expect(forward).toEqual({ x: 100, y: 100, w: 200, h: 200 });
  expect(normalizeRect({ x: 300, y: 300 }, { x: 100, y: 100 })).toEqual(forward);
  expect(normalizeRect({ x: 300, y: 100 }, { x: 100, y: 300 })).toEqual(forward);
  expect(normalizeRect({ x: 100, y: 300 }, { x: 300, y: 100 })).toEqual(forward);
});

test.each([
  [{ w: 20, h: 20 }, false],
  [{ w: 200, h: 200 }, false],
  [{ w: 19, h: 100 }, true],
  [{ w: 100, h: 19 }, true],
  [{ w: 15, h: 100 }, true],
  [{ w: 0, h: 0 }, true],
])('%j は小さすぎる: %s', (size, expected) => {
  expect(isTooSmall({ x: 0, y: 0, ...size })).toBe(expected);
});

test('クリックだけ（0×0）は小さすぎる', () => {
  expect(isTooSmall(normalizeRect({ x: 50, y: 60 }, { x: 50, y: 60 }))).toBe(true);
});

import { expect, test } from 'vitest';
import { parseClearDelay } from '../../../src/core/clearDelay';

test.each([1, 30, 600])('消去までの秒数 %i', (seconds) => {
  expect(parseClearDelay('#s=' + seconds)).toBe(seconds);
});

test.each(['#s=0', '#s=601', '#s=1.5', '#s=abc', '#s=1e2', '#s=2&x=3', '#x=30', ''])(
  '無効なハッシュ %s では予約しない',
  (hash) => expect(parseClearDelay(hash)).toBeNull(),
);

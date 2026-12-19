import { expect, test } from 'vitest';
import { computeHighlightSegments } from '../../src/ui/highlight';

test('大文字小文字を無視して複数語と重なりをマージする', () => {
  expect(computeHighlightSegments('AdminUser', 'adm')).toEqual([
    { text: 'Adm', highlighted: true },
    { text: 'inUser', highlighted: false },
  ]);

  // 重なり合う語（"adm" と "dmi"）を1つの範囲に統合する
  expect(computeHighlightSegments('admin', 'adm dmi')).toEqual([
    { text: 'admi', highlighted: true },
    { text: 'n', highlighted: false },
  ]);

  // 複数箇所・複数語
  expect(computeHighlightSegments('サービスA / prod', 'a pr')).toEqual([
    { text: 'サービス', highlighted: false },
    { text: 'A', highlighted: true },
    { text: ' / ', highlighted: false },
    { text: 'pr', highlighted: true },
    { text: 'od', highlighted: false },
  ]);

  // 空白のみのクエリはハイライトしない
  expect(computeHighlightSegments('admin', '   ')).toEqual([{ text: 'admin', highlighted: false }]);
});

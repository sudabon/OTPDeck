import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

test('キーボードのフォーカス表示を CSS で消さない', () => {
  for (const file of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.css')) continue;
    const css = readFileSync(join('src', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (selectors!.split(',').every((s) => s.trim().endsWith(':focus:not(:focus-visible)')))
        continue;
      expect(body, file + ' ' + selectors).not.toMatch(
        /\boutline\s*:\s*(?:none|0(?:px)?)\s*(?=!important|;|$)/i,
      );
    }
  }
});

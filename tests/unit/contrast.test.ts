import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const css = readFileSync('src/ui/theme.css', 'utf8');
const themes = [...css.matchAll(/:root\s*\{([^}]+)\}/g)];

function luminance(hex: string) {
  const channels = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

test.each(['light', 'dark'])('%s のテキストと操作対象は AA のコントラストを満たす', (theme) => {
  const block = themes[theme === 'light' ? 0 : 1]![1]!;
  const colors = new Map<string, number>();
  for (const [, key, value] of block.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    if (key!.startsWith('font-') || key!.startsWith('shadow-')) continue;
    expect(value, key).toMatch(/^#[0-9a-f]{6}$/i);
    colors.set(key!, luminance(value!));
  }
  function check(text: string, background: string, min = 4.5) {
    const a = colors.get(text)!;
    const b = colors.get(background)!;
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    expect.soft(ratio, text + ' / ' + background).toBeGreaterThanOrEqual(min);
  }
  for (const bg of [
    'surface',
    'surface-elevated',
    'surface-selected',
    'surface-hover',
    'field',
    'accent-soft',
  ]) {
    for (const fg of ['text', 'subtle', 'accent', 'error']) check(fg, bg);
    for (const fg of ['focus-ring', 'border-strong', 'accent', 'env-prod']) check(fg, bg, 3);
  }
  for (const tag of ['prod', 'stg', 'dev', 'other']) {
    const color = 'env-' + tag;
    check(color + '-text', color + '-bg');
    check(color, color + '-bg', 3);
    check(color, 'surface-elevated', 3);
    check('focus-ring', color + '-bg', 3);
  }
  check('contrast', 'accent');
  check('contrast', 'error');
  check('mark-text', 'mark-bg');
  check('toast-text', 'toast-bg');
  check('error', 'env-prod-bg');
  check('accent', 'ring-track', 3);
  check('env-prod', 'ring-track', 3);
});

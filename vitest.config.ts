import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

const plugins = await WxtVitest();
// Vitest が import.meta.env を処理する前に WXT の定義を登録する。
for (const plugin of plugins) {
  if (plugin && 'name' in plugin && plugin.name === 'wxt:globals')
    Object.assign(plugin, { enforce: 'pre' });
}

export default defineConfig({
  plugins,
  test: { include: ['tests/unit/**/*.test.ts'] },
});

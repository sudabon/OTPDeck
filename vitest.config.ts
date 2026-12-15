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
  test: {
    maxWorkers: '50%',
    coverage: {
      provider: 'v8',
      include: [
        'src/{core,crypto,storage,ui,qr,messaging,logging}/**/*.{ts,tsx}',
        'entrypoints/**/*.{ts,tsx}',
      ],
      reporter: ['text'],
      thresholds: {
        'src/core/**': { lines: 90 },
        'src/crypto/**': { lines: 90 },
        'src/storage/**': { lines: 90 },
        'entrypoints/**': { lines: 80 },
      },
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'core',
          include: ['tests/unit/core/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'unit',
          setupFiles: ['tests/unit/dialogSetup.ts'],
          include: ['tests/unit/**/*.test.{ts,tsx}'],
          exclude: ['tests/unit/core/**/*.test.ts'],
        },
      },
    ],
  },
});

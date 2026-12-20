import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier/flat';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const network = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'];

export default defineConfig(
  globalIgnores(['.output/', '.wxt/', '.pnpm-store/', '.uv-cache/', '.agents/', '.claude/']),
  js.configs.recommended,
  tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  prettier,
  {
    languageOptions: {
      globals: { window: 'readonly', self: 'readonly' },
    },
    rules: {
      'no-console': 'error',
      'no-restricted-globals': ['error', { globals: network, checkGlobalObject: true }],
      'no-restricted-properties': ['error', { property: 'sendBeacon' }],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'MemberExpression:matches([object.property.name="storage"], [object.property.value="storage"]):matches([property.name="sync"], [property.value="sync"])',
          message: '拡張のデータを同期ストレージに保存しないでください。',
        },
      ],
    },
  },
  {
    files: ['src/core/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['react', 'react-dom', 'wxt', '#imports'],
          patterns: ['react/*', 'react-dom/*', 'wxt/*', '@wxt-dev/*'],
        },
      ],
      'no-restricted-globals': [
        'error',
        {
          globals: [...network, 'chrome', 'browser', 'window', 'document'],
          checkGlobalObject: true,
        },
      ],
    },
  },
  {
    files: ['src/logging/logger.ts'],
    rules: { 'no-console': 'off' },
  },
);

import { defineConfig } from 'wxt';

export default defineConfig({
  imports: false,
  modules: ['@wxt-dev/module-react'],
  hooks: {
    // qr-overlay は実行時に注入するだけなので、WXT が残す空の content_scripts を取り除く。
    'build:manifestGenerated': (_wxt, manifest) => {
      if (manifest.content_scripts?.length === 0) delete manifest.content_scripts;
    },
  },
  manifest: ({ command, mode }) => ({
    name: 'TOTP Tree',
    minimum_chrome_version: '116',
    permissions: [
      'sidePanel',
      'storage',
      'activeTab',
      'scripting',
      'contextMenus',
      'alarms',
      'idle',
      'clipboardWrite',
      'offscreen',
    ],
    optional_host_permissions: ['<all_urls>'],
    // E2E ではショートカットの activeTab を付与できないため、テスト用のローカルサーバーを許可する。
    // captureVisibleTab は <all_urls> か activeTab でしか通らないので <all_urls> も足す（tasks 8.3）。
    // 本番ビルド（mode production）の manifest は変えない。
    ...(mode === 'e2e' && { host_permissions: ['http://localhost/*', '<all_urls>'] }),
    action: { default_title: 'TOTP Tree' },
    commands: {
      'start-qr-capture': {
        suggested_key: { default: 'Alt+Shift+Q' },
        description: '画面のQRコードを範囲選択で読み取る',
      },
      'open-panel': {
        suggested_key: { default: 'Alt+Shift+O' },
        description: 'TOTP Tree を開く',
      },
    },
    ...(command === 'build' && {
      content_security_policy: {
        extension_pages:
          "default-src 'self'; script-src 'self'; object-src 'self'; connect-src 'none'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-src 'none'",
      },
    }),
  }),
});

import { defineConfig } from 'wxt';

export default defineConfig({
  imports: false,
  modules: ['@wxt-dev/module-react'],
  manifest: ({ command }) => ({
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
          "script-src 'self'; object-src 'self'; connect-src 'none'; img-src 'self' data: blob:",
      },
    }),
  }),
});

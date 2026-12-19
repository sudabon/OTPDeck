import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseHTML } from 'linkedom';
import { expect, test } from 'vitest';

const output = '.output/chrome-mv3';
const read = (file: string) => readFileSync(join(output, file), 'utf8');

test('本番 manifest の権限、起動方法、CSP が仕様と一致する', () => {
  const manifest = JSON.parse(read('manifest.json'));
  expect(Object.keys(manifest).sort()).toEqual([
    'action',
    'background',
    'commands',
    'content_security_policy',
    'description',
    'icons',
    'manifest_version',
    'minimum_chrome_version',
    'name',
    'optional_host_permissions',
    'permissions',
    'side_panel',
    'version',
  ]);
  expect(manifest).toMatchObject({
    name: 'TOTP Tree',
    version: '1.0.0',
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      96: 'icon/96.png',
      128: 'icon/128.png',
    },
    manifest_version: 3,
    minimum_chrome_version: '116',
    action: { default_title: 'TOTP Tree' },
    side_panel: { default_path: 'sidepanel.html' },
    background: { service_worker: 'background.js' },
    content_security_policy: {
      extension_pages:
        "default-src 'self'; script-src 'self'; object-src 'self'; connect-src 'none'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'; frame-src 'none'",
    },
  });
  expect(manifest.commands).toEqual({
    'start-qr-capture': {
      suggested_key: { default: 'Alt+Shift+Q' },
      description: '画面のQRコードを範囲選択で読み取る',
    },
    'open-panel': {
      suggested_key: { default: 'Alt+Shift+O' },
      description: 'TOTP Tree を開く',
    },
  });
  expect([...manifest.permissions].sort()).toEqual([
    'activeTab',
    'alarms',
    'clipboardWrite',
    'contextMenus',
    'idle',
    'offscreen',
    'scripting',
    'sidePanel',
    'storage',
  ]);
  expect(manifest.optional_host_permissions).toEqual(['<all_urls>']);
  expect(manifest.permissions).not.toContain('clipboardRead');
  expect(manifest).not.toHaveProperty('optional_permissions');
  expect(manifest).not.toHaveProperty('host_permissions');
  expect(manifest).not.toHaveProperty('content_scripts');
  for (const size of [16, 32, 48, 96, 128]) {
    const png = readFileSync(join(output, manifest.icons[size]));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
  }
  expect(manifest.action).not.toHaveProperty('default_popup');
});

function checkCss(css: string) {
  // @import "..." と @import url(...)、フォントや画像の url(...) を検査する。
  expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(
    /(?:@import\s*|url\s*\(\s*)['"]?\s*(?:[a-z][\w+.-]*:)?\/\//i,
  );
}

const files = readdirSync(output, { recursive: true, encoding: 'utf8' });
test('本番の全スクリプトから開発用シードが除外されている', () => {
  const scripts = files.filter((name) => name.endsWith('.js'));
  expect(scripts.length).toBeGreaterThan(0);
  for (const file of scripts) expect(read(file), file).not.toContain('__seedDevVault');
});

test('サイドパネルの HTML が含まれる', () => {
  expect(files).toContain('sidepanel.html');
  expect(files).toContain('offscreen.html');
});

for (const file of files) {
  if (file.endsWith('.css')) {
    test(`${file} に外部リソースの参照がない`, () => checkCss(read(file)));
  }
  if (!file.endsWith('.html')) continue;

  test(`${file} にインラインスクリプトと外部リソースの参照がない`, () => {
    const { document } = parseHTML(read(file));
    for (const script of document.querySelectorAll('script')) {
      expect(script.getAttribute('src')?.trim()).toBeTruthy();
    }
    for (const node of document.querySelectorAll('script, link, img, base, source')) {
      for (const name of ['src', 'href', 'srcset']) {
        expect(node.getAttribute(name) ?? '').not.toMatch(/(?:^|[\s,])(?:[a-z][\w+.-]*:)?\/\//i);
      }
    }
    for (const node of document.querySelectorAll('style')) checkCss(node.textContent ?? '');
    for (const node of document.querySelectorAll('[style]'))
      checkCss(node.getAttribute('style') ?? '');
  });
}

// QR フィクスチャのページを配信するテスト用サーバー（Playwright の webServer から起動する）。
// localhost と 127.0.0.1 は別オリジンになるので、iframe の中身は 127.0.0.1 から読み込む。
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';
import QRCode from 'qrcode';

const PORT = Number(process.env.E2E_PORT ?? 4317);
const SECRET = 'JBSWY3DPEHPK3PXP';
const ISSUER = 'TOTP Tree E2E';
const ACCOUNT = 'e2e-user@example.test';
const URI = `otpauth://totp/${encodeURIComponent(ISSUER)}:${encodeURIComponent(ACCOUNT)}?secret=${SECRET}&issuer=${encodeURIComponent(ISSUER)}`;
const root = fileURLToPath(new URL('../fixtures/qr-pages/', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

async function qrPng(params) {
  const invert = params.get('invert') === '1';
  return QRCode.toBuffer(URI, {
    type: 'png',
    errorCorrectionLevel: 'M',
    margin: 2,
    scale: 1,
    color: invert
      ? { dark: '#ffffffff', light: '#111111ff' }
      : { dark: '#000000ff', light: '#ffffffff' },
  });
}

function qrMatrix() {
  const qr = QRCode.create(URI, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const rows = [];
  for (let y = 0; y < size; y++) {
    let row = '';
    for (let x = 0; x < size; x++) row += qr.modules.get(y, x) ? '1' : '0';
    rows.push(row);
  }
  return { size, rows };
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  try {
    if (url.pathname === '/health') return res.end('ok');
    if (url.pathname === '/qr.png') {
      res.setHeader('content-type', 'image/png');
      return res.end(await qrPng(url.searchParams));
    }
    if (url.pathname === '/qr-matrix.js') {
      res.setHeader('content-type', 'text/javascript; charset=utf-8');
      return res.end(`window.QR_MATRIX = ${JSON.stringify(qrMatrix())};`);
    }
    if (url.pathname.startsWith('/qr-pages/')) {
      const file = normalize(join(root, url.pathname.slice('/qr-pages/'.length)));
      if (!file.startsWith(root)) throw new Error('outside');
      res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream');
      return res.end(await readFile(file));
    }
    res.statusCode = 404;
    res.end('not found');
  } catch {
    res.statusCode = 404;
    res.end('not found');
  }
}).listen(PORT, '127.0.0.1');

// QR のモジュール配置（/qr-matrix.js が定義する）を canvas に描く（画像要素を使わない QR）。
const { size, rows } = window.QR_MATRIX;
const canvas = window.document.getElementById('qr');
const px = Math.round(200 * window.devicePixelRatio);
canvas.width = px;
canvas.height = px;
const ctx = canvas.getContext('2d');
const total = size + 4;
ctx.fillStyle = '#fff';
ctx.fillRect(0, 0, px, px);
ctx.fillStyle = '#000';
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    if (rows[y][x] !== '1') continue;
    const x0 = Math.round(((x + 2) * px) / total);
    const y0 = Math.round(((y + 2) * px) / total);
    const x1 = Math.round(((x + 3) * px) / total);
    const y1 = Math.round(((y + 3) * px) / total);
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
}
canvas.dataset.ready = 'true';

import { readFile, writeFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { chromium } from '@playwright/test';

const svg = await readFile(new URL('../src/icon.svg', import.meta.url), 'utf8');
const browser = await chromium.launch({ channel: 'chromium' });
try {
  const page = await browser.newPage();
  for (const size of [16, 32, 48, 96, 128]) {
    const png = await page.evaluate(
      async ({ svg, size }) => {
        const image = new window.Image();
        image.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
        await image.decode();
        const canvas = window.document.createElement('canvas');
        canvas.width = canvas.height = size;
        canvas.getContext('2d').drawImage(image, 0, 0, size, size);
        return canvas.toDataURL('image/png').split(',')[1];
      },
      { svg, size },
    );
    await writeFile(
      new URL(`../public/icon/${size}.png`, import.meta.url),
      Buffer.from(png, 'base64'),
    );
  }
} finally {
  await browser.close();
}

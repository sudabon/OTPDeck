// @vitest-environment jsdom
import { afterEach, vi, test, expect } from 'vitest';
import { startPrint } from '../../entrypoints/print/sheet';
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
test.each(['afterprint', 'timeout', 'lock'])('13件のページ分割と消去 %s', async (mode) => {
  vi.useFakeTimers();
  const items = Array.from({ length: 13 }, (_, i) => ({
    uri: 'otpauth://totp/john?secret=JBSWY3DPEHPK3PXP',
    issuer: 'a',
    account: 'john',
    path: 'a / john',
    nonStandard: i === 0,
  }));
  const addListener = vi.fn();
  vi.stubGlobal('print', vi.fn());
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'self',
      getURL: (s: string) => 'chrome-extension://self' + s,
      onMessage: { addListener, removeListener: vi.fn() },
      sendMessage: async () => ({ ok: true, job: { items, exportedAt: 0 } }),
    },
  });
  await startPrint('test');
  vi.advanceTimersByTime(100);
  expect(window.print).toHaveBeenCalledOnce();
  const pages = [...document.querySelectorAll('section')];
  expect(pages.map((p) => p.querySelectorAll('article').length)).toEqual([12, 1]);
  for (const p of pages)
    expect(p.firstElementChild?.textContent).toBe(
      'このシートは秘密情報です。保管場所に注意してください',
    );
  expect(document.querySelectorAll('small')).toHaveLength(1);
  const lock = (id: string) =>
    addListener.mock.calls[0]![0](
      { type: 'VAULT_LOCKED' },
      { id, url: 'chrome-extension://self/background.js' },
    );
  lock('other');
  expect(document.querySelectorAll('svg')).toHaveLength(13);
  if (mode === 'afterprint') window.dispatchEvent(new Event('afterprint'));
  else if (mode === 'timeout') vi.advanceTimersByTime(299900);
  else lock('self');
  expect(document.body.innerHTML).toBe('このタブを閉じてください');
});

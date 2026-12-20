// @vitest-environment jsdom
import { afterEach, vi, test, expect } from 'vitest';
import { startPrint } from '../../entrypoints/print/sheet';
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test.each(['missing', 'rejected', 'lock', 'render'] as const)(
  '印刷の失敗・応答前のロックで描画しない %s',
  async (mode) => {
    vi.useFakeTimers();
    const addListener = vi.fn();
    const removeListener = vi.fn();
    vi.stubGlobal('print', vi.fn());
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'self',
        getURL: (s: string) => 'chrome-extension://self' + s,
        onMessage: { addListener, removeListener },
        sendMessage: async () => {
          if (mode === 'rejected') throw new Error('no receiver');
          if (mode === 'missing') return { ok: false };
          if (mode === 'render') return { ok: true, job: { exportedAt: 0, items: [null] } };
          return { ok: true, job: { items: [], exportedAt: 0 } };
        },
      },
    });
    const printing = startPrint('test');
    if (mode === 'lock') {
      addListener.mock.calls[0]![0](
        { type: 'VAULT_LOCKED' },
        { id: 'self', url: 'chrome-extension://self/background.js' },
      );
    }
    await printing;
    vi.advanceTimersByTime(100);
    expect(window.print).not.toHaveBeenCalled();
    expect(removeListener).toHaveBeenCalledWith(addListener.mock.calls[0]![0]);
    expect(document.body.textContent).toContain(
      mode === 'lock'
        ? 'このタブを閉じて'
        : mode === 'render'
          ? '描画できませんでした'
          : '印刷データがありません',
    );
  },
);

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

test('VAULT_LOCKED が届かなくても session の dek が削除されたら画面を消去する', async () => {
  vi.useFakeTimers();
  const items = [
    {
      uri: 'otpauth://totp/john?secret=JBSWY3DPEHPK3PXP',
      issuer: 'a',
      account: 'john',
      path: 'a / john',
      nonStandard: false,
    },
  ];
  const sessionAdd = vi.fn();
  const sessionRemove = vi.fn();
  vi.stubGlobal('print', vi.fn());
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'self',
      getURL: (s: string) => 'chrome-extension://self' + s,
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      sendMessage: async () => ({ ok: true, job: { items, exportedAt: 0 } }),
    },
    storage: {
      session: {
        onChanged: { addListener: sessionAdd, removeListener: sessionRemove },
      },
    },
  });
  await startPrint('test');
  vi.advanceTimersByTime(100);
  expect(document.querySelectorAll('svg')).toHaveLength(1);
  const onSessionChanged = sessionAdd.mock.calls[0]![0] as (
    changes: Record<string, chrome.storage.StorageChange>,
  ) => void;

  // 無関係な変更や dek の書き込みでは消去しない
  onSessionChanged({ lastActivityAt: { oldValue: 1, newValue: 2 } });
  onSessionChanged({ dek: { newValue: 'abc' } });
  expect(document.querySelectorAll('svg')).toHaveLength(1);

  // dek の削除で消去され、リスナーも解除される
  onSessionChanged({ dek: { oldValue: 'abc', newValue: undefined } });
  expect(document.body.innerHTML).toBe('このタブを閉じてください');
  expect(sessionRemove).toHaveBeenCalledWith(onSessionChanged);
});

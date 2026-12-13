import { afterEach, describe, expect, test, vi } from 'vitest';
import { createEmptyVault } from '../../src/core/tree';
import { ROOT_ID } from '../../src/core/types';
import { createClockStore } from '../../src/ui/clock';
import { createPanelStore } from '../../src/ui/store';
import { fakeLock, fakeStorage } from './fakeStorage';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('import store state & highlight timer (5.2)', () => {
  test('highlightEntry は 2000ms 後に highlightedId を自動で消す', async () => {
    vi.useFakeTimers();

    const listeners: Array<(msg: unknown, sender: chrome.runtime.MessageSender) => void> = [];
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'self',
        getURL: (p: string) => 'chrome-extension://self' + p,
        onMessage: {
          addListener: (fn: (msg: unknown, sender: chrome.runtime.MessageSender) => void) =>
            listeners.push(fn),
          removeListener: vi.fn(),
        },
        sendMessage: vi.fn(async () => undefined),
      },
    });

    const store = createPanelStore({
      local: fakeStorage(),
      session: fakeStorage(),
      withLock: fakeLock(),
      iterations: 1000,
      notify: vi.fn(async () => undefined),
      clock: createClockStore(() => 10_000),
    });

    store.browse.getState().highlightEntry('entry-1');
    expect(store.browse.getState().highlightedId).toBe('entry-1');

    vi.advanceTimersByTime(1999);
    expect(store.browse.getState().highlightedId).toBe('entry-1');

    vi.advanceTimersByTime(1);
    expect(store.browse.getState().highlightedId).toBeNull();
  });

  test('VAULT_LOCKED 受信時に取り込み関連の状態がすべて空になる', async () => {
    const listeners: Array<(msg: unknown, sender: chrome.runtime.MessageSender) => void> = [];
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'self',
        getURL: (p: string) => 'chrome-extension://self' + p,
        onMessage: {
          addListener: (fn: (msg: unknown, sender: chrome.runtime.MessageSender) => void) =>
            listeners.push(fn),
          removeListener: vi.fn(),
        },
        sendMessage: vi.fn(async () => undefined),
      },
    });

    const local = fakeStorage();
    const session = fakeStorage();
    const store = createPanelStore({
      local,
      session,
      withLock: fakeLock(),
      iterations: 1000,
      notify: vi.fn(async () => undefined),
      clock: createClockStore(() => 10_000),
    });
    const disconnect = store.connect();
    await store.setup('password1234');
    await store.repo.mutate(() => ({ ok: true, value: createEmptyVault({ now: 1000 }) }));

    store.browse.getState().openManualImport('folder-1');
    store.browse.getState().openBulkImport({
      rows: [],
      counts: { ready: 0, duplicate: 0, error: 0, total: 0 },
    });
    store.browse.getState().startImport({
      otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      issuer: 'ACME',
      account: 'admin',
      openedAt: ROOT_ID,
    });
    store.browse.getState().highlightEntry('entry-1');

    // VAULT_LOCKED を拡張ページ送信元から受信
    for (const fn of listeners) {
      fn({ type: 'VAULT_LOCKED' }, { id: 'self', url: 'chrome-extension://self/background.js' });
    }

    expect(store.getSnapshot().status).toBe('locked');
    expect(store.browse.getState().activeImportScreen).toBe('none');
    expect(store.browse.getState().pendingImport).toBeNull();
    expect(store.browse.getState().bulkImportResult).toBeNull();
    expect(store.browse.getState().highlightedId).toBeNull();

    disconnect();
  });
});

import { vi } from 'vitest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Listener = (...args: any[]) => unknown;

export function fakeEvent<T extends Listener = Listener>() {
  const listeners: T[] = [];
  return {
    listeners,
    addListener: vi.fn((fn: T) => {
      listeners.push(fn);
    }),
    removeListener: vi.fn((fn: T) => {
      const i = listeners.indexOf(fn);
      if (i >= 0) listeners.splice(i, 1);
    }),
    fire: (...args: Parameters<T>) => listeners.map((fn) => fn(...args)),
  };
}

/** サービスワーカーの QR 取り込みが使う chrome API のフェイク。 */
export function fakeQrChrome() {
  return {
    runtime: {
      onInstalled: fakeEvent(),
      getContexts: vi.fn(async () => [{ contextType: 'SIDE_PANEL' }]),
    },
    commands: { onCommand: fakeEvent() },
    contextMenus: {
      onClicked: fakeEvent(),
      removeAll: vi.fn((cb?: () => void) => cb?.()),
      create: vi.fn(),
    },
    tabs: {
      onRemoved: fakeEvent(),
      onUpdated: fakeEvent(),
      sendMessage: vi.fn(async () => undefined),
      query: vi.fn(async (): Promise<Array<{ id?: number; windowId: number }>> => []),
      captureVisibleTab: vi.fn(async () => 'data:image/png;base64,AAAA'),
    },
    scripting: {
      executeScript: vi.fn<
        (
          injection: chrome.scripting.ScriptInjection<unknown[], unknown>,
        ) => Promise<chrome.scripting.InjectionResult[]>
      >(async () => [{ documentId: 'doc-1', frameId: 0, result: undefined }]),
    },
    permissions: { contains: vi.fn(async () => false) },
    sidePanel: {
      open: vi.fn(async () => undefined),
      setPanelBehavior: vi.fn(async () => undefined),
    },
  };
}

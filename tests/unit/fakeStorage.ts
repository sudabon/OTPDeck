import { vi } from 'vitest';
import type { StorageArea, StorageListener, WithLock } from '../../src/storage/adapter';

export function fakeLock(): WithLock {
  const queues = new Map<string, Promise<void>>();
  return (name, fn) => {
    const result = (queues.get(name) ?? Promise.resolve()).then(fn);
    queues.set(
      name,
      result.then(
        () => undefined,
        () => undefined,
      ),
    );
    return result;
  };
}

export function fakeStorage(deliver: (notify: () => void) => void = (notify) => notify()) {
  const values: Record<string, unknown> = {};
  const listeners = new Set<StorageListener>();
  function change(items: Record<string, unknown>) {
    const changes: Record<string, chrome.storage.StorageChange> = {};
    for (const [key, newValue] of Object.entries(items)) {
      changes[key] = { oldValue: values[key], newValue };
      if (newValue === undefined) delete values[key];
      else values[key] = structuredClone(newValue);
    }
    // 既定は set の解決前。通知をキューに積むテストでは解決後の順序も再現する。
    const recipients = [...listeners];
    const snapshot = structuredClone(changes);
    deliver(() => {
      for (const listener of recipients)
        if (listeners.has(listener)) listener(structuredClone(snapshot));
    });
  }
  return {
    values,
    get: vi.fn(async (key: string) => ({ [key]: structuredClone(values[key]) })),
    set: vi.fn(async (items: Record<string, unknown>) => change(items)),
    remove: vi.fn(async (keys: string[]) =>
      change(Object.fromEntries(keys.map((k) => [k, undefined]))),
    ),
    onChanged: {
      addListener: (fn: StorageListener) => listeners.add(fn),
      removeListener: (fn: StorageListener) => listeners.delete(fn),
    },
  } satisfies StorageArea & { values: Record<string, unknown> };
}

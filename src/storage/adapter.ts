export type StorageListener = (changes: Record<string, chrome.storage.StorageChange>) => void;

export type WithLock = <T>(name: string, fn: () => Promise<T>) => Promise<T>;
export const withWebLock: WithLock = async (name, fn) => await navigator.locks.request(name, fn);

export interface StorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
  onChanged: {
    addListener(listener: StorageListener): void;
    removeListener(listener: StorageListener): void;
  };
}

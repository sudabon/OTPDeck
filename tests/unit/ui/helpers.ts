import userEvent from '@testing-library/user-event';
import { webcrypto } from 'node:crypto';
import { vi } from 'vitest';
import type { Vault } from '../../../src/core/types';
import { createClockStore } from '../../../src/ui/clock';
import { createPanelStore, type PanelStore } from '../../../src/ui/store';
import { fakeLock, fakeStorage } from '../fakeStorage';

export interface UnlockedTestHarness {
  store: PanelStore;
  local: ReturnType<typeof fakeStorage>;
  session: ReturnType<typeof fakeStorage>;
  notify: ReturnType<typeof vi.fn>;
  clipboardWrite: ReturnType<typeof vi.fn>;
  setupUser: (
    options?: Parameters<typeof userEvent.setup>[0],
  ) => ReturnType<typeof userEvent.setup>;
  disconnect: () => void;
}

function toNodeUint8Array(data: BufferSource): Uint8Array<ArrayBuffer> {
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  return Buffer.from(new Uint8Array(data));
}

function installJsdomWebCryptoBridge() {
  const realSubtle = webcrypto.subtle;
  const wrappedSubtle = new Proxy(realSubtle, {
    get(target, prop, receiver) {
      if (prop === 'importKey') {
        return (
          format: KeyFormat,
          keyData: BufferSource | JsonWebKey,
          algorithm:
            | AlgorithmIdentifier
            | RsaHashedImportParams
            | EcKeyImportParams
            | HmacImportParams
            | AesKeyAlgorithm,
          extractable: boolean,
          keyUsages: KeyUsage[],
        ) => {
          const normalized = format === 'jwk' ? keyData : toNodeUint8Array(keyData as BufferSource);
          return (target.importKey as (...args: unknown[]) => Promise<CryptoKey>)(
            format,
            normalized,
            algorithm,
            extractable,
            keyUsages,
          );
        };
      }
      if (prop === 'sign') {
        return (
          algorithm: AlgorithmIdentifier | RsaPssParams | EcdsaParams,
          key: CryptoKey,
          data: BufferSource,
        ) => target.sign(algorithm, key, toNodeUint8Array(data));
      }
      if (prop === 'encrypt') {
        return (
          algorithm:
            AlgorithmIdentifier | RsaOaepParams | AesCtrParams | AesCbcParams | AesGcmParams,
          key: CryptoKey,
          data: BufferSource,
        ) => target.encrypt(algorithm, key, toNodeUint8Array(data));
      }
      if (prop === 'decrypt') {
        return (
          algorithm:
            AlgorithmIdentifier | RsaOaepParams | AesCtrParams | AesCbcParams | AesGcmParams,
          key: CryptoKey,
          data: BufferSource,
        ) => target.decrypt(algorithm, key, toNodeUint8Array(data));
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  vi.stubGlobal('crypto', {
    subtle: wrappedSubtle,
    getRandomValues: <T extends ArrayBufferView>(arr: T): T =>
      webcrypto.getRandomValues(arr as unknown as Uint8Array) as unknown as T,
    randomUUID: () => webcrypto.randomUUID(),
  });
}

export async function createUnlockedHarness(
  initialVault?: Vault,
  options: { nowMs?: number } = {},
): Promise<UnlockedTestHarness> {
  installJsdomWebCryptoBridge();

  const origin = 'chrome-extension://self';
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'self',
      getURL: (path: string) => origin + path,
      onMessage: {
        addListener: vi.fn(),
        removeListener: vi.fn(),
      },
      sendMessage: vi.fn(async () => undefined),
    },
  });

  const clipboardWrite = vi.fn(async () => undefined);
  const attachClipboard = () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: clipboardWrite },
    });
  };
  attachClipboard();

  const setupUser = (userOptions?: Parameters<typeof userEvent.setup>[0]) => {
    const user = userEvent.setup(userOptions);
    // userEvent.setup() が navigator.clipboard を上書きするため、直後にスパイを再接続する。
    attachClipboard();
    return user;
  };

  const local = fakeStorage();
  const session = fakeStorage();
  const withLock = fakeLock();
  const notify = vi.fn(async () => {});
  const clock = createClockStore(() => options.nowMs ?? Date.now());
  const store = createPanelStore({
    local,
    session,
    withLock,
    iterations: 1000,
    notify,
    clock,
  });
  const disconnect = store.connect();
  await store.setup('password1234');
  if (initialVault) {
    await store.repo.mutate(() => ({ ok: true, value: initialVault }));
    store.browse.getState().reset();
    store.browse.getState().refreshRecentSnapshot(store.getSnapshot().vault);
  }
  local.set.mockClear();

  return { store, local, session, notify, clipboardWrite, setupUser, disconnect };
}

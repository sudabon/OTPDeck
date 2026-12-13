import { counterAt, totp } from '../core/totp';
import { isOnTree } from '../core/tree';
import type { KeyCache, NodeId, OtpParams, Vault } from '../core/types';

interface CachedEntry {
  otp: OtpParams;
  codes: Map<bigint, Promise<string>>;
  resolved: Map<bigint, string>;
}

const MAX_COUNTERS_PER_ENTRY = 2;

export function otpParamsEqual(a: OtpParams, b: OtpParams): boolean {
  return (
    a.secret === b.secret &&
    a.algorithm === b.algorithm &&
    a.digits === b.digits &&
    a.period === b.period
  );
}

export function createCodeCache(
  computeTotp: (p: OtpParams, nowMs: number, keyCache?: KeyCache) => Promise<string> = totp,
) {
  let keyCache: KeyCache = new WeakMap();
  const entries = new Map<NodeId, CachedEntry>();

  function ensureEntry(entryId: NodeId, otp: OtpParams): CachedEntry {
    const existing = entries.get(entryId);
    if (existing) {
      if (otpParamsEqual(existing.otp, otp)) {
        return existing;
      }
      keyCache.delete(existing.otp);
      entries.delete(entryId);
    }
    const fresh: CachedEntry = {
      otp: { ...otp },
      codes: new Map(),
      resolved: new Map(),
    };
    entries.set(entryId, fresh);
    return fresh;
  }

  function pruneCounters(cached: CachedEntry, baseCounter?: bigint) {
    if (baseCounter !== undefined) {
      for (const key of cached.codes.keys()) {
        if (key < baseCounter || key > baseCounter + 1n) {
          cached.codes.delete(key);
          cached.resolved.delete(key);
        }
      }
    }
    while (cached.codes.size > MAX_COUNTERS_PER_ENTRY) {
      let oldest: bigint | undefined;
      for (const key of cached.codes.keys()) {
        if (oldest === undefined || key < oldest) {
          oldest = key;
        }
      }
      if (oldest === undefined) break;
      cached.codes.delete(oldest);
      cached.resolved.delete(oldest);
    }
  }

  function getCodeForCounter(
    entryId: NodeId,
    otp: OtpParams,
    counter: bigint,
    currentCounter?: bigint,
  ): Promise<string> {
    const cached = ensureEntry(entryId, otp);
    pruneCounters(cached, currentCounter);

    const existingPromise = cached.codes.get(counter);
    if (existingPromise) return existingPromise;

    const timestampMs = Number(counter) * cached.otp.period * 1000;
    const promise = computeTotp(cached.otp, timestampMs, keyCache).then(
      (code) => {
        if (entries.get(entryId) === cached && cached.codes.get(counter) === promise) {
          cached.resolved.set(counter, code);
        }
        return code;
      },
      (error) => {
        if (entries.get(entryId) === cached && cached.codes.get(counter) === promise) {
          cached.codes.delete(counter);
          cached.resolved.delete(counter);
        }
        throw error;
      },
    );

    cached.codes.set(counter, promise);
    pruneCounters(cached, currentCounter);
    return promise;
  }

  function getCodeAt(
    entryId: NodeId,
    otp: OtpParams,
    nowMs: number,
    offsetSteps: 0 | 1 = 0,
  ): Promise<string> {
    const currentCounter = counterAt(otp.period, nowMs);
    const targetCounter = currentCounter + BigInt(offsetSteps);
    return getCodeForCounter(entryId, otp, targetCounter, currentCounter);
  }

  function peekCodeForCounter(
    entryId: NodeId,
    otp: OtpParams,
    counter: bigint,
  ): string | undefined {
    const existing = entries.get(entryId);
    if (!existing || !otpParamsEqual(existing.otp, otp)) return undefined;
    return existing.resolved.get(counter);
  }

  function peekCodeAt(
    entryId: NodeId,
    otp: OtpParams,
    nowMs: number,
    offsetSteps: 0 | 1 = 0,
  ): string | undefined {
    const currentCounter = counterAt(otp.period, nowMs);
    return peekCodeForCounter(entryId, otp, currentCounter + BigInt(offsetSteps));
  }

  function syncWithVault(vault: Vault): void {
    for (const [entryId, cached] of entries) {
      const node = vault.nodes[entryId];
      if (!node || node.kind !== 'entry' || !isOnTree(vault, entryId)) {
        keyCache.delete(cached.otp);
        entries.delete(entryId);
        continue;
      }
      if (!otpParamsEqual(cached.otp, node.otp)) {
        keyCache.delete(cached.otp);
        entries.delete(entryId);
      }
    }
  }

  function clear(): void {
    entries.clear();
    keyCache = new WeakMap();
  }

  function entryCount(): number {
    return entries.size;
  }

  function cachedCounters(entryId: NodeId): bigint[] {
    const cached = entries.get(entryId);
    return cached ? [...cached.codes.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) : [];
  }

  return {
    getCodeForCounter,
    getCodeAt,
    peekCodeForCounter,
    peekCodeAt,
    syncWithVault,
    clear,
    entryCount,
    cachedCounters,
  };
}

export type CodeCache = ReturnType<typeof createCodeCache>;

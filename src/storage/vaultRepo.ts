import { parseVaultResult } from '../core/parseVault';
import { createEmptyVault } from '../core/tree';
import type { Result, TreeError, Vault } from '../core/types';
import { DEFAULT_KDF_ITERATIONS } from '../crypto/kdf';
import {
  assertVaultBlob,
  createVaultBlob,
  decryptVaultData,
  encryptVaultData,
  rewrapDek,
  CorruptedVaultError,
  type Envelope,
  type VaultBlob,
} from '../crypto/vaultCrypto';
import { withWebLock, type StorageArea, type StorageListener, type WithLock } from './adapter';

export class AlreadyExistsError extends Error {
  override name = 'AlreadyExistsError';
}
export class LockedError extends Error {
  override name = 'LockedError';
}
export class InvalidVaultMutationError extends Error {
  override name = 'InvalidVaultMutationError';
}

export const VAULT_LOCK = 'totp-tree-vault';

export interface VaultState {
  vault: Vault | null;
  rev: number | null;
  dek: CryptoKey | null;
}

export interface RepoOptions {
  local?: StorageArea;
  withLock?: WithLock;
  iterations?: number;
}

export type Mutation<E = TreeError> = (vault: Vault) => Result<Vault, E>;
type Update = (vault: Vault, rev: number) => void;

export function createVaultRepo(
  getState: () => VaultState,
  update: Update,
  {
    local = chrome.storage.local,
    withLock = withWebLock,
    iterations = DEFAULT_KDF_ITERATIONS,
  }: RepoOptions = {},
) {
  async function readBlob(): Promise<VaultBlob | null> {
    const { vault } = await local.get('vault');
    if (vault === undefined) return null;
    assertVaultBlob(vault);
    return vault;
  }

  function createInitial(password: string) {
    return withLock(VAULT_LOCK, async () => {
      if ((await local.get('vault')).vault !== undefined) throw new AlreadyExistsError();
      const blob = await createVaultBlob(password, createEmptyVault(), iterations);
      await local.set({ vault: blob });
      return blob;
    });
  }

  function requireKey(dek: CryptoKey | null): asserts dek is CryptoKey {
    // ロック後に別のセッションで解除されても、古い操作を再開させない。
    if (!dek || getState().dek !== dek) throw new LockedError();
  }

  async function latest(dek: CryptoKey) {
    const blob = await readBlob();
    if (!blob) throw new CorruptedVaultError();
    const state = getState();
    const vault =
      state.rev === blob.rev && state.vault ? state.vault : await decryptVaultData(blob.data, dek);
    requireKey(dek);
    return { blob, vault };
  }

  async function commit(blob: VaultBlob, vault: Vault, dek: CryptoKey) {
    requireKey(dek);
    const rev = blob.rev + 1;
    await local.set({ vault: { ...blob, rev, updatedAt: Date.now() } });
    if (getState().dek === dek) update(vault, rev);
  }

  function mutate<E = TreeError>(op: Mutation<E>): Promise<Result<Vault, E>> {
    const { dek } = getState();
    return withLock(VAULT_LOCK, async () => {
      requireKey(dek);
      const { blob, vault } = await latest(dek);
      const next = op(vault);
      if (!next.ok || next.value === vault) {
        if (getState().rev !== blob.rev) update(vault, blob.rev);
        return next;
      }
      // 次回の解除時に読み込めない変更で、保存済みのボールトを上書きしない。
      const parsed = parseVaultResult(next.value);
      if (!parsed.ok) throw new InvalidVaultMutationError('Invalid vault mutation');
      const validated = parsed.value;
      const data = await encryptVaultData(validated, dek);
      await commit({ ...blob, data }, validated, dek);
      return { ok: true, value: validated };
    });
  }

  function replaceEnvelope(fn: (blob: VaultBlob) => Promise<Envelope | null>) {
    const { dek } = getState();
    return withLock(VAULT_LOCK, async () => {
      requireKey(dek);
      const { blob, vault } = await latest(dek);
      const envelope = await fn(blob);
      if (envelope) {
        const { kdf, wrappedKey } = envelope;
        await commit({ ...blob, kdf, wrappedKey }, vault, dek);
      }
    });
  }

  function changePassword(current: string, next: string) {
    return replaceEnvelope((blob) => rewrapDek(blob, current, next, iterations));
  }

  function upgradeIterations(password: string) {
    return replaceEnvelope(async (blob) =>
      blob.kdf.iterations >= iterations ? null : rewrapDek(blob, password, password, iterations),
    );
  }

  function subscribe(onUpdate: Update, onError: (error: unknown) => void) {
    let active = true;
    const listener: StorageListener = ({ vault }) => {
      const { dek, rev } = getState();
      const incoming = vault?.newValue as Partial<VaultBlob> | undefined;
      if (!vault || !dek || incoming?.rev === rev) return;
      // 自分の set の解決前に通知が届く場合も、ロックを取得してから最新の rev を照合する。
      void withLock(VAULT_LOCK, async () => {
        if (!active || getState().dek !== dek) return;
        const { blob, vault } = await latest(dek);
        if (active && getState().rev !== blob.rev) onUpdate(vault, blob.rev);
      }).catch((error) => {
        if (active && getState().dek === dek) onError(error);
      });
    };
    local.onChanged.addListener(listener);
    return () => {
      active = false;
      local.onChanged.removeListener(listener);
    };
  }

  return {
    readBlob,
    createInitial,
    mutate,
    replaceEnvelope,
    changePassword,
    upgradeIterations,
    subscribe,
  };
}

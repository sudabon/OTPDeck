import { decodeBase32 } from '../core/base32';
import { countEntries } from '../core/tree';
import { ROOT_ID } from '../core/types';
import type { PanelStore } from '../ui/store';
import { populateScaleVault } from '../../tests/fixtures/vaults';

export interface SeedDevVaultResult {
  totalEntries: number;
  addedEntries: number;
}

export async function seedDevVault(
  store: PanelStore,
  knownSecret?: string,
): Promise<SeedDevVaultResult> {
  if (knownSecret !== undefined) {
    const decoded = decodeBase32(knownSecret);
    if (!decoded.ok || decoded.value.byteLength === 0) {
      throw new Error('有効な Base32 シークレットを指定してください');
    }
  }

  let beforeCount = 0;
  let afterCount = 0;

  const result = await store.repo.mutate((vault) => {
    beforeCount = countEntries(vault, ROOT_ID);
    const next = populateScaleVault({
      baseVault: vault,
      knownSecret,
      now: Date.now(),
      deterministic: false,
    });
    afterCount = countEntries(next, ROOT_ID);
    return { ok: true, value: next };
  });

  if (!result.ok) {
    throw new Error(`データ投入に失敗しました: ${result.error.code}`);
  }

  return {
    totalEntries: afterCount,
    addedEntries: afterCount - beforeCount,
  };
}

declare global {
  interface Window {
    __seedDevVault?: (knownSecret?: string) => Promise<SeedDevVaultResult>;
  }
}

export function installDevSeed(store: PanelStore): void {
  window.__seedDevVault = (knownSecret?: string) => seedDevVault(store, knownSecret);
}

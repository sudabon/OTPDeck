import { collectActiveSecrets, normalizeSecretForComparison } from './duplicates';
import { listRootFolders, normalizeFolderNameForMatch } from './importDefaults';
import { parseOtpauthLine, type ImportErrorCode } from './manualInput';
import { addEntry, createFolder, type EntryInit, type TreeContext } from './tree';
import {
  ROOT_ID,
  type NodeId,
  type OtpParams,
  type Result,
  type TreeError,
  type Vault,
} from './types';

export interface BulkReadyRow {
  line: number;
  status: 'ready' | 'duplicate';
  issuer: string;
  account: string;
  otp: OtpParams;
}

export interface BulkErrorRow {
  line: number;
  status: 'error';
  issuer: '';
  account: '';
  reasonCode: ImportErrorCode;
}

export type BulkRow = BulkReadyRow | BulkErrorRow;

export interface BulkParseCounts {
  ready: number;
  duplicate: number;
  error: number;
  total: number;
}

export interface BulkParseResult {
  rows: BulkRow[];
  counts: BulkParseCounts;
}

export interface BulkImportOptions {
  perIssuerFolders: boolean;
  includeDuplicates: boolean;
  today: string; // YYYY-MM-DD
}

export function formatLocalDate(date: Date): string {
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseBulkText(text: string, vault: Vault): BulkParseResult {
  const withoutBom = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const rawLines = withoutBom.split(/\r?\n/);

  const existingSecrets = collectActiveSecrets(vault);
  const seenInInput = new Set<string>();
  const rows: BulkRow[] = [];
  const counts: BulkParseCounts = { ready: 0, duplicate: 0, error: 0, total: 0 };

  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i]!.trim();
    if (trimmed.length === 0) continue;

    const line = i + 1;
    const parsed = parseOtpauthLine(trimmed);
    if (!parsed.ok) {
      rows.push({
        line,
        status: 'error',
        issuer: '',
        account: '',
        reasonCode: parsed.error.code,
      });
      counts.error += 1;
      counts.total += 1;
      continue;
    }

    const secretKey = normalizeSecretForComparison(parsed.value.otp.secret);
    const isDuplicate = existingSecrets.has(secretKey) || seenInInput.has(secretKey);
    if (!isDuplicate) {
      seenInInput.add(secretKey);
    }

    const status = isDuplicate ? 'duplicate' : 'ready';
    rows.push({
      line,
      status,
      issuer: parsed.value.issuer ?? '',
      account: parsed.value.account ?? '',
      otp: parsed.value.otp,
    });
    counts[status] += 1;
    counts.total += 1;
  }

  return { rows, counts };
}

export function selectBulkTargetRows(
  rows: readonly BulkRow[],
  includeDuplicates: boolean,
): BulkReadyRow[] {
  const targets: BulkReadyRow[] = [];
  for (const row of rows) {
    if (row.status === 'ready') {
      targets.push(row);
    } else if (row.status === 'duplicate' && includeDuplicates) {
      targets.push(row);
    }
  }
  return targets;
}

function nextId(ctx?: TreeContext): NodeId {
  return ctx?.genId ? ctx.genId() : globalThis.crypto.randomUUID();
}

export function buildBulkImportOp(
  rows: readonly BulkRow[],
  options: BulkImportOptions,
  ctx?: TreeContext,
): (vault: Vault) => Result<Vault, TreeError> {
  return (vault: Vault): Result<Vault, TreeError> => {
    let targets = selectBulkTargetRows(rows, options.includeDuplicates);
    if (!options.includeDuplicates) {
      const existingSecrets = collectActiveSecrets(vault);
      const seen = new Set<string>();
      targets = targets.filter((row) => {
        const key = normalizeSecretForComparison(row.otp.secret);
        if (existingSecrets.has(key) || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    if (targets.length === 0) {
      return { ok: true, value: vault };
    }

    const now = ctx?.now ?? Date.now();
    let current = vault;

    const rootFolders = listRootFolders(current);
    const folderByNormName = new Map<string, NodeId>();
    for (const folder of rootFolders) {
      const key = normalizeFolderNameForMatch(folder.name);
      if (key.length > 0 && !folderByNormName.has(key)) {
        folderByNormName.set(key, folder.id);
      }
    }

    const importFolderName = `インポート ${options.today}`;
    let importFolderId: NodeId | null =
      rootFolders.find((folder) => folder.name === importFolderName)?.id ?? null;

    const ensureImportFolder = (): Result<NodeId, TreeError> => {
      if (importFolderId !== null) {
        return { ok: true, value: importFolderId };
      }
      const id = nextId(ctx);
      const created = createFolder(current, ROOT_ID, importFolderName, undefined, undefined, {
        now,
        genId: () => id,
      });
      if (!created.ok) return created;
      current = created.value;
      importFolderId = id;
      const key = normalizeFolderNameForMatch(importFolderName);
      if (key.length > 0 && !folderByNormName.has(key)) {
        folderByNormName.set(key, id);
      }
      return { ok: true, value: id };
    };

    const ensureIssuerFolder = (issuer: string): Result<NodeId, TreeError> => {
      const trimmed = issuer.trim();
      const key = normalizeFolderNameForMatch(trimmed);
      const existingId = folderByNormName.get(key);
      if (existingId !== undefined) {
        return { ok: true, value: existingId };
      }
      const id = nextId(ctx);
      const created = createFolder(current, ROOT_ID, trimmed, undefined, undefined, {
        now,
        genId: () => id,
      });
      if (!created.ok) return created;
      current = created.value;
      folderByNormName.set(key, id);
      return { ok: true, value: id };
    };

    for (const row of targets) {
      const trimmedIssuer = row.issuer.trim();
      const trimmedAccount = row.account.trim();

      const folderRes =
        options.perIssuerFolders && trimmedIssuer.length > 0
          ? ensureIssuerFolder(trimmedIssuer)
          : ensureImportFolder();
      if (!folderRes.ok) return folderRes;

      const entryName = trimmedAccount || trimmedIssuer || '無題';
      const entryId = nextId(ctx);
      const init: EntryInit = {
        name: entryName,
        otp: { ...row.otp },
      };
      if (trimmedIssuer.length > 0) init.issuer = trimmedIssuer;
      if (trimmedAccount.length > 0) init.account = trimmedAccount;

      const added = addEntry(current, folderRes.value, init, undefined, {
        now,
        genId: () => entryId,
      });
      if (!added.ok) return added;
      current = added.value;
    }

    return { ok: true, value: current };
  };
}

import { suggestEnvTag } from './envTag';
import type { FolderChoice } from './importDefaults';
import { addEntry, createFolder, isOnTree, type EntryInit, type TreeContext } from './tree';
import {
  ROOT_ID,
  type NodeId,
  type OtpParams,
  type Result,
  type TreeError,
  type Vault,
} from './types';

export type ImportDestination =
  | { kind: 'folder'; folderId: NodeId }
  | { kind: 'service-env'; service: FolderChoice; env: FolderChoice };

export interface ImportOpParams {
  destination: ImportDestination;
  name: string;
  otp: OtpParams;
  issuer?: string;
  account?: string;
  note?: string;
  sourceOrigin?: string;
}

export interface ImportOpOutcome {
  vault: Vault;
  targetFolderId: NodeId;
  entryId: NodeId;
}

function nextId(ctx?: TreeContext): NodeId {
  return ctx?.genId ? ctx.genId() : globalThis.crypto.randomUUID();
}

function resolveNow(ctx?: TreeContext): number {
  return ctx?.now ?? Date.now();
}

export function applyImport(
  vault: Vault,
  params: ImportOpParams,
  ctx?: TreeContext,
): Result<ImportOpOutcome, TreeError> {
  const now = resolveNow(ctx);
  let current = vault;
  let targetFolderId: NodeId;

  if (params.destination.kind === 'folder') {
    const folderId = params.destination.folderId;
    if (!isOnTree(current, folderId) || current.nodes[folderId]?.kind !== 'folder') {
      return { ok: false, error: { code: 'NOT_FOUND', nodeId: folderId } };
    }
    targetFolderId = folderId;
  } else {
    const { service, env } = params.destination;
    if (service.kind === 'none') {
      targetFolderId = ROOT_ID;
    } else {
      let serviceId: NodeId;
      if (service.kind === 'existing') {
        const node = current.nodes[service.id];
        if (!isOnTree(current, service.id) || !node || node.kind !== 'folder') {
          return { ok: false, error: { code: 'NOT_FOUND', nodeId: service.id } };
        }
        serviceId = service.id;
      } else {
        serviceId = nextId(ctx);
        const created = createFolder(
          current,
          ROOT_ID,
          service.name,
          undefined,
          suggestEnvTag(service.name),
          { now, genId: () => serviceId },
        );
        if (!created.ok) return created;
        current = created.value;
      }

      if (env.kind === 'none') {
        targetFolderId = serviceId;
      } else if (env.kind === 'existing') {
        const node = current.nodes[env.id];
        if (
          !isOnTree(current, env.id) ||
          !node ||
          node.kind !== 'folder' ||
          node.parentId !== serviceId
        ) {
          return { ok: false, error: { code: 'NOT_FOUND', nodeId: env.id } };
        }
        targetFolderId = env.id;
      } else {
        const envId = nextId(ctx);
        const created = createFolder(
          current,
          serviceId,
          env.name,
          undefined,
          suggestEnvTag(env.name),
          { now, genId: () => envId },
        );
        if (!created.ok) return created;
        current = created.value;
        targetFolderId = envId;
      }
    }
  }

  const entryId = nextId(ctx);
  const init: EntryInit = {
    name: params.name,
    otp: { ...params.otp },
  };
  const trimmedIssuer = params.issuer?.trim();
  const trimmedAccount = params.account?.trim();
  const trimmedNote = params.note?.trim();
  const trimmedOrigin = params.sourceOrigin?.trim();
  if (trimmedIssuer) init.issuer = trimmedIssuer;
  if (trimmedAccount) init.account = trimmedAccount;
  if (trimmedNote) init.note = trimmedNote;
  if (trimmedOrigin) init.sourceOrigin = trimmedOrigin;

  const added = addEntry(current, targetFolderId, init, undefined, {
    now,
    genId: () => entryId,
  });
  if (!added.ok) return added;

  return {
    ok: true,
    value: {
      vault: added.value,
      targetFolderId,
      entryId,
    },
  };
}

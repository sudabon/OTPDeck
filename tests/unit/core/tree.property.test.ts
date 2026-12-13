import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  addEntry,
  checkInvariants,
  createEmptyVault,
  createFolder,
  dissolveFolder,
  emptyTrash,
  folderDepth,
  isOnTree,
  listTrash,
  move,
  purge,
  rename,
  reorder,
  restore,
  setEnvTag,
  trash,
  updateEntry,
  wrapInNewFolder,
  type TreeContext,
} from '../../../src/core/tree';
import type {
  EnvTag,
  NodeId,
  OtpParams,
  Result,
  TreeError,
  TreeErrorCode,
  Vault,
} from '../../../src/core/types';

const SAMPLE_OTP: OtpParams = {
  secret: 'JBSWY3DPEHPK3PXP',
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
};

type NodeSelector =
  | { pool: 'any'; index: number }
  | { pool: 'folder'; index: number }
  | { pool: 'trash'; index: number }
  | { pool: 'missing' };

type TreeOp =
  | { op: 'createFolder'; parent: NodeSelector; name: string; index?: number; envTag?: EnvTag }
  | { op: 'addEntry'; parent: NodeSelector; name: string; index?: number }
  | { op: 'rename'; target: NodeSelector; name: string }
  | { op: 'reorder'; parent: NodeSelector; from: number; to: number }
  | { op: 'move'; ids: NodeSelector[]; target: NodeSelector; index?: number }
  | { op: 'wrapInNewFolder'; ids: NodeSelector[]; name: string }
  | { op: 'dissolveFolder'; target: NodeSelector }
  | { op: 'setEnvTag'; target: NodeSelector; envTag?: EnvTag }
  | {
      op: 'updateEntry';
      target: NodeSelector;
      patchType: 'account' | 'clearIssuer' | 'lastUsedAt' | 'name';
      name: string;
    }
  | { op: 'trash'; ids: NodeSelector[] }
  | { op: 'restore'; ids: NodeSelector[] }
  | { op: 'purge'; ids: NodeSelector[] }
  | { op: 'emptyTrash' };

function deepFreeze<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const val of Object.values(obj as Record<string, unknown>)) {
    if (val !== null && typeof val === 'object' && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

function pickId(v: Vault, sel: NodeSelector): NodeId {
  if (sel.pool === 'missing') return 'missing-node-id';
  const allIds = Object.keys(v.nodes);
  if (sel.pool === 'folder') {
    const folders = allIds.filter((id) => isOnTree(v, id) && v.nodes[id]?.kind === 'folder');
    if (folders.length > 0) return folders[sel.index % folders.length]!;
  } else if (sel.pool === 'trash') {
    const trashed = listTrash(v).map((n) => n.id);
    if (trashed.length > 0) return trashed[sel.index % trashed.length]!;
  }
  return allIds[sel.index % allIds.length]!;
}

const selectorArb: fc.Arbitrary<NodeSelector> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ pool: fc.constant('any' as const), index: fc.nat(50) }) },
  { weight: 5, arbitrary: fc.record({ pool: fc.constant('folder' as const), index: fc.nat(50) }) },
  { weight: 2, arbitrary: fc.record({ pool: fc.constant('trash' as const), index: fc.nat(50) }) },
  { weight: 1, arbitrary: fc.constant({ pool: 'missing' as const }) },
);

const folderPreferSelectorArb: fc.Arbitrary<NodeSelector> = fc.oneof(
  { weight: 8, arbitrary: fc.record({ pool: fc.constant('folder' as const), index: fc.nat(50) }) },
  { weight: 2, arbitrary: fc.record({ pool: fc.constant('any' as const), index: fc.nat(50) }) },
  { weight: 1, arbitrary: fc.constant({ pool: 'missing' as const }) },
);

const trashPreferSelectorArb: fc.Arbitrary<NodeSelector> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ pool: fc.constant('trash' as const), index: fc.nat(50) }) },
  { weight: 2, arbitrary: fc.record({ pool: fc.constant('any' as const), index: fc.nat(50) }) },
  { weight: 1, arbitrary: fc.constant({ pool: 'missing' as const }) },
);

const nameArb = fc.oneof(
  {
    weight: 9,
    arbitrary: fc.constantFrom('svc', 'prod', 'stg', 'dev', 'admin', '  ops  ', 'role'),
  },
  { weight: 1, arbitrary: fc.constantFrom('', '   ') },
);

const indexArb = fc.option(fc.integer({ min: -2, max: 6 }), { nil: undefined });
const envTagArb = fc.option(fc.constantFrom<EnvTag>('prod', 'stg', 'dev', 'other'), {
  nil: undefined,
});

const opArb: fc.Arbitrary<TreeOp> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      op: fc.constant('createFolder' as const),
      parent: folderPreferSelectorArb,
      name: nameArb,
      index: indexArb,
      envTag: envTagArb,
    }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      op: fc.constant('addEntry' as const),
      parent: folderPreferSelectorArb,
      name: nameArb,
      index: indexArb,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant('rename' as const),
      target: selectorArb,
      name: nameArb,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant('reorder' as const),
      parent: folderPreferSelectorArb,
      from: fc.integer({ min: -1, max: 5 }),
      to: fc.integer({ min: -1, max: 5 }),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      op: fc.constant('move' as const),
      ids: fc.array(selectorArb, { minLength: 0, maxLength: 3 }),
      target: folderPreferSelectorArb,
      index: indexArb,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant('wrapInNewFolder' as const),
      ids: fc.array(selectorArb, { minLength: 0, maxLength: 3 }),
      name: nameArb,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant('dissolveFolder' as const),
      target: folderPreferSelectorArb,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant('setEnvTag' as const),
      target: selectorArb,
      envTag: envTagArb,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant('updateEntry' as const),
      target: selectorArb,
      patchType: fc.constantFrom(
        'account' as const,
        'clearIssuer' as const,
        'lastUsedAt' as const,
        'name' as const,
      ),
      name: nameArb,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      op: fc.constant('trash' as const),
      ids: fc.array(selectorArb, { minLength: 0, maxLength: 3 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant('restore' as const),
      ids: fc.array(trashPreferSelectorArb, { minLength: 0, maxLength: 2 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant('purge' as const),
      ids: fc.array(trashPreferSelectorArb, { minLength: 0, maxLength: 2 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.constant({ op: 'emptyTrash' as const }),
  },
);

function applyOp(v: Vault, op: TreeOp, ctx: TreeContext): Result<Vault, TreeError> {
  switch (op.op) {
    case 'createFolder':
      return createFolder(v, pickId(v, op.parent), op.name, op.index, op.envTag, ctx);
    case 'addEntry':
      return addEntry(
        v,
        pickId(v, op.parent),
        { name: op.name, otp: SAMPLE_OTP, issuer: 'ACME' },
        op.index,
        ctx,
      );
    case 'rename':
      return rename(v, pickId(v, op.target), op.name, ctx);
    case 'reorder':
      return reorder(v, pickId(v, op.parent), op.from, op.to, ctx);
    case 'move':
      return move(
        v,
        op.ids.map((s) => pickId(v, s)),
        pickId(v, op.target),
        op.index,
        ctx,
      );
    case 'wrapInNewFolder':
      return wrapInNewFolder(
        v,
        op.ids.map((s) => pickId(v, s)),
        op.name,
        ctx,
      );
    case 'dissolveFolder':
      return dissolveFolder(v, pickId(v, op.target), ctx);
    case 'setEnvTag':
      return setEnvTag(v, pickId(v, op.target), op.envTag, ctx);
    case 'updateEntry': {
      const targetId = pickId(v, op.target);
      if (op.patchType === 'account') {
        return updateEntry(v, targetId, { account: 'u@example.com' }, ctx);
      }
      if (op.patchType === 'clearIssuer') {
        return updateEntry(v, targetId, { issuer: undefined }, ctx);
      }
      if (op.patchType === 'lastUsedAt') {
        return updateEntry(v, targetId, { lastUsedAt: ctx.now }, ctx);
      }
      return updateEntry(v, targetId, { name: op.name }, ctx);
    }
    case 'trash':
      return trash(
        v,
        op.ids.map((s) => pickId(v, s)),
        ctx,
      );
    case 'restore':
      return restore(
        v,
        op.ids.map((s) => pickId(v, s)),
        ctx,
      );
    case 'purge':
      return purge(
        v,
        op.ids.map((s) => pickId(v, s)),
        ctx,
      );
    case 'emptyTrash':
      return emptyTrash(v, ctx);
  }
}

function hasDepth3Folder(v: Vault): boolean {
  return Object.values(v.nodes).some(
    (node) => node.kind === 'folder' && isOnTree(v, node.id) && folderDepth(v, node.id) === 3,
  );
}

describe('tree property tests', () => {
  test('ランダムな操作列（500 回以上）で常に不変条件が保たれ、失敗時はボールトが不変である', () => {
    let okCount = 0;
    const errorCounts: Record<TreeErrorCode, number> = {
      NOT_FOUND: 0,
      DEPTH_EXCEEDED: 0,
      CYCLE: 0,
      INVALID_TARGET: 0,
      NOT_SAME_PARENT: 0,
    };
    let reachedDepth3AndTrash = 0;

    const seqArb = fc.array(opArb, { minLength: 10, maxLength: 35 });

    fc.assert(
      fc.property(seqArb, (ops) => {
        let nextId = 1;
        let now = 1000;
        const makeCtx = (): TreeContext => {
          const t = now++;
          return { now: t, genId: () => `p${nextId++}` };
        };

        let vault = deepFreeze(createEmptyVault(makeCtx()));
        expect(checkInvariants(vault)).toEqual([]);

        for (const op of ops) {
          const snapshot = structuredClone(vault);
          const res = applyOp(vault, op, makeCtx());

          if (res.ok) {
            okCount += 1;
            expect(vault).toEqual(snapshot);
            vault = deepFreeze(res.value);
            expect(checkInvariants(vault)).toEqual([]);
          } else {
            errorCounts[res.error.code] += 1;
            expect(vault).toEqual(snapshot);
          }

          if (hasDepth3Folder(vault) && listTrash(vault).length > 0) {
            reachedDepth3AndTrash += 1;
          }
        }
      }),
      { numRuns: 500 },
    );

    expect(okCount).toBeGreaterThan(0);
    expect(errorCounts.NOT_FOUND).toBeGreaterThan(0);
    expect(errorCounts.DEPTH_EXCEEDED).toBeGreaterThan(0);
    expect(errorCounts.CYCLE).toBeGreaterThan(0);
    expect(errorCounts.INVALID_TARGET).toBeGreaterThan(0);
    expect(errorCounts.NOT_SAME_PARENT).toBeGreaterThan(0);
    expect(reachedDepth3AndTrash).toBeGreaterThan(0);
  });

  test('生成器の統計で成功・各エラー種別・深さ 3 とゴミ箱到達の偏りを確認できる', () => {
    const seqArb = fc.array(opArb, { minLength: 15, maxLength: 35 });
    const lines: string[] = [];

    fc.statistics(
      seqArb,
      (ops) => {
        let nextId = 1;
        let now = 1000;
        const makeCtx = (): TreeContext => {
          const t = now++;
          return { now: t, genId: () => `s${nextId++}` };
        };
        let vault = createEmptyVault(makeCtx());
        const labels = new Set<string>();

        for (const op of ops) {
          const res = applyOp(vault, op, makeCtx());
          if (res.ok) {
            labels.add('result:ok');
            vault = res.value;
          } else {
            labels.add(`err:${res.error.code}`);
          }
          if (hasDepth3Folder(vault)) labels.add('state:depth3');
          if (listTrash(vault).length > 0) labels.add('state:trash');
          if (hasDepth3Folder(vault) && listTrash(vault).length > 0) {
            labels.add('state:depth3+trash');
          }
        }
        return Array.from(labels);
      },
      {
        numRuns: 300,
        logger: (line) => {
          lines.push(line);
          process.stdout.write(`${line}\n`);
        },
      },
    );

    const output = lines.join('\n');
    expect(output).toContain('result:ok');
    expect(output).toContain('err:NOT_FOUND');
    expect(output).toContain('err:DEPTH_EXCEEDED');
    expect(output).toContain('err:CYCLE');
    expect(output).toContain('err:INVALID_TARGET');
    expect(output).toContain('err:NOT_SAME_PARENT');
    expect(output).toContain('state:depth3');
    expect(output).toContain('state:trash');
    expect(output).toContain('state:depth3+trash');
  });
});

import { describe, expect, test } from 'vitest';
import {
  addEntry,
  assertInvariants,
  checkInvariants,
  countEntries,
  createEmptyVault,
  createFolder,
  dissolveFolder,
  emptyTrash,
  folderDepth,
  getPath,
  isOnTree,
  listTrash,
  move,
  purge,
  rename,
  reorder,
  restore,
  setEnvTag,
  subtreeFolderHeight,
  trash,
  updateEntry,
  wrapInNewFolder,
  type TreeContext,
} from '../../../src/core/tree';
import {
  ROOT_ID,
  type EntryNode,
  type FolderNode,
  type OtpParams,
  type Result,
  type TreeError,
  type TreeErrorCode,
  type Vault,
} from '../../../src/core/types';

const SAMPLE_OTP: OtpParams = {
  secret: 'JBSWY3DPEHPK3PXP',
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
};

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

function makeSeqCtx(startId = 1, startTime = 1000): () => TreeContext {
  let idCounter = startId;
  let timeCounter = startTime;
  return () => {
    const now = timeCounter++;
    return {
      now,
      genId: () => `n${idCounter++}`,
    };
  };
}

function expectOk(v: Vault, fn: (frozen: Vault) => Result<Vault, TreeError>): Vault {
  const snapshot = structuredClone(v);
  const frozen = deepFreeze(structuredClone(v));
  const res = fn(frozen);
  expect(res.ok).toBe(true);
  expect(frozen).toEqual(snapshot);
  if (!res.ok) throw new Error(`Expected ok, got ${res.error.code}`);
  expect(checkInvariants(res.value)).toEqual([]);
  return res.value;
}

function expectErr(
  v: Vault,
  fn: (frozen: Vault) => Result<Vault, TreeError>,
  code: TreeErrorCode,
): TreeError {
  const snapshot = structuredClone(v);
  const frozen = deepFreeze(structuredClone(v));
  const res = fn(frozen);
  expect(res.ok).toBe(false);
  expect(frozen).toEqual(snapshot);
  if (res.ok) throw new Error(`Expected error ${code}, got ok`);
  expect(res.error.code).toBe(code);
  return res.error;
}

test('追加と更新で不正な OTP パラメータを拒否する', () => {
  const ctx = makeSeqCtx();
  const vault = expectOk(createEmptyVault(), (v) =>
    addEntry(v, ROOT_ID, { name: 'ok', otp: SAMPLE_OTP }, undefined, ctx()),
  );
  const otp = { ...SAMPLE_OTP, period: 0 };
  expectErr(vault, (v) => addEntry(v, ROOT_ID, { name: 'bad', otp }), 'INVALID_TARGET');
  expectErr(vault, (v) => updateEntry(v, 'n1', { otp }), 'INVALID_TARGET');
});

function makeFolder(id: string, parentId: string | null, children: string[] = []): FolderNode {
  return {
    id,
    kind: 'folder',
    parentId,
    name: id,
    children,
    createdAt: 1,
    updatedAt: 1,
  };
}

function folderChildren(v: Vault, id: string): string[] {
  const node = v.nodes[id];
  if (!node || node.kind !== 'folder') throw new Error(`Not a folder: ${id}`);
  return node.children;
}

describe('createEmptyVault & checkInvariants', () => {
  test('空のボールトはルートのみを含み違反なしになる', () => {
    const vault = createEmptyVault({ now: 100 });
    expect(vault.schemaVersion).toBe(1);
    expect(Object.keys(vault.nodes)).toEqual([ROOT_ID]);
    const root = vault.nodes[ROOT_ID];
    expect(root?.kind).toBe('folder');
    expect(root?.parentId).toBeNull();
    expect(root?.name).toBe('');
    expect(root?.createdAt).toBe(100);
    expect(checkInvariants(vault)).toEqual([]);
    expect(() => assertInvariants(vault)).not.toThrow();
  });

  test('ルートには環境タグを設定できない', () => {
    const vault = createEmptyVault();
    (vault.nodes[ROOT_ID] as FolderNode).envTag = 'prod';
    expect(checkInvariants(vault)).toContainEqual(
      expect.objectContaining({ code: 'INVALID_ROOT', nodeId: ROOT_ID }),
    );
  });

  test('子の parentId と実際の親の不一致を報告する', () => {
    const vault = createEmptyVault();
    (vault.nodes[ROOT_ID] as FolderNode).children = ['a', 'b'];
    vault.nodes.a = makeFolder('a', ROOT_ID);
    vault.nodes.b = makeFolder('b', 'a');
    expect(checkInvariants(vault)).toContainEqual(
      expect.objectContaining({ code: 'PARENT_MISMATCH', nodeId: 'b' }),
    );
  });

  test('同じフォルダ内で子が重複している場合は DUPLICATE_CHILD を報告する', () => {
    const vault = createEmptyVault();
    (vault.nodes[ROOT_ID] as FolderNode).children = ['a', 'a'];
    vault.nodes.a = makeFolder('a', ROOT_ID);
    expect(checkInvariants(vault)).toMatchObject([{ code: 'DUPLICATE_CHILD', nodeId: 'a' }]);
    expect(() => assertInvariants(vault)).toThrow(/DUPLICATE_CHILD/);
  });

  test('異なるフォルダが同じ子を持つ場合は DUPLICATE_CHILD を報告する', () => {
    const vault = createEmptyVault();
    (vault.nodes[ROOT_ID] as FolderNode).children = ['a', 'b'];
    vault.nodes.a = makeFolder('a', ROOT_ID, ['c']);
    vault.nodes.b = makeFolder('b', ROOT_ID, ['c']);
    vault.nodes.c = makeFolder('c', 'a');
    expect(checkInvariants(vault)).toContainEqual(
      expect.objectContaining({ code: 'DUPLICATE_CHILD', nodeId: 'c' }),
    );
    expect(() => assertInvariants(vault)).toThrow(/DUPLICATE_CHILD/);
  });

  test('親の子の並びにないノードを違反として報告する', () => {
    const vault = createEmptyVault({ now: 1 });
    vault.nodes['f1'] = makeFolder('f1', ROOT_ID);
    const violations = checkInvariants(vault);
    expect(violations.some((v) => v.code === 'ORPHAN_NODE' && v.nodeId === 'f1')).toBe(true);
    expect(() => assertInvariants(vault)).toThrow(/ORPHAN_NODE/);
  });

  test('循環を違反として報告する', () => {
    const vault = createEmptyVault({ now: 1 });
    vault.nodes['a'] = makeFolder('a', 'b', ['b']);
    vault.nodes['b'] = makeFolder('b', 'a', ['a']);
    const violations = checkInvariants(vault);
    expect(violations.some((v) => v.code === 'CYCLE')).toBe(true);
  });

  test('深さ 4 のフォルダを違反として報告する', () => {
    const vault = createEmptyVault({ now: 1 });
    (vault.nodes[ROOT_ID] as FolderNode).children = ['f1'];
    vault.nodes['f1'] = makeFolder('f1', ROOT_ID, ['f2']);
    vault.nodes['f2'] = makeFolder('f2', 'f1', ['f3']);
    vault.nodes['f3'] = makeFolder('f3', 'f2', ['f4']);
    vault.nodes['f4'] = makeFolder('f4', 'f3', []);
    const violations = checkInvariants(vault);
    expect(violations.some((v) => v.code === 'DEPTH_EXCEEDED' && v.nodeId === 'f4')).toBe(true);
  });

  test('子を持つエントリを違反として報告する', () => {
    const vault = createEmptyVault({ now: 1 });
    (vault.nodes[ROOT_ID] as FolderNode).children = ['e1'];
    vault.nodes['e1'] = {
      id: 'e1',
      kind: 'entry',
      parentId: ROOT_ID,
      name: 'admin',
      otp: SAMPLE_OTP,
      createdAt: 1,
      updatedAt: 1,
      children: [],
    } as unknown as Vault['nodes'][string];
    const violations = checkInvariants(vault);
    expect(violations.some((v) => v.code === 'ENTRY_HAS_CHILDREN' && v.nodeId === 'e1')).toBe(true);
  });

  test('子の並びに残ったゴミ箱のノードを違反として報告する', () => {
    const vault = createEmptyVault({ now: 1 });
    (vault.nodes[ROOT_ID] as FolderNode).children = ['f1'];
    vault.nodes['f1'] = {
      ...makeFolder('f1', ROOT_ID),
      deletedAt: 10,
      deletedFrom: ROOT_ID,
    };
    const violations = checkInvariants(vault);
    expect(violations.some((v) => v.code === 'TRASH_IN_CHILDREN' && v.nodeId === 'f1')).toBe(true);
  });

  test('ルートなしを違反として報告する', () => {
    const vault: Vault = { schemaVersion: 1, nodes: {} };
    const violations = checkInvariants(vault);
    expect(violations.some((v) => v.code === 'MISSING_ROOT')).toBe(true);
  });

  test('存在しない子を指すフォルダを違反として報告する', () => {
    const vault = createEmptyVault({ now: 1 });
    (vault.nodes[ROOT_ID] as FolderNode).children = ['missing'];
    const violations = checkInvariants(vault);
    expect(violations.some((v) => v.code === 'MISSING_CHILD' && v.nodeId === 'missing')).toBe(true);
  });
});

describe('参照関数: isOnTree / getPath / folderDepth / subtreeFolderHeight / countEntries / listTrash', () => {
  test('パス・深さ・配下のエントリ数・ゴミ箱除外を正しく求める', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    // n1: サービスA, n2: prod, n3: admin, n4: ops, n5: sub, n6: readonly, n7: trashedFolder, n8: trashedEntry
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'サービスA', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, 'n1', 'prod', undefined, 'prod', ctx()));
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n2', { name: 'admin', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n2', { name: 'ops', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) => createFolder(cur, 'n2', 'sub', undefined, undefined, ctx()));
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n5', { name: 'readonly', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) => createFolder(cur, 'n1', 'old', undefined, undefined, ctx()));
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n7', { name: 'legacy', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) => trash(cur, ['n7'], ctx()));

    expect(isOnTree(v, ROOT_ID)).toBe(true);
    expect(isOnTree(v, 'n3')).toBe(true);
    expect(isOnTree(v, 'n7')).toBe(false);
    expect(isOnTree(v, 'n8')).toBe(false);
    expect(isOnTree(v, 'nonexistent')).toBe(false);

    expect(getPath(v, 'n3')).toEqual(['サービスA', 'prod']);
    expect(getPath(v, 'n2')).toEqual(['サービスA']);
    expect(getPath(v, 'n1')).toEqual([]);
    expect(getPath(v, ROOT_ID)).toEqual([]);
    expect(getPath(v, 'n7')).toEqual([]);

    expect(folderDepth(v, ROOT_ID)).toBe(0);
    expect(folderDepth(v, 'n1')).toBe(1);
    expect(folderDepth(v, 'n2')).toBe(2);
    expect(folderDepth(v, 'n5')).toBe(3);
    expect(folderDepth(v, 'n7')).toBe(-1);

    expect(subtreeFolderHeight(v, 'n1')).toBe(3);
    expect(subtreeFolderHeight(v, 'n2')).toBe(2);
    expect(subtreeFolderHeight(v, 'n5')).toBe(1);
    expect(subtreeFolderHeight(v, 'n3')).toBe(0);

    // n2 has 2 direct entries + 1 entry in child folder n5 = 3
    expect(countEntries(v, 'n2')).toBe(3);
    expect(countEntries(v, 'n1')).toBe(3);
    expect(countEntries(v, ROOT_ID)).toBe(3);
    // trashed folder and its descendant are not counted
    expect(countEntries(v, 'n7')).toBe(0);

    expect(listTrash(v).map((n) => n.id)).toEqual(['n7']);
  });
});

describe('createFolder', () => {
  test('末尾作成・位置 0 作成・環境タグ指定・同名許可・前後空白除去・エラー条件', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());

    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'a', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'b', undefined, 'stg', ctx()));
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'c', 0, undefined, ctx()));
    expect(folderChildren(v, ROOT_ID)).toEqual(['n3', 'n1', 'n2']);
    expect((v.nodes['n2'] as FolderNode).envTag).toBe('stg');

    // Duplicate name allowed & trimmed
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, '  a  ', undefined, undefined, ctx()));
    expect(v.nodes['n4']?.name).toBe('a');
    expect(folderChildren(v, ROOT_ID)).toEqual(['n3', 'n1', 'n2', 'n4']);

    // Depth 3 creation succeeds, depth 4 fails with DEPTH_EXCEEDED
    v = expectOk(v, (cur) => createFolder(cur, 'n1', 'd2', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, 'n5', '  prod  ', undefined, 'prod', ctx()));
    expect(v.nodes['n6']?.name).toBe('prod');
    expect(folderDepth(v, 'n6')).toBe(3);
    expectErr(
      v,
      (cur) => createFolder(cur, 'n6', 'd4', undefined, undefined, ctx()),
      'DEPTH_EXCEEDED',
    );

    // Blank name -> INVALID_TARGET
    expectErr(
      v,
      (cur) => createFolder(cur, ROOT_ID, '   ', undefined, undefined, ctx()),
      'INVALID_TARGET',
    );

    // Entry as parent -> INVALID_TARGET
    v = expectOk(v, (cur) =>
      addEntry(cur, ROOT_ID, { name: 'e1', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    expectErr(
      v,
      (cur) => createFolder(cur, 'n7', 'child', undefined, undefined, ctx()),
      'INVALID_TARGET',
    );

    // Trashed folder as parent -> NOT_FOUND
    v = expectOk(v, (cur) => trash(cur, ['n2'], ctx()));
    expectErr(
      v,
      (cur) => createFolder(cur, 'n2', 'child', undefined, undefined, ctx()),
      'NOT_FOUND',
    );
  });
});

describe('addEntry', () => {
  test('末尾追加・位置指定・位置丸め・深さ 3 フォルダへの追加・lastUsedAt なし・エラー条件', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'f1', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, 'n1', 'f2', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, 'n2', 'f3', undefined, undefined, ctx()));

    // Tail and index 1 insertion
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n3', { name: 'admin', otp: SAMPLE_OTP, issuer: 'ACME' }, undefined, ctx()),
    );
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n3', { name: 'readonly', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) => addEntry(cur, 'n3', { name: 'ops', otp: SAMPLE_OTP }, 1, ctx()));
    expect(folderChildren(v, 'n3').map((id) => v.nodes[id]?.name)).toEqual([
      'admin',
      'ops',
      'readonly',
    ]);
    // Entry inside depth-3 folder has depth 4 and no lastUsedAt
    expect(folderDepth(v, 'n4')).toBe(4);
    expect((v.nodes['n4'] as EntryNode).lastUsedAt).toBeUndefined();

    // Out-of-bounds index clamps to edges
    v = expectOk(v, (cur) => addEntry(cur, 'n3', { name: 'first', otp: SAMPLE_OTP }, -10, ctx()));
    v = expectOk(v, (cur) => addEntry(cur, 'n3', { name: 'last', otp: SAMPLE_OTP }, 999, ctx()));
    expect(folderChildren(v, 'n3').map((id) => v.nodes[id]?.name)).toEqual([
      'first',
      'admin',
      'ops',
      'readonly',
      'last',
    ]);

    // Missing parent -> NOT_FOUND
    expectErr(
      v,
      (cur) => addEntry(cur, 'missing', { name: 'x', otp: SAMPLE_OTP }, undefined, ctx()),
      'NOT_FOUND',
    );
    // Trashed folder -> NOT_FOUND
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'tf', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => trash(cur, ['n9'], ctx()));
    expectErr(
      v,
      (cur) => addEntry(cur, 'n9', { name: 'x', otp: SAMPLE_OTP }, undefined, ctx()),
      'NOT_FOUND',
    );
    // Entry as parent -> INVALID_TARGET
    expectErr(
      v,
      (cur) => addEntry(cur, 'n4', { name: 'x', otp: SAMPLE_OTP }, undefined, ctx()),
      'INVALID_TARGET',
    );
    // Empty name -> INVALID_TARGET
    expectErr(
      v,
      (cur) => addEntry(cur, 'n3', { name: '  ', otp: SAMPLE_OTP }, undefined, ctx()),
      'INVALID_TARGET',
    );
  });
});

describe('rename / reorder / setEnvTag / updateEntry', () => {
  test('rename: 正常系・空白名・ルート拒否', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    v = expectOk(v, (cur) =>
      addEntry(cur, ROOT_ID, { name: 'admin', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) => rename(cur, 'n1', '  administrator  ', ctx()));
    expect(v.nodes['n1']?.name).toBe('administrator');
    expect(v.nodes['n1']?.parentId).toBe(ROOT_ID);

    expectErr(v, (cur) => rename(cur, 'n1', '   ', ctx()), 'INVALID_TARGET');
    expectErr(v, (cur) => rename(cur, ROOT_ID, 'home', ctx()), 'INVALID_TARGET');
    expectErr(v, (cur) => rename(cur, 'missing', 'x', ctx()), 'NOT_FOUND');
  });

  test('reorder: 先頭→末尾と範囲外エラー', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'a', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'b', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'c', undefined, undefined, ctx()));

    v = expectOk(v, (cur) => reorder(cur, ROOT_ID, 0, 2, ctx()));
    expect(folderChildren(v, ROOT_ID).map((id) => v.nodes[id]?.name)).toEqual(['b', 'c', 'a']);

    // Out-of-bounds `to` clamps
    v = expectOk(v, (cur) => reorder(cur, ROOT_ID, 2, -5, ctx()));
    expect(folderChildren(v, ROOT_ID).map((id) => v.nodes[id]?.name)).toEqual(['a', 'b', 'c']);

    // Out-of-bounds `from` -> INVALID_TARGET
    expectErr(v, (cur) => reorder(cur, ROOT_ID, 5, 0, ctx()), 'INVALID_TARGET');
    expectErr(v, (cur) => reorder(cur, ROOT_ID, -1, 0, ctx()), 'INVALID_TARGET');
  });

  test('setEnvTag: 設定・解除・エントリとルートへの拒否', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'f1', undefined, undefined, ctx()));
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n1', { name: 'e1', otp: SAMPLE_OTP }, undefined, ctx()),
    );

    v = expectOk(v, (cur) => setEnvTag(cur, 'n1', 'prod', ctx()));
    expect((v.nodes['n1'] as FolderNode).envTag).toBe('prod');

    v = expectOk(v, (cur) => setEnvTag(cur, 'n1', undefined, ctx()));
    expect((v.nodes['n1'] as FolderNode).envTag).toBeUndefined();
    expect('envTag' in v.nodes['n1']!).toBe(false);

    expectErr(v, (cur) => setEnvTag(cur, 'n2', 'prod', ctx()), 'INVALID_TARGET');
    expectErr(v, (cur) => setEnvTag(cur, ROOT_ID, 'prod', ctx()), 'INVALID_TARGET');
  });

  test('updateEntry: 部分更新・issuer 消去・フォルダ拒否・lastUsedAt のみでは updatedAt 不変', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'f1', undefined, undefined, ctx()));
    v = expectOk(v, (cur) =>
      addEntry(
        cur,
        'n1',
        { name: 'admin', otp: SAMPLE_OTP, issuer: 'ACME', account: 'a@example.com' },
        undefined,
        ctx(),
      ),
    );

    const beforeUpdatedAt = v.nodes['n2']!.updatedAt;
    // Update account only
    v = expectOk(v, (cur) => updateEntry(cur, 'n2', { account: 'ops@example.com' }, ctx()));
    const afterAccount = v.nodes['n2'] as EntryNode;
    expect(afterAccount.account).toBe('ops@example.com');
    expect(afterAccount.name).toBe('admin');
    expect(afterAccount.issuer).toBe('ACME');
    expect(afterAccount.otp).toEqual(SAMPLE_OTP);
    expect(afterAccount.updatedAt).toBeGreaterThan(beforeUpdatedAt);

    // Clear issuer
    v = expectOk(v, (cur) => updateEntry(cur, 'n2', { issuer: undefined }, ctx()));
    expect((v.nodes['n2'] as EntryNode).issuer).toBeUndefined();
    expect('issuer' in v.nodes['n2']!).toBe(false);

    // Update lastUsedAt only does not change updatedAt and preserves otp reference (structural sharing)
    const updatedAtBeforeUse = v.nodes['n2']!.updatedAt;
    const otpRefBefore = (v.nodes['n2'] as EntryNode).otp;
    const directRes = updateEntry(v, 'n2', { lastUsedAt: 99999 }, ctx());
    expect(directRes.ok).toBe(true);
    if (directRes.ok) {
      expect((directRes.value.nodes['n2'] as EntryNode).otp).toBe(otpRefBefore);
    }
    v = expectOk(v, (cur) => updateEntry(cur, 'n2', { lastUsedAt: 99999 }, ctx()));
    expect((v.nodes['n2'] as EntryNode).lastUsedAt).toBe(99999);
    expect(v.nodes['n2']!.updatedAt).toBe(updatedAtBeforeUse);

    // Updating otp replaces the otp object reference (invalidates KeyCache)
    const otpRefBeforeChange = (v.nodes['n2'] as EntryNode).otp;
    const otpChangedRes = updateEntry(v, 'n2', { otp: { ...SAMPLE_OTP, digits: 8 } }, ctx());
    expect(otpChangedRes.ok).toBe(true);
    if (otpChangedRes.ok) {
      expect((otpChangedRes.value.nodes['n2'] as EntryNode).otp).not.toBe(otpRefBeforeChange);
      expect((otpChangedRes.value.nodes['n2'] as EntryNode).otp.digits).toBe(8);
    }

    // Folder update -> INVALID_TARGET
    expectErr(v, (cur) => updateEntry(cur, 'n1', { name: 'x' }, ctx()), 'INVALID_TARGET');
    // Blank name -> INVALID_TARGET
    expectErr(v, (cur) => updateEntry(cur, 'n2', { name: '   ' }, ctx()), 'INVALID_TARGET');
  });
});

describe('move', () => {
  test('別フォルダ移動・複数移動の位置指定・祖先と子孫の同時指定・各種エラー', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    // n1: stg, n2: prod, n3: admin (in stg)
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'stg', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'prod', undefined, undefined, ctx()));
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n1', { name: 'admin', otp: SAMPLE_OTP }, undefined, ctx()),
    );

    v = expectOk(v, (cur) => move(cur, ['n3'], 'n2', undefined, ctx()));
    expect(folderChildren(v, 'n1')).toEqual([]);
    expect(folderChildren(v, 'n2')).toEqual(['n3']);
    expect(v.nodes['n3']?.parentId).toBe('n2');

    // Move a, b into folder containing x, y at index 1 -> x, a, b, y
    // n4: dest, n5: x, n6: y, n7: a, n8: b
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'dest', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => addEntry(cur, 'n4', { name: 'x', otp: SAMPLE_OTP }, undefined, ctx()));
    v = expectOk(v, (cur) => addEntry(cur, 'n4', { name: 'y', otp: SAMPLE_OTP }, undefined, ctx()));
    v = expectOk(v, (cur) => addEntry(cur, 'n1', { name: 'a', otp: SAMPLE_OTP }, undefined, ctx()));
    v = expectOk(v, (cur) => addEntry(cur, 'n1', { name: 'b', otp: SAMPLE_OTP }, undefined, ctx()));
    v = expectOk(v, (cur) => move(cur, ['n7', 'n8'], 'n4', 1, ctx()));
    expect(folderChildren(v, 'n4').map((id) => v.nodes[id]?.name)).toEqual(['x', 'a', 'b', 'y']);

    // CYCLE: self and descendant
    // n9: parentF -> n10: childF
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'parentF', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, 'n9', 'childF', undefined, undefined, ctx()));
    expectErr(v, (cur) => move(cur, ['n9'], 'n9', undefined, ctx()), 'CYCLE');
    expectErr(v, (cur) => move(cur, ['n9'], 'n10', undefined, ctx()), 'CYCLE');

    // INVALID_TARGET: target is entry, ids include ROOT_ID
    expectErr(v, (cur) => move(cur, ['n9'], 'n3', undefined, ctx()), 'INVALID_TARGET');
    expectErr(v, (cur) => move(cur, [ROOT_ID], 'n1', undefined, ctx()), 'INVALID_TARGET');

    // DEPTH_EXCEEDED: move depth-1 folder with child folder into depth-2 folder
    // n11: d2 inside n1 (depth 2)
    v = expectOk(v, (cur) => createFolder(cur, 'n1', 'd2', undefined, undefined, ctx()));
    expectErr(v, (cur) => move(cur, ['n9'], 'n11', undefined, ctx()), 'DEPTH_EXCEEDED');

    // NOT_FOUND
    expectErr(v, (cur) => move(cur, ['missing'], 'n1', undefined, ctx()), 'NOT_FOUND');

    // Ancestor + descendant specified together -> descendant moves with ancestor
    v = expectOk(v, (cur) => move(cur, ['n9', 'n10'], 'n1', undefined, ctx()));
    expect(v.nodes['n9']?.parentId).toBe('n1');
    expect(v.nodes['n10']?.parentId).toBe('n9');
  });
});

describe('wrapInNewFolder', () => {
  test('元の表示順で先頭位置にまとめる・各種エラー', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    // n1: a, n2: b, n3: c, n4: d
    v = expectOk(v, (cur) =>
      addEntry(cur, ROOT_ID, { name: 'a', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) =>
      addEntry(cur, ROOT_ID, { name: 'b', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) =>
      addEntry(cur, ROOT_ID, { name: 'c', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) =>
      addEntry(cur, ROOT_ID, { name: 'd', otp: SAMPLE_OTP }, undefined, ctx()),
    );

    // Wrap c, b -> root has a, prod(n5), d; prod has b, c
    v = expectOk(v, (cur) => wrapInNewFolder(cur, ['n3', 'n2'], 'prod', ctx()));
    expect(folderChildren(v, ROOT_ID).map((id) => v.nodes[id]?.name)).toEqual(['a', 'prod', 'd']);
    expect(folderChildren(v, 'n5').map((id) => v.nodes[id]?.name)).toEqual(['b', 'c']);
    expect(v.nodes['n2']?.parentId).toBe('n5');
    expect(v.nodes['n3']?.parentId).toBe('n5');

    // NOT_SAME_PARENT
    expectErr(v, (cur) => wrapInNewFolder(cur, ['n1', 'n2'], 'mix', ctx()), 'NOT_SAME_PARENT');

    // DEPTH_EXCEEDED: wrapping children of a depth-3 folder
    // n6 (d2) inside n5 (d1), n7 (d3) inside n6, n8 (entry) inside n7
    v = expectOk(v, (cur) => createFolder(cur, 'n5', 'd2', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, 'n6', 'd3', undefined, undefined, ctx()));
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n7', { name: 'leaf', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    expectErr(v, (cur) => wrapInNewFolder(cur, ['n8'], 'd4', ctx()), 'DEPTH_EXCEEDED');

    // INVALID_TARGET: empty list, root, empty name
    expectErr(v, (cur) => wrapInNewFolder(cur, [], 'x', ctx()), 'INVALID_TARGET');
    expectErr(v, (cur) => wrapInNewFolder(cur, [ROOT_ID], 'x', ctx()), 'INVALID_TARGET');
    expectErr(v, (cur) => wrapInNewFolder(cur, ['n1'], '   ', ctx()), 'INVALID_TARGET');
  });
});

describe('dissolveFolder', () => {
  test('子を元の位置に展開してフォルダを削除・空フォルダ解除・エントリとルート拒否', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    // n1: x, n2: F, n3: y, n4: a (in F), n5: b (in F), n6: emptyF
    v = expectOk(v, (cur) =>
      addEntry(cur, ROOT_ID, { name: 'x', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'F', undefined, 'prod', ctx()));
    v = expectOk(v, (cur) =>
      addEntry(cur, ROOT_ID, { name: 'y', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) => addEntry(cur, 'n2', { name: 'a', otp: SAMPLE_OTP }, undefined, ctx()));
    v = expectOk(v, (cur) => addEntry(cur, 'n2', { name: 'b', otp: SAMPLE_OTP }, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'emptyF', undefined, undefined, ctx()));

    v = expectOk(v, (cur) => dissolveFolder(cur, 'n2', ctx()));
    expect(folderChildren(v, ROOT_ID).map((id) => v.nodes[id]?.name)).toEqual([
      'x',
      'a',
      'b',
      'y',
      'emptyF',
    ]);
    expect(v.nodes['n4']?.parentId).toBe(ROOT_ID);
    expect(v.nodes['n5']?.parentId).toBe(ROOT_ID);
    expect(v.nodes['n2']).toBeUndefined();

    // Empty folder dissolves cleanly
    v = expectOk(v, (cur) => dissolveFolder(cur, 'n6', ctx()));
    expect(v.nodes['n6']).toBeUndefined();

    // Entry & root -> INVALID_TARGET
    expectErr(v, (cur) => dissolveFolder(cur, 'n1', ctx()), 'INVALID_TARGET');
    expectErr(v, (cur) => dissolveFolder(cur, ROOT_ID, ctx()), 'INVALID_TARGET');
  });
});

describe('trash / restore / purge / emptyTrash', () => {
  test('trash: フォルダ配下ごとゴミ箱へ、ゴミ箱ノードと配下の編集が NOT_FOUND、ルート拒否', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    // n1: folder, n2: e1, n3: e2
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'svc', undefined, undefined, ctx()));
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n1', { name: 'e1', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n1', { name: 'e2', otp: SAMPLE_OTP }, undefined, ctx()),
    );

    v = expectOk(v, (cur) => trash(cur, ['n1'], ctx()));
    expect(folderChildren(v, ROOT_ID)).toEqual([]);
    expect(v.nodes['n1']?.deletedAt).toBeDefined();
    expect(v.nodes['n1']?.deletedFrom).toBe(ROOT_ID);
    expect(folderChildren(v, 'n1')).toEqual(['n2', 'n3']);
    expect(isOnTree(v, 'n1')).toBe(false);
    expect(isOnTree(v, 'n2')).toBe(false);

    expectErr(v, (cur) => rename(cur, 'n1', 'x', ctx()), 'NOT_FOUND');
    expectErr(v, (cur) => rename(cur, 'n2', 'x', ctx()), 'NOT_FOUND');
    expectErr(v, (cur) => trash(cur, [ROOT_ID], ctx()), 'INVALID_TARGET');
  });

  test('restore: 元の親の末尾・元の親がない/ゴミ箱にある/深さ超過時はルート末尾・ツリー上ノード拒否', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    // n1: p1, n2: e1 (in p1), n3: e2 (in p1)
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'p1', undefined, undefined, ctx()));
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n1', { name: 'e1', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n1', { name: 'e2', otp: SAMPLE_OTP }, undefined, ctx()),
    );

    // Restore to original parent's tail
    v = expectOk(v, (cur) => trash(cur, ['n2'], ctx()));
    v = expectOk(v, (cur) => restore(cur, ['n2'], ctx()));
    expect(folderChildren(v, 'n1')).toEqual(['n3', 'n2']);
    expect(v.nodes['n2']?.deletedAt).toBeUndefined();
    expect(v.nodes['n2']?.deletedFrom).toBeUndefined();

    // Original parent trashed -> restore to ROOT_ID tail
    v = expectOk(v, (cur) => trash(cur, ['n2'], ctx()));
    v = expectOk(v, (cur) => trash(cur, ['n1'], ctx()));
    v = expectOk(v, (cur) => restore(cur, ['n2'], ctx()));
    expect(v.nodes['n2']?.parentId).toBe(ROOT_ID);
    expect(folderChildren(v, ROOT_ID)).toEqual(['n2']);

    // Original parent purged -> restore to ROOT_ID tail
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'p2', undefined, undefined, ctx()));
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n4', { name: 'e3', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) => trash(cur, ['n5'], ctx()));
    v = expectOk(v, (cur) => trash(cur, ['n4'], ctx()));
    v = expectOk(v, (cur) => purge(cur, ['n4'], ctx()));
    v = expectOk(v, (cur) => restore(cur, ['n5'], ctx()));
    expect(v.nodes['n5']?.parentId).toBe(ROOT_ID);

    // Original parent moved deeper so restoring would exceed depth 3 -> restore to ROOT_ID tail
    // n6: holder (d1), n7: origParent (d1), n8: sub (d2 in origParent), n9: subChild (d3 in sub)
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'holder', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'origParent', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, 'n7', 'sub', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, 'n8', 'subChild', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => trash(cur, ['n8'], ctx()));
    // Move origParent under holder (origParent is now depth 2; n8 has subtreeFolderHeight 2 -> 2+2=4 > 3)
    v = expectOk(v, (cur) => move(cur, ['n7'], 'n6', undefined, ctx()));
    v = expectOk(v, (cur) => restore(cur, ['n8'], ctx()));
    expect(v.nodes['n8']?.parentId).toBe(ROOT_ID);
    expect(folderDepth(v, 'n8')).toBe(1);
    expect(folderDepth(v, 'n9')).toBe(2);

    // On-tree node restore -> INVALID_TARGET
    expectErr(v, (cur) => restore(cur, ['n8'], ctx()), 'INVALID_TARGET');

    // Multiple IDs restore is independent of parent/child order
    let v2 = createEmptyVault(ctx());
    v2 = expectOk(v2, (cur) => createFolder(cur, ROOT_ID, 'parent', undefined, undefined, ctx()));
    const parentId = folderChildren(v2, ROOT_ID)[0]!;
    v2 = expectOk(v2, (cur) =>
      addEntry(cur, parentId, { name: 'child', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    const childId = folderChildren(v2, parentId)[0]!;
    v2 = expectOk(v2, (cur) => trash(cur, [childId], ctx()));
    v2 = expectOk(v2, (cur) => trash(cur, [parentId], ctx()));
    const restoredChildFirst = expectOk(v2, (cur) => restore(cur, [childId, parentId], ctx()));
    const restoredParentFirst = expectOk(v2, (cur) => restore(cur, [parentId, childId], ctx()));
    expect(restoredChildFirst.nodes[parentId]?.parentId).toBe(ROOT_ID);
    expect(restoredChildFirst.nodes[childId]?.parentId).toBe(parentId);
    expect(restoredParentFirst.nodes[parentId]?.parentId).toBe(ROOT_ID);
    expect(restoredParentFirst.nodes[childId]?.parentId).toBe(parentId);
  });

  test('purge & emptyTrash: 配下ごとの完全削除・ツリー上ノード拒否・空ゴミ箱', () => {
    const ctx = makeSeqCtx();
    let v = createEmptyVault(ctx());
    // Empty trash on already empty trash succeeds unchanged
    const emptyRes = expectOk(v, (cur) => emptyTrash(cur, ctx()));
    expect(emptyRes).toEqual(v);

    // n1: keep, n2: tf1 -> n3: child1, n4: tf2 -> n5: child2
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'keep', undefined, undefined, ctx()));
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'tf1', undefined, undefined, ctx()));
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n2', { name: 'child1', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) => createFolder(cur, ROOT_ID, 'tf2', undefined, undefined, ctx()));
    v = expectOk(v, (cur) =>
      addEntry(cur, 'n4', { name: 'child2', otp: SAMPLE_OTP }, undefined, ctx()),
    );

    // On-tree purge -> INVALID_TARGET
    expectErr(v, (cur) => purge(cur, ['n1'], ctx()), 'INVALID_TARGET');

    // Trash tf1 and purge it -> tf1 and child1 are gone -> NOT_FOUND
    v = expectOk(v, (cur) => trash(cur, ['n2'], ctx()));
    v = expectOk(v, (cur) => purge(cur, ['n2'], ctx()));
    expect(v.nodes['n2']).toBeUndefined();
    expect(v.nodes['n3']).toBeUndefined();
    expectErr(v, (cur) => purge(cur, ['n2'], ctx()), 'NOT_FOUND');
    expectErr(v, (cur) => rename(cur, 'n3', 'x', ctx()), 'NOT_FOUND');

    // Trash two nodes and emptyTrash
    v = expectOk(v, (cur) =>
      addEntry(cur, ROOT_ID, { name: 'e2', otp: SAMPLE_OTP }, undefined, ctx()),
    );
    v = expectOk(v, (cur) => trash(cur, ['n4', 'n6'], ctx()));
    expect(listTrash(v)).toHaveLength(2);
    v = expectOk(v, (cur) => emptyTrash(cur, ctx()));
    expect(listTrash(v)).toEqual([]);
    expect(v.nodes['n4']).toBeUndefined();
    expect(v.nodes['n5']).toBeUndefined();
    expect(v.nodes['n6']).toBeUndefined();
    expect(folderChildren(v, ROOT_ID)).toEqual(['n1']);
  });
});

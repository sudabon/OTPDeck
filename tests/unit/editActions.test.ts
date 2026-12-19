import fc from 'fast-check';
import { describe, expect, test, vi } from 'vitest';
import {
  addEntry,
  createEmptyVault,
  createFolder,
  move,
  rename,
  updateEntry,
} from '../../src/core/tree';
import {
  ROOT_ID,
  type EntryNode,
  type FolderNode,
  type Result,
  type TreeError,
  type Vault,
} from '../../src/core/types';
import { logger } from '../../src/logging/logger';
import {
  runEdit,
  runUndo,
  sameIgnoringUsage,
  withLatestUsage,
  type EditStoreDeps,
} from '../../src/ui/edit/editActions';
import { EDIT_SAVE_FAILED_MESSAGE } from '../../src/ui/edit/messages';
import { createBrowseStore } from '../../src/ui/store';

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Tree error: ${res.error.code}`);
  return res.value;
}

function createFakeStore(initial: Vault) {
  let current = initial;
  const browse = createBrowseStore();
  const store: EditStoreDeps = {
    browse,
    repo: {
      async mutate<E = TreeError>(op: (v: Vault) => Result<Vault, E>) {
        const res = op(current);
        if (res.ok) {
          current = res.value;
          browse.getState().reconcileVault(current);
        }
        return res;
      },
    },
  };
  return {
    store,
    getVault: () => current,
    setVault: (v: Vault) => {
      current = v;
    },
  };
}

function buildSampleVault() {
  let seq = 0;
  const ctx = () => ({ now: 1000 + seq, genId: () => `id-${++seq}` });
  let v = createEmptyVault(ctx());
  v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // id-1
  v = unwrap(createFolder(v, ROOT_ID, 'サービスB', undefined, undefined, ctx())); // id-2
  v = unwrap(
    addEntry(
      v,
      'id-1',
      {
        name: 'admin',
        otp: {
          secret: 'JBSWY3DPEHPK3PXP',
          algorithm: 'SHA1',
          digits: 6,
          period: 30,
        },
        account: 'alice@example.com',
      },
      undefined,
      ctx(),
    ),
  ); // id-3
  return v;
}

describe('editActions (2.3, 2.4)', () => {
  test('成功で undo が置き換わり6秒トーストが出る。失敗で undo は変わらない。トーストに秘密情報が入らない', async () => {
    const initial = buildSampleVault();
    const { store } = createFakeStore(initial);

    // 1回目の成功操作
    const r1 = await runEdit(store, 'move', (v) => move(v, ['id-3'], 'id-2'));
    expect(r1?.ok).toBe(true);
    const undo1 = store.browse.getState().edit.undo;
    expect(undo1).not.toBeNull();
    expect(undo1?.kind).toBe('move');
    expect(undo1?.before).toBe(initial);

    const toast1 = store.browse.getState().toast;
    expect(toast1?.message).toBe('移動しました');
    expect(toast1?.durationMs).toBe(6000);
    expect(toast1?.action?.label).toBe('元に戻す');
    expect(toast1?.message).not.toContain('JBSWY3DPEHPK3PXP');
    expect(toast1?.message).not.toContain('otpauth://');

    // 失敗操作で undo は変わらない
    const rFail = await runEdit(store, 'move', (v) => move(v, ['id-1'], 'id-1'));
    expect(rFail?.ok).toBe(false);
    expect(store.browse.getState().edit.undo).toBe(undo1);
    expect(store.browse.getState().toast?.message).toBe(
      '移動するフォルダ自身とその中には移動できません',
    );
    expect(store.browse.getState().toast?.action).toBeUndefined();

    // 2回目の成功操作で undo が置き換わる
    const r2 = await runEdit(store, 'rename', (v) => rename(v, 'id-3', 'ops'));
    expect(r2?.ok).toBe(true);
    const undo2 = store.browse.getState().edit.undo;
    expect(undo2).not.toBe(undo1);
    expect(undo2?.kind).toBe('rename');
    expect(store.browse.getState().toast?.message).toBe('名前を変更しました');

    // undoable: false で undo が破棄される
    const rNoUndo = await runEdit(store, 'purge', (v) => ({ ok: true, value: v }), {
      undoable: false,
    });
    expect(rNoUndo?.ok).toBe(true);
    expect(store.browse.getState().edit.undo).toBeNull();
    expect(store.browse.getState().toast?.action).toBeUndefined();
  });

  test('元に戻す処理の完了前に作られた別の undo と通知を消さない', async () => {
    const { store } = createFakeStore(buildSampleVault());
    await runEdit(store, 'rename', (v) => rename(v, 'id-3', 'ops'));
    const pending = runUndo(store);
    const browse = store.browse.getState();
    const newer = { ...browse.edit.undo!, kind: 'move' } as const;
    browse.setUndo(newer);
    browse.showToast({ message: '移動しました' });
    expect((await pending).ok).toBe(true);
    expect(store.browse.getState().edit.undo).toBe(newer);
    expect(store.browse.getState().toast?.message).toBe('移動しました');
  });

  test('同じ操作の元に戻すを連打しても保存は一度で成功通知が残る', async () => {
    const { store } = createFakeStore(buildSampleVault());
    await runEdit(store, 'rename', (v) => rename(v, 'id-3', 'ops'));
    const mutate = vi.spyOn(store.repo, 'mutate');
    const [first, second] = await Promise.all([runUndo(store), runUndo(store)]);
    expect(first.ok).toBe(true);
    expect(second).toEqual({ ok: false, code: 'EMPTY' });
    expect(mutate).toHaveBeenCalledOnce();
    expect(store.browse.getState().toast?.message).toBe('元に戻しました');
  });

  test('runUndo: コピーによる最終使用時刻更新を挟んでも元に戻せ、別変更が入ると OUTDATED になる', async () => {
    const initial = buildSampleVault();
    const { store, getVault, setVault } = createFakeStore(initial);

    await runEdit(store, 'move', (v) => move(v, ['id-3'], 'id-2'));

    // コピーによる lastUsedAt の更新を挟む
    const withCopy = unwrap(updateEntry(getVault(), 'id-3', { lastUsedAt: 99999 }));
    setVault(withCopy);

    const undoRes = await runUndo(store);
    expect(undoRes.ok).toBe(true);
    expect(getVault().nodes['id-3']?.parentId).toBe('id-1');
    expect((getVault().nodes['id-3'] as EntryNode).lastUsedAt).toBe(99999);
    expect(store.browse.getState().edit.undo).toBeNull();
    expect(store.browse.getState().toast?.message).toBe('元に戻しました');

    // 再度移動してから、他ウィンドウでの名前変更を挟む → OUTDATED
    await runEdit(store, 'move', (v) => move(v, ['id-3'], 'id-2'));
    const otherEdit = unwrap(rename(getVault(), 'id-1', '別名'));
    setVault(otherEdit);

    const failUndo = await runUndo(store);
    expect(failUndo).toEqual({ ok: false, code: 'OUTDATED' });
    expect(getVault().nodes['id-3']?.parentId).toBe('id-2');
    expect(getVault().nodes['id-1']?.name).toBe('別名');
    expect(store.browse.getState().edit.undo).toBeNull();
    expect(store.browse.getState().toast?.message).toBe('ほかの変更が保存されたため元に戻せません');
  });

  test('保存例外は握りつぶさずログ記録とエラートーストを出し、ロック中の完了で undo を残さない', async () => {
    const initial = buildSampleVault();
    const browse = createBrowseStore();
    let status = 'unlocked';
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});

    let failure: Error = new Error('storage write failed');
    const failingStore: EditStoreDeps = {
      browse,
      getSnapshot: () => ({ status }),
      repo: {
        async mutate() {
          throw failure;
        },
      },
    };

    const editRes = await runEdit(failingStore, 'rename', (v) => rename(v, 'id-3', 'ops'));
    expect(editRes).toBeNull();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(browse.getState().toast).toMatchObject({
      message: EDIT_SAVE_FAILED_MESSAGE,
      tone: 'error',
    });

    failure = new Error('storage quota exceeded');
    const quotaRes = await runEdit(failingStore, 'rename', (v) => rename(v, 'id-3', 'ops'));
    expect(quotaRes).toBeNull();
    expect(errorSpy).toHaveBeenCalledTimes(2);
    expect(browse.getState().toast).toMatchObject({
      message: expect.stringContaining('保存容量の上限'),
      tone: 'error',
    });
    expect(browse.getState().toast?.message).not.toContain('もう一度お試しください');

    failure = new Error('storage write failed');
    browse.getState().setUndo({ kind: 'rename', before: initial, after: initial });
    const undoRes = await runUndo(failingStore);
    expect(undoRes).toEqual({ ok: false, code: 'FAILED' });
    expect(errorSpy).toHaveBeenCalledTimes(3);
    expect(browse.getState().toast).toMatchObject({
      message: EDIT_SAVE_FAILED_MESSAGE,
      tone: 'error',
    });

    // 保存中にロックされた場合、mutate が成功値を返しても undo を残さない
    browse.getState().reset();
    const lockDuringSaveStore: EditStoreDeps = {
      browse,
      getSnapshot: () => ({ status }),
      repo: {
        async mutate<E = TreeError>(op: (v: Vault) => Result<Vault, E>) {
          const res = op(initial);
          status = 'locked';
          browse.getState().reset();
          return res;
        },
      },
    };
    const lockedRes = await runEdit(lockDuringSaveStore, 'rename', (v) => rename(v, 'id-3', 'ops'));
    expect(lockedRes).toBeNull();
    expect(browse.getState().edit.undo).toBeNull();
    expect(browse.getState().toast).toBeNull();

    errorSpy.mockRestore();
  });

  test.each([
    ['secret', 'MFRGGZDFMZTWQ2LK'],
    ['algorithm', 'SHA256'],
    ['digits', 8],
    ['period', 60],
  ] as const)('otp.%s だけが異なっても元に戻せない', (field, value) => {
    const base = buildSampleVault();
    const changed = structuredClone(base);
    Object.assign((changed.nodes['id-3'] as EntryNode).otp, { [field]: value });
    expect(sameIgnoringUsage(base, changed)).toBe(false);
  });

  test.each([
    'id',
    'parentId',
    'name',
    'createdAt',
    'deletedAt',
    'deletedFrom',
    'issuer',
    'account',
    'note',
    'sourceOrigin',
    'envTag',
    'children',
  ])('%s の変更だけでも元に戻せない', (field) => {
    const base = buildSampleVault();
    const changed = structuredClone(base);
    if (field === 'children') (changed.nodes[ROOT_ID] as FolderNode).children.reverse();
    else if (field === 'envTag') (changed.nodes['id-1'] as FolderNode).envTag = 'prod';
    else
      Object.assign(changed.nodes['id-3']!, { [field]: field.endsWith('At') ? 2000 : 'changed' });
    expect(sameIgnoringUsage(base, changed)).toBe(false);
  });

  test('fast-check: sameIgnoringUsage と withLatestUsage の性質', () => {
    const base = buildSampleVault();

    // 1) lastUsedAt と updatedAt だけが違えば同一
    fc.assert(
      fc.property(
        fc.option(fc.integer({ min: 1, max: 1_000_000 }), { nil: undefined }),
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        (lastUsedAt, updatedAt1, updatedAt2) => {
          const modified: Vault = {
            schemaVersion: 1,
            nodes: {
              ...base.nodes,
              'id-1': { ...base.nodes['id-1']!, updatedAt: updatedAt1 },
              'id-3': {
                ...(base.nodes['id-3'] as EntryNode),
                updatedAt: updatedAt2,
                ...(lastUsedAt !== undefined ? { lastUsedAt } : {}),
              },
            },
          };
          expect(sameIgnoringUsage(base, modified)).toBe(true);
        },
      ),
    );

    // 2) 名前や親などの構造が変われば異なる
    fc.assert(
      fc.property(
        fc
          .string({ minLength: 1, maxLength: 20 })
          .filter((s) => s.trim().length > 0 && s.trim() !== 'admin'),
        (newName) => {
          const renamed = unwrap(rename(base, 'id-3', newName));
          expect(sameIgnoringUsage(base, renamed)).toBe(false);
        },
      ),
    );

    // 3) withLatestUsage は残っているエントリの lastUsedAt を新しい方にそろえる
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        (beforeTs, curTs) => {
          const before = unwrap(updateEntry(base, 'id-3', { lastUsedAt: beforeTs }));
          const current = unwrap(updateEntry(base, 'id-3', { lastUsedAt: curTs }));
          const merged = withLatestUsage(before, current);
          expect((merged.nodes['id-3'] as EntryNode).lastUsedAt).toBe(Math.max(beforeTs, curTs));
        },
      ),
    );
  });
});

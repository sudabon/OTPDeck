import fc from 'fast-check';
import {
  addEntry,
  assertInvariants,
  createEmptyVault,
  createFolder,
  move,
  rename,
  trash,
} from '../../src/core/tree';
import { ROOT_ID, type Vault } from '../../src/core/types';
import { expect, test, vi } from 'vitest';
import {
  CorruptedVaultError,
  createVaultBlob,
  unlockVaultBlob,
  UnsupportedFormatError,
  WrongPasswordError,
} from '../../src/crypto/vaultCrypto';
import {
  AlreadyExistsError,
  createVaultRepo,
  InvalidVaultMutationError,
  LockedError,
  VAULT_LOCK,
  type VaultState,
} from '../../src/storage/vaultRepo';
import { fakeLock, fakeStorage } from './fakeStorage';

const password = 'original password';

function sharedStorage(local = fakeStorage()) {
  const withLock = fakeLock();
  function panel(iterations = 1000) {
    const state: VaultState = { vault: null, rev: null, dek: null };
    const update = vi.fn((vault: Vault, rev: number) => Object.assign(state, { vault, rev }));
    const repo = createVaultRepo(() => state, update, { local, withLock, iterations });
    async function open() {
      const blob = (await repo.readBlob())!;
      const { vault, dek, rawDek } = await unlockVaultBlob(blob, password);
      rawDek.fill(0);
      Object.assign(state, { vault, rev: blob.rev, dek });
    }
    return { ...repo, state, update, open };
  }
  return { local, panel };
}

test('セットアップが競合しても最初の一件しか保存しない', async () => {
  const { local, panel } = sharedStorage();
  const a = panel();
  const b = panel();
  const [one, two] = await Promise.allSettled([
    a.createInitial(password),
    b.createInitial('other password'),
  ]);
  expect(one.status).toBe('fulfilled');
  expect(two).toMatchObject({ status: 'rejected', reason: expect.any(AlreadyExistsError) });
  expect(local.set).toHaveBeenCalledTimes(1);
  expect(await b.readBlob()).toMatchObject({ rev: 1 });
  await b.open();
  expect(Object.keys(b.state.vault!.nodes)).toEqual(['root']);
});

async function pair(iterations = 1000) {
  const { local, panel } = sharedStorage();
  const blob = await panel().createInitial(password);
  const a = panel(iterations);
  const b = panel(iterations);
  await Promise.all([a.open(), b.open()]);
  return { a, b, blob, local };
}

test('パスワードを確認し、包み直しだけを保存する', async () => {
  const { a, b, blob } = await pair();
  await expect(a.changePassword('wrong', 'new password')).rejects.toBeInstanceOf(
    WrongPasswordError,
  );
  expect(await b.readBlob()).toEqual(blob);
  await a.changePassword(password, 'new password');
  const updated = (await b.readBlob())!;
  expect(updated.rev).toBe(2);
  expect(updated.data).toEqual(blob.data);
  expect(updated.kdf.salt).not.toBe(blob.kdf.salt);
  await expect(b.changePassword(password, 'other password')).rejects.toBeInstanceOf(
    WrongPasswordError,
  );
  expect(await b.readBlob()).toEqual(updated);
});

test('ロック内で再確認し反復回数の更新は同時でも一度だけ', async () => {
  const { a, b, blob } = await pair(2000);
  await Promise.all([a.upgradeIterations(password), b.upgradeIterations(password)]);
  const stored = (await a.readBlob())!;
  expect(stored).toMatchObject({ rev: 2, kdf: { iterations: 2000 }, data: blob.data });
  expect(stored.kdf.salt).not.toBe(blob.kdf.salt);
  await b.open();
  expect(b.state.vault).toEqual(a.state.vault);
  await b.upgradeIterations(password);
  expect(await a.readBlob()).toEqual(stored);
});

function folder(id: string) {
  return (v: Vault) => createFolder(v, ROOT_ID, id, undefined, undefined, { genId: () => id });
}

test('他のパネルの更新に追従し、自分の変更や購読解除後は通知しない', async () => {
  const { a, b } = await pair();
  const onError = vi.fn();
  const unsubscribe = a.subscribe(a.update, onError);
  await a.mutate(folder('one'));
  await b.mutate(folder('two'));
  await vi.waitFor(() => expect(a.state.rev).toBe(3));
  expect(a.state.vault).toEqual(b.state.vault);
  expect(a.update).toHaveBeenCalledTimes(2); // 自身の commit と他方の通知
  expect(onError).not.toHaveBeenCalled();
  unsubscribe();
  await b.mutate(folder('three'));
  expect(a.state.rev).toBe(3);
});

test('set 完了後に通知が届いても自分の更新を再適用せず他パネルの最新 rev に追従する', async () => {
  const queue: Array<() => void> = [];
  const { panel } = sharedStorage(fakeStorage((notify) => queue.push(notify)));
  const a = panel(1000);
  const b = panel(1000);
  await a.createInitial(password);
  await Promise.all([a.open(), b.open()]);
  const onError = vi.fn();
  const unsubscribe = a.subscribe(a.update, onError);
  await a.mutate(folder('one'));
  await b.mutate(folder('two'));
  await b.mutate(folder('three'));
  expect(a.state.rev).toBe(2);
  for (const notify of queue) notify();
  await vi.waitFor(() => expect(a.state.rev).toBe(4));
  expect(a.update).toHaveBeenCalledTimes(2);
  expect(a.state.vault).toEqual(b.state.vault);
  expect(onError).not.toHaveBeenCalled();
  unsubscribe();
});

test('別ウィンドウがこのパネルで復号できないボールトを書いた場合、購読の onError に CorruptedVaultError が渡る', async () => {
  const { a, local } = await pair();
  const onError = vi.fn();
  const unsubscribe = a.subscribe(a.update, onError);
  // 別の DEK で暗号化された新しい rev のボールトで上書きする
  const foreign = await createVaultBlob('other password', createEmptyVault(), 1000);
  await local.set({ vault: { ...foreign, rev: (a.state.rev ?? 1) + 1 } });
  await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
  expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(CorruptedVaultError);
  expect(a.update).not.toHaveBeenCalled();
  unsubscribe();
});

test('既定の Web Locks 経由で同時保存を直列化し、両方の変更が残る', async () => {
  const { a, b, local } = await pair();
  const request = vi.fn(fakeLock());
  vi.stubGlobal('navigator', { locks: { request } });
  try {
    const left = createVaultRepo(() => a.state, a.update, { local });
    const right = createVaultRepo(() => b.state, b.update, { local });
    await Promise.all([left.mutate(folder('first')), right.mutate(folder('second'))]);
    expect(request.mock.calls.map(([name]) => name)).toEqual([VAULT_LOCK, VAULT_LOCK]);
    await a.open();
    expect(a.state.rev).toBe(3);
    expect(Object.keys(a.state.vault!.nodes)).toEqual([ROOT_ID, 'first', 'second']);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('同時保存で両方の変更が残る', async () => {
  const { a, b } = await pair();
  const before = Date.now();
  await Promise.all([a.mutate(folder('first')), b.mutate(folder('second'))]);
  await a.open();
  expect(a.state.rev).toBe(3);
  expect(Object.keys(a.state.vault!.nodes)).toEqual([ROOT_ID, 'first', 'second']);
  expect((await b.readBlob())!.updatedAt).toBeGreaterThanOrEqual(before);
});

test('削除されたフォルダへの移動は保存せず、最新のボールトを反映', async () => {
  const { a, b, local } = await pair();
  await a.mutate(folder('private-destination'));
  await a.mutate((v) =>
    addEntry(
      v,
      ROOT_ID,
      {
        name: 'private-entry',
        otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      },
      undefined,
      { genId: () => 'entry' },
    ),
  );
  await b.open();
  await a.mutate((v) => trash(v, ['private-destination']));
  const before = await a.readBlob();
  const result = await b.mutate((v) => move(v, ['entry'], 'private-destination'));
  expect(result.ok).toBe(false);
  expect(await b.readBlob()).toEqual(before);
  expect(b.state.vault).toEqual(a.state.vault);
  expect(b.state.rev).toBe(a.state.rev);
  for (const value of ['private-entry', 'JBSWY3DPEHPK3PXP', 'private-destination', password]) {
    expect(JSON.stringify(local.values)).not.toContain(value);
  }
});

test('保存失敗で rev も表示も進めない', async () => {
  const { a, local, blob } = await pair();
  const before = { ...a.state };
  local.set.mockRejectedValueOnce(new Error('quota'));
  await expect(a.mutate(folder('unsaved'))).rejects.toThrow('quota');
  expect(await a.readBlob()).toEqual(blob);
  expect(a.state).toEqual(before);
  expect(a.update).not.toHaveBeenCalled();
});

test('変更のない操作は再暗号化や rev の更新をせず、他パネルの変更には追従する', async () => {
  const { a, b, local } = await pair();
  await a.mutate(folder('latest'));
  local.set.mockClear();
  await b.mutate((v) => ({ ok: true, value: v }));
  expect(local.set).not.toHaveBeenCalled();
  expect(b.state.rev).toBe(a.state.rev);
  expect(b.state.vault).toEqual(a.state.vault);
});

test('ツリーの構造が正しくても不正な OTP は保存しない', async () => {
  const { a, local, blob } = await pair();
  local.set.mockClear();
  await expect(
    a.mutate((v) => {
      const next = addEntry(
        v,
        ROOT_ID,
        {
          name: 'test',
          otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
        },
        undefined,
        { genId: () => 'entry' },
      );
      if (!next.ok || next.value.nodes.entry?.kind !== 'entry') throw Error();
      next.value.nodes.entry.otp.period = 0;
      assertInvariants(next.value);
      return next;
    }),
  ).rejects.toThrow(InvalidVaultMutationError);
  expect(local.set).not.toHaveBeenCalled();
  expect(await a.readBlob()).toEqual(blob);
  expect(a.update).not.toHaveBeenCalled();
});

test('mutate は検証後のコピーを暗号化して保存する', async () => {
  const { a } = await pair();
  const res = await a.mutate((v) => {
    const next = createFolder(v, ROOT_ID, 'clean', undefined, undefined, { genId: () => 'f1' });
    if (!next.ok) return next;
    (next.value.nodes.f1 as unknown as Record<string, unknown>).unexpectedExtra = 'leak';
    return next;
  });
  expect(res.ok).toBe(true);
  if (res.ok) {
    expect('unexpectedExtra' in res.value.nodes.f1!).toBe(false);
  }
  const stored = await unlockVaultBlob((await a.readBlob())!, password);
  expect('unexpectedExtra' in stored.vault.nodes.f1!).toBe(false);
});

test('不変条件に違反するボールトは暗号化・保存せず拒否する', async () => {
  const { a, local, blob } = await pair();
  const before = { ...a.state };
  local.set.mockClear();
  await expect(
    a.mutate((v) => ({
      ok: true,
      value: { ...v, nodes: {} },
    })),
  ).rejects.toThrow();
  expect(local.set).not.toHaveBeenCalled();
  expect(await a.readBlob()).toEqual(blob);
  expect(a.state).toEqual(before);
  expect(a.update).not.toHaveBeenCalled();
});

test('他方のパスワード変更後に古い状態で編集しても変更を巻き戻さない', async () => {
  const { a, b } = await pair();
  await a.changePassword(password, 'new password');
  const changed = (await a.readBlob())!;
  await b.mutate(folder('after'));
  const stored = (await a.readBlob())!;
  expect(stored).toMatchObject({ wrappedKey: changed.wrappedKey, kdf: changed.kdf, rev: 3 });
  await expect(unlockVaultBlob(stored, password)).rejects.toBeInstanceOf(WrongPasswordError);
  expect((await unlockVaultBlob(stored, 'new password')).vault.nodes.after).toBeDefined();
});

test('ロック後、ロック待ち中、および未対応版では書き込まない', async () => {
  const { a, b, local, blob } = await pair();
  const pending = a.mutate(folder('pending'));
  a.state.dek = null;
  await expect(pending).rejects.toBeInstanceOf(LockedError);
  await expect(a.mutate(folder('locked'))).rejects.toBeInstanceOf(LockedError);
  expect(await b.readBlob()).toEqual(blob);
  local.values.vault = { ...blob, version: 2 };
  await expect(b.mutate(folder('unsupported'))).rejects.toBeInstanceOf(UnsupportedFormatError);
  expect(local.values.vault).toEqual({ ...blob, version: 2 });
});

test('交互の編集と同時追加の成功分がすべて残る', async () => {
  const action = fc.record({
    kind: fc.constantFrom('create', 'rename', 'move', 'both'),
    target: fc.nat(12),
  });
  await fc.assert(
    fc.asyncProperty(fc.array(action, { minLength: 2, maxLength: 20 }), async (actions) => {
      const { a, b } = await pair();
      await a.mutate(folder('parent'));
      const expected = new Map<string, { name: string; parentId: string }>();
      let rev = 2;
      for (const [i, { kind, target }] of actions.entries()) {
        const panel = i % 2 === 0 ? a : b;
        if (kind === 'both' || kind === 'create') {
          const ids = kind === 'both' ? ['a' + i, 'b' + i] : ['n' + i];
          const results = await Promise.all(
            ids.map((id, index) => (index === 0 ? panel : panel === a ? b : a).mutate(folder(id))),
          );
          for (const [j, result] of results.entries()) {
            expect(result.ok).toBe(true);
            expected.set(ids[j]!, { name: ids[j]!, parentId: ROOT_ID });
            rev++;
          }
        } else {
          const id = [...expected.keys()][target % (expected.size + 1)] ?? 'missing';
          const node = expected.get(id);
          const result = await panel.mutate((v) =>
            kind === 'rename' ? rename(v, id, 'edit' + i) : move(v, [id], 'parent'),
          );
          expect(result.ok).toBe(!!node);
          if (result.ok && node) {
            if (kind === 'rename') node.name = 'edit' + i;
            else node.parentId = 'parent';
            rev++;
          }
        }
      }
      await a.open();
      expect(a.state.rev).toBe(rev);
      const vault = a.state.vault!;
      assertInvariants(vault);
      expect(Object.keys(vault.nodes)).toHaveLength(expected.size + 2);
      for (const [id, node] of expected) expect(vault.nodes[id]).toMatchObject(node);
    }),
    { numRuns: 40 },
  );
});

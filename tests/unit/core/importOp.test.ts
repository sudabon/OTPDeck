import { describe, expect, test } from 'vitest';
import { applyImport } from '../../../src/core/importOp';
import { assertInvariants, createEmptyVault, createFolder, trash } from '../../../src/core/tree';
import {
  ROOT_ID,
  type EntryNode,
  type FolderNode,
  type OtpParams,
  type Result,
  type TreeError,
  type Vault,
} from '../../../src/core/types';

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Tree error: ${res.error.code}`);
  return res.value;
}

function makeCtx() {
  let seq = 0;
  return { now: 2000, genId: () => `id-${++seq}` };
}

const SAMPLE_OTP: OtpParams = {
  secret: 'JBSWY3DPEHPK3PXP',
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
};

describe('applyImport', () => {
  test('新規サービス ACME と新規環境 prod を作り、prod に推定タグ prod を付けてエントリを保存する', () => {
    const v = createEmptyVault({ now: 1000 });
    const res = applyImport(
      v,
      {
        destination: {
          kind: 'service-env',
          service: { kind: 'new', name: 'ACME' },
          env: { kind: 'new', name: 'prod' },
        },
        name: 'admin',
        otp: SAMPLE_OTP,
        issuer: 'ACME',
        account: 'admin',
        note: '本番管理者',
        sourceOrigin: 'https://stg.example.com',
      },
      makeCtx(),
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    assertInvariants(res.value.vault);
    const service = res.value.vault.nodes['id-1'] as FolderNode;
    const env = res.value.vault.nodes['id-2'] as FolderNode;
    const entry = res.value.vault.nodes['id-3'] as EntryNode;

    expect(service.name).toBe('ACME');
    expect(service.envTag).toBeUndefined();
    expect(env.name).toBe('prod');
    expect(env.envTag).toBe('prod');
    expect(res.value.targetFolderId).toBe('id-2');
    expect(res.value.entryId).toBe('id-3');
    expect(entry.name).toBe('admin');
    expect(entry.note).toBe('本番管理者');
    expect(entry.sourceOrigin).toBe('https://stg.example.com');
  });

  test('sourceOrigin を渡さない経路では sourceOrigin を記録しない', () => {
    const v = createEmptyVault({ now: 1000 });
    const res = applyImport(
      v,
      {
        destination: {
          kind: 'service-env',
          service: { kind: 'none' },
          env: { kind: 'none' },
        },
        name: 'root-role',
        otp: SAMPLE_OTP,
      },
      makeCtx(),
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    assertInvariants(res.value.vault);
    const entry = res.value.vault.nodes[res.value.entryId] as EntryNode;
    expect(res.value.targetFolderId).toBe(ROOT_ID);
    expect('sourceOrigin' in entry).toBe(false);
  });

  test('深さ3の既存フォルダへ保存できる', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx);
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx)); // id-1
    v = unwrap(createFolder(v, 'id-1', 'prod', undefined, 'prod', ctx)); // id-2
    v = unwrap(createFolder(v, 'id-2', '管理系', undefined, undefined, ctx)); // id-3

    const res = applyImport(
      v,
      {
        destination: { kind: 'folder', folderId: 'id-3' },
        name: 'ops',
        otp: SAMPLE_OTP,
      },
      ctx,
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    assertInvariants(res.value.vault);
    expect(res.value.targetFolderId).toBe('id-3');
    expect((res.value.vault.nodes['id-3'] as FolderNode).children).toEqual([res.value.entryId]);
  });

  test('存在しない・ゴミ箱済みの保存先フォルダ ID は NOT_FOUND を返しボールトを変えない', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx);
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx)); // id-1
    v = unwrap(createFolder(v, 'id-1', 'prod', undefined, 'prod', ctx)); // id-2
    const trashedVault = unwrap(trash(v, ['id-2'], ctx));
    const snapshot = structuredClone(trashedVault);

    const resEnv = applyImport(
      trashedVault,
      {
        destination: {
          kind: 'service-env',
          service: { kind: 'existing', id: 'id-1', name: 'サービスA' },
          env: { kind: 'existing', id: 'id-2', name: 'prod' },
        },
        name: 'admin',
        otp: SAMPLE_OTP,
      },
      ctx,
    );
    expect(resEnv).toEqual({ ok: false, error: { code: 'NOT_FOUND', nodeId: 'id-2' } });
    expect(trashedVault).toEqual(snapshot);

    const resService = applyImport(
      trashedVault,
      {
        destination: {
          kind: 'service-env',
          service: { kind: 'existing', id: 'missing', name: 'X' },
          env: { kind: 'none' },
        },
        name: 'admin',
        otp: SAMPLE_OTP,
      },
      ctx,
    );
    expect(resService).toEqual({ ok: false, error: { code: 'NOT_FOUND', nodeId: 'missing' } });

    const resDeep = applyImport(
      trashedVault,
      {
        destination: { kind: 'folder', folderId: 'id-2' },
        name: 'admin',
        otp: SAMPLE_OTP,
      },
      ctx,
    );
    expect(resDeep).toEqual({ ok: false, error: { code: 'NOT_FOUND', nodeId: 'id-2' } });
  });
});

import { describe, expect, test } from 'vitest';
import {
  computeImportDefaults,
  extractEnvHintFromHost,
  normalizeFolderNameForMatch,
} from '../../../src/core/importDefaults';
import { createEmptyVault, createFolder, trash } from '../../../src/core/tree';
import { ROOT_ID, type Result, type TreeError, type Vault } from '../../../src/core/types';

function unwrap(res: Result<Vault, TreeError>): Vault {
  if (!res.ok) throw new Error(`Tree error: ${res.error.code}`);
  return res.value;
}

function makeCtx() {
  let seq = 0;
  return () => ({ now: 1000 + seq, genId: () => `f${++seq}` });
}

describe('normalizeFolderNameForMatch', () => {
  test('ASCII 空白・全角空白を除いて小文字化する', () => {
    expect(normalizeFolderNameForMatch('  Git　Hub  ')).toBe('github');
    expect(normalizeFolderNameForMatch('ACME Co')).toBe('acmeco');
  });
});

describe('extractEnvHintFromHost', () => {
  test.each<[host: string, expected: { tag: 'stg' | 'dev'; word: string } | null]>([
    ['admin.stg.example.com', { tag: 'stg', word: 'stg' }],
    ['staging-app.example.com', { tag: 'stg', word: 'staging' }],
    ['dev.example.com', { tag: 'dev', word: 'dev' }],
    ['local-api.example.com', { tag: 'dev', word: 'local' }],
    ['devices.example.com', null],
    ['prod.example.com', null],
    ['production-app.example.com', null],
    ['example.com', null],
  ])('extractEnvHintFromHost(%s) -> %o', (host, expected) => {
    expect(extractEnvHintFromHost(host)).toEqual(expected);
  });
});

describe('computeImportDefaults', () => {
  test('開いていた場所（深さ2）を issuer より優先する', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // f1
    v = unwrap(createFolder(v, 'f1', 'prod', undefined, 'prod', ctx())); // f2

    const defaults = computeImportDefaults(v, {
      openedAt: 'f2',
      issuer: 'GitHub',
      account: 'admin',
    });

    expect(defaults).toEqual({
      service: { kind: 'existing', id: 'f1', name: 'サービスA' },
      env: { kind: 'existing', id: 'f2', name: 'prod' },
      deepFolderId: null,
      deepFolderPath: null,
      roleName: 'admin',
    });
  });

  test('ホームで issuer が既存フォルダ（大文字小文字・空白無視）に一致する', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'git hub', undefined, undefined, ctx())); // f1

    const defaults = computeImportDefaults(v, {
      openedAt: ROOT_ID,
      issuer: 'GitHub',
      account: 'alice',
    });

    expect(defaults.service).toEqual({ kind: 'existing', id: 'f1', name: 'git hub' });
    expect(defaults.env).toEqual({ kind: 'none' });
    expect(defaults.roleName).toBe('alice');
  });

  test('ホームで一致フォルダがないとき issuer を新規提案する', () => {
    const v = createEmptyVault({ now: 1000 });
    const defaults = computeImportDefaults(v, {
      openedAt: ROOT_ID,
      issuer: 'ACME',
    });

    expect(defaults.service).toEqual({ kind: 'new', name: 'ACME' });
    expect(defaults.env).toEqual({ kind: 'none' });
    expect(defaults.roleName).toBe('');
  });

  test('手掛かりがないときはサービス空・環境空・ロール空になる', () => {
    const v = createEmptyVault({ now: 1000 });
    const defaults = computeImportDefaults(v, {
      openedAt: ROOT_ID,
    });

    expect(defaults).toEqual({
      service: { kind: 'none' },
      env: { kind: 'none' },
      deepFolderId: null,
      deepFolderPath: null,
      roleName: '',
    });
  });

  test('A13: 開いていた場所がゴミ箱に入っていれば ① を飛ばして issuer から推定する', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, '削除済みサービス', undefined, undefined, ctx())); // f1
    v = unwrap(createFolder(v, ROOT_ID, 'GitHub', undefined, undefined, ctx())); // f2
    v = unwrap(trash(v, ['f1'], ctx()));

    const defaults = computeImportDefaults(v, {
      openedAt: 'f1',
      issuer: 'github',
    });

    expect(defaults.service).toEqual({ kind: 'existing', id: 'f2', name: 'GitHub' });
  });

  test('ホスト名から既存フォルダ（明示タグ）を選ぶ', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // f1
    v = unwrap(createFolder(v, 'f1', '検証', undefined, 'stg', ctx())); // f2

    const defaults = computeImportDefaults(v, {
      openedAt: 'f1',
      source: { origin: 'https://admin.stg.example.com', host: 'admin.stg.example.com' },
    });

    expect(defaults.service).toEqual({ kind: 'existing', id: 'f1', name: 'サービスA' });
    expect(defaults.env).toEqual({ kind: 'existing', id: 'f2', name: '検証' });
  });

  test('ホスト名から既存フォルダ（タグ未設定・名前推定タグ）を選ぶ', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // f1
    v = unwrap(createFolder(v, 'f1', '開発環境', undefined, undefined, ctx())); // f2

    const defaults = computeImportDefaults(v, {
      openedAt: 'f1',
      source: { origin: 'https://dev-web.example.com', host: 'dev-web.example.com' },
    });

    expect(defaults.env).toEqual({ kind: 'existing', id: 'f2', name: '開発環境' });
  });

  test('ホスト名から該当環境フォルダがないときは語の小文字表記を新規提案する', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // f1

    const defaults = computeImportDefaults(v, {
      openedAt: 'f1',
      source: { origin: 'https://Staging-app.example.com', host: 'Staging-app.example.com' },
    });

    expect(defaults.env).toEqual({ kind: 'new', name: 'staging' });
  });

  test('A14: prod ホスト名や devices ホスト名・手掛かりなしでは環境を推定しない', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // f1
    v = unwrap(createFolder(v, 'f1', 'prod', undefined, 'prod', ctx())); // f2

    for (const host of ['prod.example.com', 'devices.example.com', 'example.com']) {
      const defaults = computeImportDefaults(v, {
        openedAt: 'f1',
        source: { origin: `https://${host}`, host },
      });
      expect(defaults.env).toEqual({ kind: 'none' });
    }
  });

  test('サービスが空のときはホスト名に stg があっても環境は空のままにする', () => {
    const v = createEmptyVault({ now: 1000 });
    const defaults = computeImportDefaults(v, {
      openedAt: ROOT_ID,
      source: { origin: 'https://stg.example.com', host: 'stg.example.com' },
    });
    expect(defaults.service).toEqual({ kind: 'none' });
    expect(defaults.env).toEqual({ kind: 'none' });
  });

  test('深さ3のフォルダを開いていたときは保存先として固定する', () => {
    const ctx = makeCtx();
    let v = createEmptyVault(ctx());
    v = unwrap(createFolder(v, ROOT_ID, 'サービスA', undefined, undefined, ctx())); // f1
    v = unwrap(createFolder(v, 'f1', 'prod', undefined, 'prod', ctx())); // f2
    v = unwrap(createFolder(v, 'f2', '管理系', undefined, undefined, ctx())); // f3

    const defaults = computeImportDefaults(v, {
      openedAt: 'f3',
      account: 'ops',
    });

    expect(defaults).toEqual({
      service: { kind: 'existing', id: 'f1', name: 'サービスA' },
      env: { kind: 'existing', id: 'f2', name: 'prod' },
      deepFolderId: 'f3',
      deepFolderPath: ['サービスA', 'prod', '管理系'],
      roleName: 'ops',
    });
  });
});

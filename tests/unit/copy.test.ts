import { afterEach, expect, test, vi } from 'vitest';
import { totp } from '../../src/core/totp';
import type { EntryNode } from '../../src/core/types';
import { createClockStore } from '../../src/ui/clock';
import { copyCode } from '../../src/ui/copy';
import { createPanelStore } from '../../src/ui/store';
import { createSmallVault } from '../fixtures/vaults';
import { fakeLock, fakeStorage } from './fakeStorage';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function setupCopyTest(initialClockMs: number) {
  let currentNow = initialClockMs;
  const clock = createClockStore(() => currentNow);
  const local = fakeStorage();
  const session = fakeStorage();
  const withLock = fakeLock();
  const store = createPanelStore({
    local,
    session,
    withLock,
    iterations: 1000,
    notify: vi.fn(async () => {}),
    clock,
  });
  await store.setup('password1234');
  const small = createSmallVault();
  await store.repo.mutate(() => ({ ok: true, value: small.vault }));

  const writeText = vi.fn(async (text: string) => {
    void text;
  });
  vi.stubGlobal('navigator', { clipboard: { writeText } });

  return {
    store,
    ids: small.ids,
    writeText,
    setNow(ms: number) {
      currentNow = ms;
    },
  };
}

test('copyCode は区切りを含まない数字だけを渡し、境界直後の時刻で新周期のコードをコピーする', async () => {
  // 画面時計は周期境界の直前（t = 29_900ms）で止まっている想定
  const { store, ids, writeText, setNow } = await setupCopyTest(29_900);
  const entry = store.getSnapshot().vault!.nodes[ids.prodAdmin] as EntryNode;

  // 実際のクリック時刻は境界直後（t = 30_050ms）
  setNow(30_050);
  const expectedNewCode = await totp(entry.otp, 30_050);
  const oldCode = await totp(entry.otp, 29_900);
  expect(expectedNewCode).not.toBe(oldCode);

  const ok = await copyCode(store, ids.prodAdmin, 'current', 30_050);
  expect(ok).toBe(true);
  expect(writeText).toHaveBeenCalledWith(expectedNewCode);
  expect(writeText.mock.calls[0]?.[0]).toMatch(/^\d{6}$/);
  // 画面の表示時計も新しい時刻へ更新される
  expect(store.clock.getState().nowMs).toBe(30_050);
  expect(store.browse.getState().toast).toMatchObject({
    message: 'コピーしました: サービスA / prod / admin',
    tone: 'prod',
  });
  expect(store.browse.getState().pendingLastUsed.get(ids.prodAdmin)).toBe(30_050);
});

test('クリップボードへの書き込みが失敗したらコードを伏せて記録し最終使用時刻を更新しない', async () => {
  const { store, ids, writeText } = await setupCopyTest(10_000);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  writeText.mockRejectedValueOnce(new Error('Permission denied: 123456'));

  const ok = await copyCode(store, ids.prodAdmin, 'current', 10_000);
  expect(ok).toBe(false);
  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({ message: 'Permission denied: [REDACTED]' }),
  );
  expect(JSON.stringify(log.mock.calls)).not.toContain('123456');
  expect(store.browse.getState().toast).toMatchObject({
    message: 'コピーできませんでした',
    tone: 'error',
  });
  expect(store.browse.getState().pendingLastUsed.size).toBe(0);
});

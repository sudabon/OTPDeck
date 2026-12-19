import { effectiveEnvTag } from '../core/envTag';
import { getPath, isOnTree } from '../core/tree';
import type { NodeId } from '../core/types';
import { logger } from '../logging/logger';
import { scheduleClipboardClear } from './clipboardClear';
import { formatCopyToastMessage } from './format';
import type { PanelStore } from './store';

// 設定はコピー前に取得し、書き込みに成功したらロック後でも予約・通知を行う。
export async function prepareClipboardClear(store: PanelStore) {
  const delay = await store.getSettings().then(
    (settings) => settings.clipboardClearSeconds,
    (error: unknown) => {
      logger.error(error);
      return error instanceof RangeError ? ('invalid' as const) : ('schedule' as const);
    },
  );
  return async () => {
    if (delay === 0) return;
    if (typeof delay === 'number') {
      try {
        await scheduleClipboardClear(delay);
        return;
      } catch (error) {
        logger.error(error);
      }
    }
    logger.warn('クリップボードの自動消去を予約できませんでした');
    await store.reportClipboardFailure(delay === 'invalid' ? 'invalid' : 'schedule');
  };
}

export async function copyCode(
  store: PanelStore,
  entryId: NodeId,
  kind: 'current' | 'next' = 'current',
  nowMs: number = Date.now(),
): Promise<boolean> {
  const vault = store.getSnapshot().vault;
  if (!vault) return false;

  const node = vault.nodes[entryId];
  if (!node || node.kind !== 'entry' || !isOnTree(vault, entryId)) return false;

  const offsetSteps = kind === 'next' ? 1 : 0;

  let code: string;
  try {
    code = await store.codeCache.getCodeAt(node.id, node.otp, nowMs, offsetSteps);
  } catch (error) {
    logger.error(error);
    store.browse.getState().showToast({
      message: 'コピーできませんでした',
      tone: 'error',
    });
    return false;
  }

  // 境界直後のクリックで画面表示が古い周期のままなら、表示時刻も現在へ合わせる。
  if (nowMs > store.clock.getState().nowMs) {
    store.clock.getState().tickNow();
  }

  const scheduleClear = await prepareClipboardClear(store);
  if (store.getSnapshot().status !== 'unlocked') return false;
  try {
    await navigator.clipboard.writeText(code);
  } catch (error) {
    logger.error(error);
    store.browse.getState().showToast({
      message: 'コピーできませんでした',
      tone: 'error',
    });
    return false;
  }

  if (store.getSnapshot().status === 'unlocked') {
    const path = getPath(vault, node.id);
    const tone = effectiveEnvTag(vault, node.id) ?? 'default';
    const message = formatCopyToastMessage(path, node.name, kind);
    store.browse.getState().showToast({ message, tone });
    store.recordLastUsed(node.id, nowMs);
  }
  await scheduleClear();
  return true;
}

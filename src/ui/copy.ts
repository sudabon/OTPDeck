import { effectiveEnvTag } from '../core/envTag';
import { getPath, isOnTree } from '../core/tree';
import type { NodeId } from '../core/types';
import { logger } from '../logging/logger';
import { scheduleClipboardClear } from './clipboardClear';
import { formatCopyToastMessage } from './format';
import type { PanelStore } from './store';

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

  const settings = await store.getSettings().catch((error) => {
    logger.error(error);
    return null;
  });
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

  const path = getPath(vault, node.id);
  const envTag = effectiveEnvTag(vault, node.id);
  const message = formatCopyToastMessage(path, node.name, kind);
  const tone = envTag ?? 'default';
  const toastId = store.browse.getState().showToast({ message, tone });
  store.recordLastUsed(node.id, nowMs);
  if (settings?.clipboardClearSeconds !== 0) {
    try {
      if (!settings) throw new Error('Settings unavailable');
      await scheduleClipboardClear(settings.clipboardClearSeconds);
    } catch (error) {
      const warning = 'クリップボードの自動消去を予約できませんでした';
      logger.warn(warning);
      logger.error(error);
      if (store.getSnapshot().status === 'unlocked') {
        const browse = store.browse.getState();
        if (browse.toast?.id === toastId) {
          browse.showToast({ message: message + '\n' + warning, tone, durationMs: 4000 });
        } else {
          browse.showToast({ message: warning, tone: 'error', durationMs: 4000 });
        }
      }
    }
  }
  return true;
}

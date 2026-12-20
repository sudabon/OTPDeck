import type { QrCaptureFailure } from '../messaging/types';
import type { StorageArea } from './adapter';

export const QR_CAPTURE_KEY = 'qrCapture';
// サービスワーカーとサイドパネルで、撮影状態の読み書きを1つずつ行うための Web Lock 名。
export const QR_CAPTURE_LOCK = 'totp-tree-qr-capture';

export type QrCaptureRoute = 'shortcut' | 'menu' | 'button';

interface QrCaptureBase {
  tabId: number;
  windowId: number;
  route: QrCaptureRoute;
  startedAt: number;
}

// 撮影画像はここに置かない（QR、つまりシークレットを写しているため）。
export type QrCaptureState =
  | (QrCaptureBase & {
      state: 'waiting';
      /** オーバーレイを注入した文書。タブの読み込み中にその文書がまだあるかを確かめる。 */
      documentId?: string;
    })
  | (QrCaptureBase & {
      state: 'failed';
      reason: QrCaptureFailure;
      /** 失敗した時刻。古い失敗は、後から開いたサイドパネルに出さない。 */
      failedAt: number;
    });

const routes: readonly unknown[] = ['shortcut', 'menu', 'button'];
const reasons: readonly unknown[] = ['restricted', 'permission', 'capture_error'];

// 決まったフィールドだけを取り出し、余計な値が保存・復元されないようにする。
export function sanitizeQrCapture(raw: unknown): QrCaptureState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { state, reason, tabId, windowId, route, startedAt, documentId, failedAt } = raw as Record<
    string,
    unknown
  >;
  if (
    !Number.isSafeInteger(tabId) ||
    !Number.isSafeInteger(windowId) ||
    !routes.includes(route) ||
    typeof startedAt !== 'number'
  )
    return null;
  const base = {
    tabId: tabId as number,
    windowId: windowId as number,
    route: route as QrCaptureRoute,
    startedAt,
  };
  if (state === 'waiting') {
    if (documentId !== undefined && typeof documentId !== 'string') return null;
    return { state, ...base, ...(documentId !== undefined && { documentId }) };
  }
  if (state === 'failed' && reasons.includes(reason) && typeof failedAt === 'number')
    return { state, reason: reason as QrCaptureFailure, ...base, failedAt };
  return null;
}

export async function getQrCapture(
  session: StorageArea = chrome.storage.session,
): Promise<QrCaptureState | null> {
  const { [QR_CAPTURE_KEY]: raw } = await session.get(QR_CAPTURE_KEY);
  return sanitizeQrCapture(raw);
}

export async function setQrCapture(
  value: QrCaptureState,
  session: StorageArea = chrome.storage.session,
): Promise<void> {
  const clean = sanitizeQrCapture(value);
  if (!clean) throw new Error('撮影状態が正しくありません');
  await session.set({ [QR_CAPTURE_KEY]: clean });
}

export async function clearQrCapture(session: StorageArea = chrome.storage.session) {
  await session.remove([QR_CAPTURE_KEY]);
}

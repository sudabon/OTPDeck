export interface Size {
  w: number;
  h: number;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

export type QrCaptureFailure = 'restricted' | 'permission' | 'capture_error';

type PanelCancel = { type: 'CANCEL_QR_CAPTURE'; windowId: number };
type OverlayCancel = { type: 'CANCEL_QR_CAPTURE'; windowId?: never };
type OverlayCancelled = { type: 'QR_CAPTURE_CANCELLED'; windowId?: never };
type PanelCancelled = { type: 'QR_CAPTURE_CANCELLED'; windowId: number };

// windowId は範囲選択を始めたウィンドウ。サイドパネルは自分のウィンドウ宛てだけを処理する。
export type Msg =
  | { type: 'START_QR_CAPTURE'; windowId: number }
  // サイドパネル → サービスワーカーでは windowId を付け、自分のウィンドウの読み取りだけを中止させる。
  // サービスワーカー → ページ側では付けない。
  | PanelCancel
  | OverlayCancel
  | { type: 'QR_REGION_SELECTED'; rect: Rect; viewport: Size }
  // ページ側は windowId を知らないので付けずに送り、サービスワーカーが付けて中継する。
  | OverlayCancelled
  | PanelCancelled
  | {
      type: 'QR_CAPTURED';
      imageDataUrl: string;
      rect: Rect;
      viewport: Size;
      source: { origin?: string; title?: string };
      windowId: number;
    }
  | { type: 'QR_CAPTURE_FAILED'; reason: QrCaptureFailure; windowId: number }
  | { type: 'VAULT_LOCKED'; sessionCleared?: boolean }
  | { type: 'CLIPBOARD_CLEAR_FAILED' }
  | { type: 'ACTIVITY' }
  | { type: 'GET_PRINT_JOB'; jobId: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const isWindowId = (value: unknown): value is number => Number.isSafeInteger(value);

function isSize(value: unknown): value is Size {
  return isRecord(value) && Number.isFinite(value.w) && Number.isFinite(value.h);
}

export function isMsg(raw: unknown): raw is Msg {
  if (!isRecord(raw)) return false;
  const type = raw.type as Msg['type'];
  switch (type) {
    case 'VAULT_LOCKED':
      return raw.sessionCleared === undefined || typeof raw.sessionCleared === 'boolean';
    case 'CLIPBOARD_CLEAR_FAILED':
    case 'ACTIVITY':
      return true;
    case 'START_QR_CAPTURE':
      return isWindowId(raw.windowId);
    case 'CANCEL_QR_CAPTURE':
    case 'QR_CAPTURE_CANCELLED':
      return raw.windowId === undefined || isWindowId(raw.windowId);
    case 'GET_PRINT_JOB':
      return typeof raw.jobId === 'string';
    case 'QR_CAPTURE_FAILED':
      return (
        isWindowId(raw.windowId) &&
        (raw.reason === 'restricted' ||
          raw.reason === 'permission' ||
          raw.reason === 'capture_error')
      );
    case 'QR_CAPTURED':
    case 'QR_REGION_SELECTED': {
      const { rect, viewport, source } = raw;
      if (
        !isRecord(rect) ||
        !Number.isFinite(rect.x) ||
        !Number.isFinite(rect.y) ||
        !isSize(rect) ||
        !isSize(viewport)
      )
        return false;
      return (
        raw.type === 'QR_REGION_SELECTED' ||
        (typeof raw.imageDataUrl === 'string' &&
          isWindowId(raw.windowId) &&
          isRecord(source) &&
          (source.origin === undefined || typeof source.origin === 'string') &&
          (source.title === undefined || typeof source.title === 'string'))
      );
    }
    default:
      // 新しい Msg の分岐漏れはコンパイル時に検出し、実行時の未知の値は拒否する。
      void (type satisfies never);
      return false;
  }
}

export function assertNever(msg: never): never {
  void msg;
  throw new Error('未対応のメッセージです');
}

type Sender = chrome.runtime.MessageSender;

export function isOwnSender(sender: Sender): boolean {
  return sender.id === chrome.runtime.id;
}

export function isFromExtensionPage(sender: Sender): boolean {
  return isOwnSender(sender) && !!sender.url?.startsWith(chrome.runtime.getURL('/'));
}

export function isFromSidePanel(sender: Sender): boolean {
  return (
    isFromExtensionPage(sender) &&
    sender.url?.split(/[?#]/, 1)[0] === chrome.runtime.getURL('/sidepanel.html')
  );
}

export function isFromOffscreen(sender: Sender): boolean {
  return (
    isOwnSender(sender) && sender.url?.split('#', 1)[0] === chrome.runtime.getURL('/offscreen.html')
  );
}

export async function broadcast(msg: Msg): Promise<void> {
  try {
    await chrome.runtime.sendMessage(msg);
  } catch (error) {
    if (!(error instanceof Error && error.message.includes('Receiving end does not exist')))
      throw error;
  }
}

export interface PrintJob {
  exportedAt: number;
  items: { uri: string; path: string; issuer: string; account: string; nonStandard: boolean }[];
}

export type PrintJobResponse = { ok: true; job: PrintJob } | { ok: false };

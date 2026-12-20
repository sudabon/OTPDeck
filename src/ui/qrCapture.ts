import { createStore } from 'zustand/vanilla';
import { ROOT_ID, type NodeId } from '../core/types';
import { logger } from '../logging/logger';
import {
  isFromExtensionPage,
  isMsg,
  isOwnSender,
  type Msg,
  type QrCaptureFailure,
} from '../messaging/types';
import { QR_COMMAND } from '../qr/captureWorker';
import { cropCapturedImage } from '../qr/crop';
import { decodeQr, type DecodeOutcome } from '../qr/decode';
import {
  withWebLock,
  type StorageArea,
  type StorageListener,
  type WithLock,
} from '../storage/adapter';
import {
  QR_CAPTURE_KEY,
  QR_CAPTURE_LOCK,
  clearQrCapture,
  getQrCapture,
  sanitizeQrCapture,
  type QrCaptureState,
} from '../storage/qrCapture';
import { QR_LOAD_FAILED_MESSAGE } from './importMessages';
import { interpretQrOutcome, type QrResult } from './qrResult';
import type { ImportRequest, PanelStore } from './store';

export const QR_WAITING_MESSAGE = 'ページ上でQRコードを囲んでください';
export const QR_PENDING_UNLOCK_MESSAGE = 'ロック解除すると登録を続けます';
export const QR_RESTRICTED_MESSAGE =
  'このページでは範囲選択できません。スクリーンショットを貼り付けてください';
export const QR_CAPTURE_ERROR_MESSAGE = '画面を撮影できませんでした。もう一度お試しください';
/** これより古い失敗は、後から開いたサイドパネルに出さずに消す。 */
export const STALE_FAILURE_MS = 60_000;

export function formatPermissionDeniedMessage(shortcut: string): string {
  return `ページへのアクセスが許可されませんでした。ショートカット（${shortcut || '未設定'}）で読み取れます`;
}

export interface QrCaptureUiState {
  /** 読み取り待ち（ページ上で範囲選択中）。 */
  waiting: boolean;
  /** 読み取り待ちに入った時点でドリルダウンで開いていた場所。 */
  openedAt: NodeId;
  /** 失敗や読み取れなかったときの案内。 */
  notice: string | null;
  /** ロック中に読み取った TOTP。メモリにだけ1件持つ（05-add-qr-region-capture D12）。 */
  pendingCapture: ImportRequest | null;
}

type CaptureResultMsg = Extract<
  Msg,
  { type: 'QR_CAPTURED' | 'QR_CAPTURE_FAILED' | 'QR_CAPTURE_CANCELLED' }
>;

export interface QrCaptureDeps {
  session?: StorageArea;
  withLock?: WithLock;
  getWindowId?: () => Promise<number | undefined>;
  /** クリックのハンドラから await を挟まずに呼ぶ。 */
  requestPermission?: () => Promise<boolean>;
  getShortcut?: () => Promise<string>;
  send?: (msg: Msg) => Promise<unknown>;
  crop?: typeof cropCapturedImage;
  decode?: (image: ImageData) => Promise<DecodeOutcome>;
  now?: () => number;
}

const defaults: Required<Omit<QrCaptureDeps, 'session'>> = {
  withLock: withWebLock,
  getWindowId: async () => (await chrome.windows.getCurrent()).id,
  requestPermission: () => chrome.permissions.request({ origins: ['<all_urls>'] }),
  getShortcut: async () =>
    (await chrome.commands.getAll()).find((command) => command.name === QR_COMMAND)?.shortcut ?? '',
  send: (msg) => chrome.runtime.sendMessage(msg),
  crop: cropCapturedImage,
  decode: (image) => decodeQr(image),
  now: Date.now,
};

function toSource(origin: string | undefined): ImportRequest['source'] {
  if (!origin || !/^https?:\/\//i.test(origin)) return undefined;
  try {
    return { origin, host: new URL(origin).hostname };
  } catch {
    return undefined;
  }
}

/**
 * サイドパネル側の範囲選択: 開始・読み取り待ちの表示・結果の受け取りとデコード・ロック中の保留。
 * 結果は範囲選択を始めたウィンドウのサイドパネルだけが処理する。
 */
export function createQrCaptureController(store: PanelStore, deps: QrCaptureDeps = {}) {
  const { withLock, getWindowId, requestPermission, getShortcut, send, crop, decode, now } = {
    ...defaults,
    ...deps,
  };
  const session = deps.session ?? chrome.storage.session;
  const ui = createStore<QrCaptureUiState>(() => ({
    waiting: false,
    openedAt: ROOT_ID,
    notice: null,
    pendingCapture: null,
  }));
  let cachedWindowId: number | undefined;
  let inflightWindowId: Promise<number | undefined> | null = null;
  const windowId = () => {
    if (cachedWindowId !== undefined) return Promise.resolve(cachedWindowId);
    if (!inflightWindowId) {
      const pending = getWindowId().then(
        (id) => {
          if (inflightWindowId === pending) inflightWindowId = null;
          if (id !== undefined) cachedWindowId = id;
          return id;
        },
        (error) => {
          logger.error(error);
          if (inflightWindowId === pending) inflightWindowId = null;
          return undefined;
        },
      );
      inflightWindowId = pending;
    }
    return inflightWindowId;
  };

  function currentLocation(): NodeId {
    return store.getSnapshot().status === 'unlocked'
      ? store.browse.getState().currentFolderId
      : ROOT_ID;
  }

  function beginWaiting() {
    if (ui.getState().waiting) return;
    ui.setState({ waiting: true, openedAt: currentLocation(), notice: null });
  }

  function endWaiting(notice: string | null) {
    ui.setState({ waiting: false, notice });
  }

  async function permissionDeniedMessage() {
    const shortcut = await getShortcut().catch((error) => {
      logger.error(error);
      return '';
    });
    return formatPermissionDeniedMessage(shortcut);
  }

  async function failureMessage(reason: QrCaptureFailure): Promise<string> {
    switch (reason) {
      case 'restricted':
        return QR_RESTRICTED_MESSAGE;
      case 'capture_error':
        return QR_CAPTURE_ERROR_MESSAGE;
      case 'permission':
        return permissionDeniedMessage();
    }
  }

  // 失敗は案内を出したら消し、次にパネルを開いたときに出し直さない。
  function acknowledgeFailure(windowIdOfFailure: number) {
    return withLock(QR_CAPTURE_LOCK, async () => {
      const current = await getQrCapture(session);
      if (current?.state === 'failed' && current.windowId === windowIdOfFailure)
        await clearQrCapture(session);
    });
  }

  async function applyStoredState(value: QrCaptureState | null, atStartup: boolean) {
    const own = await windowId();
    if (!value || own === undefined) return;
    if (value.windowId !== own) {
      // 別のウィンドウで始まったら、こちらの読み取りはサービスワーカーが中止している。
      if (value.state === 'waiting' && ui.getState().waiting) endWaiting(null);
      return;
    }
    if (value.state === 'waiting') {
      beginWaiting();
    } else if (atStartup) {
      // 失敗の後でパネルが開かれなかった場合、古い失敗はもう出さない。
      if (now() - value.failedAt <= STALE_FAILURE_MS)
        endWaiting(await failureMessage(value.reason));
      await acknowledgeFailure(value.windowId);
    }
  }

  function deliver(result: QrResult, source: string | undefined) {
    if (result.kind === 'message') {
      endWaiting(result.message);
      return;
    }
    const request: ImportRequest = {
      otp: result.parsed.otp,
      issuer: result.parsed.issuer,
      account: result.parsed.account,
      openedAt: ui.getState().openedAt,
      source: toSource(source),
    };
    endWaiting(null);
    if (store.getSnapshot().status === 'unlocked') {
      store.browse.getState().startImport(request);
    } else {
      // ロック中は保持し、ロック解除後に取り込みダイアログを開く。新しい結果で上書きする。
      ui.setState({ pendingCapture: request });
    }
  }

  async function processCaptured(msg: Extract<Msg, { type: 'QR_CAPTURED' }>) {
    const refs: { dataUrl: string | null; image: ImageData | null } = {
      dataUrl: msg.imageDataUrl,
      image: null,
    };
    msg.imageDataUrl = '';
    let result: QrResult;
    try {
      refs.image = await crop(refs.dataUrl!, msg.rect, msg.viewport);
      refs.dataUrl = null;
      result = interpretQrOutcome(await decode(refs.image));
    } catch (error) {
      logger.error(error);
      result = { kind: 'message', message: QR_LOAD_FAILED_MESSAGE };
    } finally {
      // 撮影画像と切り抜いた画像への参照をすぐに捨てる。
      refs.dataUrl = null;
      refs.image = null;
    }
    deliver(result, msg.source.origin);
  }

  async function handleMessage(msg: CaptureResultMsg, sender: chrome.runtime.MessageSender) {
    // 結果は自拡張のページ・サービスワーカーから受け取る（コンテンツスクリプトや外部からは拒否する）。
    if (!isFromExtensionPage(sender)) return;
    const own = await windowId();
    if (own === undefined || msg.windowId !== own) return;
    switch (msg.type) {
      case 'QR_CAPTURED':
        await processCaptured(msg);
        return;
      case 'QR_CAPTURE_FAILED':
        endWaiting(await failureMessage(msg.reason));
        await acknowledgeFailure(msg.windowId);
        return;
      case 'QR_CAPTURE_CANCELLED':
        if (ui.getState().waiting) endWaiting(null);
        return;
    }
  }

  /** 「QRを読み取る」ボタン。ユーザー操作の中で許可を求めるため、await を挟まずに呼ぶ（05-add-qr-region-capture D8）。 */
  function startFromButton() {
    let request: Promise<boolean>;
    try {
      request = requestPermission();
    } catch (error) {
      logger.error(error);
      request = Promise.resolve(false);
    }
    return request
      .catch((error) => {
        logger.error(error);
        return false;
      })
      .then(async (granted) => {
        if (!granted) {
          ui.setState({ notice: await permissionDeniedMessage() });
          return;
        }
        const own = await windowId();
        if (own === undefined) {
          endWaiting(QR_CAPTURE_ERROR_MESSAGE);
          return;
        }
        beginWaiting();
        try {
          await send({ type: 'START_QR_CAPTURE', windowId: own });
        } catch (error) {
          logger.error(error);
          endWaiting(QR_CAPTURE_ERROR_MESSAGE);
        }
      });
  }

  async function cancel() {
    endWaiting(null);
    const own = await windowId();
    if (own === undefined) return;
    await send({ type: 'CANCEL_QR_CAPTURE', windowId: own }).catch(logger.error);
  }

  function dismissNotice() {
    ui.setState({ notice: null });
  }

  function connect() {
    const onMessage = (msg: unknown, sender: chrome.runtime.MessageSender) => {
      if (!isOwnSender(sender) || !isMsg(msg)) return;
      if (
        msg.type === 'QR_CAPTURED' ||
        msg.type === 'QR_CAPTURE_FAILED' ||
        msg.type === 'QR_CAPTURE_CANCELLED'
      )
        void handleMessage(msg, sender);
    };
    // パネルを開いたままショートカットで始めた場合も、読み取り待ちを表示する。
    const onSession: StorageListener = (changes) => {
      const change = changes[QR_CAPTURE_KEY];
      if (change) void applyStoredState(sanitizeQrCapture(change.newValue), false);
    };
    chrome.runtime.onMessage.addListener(onMessage);
    session.onChanged.addListener(onSession);
    const offUnlocked = store.onUnlocked(() => {
      const pending = ui.getState().pendingCapture;
      if (!pending) return;
      try {
        store.browse.getState().startImport(pending);
      } catch (error) {
        logger.error(error);
        endWaiting('取り込み画面を開けませんでした。もう一度QRコードを読み取ってください。');
      } finally {
        ui.setState({ pendingCapture: null });
      }
    });
    // パネルの起動前に始まった待ちや、起動前に確定した失敗も表示する。
    void getQrCapture(session)
      .then((value) => applyStoredState(value, true))
      .catch(logger.error);
    return () => {
      chrome.runtime.onMessage.removeListener(onMessage);
      session.onChanged.removeListener(onSession);
      offUnlocked();
    };
  }

  return { ui, connect, startFromButton, cancel, dismissNotice, handleMessage };
}

export type QrCaptureController = ReturnType<typeof createQrCaptureController>;

import { logger } from '../logging/logger';
import {
  broadcast,
  isFromExtensionPage,
  isFromSidePanel,
  type Msg,
  type QrCaptureFailure,
} from '../messaging/types';
import { withWebLock, type StorageArea, type WithLock } from '../storage/adapter';
import {
  QR_CAPTURE_LOCK,
  clearQrCapture,
  getQrCapture,
  setQrCapture,
  type QrCaptureRoute,
  type QrCaptureState,
} from '../storage/qrCapture';

export const QR_MENU_ID = 'qr-capture';
export const QR_MENU_TITLE = 'この画面のQRコードを読み取る';
export const QR_COMMAND = 'start-qr-capture';
export const QR_OVERLAY_FILE = '/content-scripts/qr-overlay.js';
const ALL_URLS = '<all_urls>';

type QrMsg = Extract<
  Msg,
  {
    type:
      | 'START_QR_CAPTURE'
      | 'CANCEL_QR_CAPTURE'
      | 'QR_REGION_SELECTED'
      | 'QR_CAPTURE_CANCELLED'
      | 'QR_CAPTURED'
      | 'QR_CAPTURE_FAILED';
  }
>;

export interface CaptureWorkerDeps {
  session?: StorageArea;
  withLock?: WithLock;
  notify?: (msg: Msg) => Promise<void>;
  now?: () => number;
}

interface Target {
  tabId: number;
  windowId: number;
}

interface QrCaptureBase extends Target {
  route: QrCaptureRoute;
  startedAt: number;
}

export function createQrCaptureWorker({
  session = chrome.storage.session,
  withLock = withWebLock,
  notify = broadcast,
  now = Date.now,
}: CaptureWorkerDeps = {}) {
  // 開始・確定・中止・離脱が同時に届いても、撮影状態の読み書きを1つずつ行う。
  const locked = <T>(fn: () => Promise<T>) => withLock(QR_CAPTURE_LOCK, fn);

  const EXPECTED_TAB_SEND_ERROR_RE =
    /Receiving end does not exist|No tab with id|message port closed|tab was closed|frame was removed/i;

  function sendToTab(
    tabId: number,
    msg: Extract<Msg, { type: 'CANCEL_QR_CAPTURE'; windowId?: never }>,
  ) {
    // ロックの中で待たない（応答しないタブで開始・確定・中止が止まらないようにする）。
    // オーバーレイが既に無い（ページが閉じた・移動した）場合は届かなくてよい。
    void chrome.tabs.sendMessage(tabId, msg).catch((error) => {
      if (!(error instanceof Error && EXPECTED_TAB_SEND_ERROR_RE.test(error.message))) {
        logger.error(error);
      }
    });
  }

  async function failureReason(route: QrCaptureRoute): Promise<QrCaptureFailure> {
    if (route !== 'button') return 'restricted';
    try {
      return (await chrome.permissions.contains({ origins: [ALL_URLS] }))
        ? 'restricted'
        : 'permission';
    } catch {
      return 'restricted';
    }
  }

  async function fail(base: QrCaptureBase, reason: QrCaptureFailure) {
    // 保存できない場合も、既に開いているパネルの待ちを解除する。
    await setQrCapture({ state: 'failed', reason, ...base, failedAt: now() }, session).catch(
      logger.error,
    );
    await notify({ type: 'QR_CAPTURE_FAILED', reason, windowId: base.windowId });
  }

  async function unexpectedFailure(error: unknown, windowId: number) {
    logger.error(error);
    await notify({ type: 'QR_CAPTURE_FAILED', reason: 'capture_error', windowId }).catch(
      logger.error,
    );
  }

  function startCapture(target: Target, route: QrCaptureRoute) {
    return locked(async () => {
      const previous = await getQrCapture(session);
      if (previous?.state === 'waiting' && previous.tabId !== target.tabId) {
        // 別のタブで始めたら、先のタブのオーバーレイを外し、先のウィンドウの待ちを終える。
        sendToTab(previous.tabId, { type: 'CANCEL_QR_CAPTURE' });
        if (previous.windowId !== target.windowId)
          await notify({ type: 'QR_CAPTURE_CANCELLED', windowId: previous.windowId });
      }
      const base: QrCaptureBase = { ...target, route, startedAt: now() };
      let documentId: string | undefined;
      try {
        const [injected] = await chrome.scripting.executeScript({
          target: { tabId: target.tabId },
          files: [QR_OVERLAY_FILE],
        });
        documentId = injected?.documentId;
      } catch (error) {
        logger.error(error);
        if (
          error instanceof Error &&
          /could not load file|failed to load.*script/i.test(error.message)
        ) {
          await fail(base, 'capture_error');
          return;
        }
        await fail(base, await failureReason(route));
        return;
      }
      // 注入成功後にだけ、確定・中止を受け付ける文書を記録する。
      try {
        await setQrCapture(
          { state: 'waiting', ...base, ...(documentId !== undefined && { documentId }) },
          session,
        );
      } catch (error) {
        sendToTab(target.tabId, { type: 'CANCEL_QR_CAPTURE' });
        logger.error(error);
        await fail(base, 'capture_error');
      }
    }).catch((error) => unexpectedFailure(error, target.windowId));
  }

  /** ショートカットと右クリックメニュー: サイドパネルを開く要求と同時に範囲選択を始める。 */
  function openPanelAndStart(tab: chrome.tabs.Tab | undefined, route: QrCaptureRoute) {
    if (tab?.windowId === undefined) return;
    // ユーザー操作として扱われるよう、await を挟まずに最初に開く（05-add-qr-region-capture D2）。
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(logger.error);
    if (tab.id === undefined) return;
    void startCapture({ tabId: tab.id, windowId: tab.windowId }, route);
  }

  async function hasSidePanel(windowId: number): Promise<boolean> {
    try {
      const contexts = await chrome.runtime.getContexts({
        windowIds: [windowId],
        documentUrls: [chrome.runtime.getURL('/sidepanel.html')],
      });
      return contexts.length > 0;
    } catch (error) {
      logger.error(error);
      return false;
    }
  }

  /** 待ちを終えて、ページ側のオーバーレイとサイドパネルの表示を片付ける。 */
  async function abandon(current: QrCaptureState) {
    await clearQrCapture(session).catch(logger.error);
    // どの経路からの中止でもページ側のオーバーレイを確実に外す。
    sendToTab(current.tabId, { type: 'CANCEL_QR_CAPTURE' });
    await notify({ type: 'QR_CAPTURE_CANCELLED', windowId: current.windowId });
  }

  function cancelWaiting(tabId: number, sender?: chrome.runtime.MessageSender) {
    return locked(async () => {
      const current = await getQrCapture(session);
      if (current?.state !== 'waiting' || current.tabId !== tabId) return;
      if (sender && current.documentId !== sender.documentId) return;
      await abandon(current);
    });
  }

  // オーバーレイを注入した文書がまだタブに残っているか。iframe の読み込みでもタブは
  // 読み込み中になるので、タブの状態だけでなく文書そのものを確かめる。
  async function isDocumentAlive(tabId: number, documentId: string | undefined) {
    if (documentId === undefined) return false;
    try {
      await chrome.scripting.executeScript({
        target: { tabId, documentIds: [documentId] },
        func: () => true,
      });
      return true;
    } catch {
      return false;
    }
  }

  async function onTabLoading(tabId: number) {
    const before = await getQrCapture(session);
    if (before?.state !== 'waiting' || before.tabId !== tabId) return;
    // 文書の確認はロックの外で行い、応答しないタブで他の処理を止めない。
    if (await isDocumentAlive(tabId, before.documentId)) return;
    await locked(async () => {
      const current = await getQrCapture(session);
      if (
        current?.state === 'waiting' &&
        current.tabId === tabId &&
        current.startedAt === before.startedAt
      )
        await abandon(current);
    });
  }

  async function isTargetTabActive(tabId: number, windowId: number) {
    try {
      const [activeTab] = await chrome.tabs.query({ active: true, windowId });
      return activeTab?.id === tabId;
    } catch (error) {
      logger.error(error);
      return false;
    }
  }

  async function onRegionSelected(
    msg: Extract<Msg, { type: 'QR_REGION_SELECTED' }>,
    sender: chrome.runtime.MessageSender,
  ) {
    const tab = sender.tab;
    if (tab?.id === undefined || sender.frameId !== 0) return;
    await locked(async () => {
      const current = await getQrCapture(session);
      if (
        current?.state !== 'waiting' ||
        current.tabId !== tab.id ||
        current.documentId !== sender.documentId
      )
        return;
      const base: QrCaptureBase = {
        tabId: current.tabId,
        windowId: current.windowId,
        route: current.route,
        startedAt: current.startedAt,
      };
      // 撮影されるのはウィンドウで表示中のタブなので、送信元のタブが表示中でなければ撮らない。
      if (!tab.active) {
        await fail(base, 'capture_error');
        return;
      }
      // 受け手となるサイドパネルが開いていなければ撮影せず失敗を保存する。
      if (!(await hasSidePanel(current.windowId))) {
        await fail(base, 'capture_error');
        return;
      }
      // 待ち時間の間にタブが切り替わっていたら撮影しない。
      if (!(await isTargetTabActive(tab.id, current.windowId))) {
        await fail(base, 'capture_error');
        return;
      }
      let imageDataUrl: string;
      try {
        imageDataUrl = await chrome.tabs.captureVisibleTab(current.windowId, { format: 'png' });
      } catch (error) {
        logger.error(error);
        await fail(base, 'capture_error');
        return;
      }
      // 撮影中に別タブへ切り替わっていたら、元の送信元の出所を付けずに失敗扱いにする。
      if (!(await isTargetTabActive(tab.id, current.windowId))) {
        await fail(base, 'capture_error');
        return;
      }
      try {
        await clearQrCapture(session);
      } catch (error) {
        logger.error(error);
        await fail(base, 'capture_error');
        return;
      }
      // 画像はストレージに保存しない。拡張ページに配信されるので、受信側で windowId を照合する。
      await notify({
        type: 'QR_CAPTURED',
        imageDataUrl,
        rect: msg.rect,
        viewport: msg.viewport,
        source: {
          origin: sender.origin,
          ...(typeof tab.title === 'string' && { title: tab.title }),
        },
        windowId: current.windowId,
      });
    });
  }

  async function onStart(
    msg: Extract<Msg, { type: 'START_QR_CAPTURE' }>,
    sender: chrome.runtime.MessageSender,
  ) {
    if (!isFromSidePanel(sender)) return;
    const [tab] = await chrome.tabs.query({ active: true, windowId: msg.windowId });
    if (tab?.id === undefined) {
      await notify({ type: 'QR_CAPTURE_FAILED', reason: 'restricted', windowId: msg.windowId });
      return;
    }
    await startCapture({ tabId: tab.id, windowId: msg.windowId }, 'button');
  }

  function onCancelFromPanel(
    msg: Extract<Msg, { type: 'CANCEL_QR_CAPTURE'; windowId: number }>,
    sender: chrome.runtime.MessageSender,
  ) {
    if (!isFromSidePanel(sender)) return;
    return locked(async () => {
      const current = await getQrCapture(session);
      // 別のウィンドウで進んでいる読み取りは止めない。
      if (!current || current.windowId !== msg.windowId) return;
      if (current.state === 'waiting') await abandon(current);
      else await clearQrCapture(session);
    });
  }

  /**
   * background.ts の onMessage から、sender.id が自拡張と一致する QR 系メッセージを受け取る
   * （コンテンツスクリプト経由も含むため、各ハンドラで送信元を個別に検証する）。
   */
  function handleMessage(msg: QrMsg, sender: chrome.runtime.MessageSender) {
    switch (msg.type) {
      case 'START_QR_CAPTURE':
        return onStart(msg, sender).catch((error) => unexpectedFailure(error, msg.windowId));
      case 'CANCEL_QR_CAPTURE':
        if (msg.windowId === undefined) return;
        return onCancelFromPanel(msg, sender)?.catch(async (error) => {
          logger.error(error);
          try {
            const [tab] = await chrome.tabs.query({ active: true, windowId: msg.windowId });
            if (tab?.id !== undefined) sendToTab(tab.id, { type: 'CANCEL_QR_CAPTURE' });
          } catch (queryError) {
            logger.error(queryError);
          }
          await notify({ type: 'QR_CAPTURE_CANCELLED', windowId: msg.windowId }).catch(
            logger.error,
          );
        });
      case 'QR_REGION_SELECTED':
        return onRegionSelected(msg, sender).catch((error) => {
          if (sender.tab) return unexpectedFailure(error, sender.tab.windowId);
          logger.error(error);
        });
      case 'QR_CAPTURE_CANCELLED':
        // ページ側（オーバーレイ）からの中止だけを、windowId を付けてサイドパネルへ中継する。
        if (msg.windowId !== undefined) return;
        if (sender.tab?.id === undefined || sender.frameId !== 0 || isFromExtensionPage(sender))
          return;
        return cancelWaiting(sender.tab.id, sender).catch((error) =>
          unexpectedFailure(error, sender.tab!.windowId),
        );
      case 'QR_CAPTURED':
      case 'QR_CAPTURE_FAILED':
        // サービスワーカーが送る側なので受け取らない。
        return;
    }
  }

  /** リスナーをすべて同期的に登録する。サービスワーカーの起動直後に呼ぶ。 */
  function register() {
    chrome.runtime.onInstalled.addListener(() => {
      chrome.contextMenus.removeAll(() => {
        if (chrome.runtime.lastError) {
          logger.error(chrome.runtime.lastError);
          return;
        }
        chrome.contextMenus.create(
          {
            id: QR_MENU_ID,
            title: QR_MENU_TITLE,
            contexts: ['all'],
          },
          () => {
            if (chrome.runtime.lastError) logger.error(chrome.runtime.lastError);
          },
        );
      });
    });
    chrome.commands.onCommand.addListener((command, tab) => {
      if (command !== QR_COMMAND) return;
      openPanelAndStart(tab, 'shortcut');
    });
    chrome.contextMenus.onClicked.addListener((info, tab) => {
      if (info.menuItemId !== QR_MENU_ID) return;
      openPanelAndStart(tab, 'menu');
    });
    chrome.tabs.onRemoved.addListener((tabId) => {
      return cancelWaiting(tabId).catch(logger.error);
    });
    // 別のページへ移動したら待ちを終える。移動の開始時は元の文書がまだ残っているので、
    // 読み込みの完了時にも確かめる。
    chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (changeInfo.status === 'loading' || changeInfo.status === 'complete')
        return onTabLoading(tabId).catch(logger.error);
    });
  }

  return { register, handleMessage, startCapture };
}

export type QrCaptureWorker = ReturnType<typeof createQrCaptureWorker>;

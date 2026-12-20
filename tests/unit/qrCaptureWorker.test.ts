import { afterEach, expect, test, vi } from 'vitest';
import { logger } from '../../src/logging/logger';
import type { Msg } from '../../src/messaging/types';
import { createQrCaptureWorker } from '../../src/qr/captureWorker';
import { QR_CAPTURE_KEY, type QrCaptureState } from '../../src/storage/qrCapture';
import { fakeLock, fakeStorage } from './fakeStorage';
import { fakeQrChrome } from './helpers/fakeChrome';

afterEach(() => vi.unstubAllGlobals());

const origin = 'chrome-extension://self';
const panel = { id: 'self', url: origin + '/sidepanel.html' } as chrome.runtime.MessageSender;
const pageSender = (tabId: number, frameId = 0) =>
  ({
    id: 'self',
    url: 'https://stg.example.com/mfa',
    origin: 'https://stg.example.com',
    frameId,
    documentId: 'doc-1',
    tab: { id: tabId, windowId: 7, title: 'MFA', active: true },
  }) as chrome.runtime.MessageSender;

function setup() {
  const qr = fakeQrChrome();
  qr.tabs.query.mockResolvedValue([{ id: 3, windowId: 7 }]);
  vi.stubGlobal('chrome', {
    ...qr,
    runtime: { ...qr.runtime, id: 'self', getURL: (path: string) => origin + path },
  });
  const session = fakeStorage();
  const sent: Msg[] = [];
  const notify = vi.fn(async (msg: Msg) => {
    sent.push(structuredClone(msg));
  });
  const worker = createQrCaptureWorker({
    session,
    withLock: fakeLock(),
    notify,
    now: () => 1000,
  });
  worker.register();
  return { qr, session, notify, sent, worker };
}

const waiting = (
  tabId: number,
  route: QrCaptureState['route'] = 'shortcut',
  windowId = 7,
): QrCaptureState => ({
  state: 'waiting',
  tabId,
  windowId,
  route,
  startedAt: 1000,
  documentId: 'doc-1',
});

test('注入後の保存失敗時はオーバーレイを外してパネルの待ちを解除する', async () => {
  const { qr, session, worker, sent } = setup();
  session.set.mockRejectedValue(new Error('session unavailable'));
  await worker.startCapture({ tabId: 3, windowId: 7 }, 'button');
  expect(qr.tabs.sendMessage).toHaveBeenCalledWith(3, { type: 'CANCEL_QR_CAPTURE' });
  expect(sent).toEqual([{ type: 'QR_CAPTURE_FAILED', reason: 'capture_error', windowId: 7 }]);
});

test('タブ取得の例外でもボタンを押したパネルに失敗を知らせる', async () => {
  const { qr, worker, sent } = setup();
  qr.tabs.query.mockRejectedValueOnce(new Error('query failed'));
  await worker.handleMessage({ type: 'START_QR_CAPTURE', windowId: 7 }, panel);
  expect(sent).toEqual([{ type: 'QR_CAPTURE_FAILED', reason: 'capture_error', windowId: 7 }]);
});

test('注入できたら待ちにする', async () => {
  const { session, worker, notify } = setup();
  await worker.startCapture({ tabId: 3, windowId: 7 }, 'shortcut');
  expect(session.values[QR_CAPTURE_KEY]).toEqual(waiting(3));
  expect(notify).not.toHaveBeenCalled();
});

test('オーバーレイファイルの欠落は記録して撮影エラーを通知する', async () => {
  const { qr, worker, sent } = setup();
  const error = new Error("Could not load file 'qr-overlay.js'.");
  const log = vi.spyOn(logger, 'error').mockImplementation(() => {});
  qr.scripting.executeScript.mockRejectedValueOnce(error);
  await worker.startCapture({ tabId: 3, windowId: 7 }, 'shortcut');
  expect(log).toHaveBeenCalledWith(error);
  expect(sent).toEqual([{ type: 'QR_CAPTURE_FAILED', reason: 'capture_error', windowId: 7 }]);
  log.mockRestore();
});

test('注入に失敗したら restricted で、読み取り待ちにはしない', async () => {
  const { qr, session, worker, sent } = setup();
  qr.scripting.executeScript.mockRejectedValue(new Error('Cannot access a chrome:// URL'));
  await worker.startCapture({ tabId: 3, windowId: 7 }, 'shortcut');
  expect(session.values[QR_CAPTURE_KEY]).toEqual({
    state: 'failed',
    reason: 'restricted',
    tabId: 3,
    windowId: 7,
    route: 'shortcut',
    startedAt: 1000,
    failedAt: 1000,
  });
  for (const [items] of session.set.mock.calls) {
    expect(items[QR_CAPTURE_KEY]).not.toMatchObject({ state: 'waiting' });
  }
  expect(sent).toEqual([{ type: 'QR_CAPTURE_FAILED', reason: 'restricted', windowId: 7 }]);
  // ショートカット経路では権限を調べない。
  expect(qr.permissions.contains).not.toHaveBeenCalled();
});

test.each([
  [false, 'permission'],
  [true, 'restricted'],
] as const)('ボタン経路で注入に失敗し、<all_urls> の許可が %s なら %s', async (granted, reason) => {
  const { qr, session, worker, sent } = setup();
  qr.scripting.executeScript.mockRejectedValue(new Error('Cannot access contents of the page'));
  qr.permissions.contains.mockResolvedValue(granted);
  await worker.startCapture({ tabId: 3, windowId: 7 }, 'button');
  expect(qr.permissions.contains).toHaveBeenCalledWith({ origins: ['<all_urls>'] });
  expect(session.values[QR_CAPTURE_KEY]).toMatchObject({ state: 'failed', reason });
  expect(sent).toEqual([{ type: 'QR_CAPTURE_FAILED', reason, windowId: 7 }]);
});

test('別タブの待ちがあれば、先のタブへ中止を送ってから始める', async () => {
  const { qr, session, worker } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(2) });
  await worker.startCapture({ tabId: 3, windowId: 7 }, 'menu');
  expect(qr.tabs.sendMessage).toHaveBeenCalledExactlyOnceWith(2, { type: 'CANCEL_QR_CAPTURE' });
  expect(session.values[QR_CAPTURE_KEY]).toEqual(waiting(3, 'menu'));
});

test('別のウィンドウの待ちがあれば、そのウィンドウのサイドパネルへ中止を知らせる', async () => {
  const { qr, session, worker, sent } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(2, 'shortcut', 5) });
  await worker.startCapture({ tabId: 3, windowId: 7 }, 'shortcut');
  expect(qr.tabs.sendMessage).toHaveBeenCalledExactlyOnceWith(2, { type: 'CANCEL_QR_CAPTURE' });
  expect(sent).toEqual([{ type: 'QR_CAPTURE_CANCELLED', windowId: 5 }]);
});

test('同じタブで再び始めても中止は送らない（オーバーレイは再利用される）', async () => {
  const { qr, session, worker } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  await worker.startCapture({ tabId: 3, windowId: 7 }, 'shortcut');
  expect(qr.tabs.sendMessage).not.toHaveBeenCalled();
  expect(qr.scripting.executeScript).toHaveBeenCalledOnce();
});

test('サイドパネルの開始はアクティブなタブをボタン経路として始める', async () => {
  const { qr, session, worker, sent } = setup();
  qr.tabs.query.mockResolvedValue([{ id: 4, windowId: 7 }]);
  await worker.handleMessage({ type: 'START_QR_CAPTURE', windowId: 7 }, panel);
  expect(qr.tabs.query).toHaveBeenCalledWith({ active: true, windowId: 7 });
  expect(session.values[QR_CAPTURE_KEY]).toEqual(waiting(4, 'button'));
  expect(sent).toEqual([]);
});

test('サイドパネル以外からの開始と中止は無視する', async () => {
  const { qr, session, worker } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  await worker.handleMessage({ type: 'START_QR_CAPTURE', windowId: 7 }, pageSender(3));
  await worker.handleMessage({ type: 'CANCEL_QR_CAPTURE' }, pageSender(3));
  expect(qr.tabs.query).not.toHaveBeenCalled();
  expect(qr.tabs.sendMessage).not.toHaveBeenCalled();
  expect(session.values[QR_CAPTURE_KEY]).toEqual(waiting(3));
});

const region = {
  type: 'QR_REGION_SELECTED',
  rect: { x: 10, y: 20, w: 200, h: 200 },
  viewport: { w: 1280, h: 720 },
} as const;

test('撮影後に待ち状態を消せなければ画像を送らず失敗を通知する', async () => {
  const { session, worker, sent } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  session.remove.mockRejectedValueOnce(new Error('remove failed'));
  await worker.handleMessage(region, pageSender(3));
  expect(session.values[QR_CAPTURE_KEY]).toMatchObject({
    state: 'failed',
    reason: 'capture_error',
  });
  expect(sent).toEqual([{ type: 'QR_CAPTURE_FAILED', reason: 'capture_error', windowId: 7 }]);
});

test('選択が届いたら撮影し、画像を保存せずにサイドパネルへ渡して待ちを消す', async () => {
  const { qr, session, worker, sent } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  await worker.handleMessage(region, pageSender(3));
  expect(qr.tabs.captureVisibleTab).toHaveBeenCalledExactlyOnceWith(7, { format: 'png' });
  expect(sent).toEqual([
    {
      type: 'QR_CAPTURED',
      imageDataUrl: 'data:image/png;base64,AAAA',
      rect: region.rect,
      viewport: region.viewport,
      source: { origin: 'https://stg.example.com', title: 'MFA' },
      windowId: 7,
    },
  ]);
  expect(session.values).toEqual({});
  for (const [items] of session.set.mock.calls) {
    expect(JSON.stringify(items)).not.toMatch(/data:image|base64/);
  }
});

test('別タブ・子フレーム・待ちでないときの選択は無視する', async () => {
  const { qr, session, worker, sent } = setup();
  await worker.handleMessage(region, pageSender(3));
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  await worker.handleMessage(region, pageSender(9));
  await worker.handleMessage(region, pageSender(3, 2));
  await worker.handleMessage(region, panel);
  expect(qr.tabs.captureVisibleTab).not.toHaveBeenCalled();
  expect(sent).toEqual([]);
  expect(session.values[QR_CAPTURE_KEY]).toEqual(waiting(3));
});

test.each(['previous-document', undefined])(
  '同じタブでも送信元の文書が異なれば確定・中止を無視する (%s)',
  async (documentId) => {
    const { qr, session, worker, sent } = setup();
    await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
    const sender = { ...pageSender(3), documentId };
    await worker.handleMessage(region, sender);
    await worker.handleMessage({ type: 'QR_CAPTURE_CANCELLED' }, sender);
    expect(qr.tabs.captureVisibleTab).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(session.values[QR_CAPTURE_KEY]).toEqual(waiting(3));
  },
);

test('確定は1回だけ撮影する', async () => {
  const { qr, session, worker } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  await Promise.all([
    worker.handleMessage(region, pageSender(3)),
    worker.handleMessage(region, pageSender(3)),
  ]);
  expect(qr.tabs.captureVisibleTab).toHaveBeenCalledOnce();
});

test('送信元のタブが表示中でなければ撮影せず capture_error', async () => {
  const { qr, session, worker, sent } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  const sender = pageSender(3);
  sender.tab!.active = false;
  await worker.handleMessage(region, sender);
  expect(qr.tabs.captureVisibleTab).not.toHaveBeenCalled();
  expect(sent).toEqual([{ type: 'QR_CAPTURE_FAILED', reason: 'capture_error', windowId: 7 }]);
});

test('撮影に失敗したら capture_error', async () => {
  const { qr, session, worker, sent } = setup();
  qr.tabs.captureVisibleTab.mockRejectedValue(new Error('activeTab expired'));
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  await worker.handleMessage(region, pageSender(3));
  expect(sent).toEqual([{ type: 'QR_CAPTURE_FAILED', reason: 'capture_error', windowId: 7 }]);
  expect(session.values[QR_CAPTURE_KEY]).toMatchObject({
    state: 'failed',
    reason: 'capture_error',
  });
});

test('サイドパネルの中止を対象タブへ中継し、待ちを消して通知する', async () => {
  const { qr, session, worker, sent } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  await worker.handleMessage({ type: 'CANCEL_QR_CAPTURE', windowId: 7 }, panel);
  expect(qr.tabs.sendMessage).toHaveBeenCalledExactlyOnceWith(3, { type: 'CANCEL_QR_CAPTURE' });
  expect(sent).toEqual([{ type: 'QR_CAPTURE_CANCELLED', windowId: 7 }]);
  expect(session.values).toEqual({});
});

test('別のウィンドウのサイドパネルからの中止では、進行中の読み取りを止めない', async () => {
  const { qr, session, worker, sent } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  await worker.handleMessage({ type: 'CANCEL_QR_CAPTURE', windowId: 5 }, panel);
  await worker.handleMessage({ type: 'CANCEL_QR_CAPTURE' }, panel);
  expect(qr.tabs.sendMessage).not.toHaveBeenCalled();
  expect(sent).toEqual([]);
  expect(session.values[QR_CAPTURE_KEY]).toEqual(waiting(3));
});

test('ページ側の中止に windowId を付けてサイドパネルへ中継する', async () => {
  const { session, worker, sent } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  await worker.handleMessage({ type: 'QR_CAPTURE_CANCELLED' }, pageSender(9));
  await worker.handleMessage({ type: 'QR_CAPTURE_CANCELLED', windowId: 7 }, pageSender(3));
  expect(sent).toEqual([]);
  await worker.handleMessage({ type: 'QR_CAPTURE_CANCELLED' }, pageSender(3));
  expect(sent).toEqual([{ type: 'QR_CAPTURE_CANCELLED', windowId: 7 }]);
  expect(session.values).toEqual({});
});

test('注入した文書を記録し、読み込みが起きても文書が残っていれば待ちを続ける', async () => {
  const { qr, session, worker, sent } = setup();
  await worker.startCapture({ tabId: 3, windowId: 7 }, 'shortcut');
  expect(session.values[QR_CAPTURE_KEY]).toEqual(waiting(3));
  // iframe の読み込みでもタブは loading になる。文書が残っていれば中止しない。
  await Promise.all([
    ...qr.tabs.onUpdated.fire(3, { status: 'loading' }),
    ...qr.tabs.onUpdated.fire(3, { status: 'complete' }),
  ]);
  expect(qr.scripting.executeScript).toHaveBeenCalledWith({
    target: { tabId: 3, documentIds: ['doc-1'] },
    func: expect.any(Function),
  });
  expect(sent).toEqual([]);
  expect(session.values[QR_CAPTURE_KEY]).toEqual(waiting(3));
});

test('注入した文書が無くなっていたら（別ページへ移動）待ちを終える', async () => {
  const { qr, session, sent } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  qr.scripting.executeScript.mockRejectedValue(new Error('No document with id doc-1'));
  await Promise.all(qr.tabs.onUpdated.fire(9, { status: 'complete' }));
  await Promise.all(qr.tabs.onUpdated.fire(3, { title: 'changed' }));
  expect(qr.scripting.executeScript).not.toHaveBeenCalled();
  expect(sent).toEqual([]);

  qr.tabs.onUpdated.fire(3, { status: 'complete' });
  await vi.waitFor(() => expect(sent).toEqual([{ type: 'QR_CAPTURE_CANCELLED', windowId: 7 }]));
  expect(session.values).toEqual({});
  expect(qr.tabs.sendMessage).toHaveBeenCalledWith(3, { type: 'CANCEL_QR_CAPTURE' });
});

test('対象タブが閉じられたら待ちを終える', async () => {
  const { qr, session, sent } = setup();
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  await Promise.all(qr.tabs.onRemoved.fire(9, {}));
  expect(sent).toEqual([]);
  qr.tabs.onRemoved.fire(3, {});
  await vi.waitFor(() => expect(sent).toEqual([{ type: 'QR_CAPTURE_CANCELLED', windowId: 7 }]));
  expect(session.values).toEqual({});
});

test('サイドパネルが開いていなければ撮影せず capture_error を保存する', async () => {
  const { qr, session, worker, sent } = setup();
  qr.runtime.getContexts.mockResolvedValueOnce([]);
  await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
  await worker.handleMessage(region, pageSender(3));
  expect(qr.runtime.getContexts).toHaveBeenCalledWith({
    windowIds: [7],
    documentUrls: ['chrome-extension://self/sidepanel.html'],
  });
  expect(qr.tabs.captureVisibleTab).not.toHaveBeenCalled();
  expect(session.values[QR_CAPTURE_KEY]).toMatchObject({
    state: 'failed',
    reason: 'capture_error',
    windowId: 7,
  });
  expect(sent).toEqual([{ type: 'QR_CAPTURE_FAILED', reason: 'capture_error', windowId: 7 }]);
});

test('ショートカット起動で sidePanel.open が失敗してもエラーを記録する', async () => {
  const { qr } = setup();
  const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
  const err = new Error('cannot open side panel');
  qr.sidePanel.open.mockRejectedValueOnce(err);
  qr.commands.onCommand.fire('start-qr-capture', { id: 3, windowId: 7 });
  await vi.waitFor(() => expect(errorSpy).toHaveBeenCalledWith(err));
  errorSpy.mockRestore();
});

test('タブへのキャンセル送信で想定外のエラーが起きたらログに記録する', async () => {
  const { qr, session, worker } = setup();
  const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
    qr.tabs.sendMessage.mockRejectedValueOnce(new Error('Receiving end does not exist.'));
    await worker.handleMessage({ type: 'CANCEL_QR_CAPTURE', windowId: 7 }, panel);
    await Promise.resolve();
    expect(errorSpy).not.toHaveBeenCalled();

    await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
    const unexpected = new Error('unexpected IPC failure');
    qr.tabs.sendMessage.mockRejectedValueOnce(unexpected);
    await worker.handleMessage({ type: 'CANCEL_QR_CAPTURE', windowId: 7 }, panel);
    await vi.waitFor(() => expect(errorSpy).toHaveBeenCalledWith(unexpected));
  } finally {
    errorSpy.mockRestore();
  }
});

test('パネルからのキャンセル処理が失敗しても例外を握りつぶさずオーバーレイとパネルを解除する', async () => {
  const { qr, session, worker, sent } = setup();
  const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
  try {
    const err = new Error('session read failed');
    session.get.mockRejectedValueOnce(err);
    qr.tabs.query.mockResolvedValueOnce([{ id: 3, windowId: 7 }]);

    await worker.handleMessage({ type: 'CANCEL_QR_CAPTURE', windowId: 7 }, panel);

    expect(errorSpy).toHaveBeenCalledWith(err);
    expect(qr.tabs.sendMessage).toHaveBeenCalledWith(3, { type: 'CANCEL_QR_CAPTURE' });
    expect(sent).toEqual([{ type: 'QR_CAPTURE_CANCELLED', windowId: 7 }]);
  } finally {
    errorSpy.mockRestore();
  }
});

test('撮影前または撮影中に別タブへ切り替わったら撮影結果を送らず capture_error', async () => {
  // 1) 撮影前に別タブがアクティブになっている
  {
    const { qr, session, worker, sent } = setup();
    qr.tabs.query.mockResolvedValue([{ id: 9, windowId: 7 }]);
    await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
    await worker.handleMessage(region, pageSender(3));
    expect(qr.tabs.captureVisibleTab).not.toHaveBeenCalled();
    expect(sent).toEqual([{ type: 'QR_CAPTURE_FAILED', reason: 'capture_error', windowId: 7 }]);
  }

  // 2) 撮影中に別タブへ切り替わった
  {
    const { qr, session, worker, sent } = setup();
    qr.tabs.query
      .mockResolvedValueOnce([{ id: 3, windowId: 7 }])
      .mockResolvedValueOnce([{ id: 9, windowId: 7 }]);
    await session.set({ [QR_CAPTURE_KEY]: waiting(3) });
    await worker.handleMessage(region, pageSender(3));
    expect(qr.tabs.captureVisibleTab).toHaveBeenCalledOnce();
    expect(sent).toEqual([{ type: 'QR_CAPTURE_FAILED', reason: 'capture_error', windowId: 7 }]);
  }
});

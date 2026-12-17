import { logger } from '../logging/logger';
import { isMsg, type Msg, type Rect, type Size } from '../messaging/types';
import { isTooSmall, normalizeRect, type Point } from './selection';

export const OVERLAY_HOST_ATTR = 'data-totp-tree-qr-overlay';
export const OVERLAY_HINT = 'ドラッグでQRコードを囲む / Escでキャンセル';
const SIZE_LABEL_GAP = 8;

// ページの CSS に負けないよう、ホストのスタイルはすべて !important 付きのインラインで与える。
const HOST_STYLE = [
  'all: initial',
  'display: block',
  'position: fixed',
  'inset: 0',
  'width: 100vw',
  'height: 100vh',
  'margin: 0',
  'padding: 0',
  'border: 0',
  'z-index: 2147483647',
  'cursor: crosshair',
  'overflow: hidden',
  'pointer-events: auto',
  'user-select: none',
  'touch-action: none',
  'outline: none',
  'opacity: 1',
  'visibility: visible',
  'transform: none',
  'filter: none',
  'clip-path: none',
]
  .map((rule) => `${rule} !important`)
  .join('; ');

const SHADOW_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
dialog.surface {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: #fff;
  overflow: hidden;
  outline: none;
  cursor: crosshair;
  user-select: none;
  touch-action: none;
}
dialog.surface::backdrop { background: transparent; }
.shade { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.45); }
.rect {
  position: absolute;
  display: none;
  box-shadow: 0 0 0 100vmax rgba(0, 0, 0, 0.45);
  outline: 1px solid rgba(255, 255, 255, 0.95);
}
.size, .hint {
  position: absolute;
  font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #fff;
  background: rgba(0, 0, 0, 0.75);
  border-radius: 6px;
  white-space: nowrap;
  pointer-events: none;
}
.size { display: none; padding: 2px 6px; font-variant-numeric: tabular-nums; }
.hint {
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  padding: 8px 14px;
  font-size: 14px;
}
`;

export interface OverlayDeps {
  send: (msg: Msg) => void;
  nextFrame: (cb: () => void) => void;
}

export interface QrOverlay {
  host: HTMLElement;
  shadow: ShadowRoot;
  /** オーバーレイだけを外す（サイドパネルからの中止など）。 */
  remove: () => void;
}

interface OverlayGlobal {
  overlay: QrOverlay | null;
  listening: boolean;
}

const GLOBAL_KEY = '__totpTreeQrOverlay';

// 同じタブへの注入は同じ隔離ワールドで実行されるので、ここに参照を持てば二重注入を検知できる。
// ページのスクリプトからは見えない。
function overlayGlobal(): OverlayGlobal {
  const g = globalThis as typeof globalThis & { [GLOBAL_KEY]?: OverlayGlobal };
  return (g[GLOBAL_KEY] ??= { overlay: null, listening: false });
}

const defaultDeps: OverlayDeps = {
  send: (msg) => {
    chrome.runtime.sendMessage(msg).catch(logger.error);
  },
  nextFrame: (cb) => requestAnimationFrame(() => cb()),
};

function createOverlay(deps: OverlayDeps, onGone: () => void): QrOverlay {
  const host = document.createElement('div');
  host.setAttribute(OVERLAY_HOST_ATTR, '');
  host.setAttribute('style', HOST_STYLE);
  host.tabIndex = -1;
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = SHADOW_CSS;
  const shade = document.createElement('div');
  shade.className = 'shade';
  const rectEl = document.createElement('div');
  rectEl.className = 'rect';
  const sizeEl = document.createElement('div');
  sizeEl.className = 'size';
  const hint = document.createElement('div');
  hint.className = 'hint';
  hint.textContent = OVERLAY_HINT;
  // モーダルの dialog で最前面の層（top layer）に出す。ページ側のモーダルや全画面表示より
  // 手前に表示され、表示中はページ側の要素が操作を受けない（inert になる）。
  const surface = document.createElement('dialog');
  surface.className = 'surface';
  surface.append(shade, rectEl, sizeEl, hint);
  shadow.append(style, surface);

  let start: Point | null = null;
  let pointerId: number | null = null;
  let removed = false;

  function showRect(rect: Rect) {
    shade.style.display = 'none';
    rectEl.style.display = 'block';
    rectEl.style.left = `${rect.x}px`;
    rectEl.style.top = `${rect.y}px`;
    rectEl.style.width = `${rect.w}px`;
    rectEl.style.height = `${rect.h}px`;

    sizeEl.style.display = 'block';
    sizeEl.textContent = `${Math.round(rect.w)} × ${Math.round(rect.h)}`;
    const labelWidth = sizeEl.offsetWidth;
    const right = rect.x + rect.w + SIZE_LABEL_GAP;
    const left =
      right + labelWidth <= window.innerWidth
        ? right
        : Math.max(0, rect.x - SIZE_LABEL_GAP - labelWidth);
    sizeEl.style.left = `${left}px`;
    sizeEl.style.top = `${Math.max(0, rect.y)}px`;
  }

  function resetDrag() {
    start = null;
    pointerId = null;
    shade.style.display = '';
    rectEl.style.display = 'none';
    sizeEl.style.display = 'none';
  }

  function remove() {
    if (removed) return;
    removed = true;
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('contextmenu', onContextMenu, true);
    if (surface.open) surface.close();
    host.remove();
    onGone();
  }

  function cancel() {
    if (removed) return;
    remove();
    deps.send({ type: 'QR_CAPTURE_CANCELLED' });
  }

  function confirm(rect: Rect) {
    const viewport: Size = { w: window.innerWidth, h: window.innerHeight };
    remove();
    // 1回目で DOM の変更が描画に反映され、2回目で合成済みのフレームが確定する。
    deps.nextFrame(() =>
      deps.nextFrame(() => deps.send({ type: 'QR_REGION_SELECTED', rect, viewport })),
    );
  }

  function onPointerDown(event: PointerEvent) {
    event.preventDefault();
    event.stopPropagation();
    // ページのスクリプトが作った偽のイベントでは範囲を確定させない。
    if (!event.isTrusted || event.button !== 0 || start) return;
    start = { x: event.clientX, y: event.clientY };
    pointerId = event.pointerId;
    try {
      host.setPointerCapture(event.pointerId);
    } catch {
      // ポインタが既に離れている場合は、そのままドラッグを続ける。
    }
    showRect(normalizeRect(start, start));
  }

  function onPointerMove(event: PointerEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.isTrusted || !start || event.pointerId !== pointerId) return;
    showRect(normalizeRect(start, { x: event.clientX, y: event.clientY }));
  }

  function onPointerUp(event: PointerEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (!event.isTrusted || !start || event.pointerId !== pointerId) return;
    const rect = normalizeRect(start, { x: event.clientX, y: event.clientY });
    if (isTooSmall(rect)) {
      resetDrag();
      return;
    }
    confirm(rect);
  }

  function onPointerCancel(event: PointerEvent) {
    event.stopPropagation();
    if (event.isTrusted && event.pointerId === pointerId) resetDrag();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!event.isTrusted || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    cancel();
  }

  function onContextMenu(event: MouseEvent) {
    if (!event.isTrusted) return;
    // 範囲選択中のコンテキストメニュー操作は、選択の中止として扱う。
    event.preventDefault();
    event.stopImmediatePropagation();
    cancel();
  }

  // モーダルの dialog は Esc で閉じようとするので、閉じさせずに中止として扱う。
  function onDialogCancel(event: Event) {
    event.preventDefault();
    if (event.isTrusted) cancel();
  }

  // ページ側の要素へ操作を届けない（クリック・文字選択・ドラッグ）。
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  host.addEventListener('pointerdown', onPointerDown);
  host.addEventListener('pointermove', onPointerMove);
  host.addEventListener('pointerup', onPointerUp);
  host.addEventListener('pointercancel', onPointerCancel);
  for (const type of ['mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'dragstart']) {
    host.addEventListener(type, swallow);
  }
  surface.addEventListener('cancel', onDialogCancel);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('contextmenu', onContextMenu, true);

  document.documentElement.append(host);
  try {
    // フォーカスも dialog へ移るので、iframe などにフォーカスがあっても Esc を受け取れる。
    surface.showModal();
  } catch {
    // モーダルにできない場合は、z-index で最前面に置いたホストの中に表示する。
    surface.show();
    host.focus({ preventScroll: true });
  }

  return { host, shadow, remove };
}

/**
 * 範囲選択オーバーレイを表示する。既に表示中ならそれを再利用し、1つだけにする。
 */
export function startQrOverlay(deps: OverlayDeps = defaultDeps): QrOverlay {
  const state = overlayGlobal();
  if (!state.listening) {
    state.listening = true;
    chrome.runtime.onMessage.addListener((msg: unknown, sender) => {
      // 自拡張のサービスワーカーまたは拡張ページからの中止だけを受け付ける
      // （タブ内のコンテンツスクリプトは sender.tab があるため除外する）。
      if (sender.id !== chrome.runtime.id || sender.tab || !isMsg(msg)) return;
      if (msg.type === 'CANCEL_QR_CAPTURE' && msg.windowId === undefined) state.overlay?.remove();
    });
  }
  if (state.overlay) {
    if (state.overlay.host.isConnected) return state.overlay;
    // ページ側に外された場合は、残ったリスナーごと片付けて作り直す。
    state.overlay.remove();
  }
  const overlay = createOverlay(deps, () => {
    if (state.overlay === overlay) state.overlay = null;
  });
  state.overlay = overlay;
  return overlay;
}

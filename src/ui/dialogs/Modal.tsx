import { useCallback, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { focusable, isFocusLost } from '../focus';
import type { BrowseStore } from '../store';

interface PendingFocusRestore {
  opener: HTMLElement | null;
  alternative: (() => HTMLElement | null) | undefined;
}

interface ModalStack {
  dialogs: HTMLDialogElement[];
  listeners: Set<() => void>;
  pendingRestores: PendingFocusRestore[];
  restoreScheduled: boolean;
}

const modalStacks = new WeakMap<BrowseStore, ModalStack>();

function getModalStack(browse: BrowseStore): ModalStack {
  let stack = modalStacks.get(browse);
  if (!stack) {
    stack = { dialogs: [], listeners: new Set(), pendingRestores: [], restoreScheduled: false };
    modalStacks.set(browse, stack);
  }
  return stack;
}

function focusInitial(root: HTMLElement) {
  const items = focusable(root);
  (items.find((el) => el.matches('[autofocus], [data-autofocus]')) ?? items[0])?.focus();
}

function tryFocus(el: HTMLElement | null | undefined, scope: HTMLDialogElement | null): boolean {
  if (!el || !el.isConnected || el === document.body) return false;
  if (scope && !scope.contains(el)) return false;
  if (el.matches(':disabled') || el.closest('[hidden], [inert]')) return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  el.focus();
  return !isFocusLost() && document.activeElement === el;
}

function flushFocusRestore(browse: BrowseStore) {
  const stack = getModalStack(browse);
  const entries = stack.pendingRestores.splice(0);
  stack.restoreScheduled = false;
  const top = getTopModal(browse);
  if (!isFocusLost() && (!top || top.contains(document.activeElement))) return;
  for (const entry of entries) {
    if (tryFocus(entry.opener, top)) return;
  }
  for (const entry of entries) {
    if (tryFocus(entry.alternative?.(), top)) return;
  }
  if (top) {
    focusInitial(top);
    return;
  }
  const search = document.querySelector<HTMLElement>('[data-browse] input[type="search"]');
  if (tryFocus(search, null)) return;
  const browseRoot = document.querySelector<HTMLElement>('[data-browse]');
  if (browseRoot) focusable(browseRoot)[0]?.focus();
}

function scheduleFocusRestore(
  browse: BrowseStore,
  opener: HTMLElement | null,
  alternative: (() => HTMLElement | null) | undefined,
) {
  const stack = getModalStack(browse);
  stack.pendingRestores.push({ opener, alternative });
  if (stack.restoreScheduled) return;
  stack.restoreScheduled = true;
  queueMicrotask(() => flushFocusRestore(browse));
}

function registerModal(browse: BrowseStore, dialog: HTMLDialogElement) {
  const stack = getModalStack(browse);
  stack.dialogs.push(dialog);
  for (const listener of stack.listeners) listener();
  return () => {
    const idx = stack.dialogs.lastIndexOf(dialog);
    if (idx >= 0) {
      stack.dialogs.splice(idx, 1);
      for (const listener of stack.listeners) listener();
    }
  };
}

export function getTopModal(browse: BrowseStore): HTMLDialogElement | null {
  const dialogs = modalStacks.get(browse)?.dialogs;
  return dialogs && dialogs.length > 0 ? dialogs[dialogs.length - 1]! : null;
}

export function subscribeTopModal(browse: BrowseStore, listener: () => void): () => void {
  const stack = getModalStack(browse);
  stack.listeners.add(listener);
  return () => {
    stack.listeners.delete(listener);
  };
}

export function useTopModal(browse: BrowseStore) {
  return useSyncExternalStore(
    useCallback((listener: () => void) => subscribeTopModal(browse, listener), [browse]),
    () => getTopModal(browse),
  );
}

interface Props {
  browse: BrowseStore;
  label: string;
  className: string | undefined;
  role?: 'dialog' | 'alertdialog';
  fallback?: () => HTMLElement | null;
  children: ReactNode;
}

export function Modal({ browse, label, className, role = 'dialog', fallback, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  // 開いた時点の並びから復帰先を決める。再描画でフォーカスを奪わない。
  const initialFallback = useRef(fallback);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const alternative = initialFallback.current;
    dialog.showModal();
    const unregisterModal = registerModal(browse, dialog);
    focusInitial(dialog);
    return () => {
      unregisterModal();
      dialog.close();
      tryFocus(opener, getTopModal(browse));
      // 複数のモーダルが同時に閉じる場合、背後の inert 解除と行の ref の更新を待つ。
      scheduleFocusRestore(browse, opener, alternative);
    };
  }, [browse]);

  return (
    <dialog
      ref={ref}
      className={className}
      role={role}
      aria-modal="true"
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        browse.getState().closeTopOverlay();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab' || event.defaultPrevented) return;
        const items = focusable(event.currentTarget);
        const first = items[0];
        const last = items.at(-1);
        const edge = event.shiftKey ? first : last;
        if (
          document.activeElement === edge ||
          !items.includes(document.activeElement as HTMLElement)
        ) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }}
    >
      {children}
    </dialog>
  );
}

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { focusable } from '../focus';
import type { BrowseStore } from '../store';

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
    const items = focusable(dialog);
    (items.find((el) => el.matches('[autofocus], [data-autofocus]')) ?? items[0])?.focus();
    return () => {
      dialog.close();
      if (opener?.isConnected && opener !== document.body) opener.focus();
      // 複数のモーダルが同時に閉じる場合、背後の inert 解除と行の ref の更新を待つ。
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        const target = opener?.isConnected && opener !== document.body ? opener : alternative?.();
        target?.focus();
      });
    };
  }, []);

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

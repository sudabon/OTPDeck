import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { useTopModal } from '../dialogs/Modal';
import type { BrowseStore, ToastTone } from '../store';
import styles from './Toast.module.css';

export interface ToastProps {
  browse: BrowseStore;
  onDismiss?: () => void;
}

const TONE_CLASS: Record<ToastTone, string> = {
  prod: styles.toneProd!,
  stg: styles.toneStg!,
  dev: styles.toneDev!,
  other: styles.toneOther!,
  error: styles.toneError!,
  default: '',
};

export function Toast({ browse, onDismiss }: ToastProps) {
  const toast = useStore(browse, (s) => s.toast);
  const topModal = useTopModal(browse);
  const onDismissRef = useRef(onDismiss);

  useEffect(() => {
    onDismissRef.current = onDismiss;
  });

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => {
      browse.getState().dismissToast(toast.id);
      onDismissRef.current?.();
    }, toast.durationMs);
    return () => clearTimeout(timer);
  }, [browse, toast]);

  function runAction() {
    if (!toast?.action) return;
    const result = toast.action.onAction();
    browse.getState().dismissToast(toast.id);
    onDismissRef.current?.();
    void Promise.resolve(result).then(
      () => onDismissRef.current?.(),
      () => onDismissRef.current?.(),
    );
  }

  const region = (
    <div className={styles.region} role="status" aria-live="polite" aria-atomic="true">
      {toast && (
        <div
          className={
            TONE_CLASS[toast.tone] ? `${styles.toast} ${TONE_CLASS[toast.tone]}` : styles.toast
          }
          data-testid="toast"
          data-tone={toast.tone}
        >
          <span className={styles.message}>{toast.message}</span>
          {toast.action && (
            <button
              type="button"
              className={styles.actionButton}
              onClick={runAction}
              onKeyDown={(event) => {
                // ドロップ直後は dnd-kit が Enter 由来の click も止めるため、キー入力で実行する。
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) runAction();
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );

  return topModal ? createPortal(region, topModal) : region;
}

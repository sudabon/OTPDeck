import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { useTopModal } from '../dialogs/Modal';
import type { BrowseStore, ToastTone } from '../store';
import styles from './Toast.module.css';

export interface ToastProps {
  browse: BrowseStore;
}

const TONE_CLASS: Record<ToastTone, string> = {
  prod: styles.toneProd!,
  stg: styles.toneStg!,
  dev: styles.toneDev!,
  other: styles.toneOther!,
  error: styles.toneError!,
  default: '',
};

export function Toast({ browse }: ToastProps) {
  const toast = useStore(browse, (s) => s.toast);
  const topModal = useTopModal(browse);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => {
      browse.getState().dismissToast(toast.id);
    }, toast.durationMs);
    return () => clearTimeout(timer);
  }, [browse, toast]);

  function runAction() {
    if (!toast?.action) return;
    toast.action.onAction();
    browse.getState().dismissToast(toast.id);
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

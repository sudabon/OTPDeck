import { Modal } from './Modal';
import { useEffect, useRef } from 'react';
import type { BrowseStore } from '../store';
import styles from './ConfirmDialog.module.css';

export interface ConfirmDialogProps {
  browse: BrowseStore;
  overlayId: string;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  browse,
  overlayId,
  title,
  message,
  confirmLabel,
  cancelLabel = 'キャンセル',
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  });

  useEffect(() => {
    browse.getState().pushOverlay({
      id: overlayId,
      onClose: () => onCancelRef.current(),
    });
    return () => {
      browse.getState().removeOverlay(overlayId);
    };
  }, [browse, overlayId]);

  useEffect(() => {
    cancelBtnRef.current?.focus();
  }, []);

  return (
    <Modal browse={browse} className={styles.backdrop} label={title} role="alertdialog">
      <div className={styles.dialog} data-testid={`confirm-dialog-${overlayId}`}>
        <h2 className={styles.title}>{title}</h2>
        <p className={styles.message}>{message}</p>
        <footer className={styles.footer}>
          <button
            ref={cancelBtnRef}
            type="button"
            className={styles.secondaryButton}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={danger ? styles.dangerButton : styles.primaryButton}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </footer>
      </div>
    </Modal>
  );
}

import { Modal } from '../dialogs/Modal';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseBulkText } from '../../core/bulkImport';
import { classifyManualInput } from '../../core/manualInput';
import type { NodeId, Vault } from '../../core/types';
import { importErrorMessage, SHORT_SECRET_WARNING } from '../importMessages';
import type { BrowseStore } from '../store';
import styles from './ManualInput.module.css';

export const MANUAL_IMPORT_OVERLAY_ID = 'manual-import';

export interface ManualInputProps {
  browse: BrowseStore;
  vault: Vault;
  openedAt: NodeId;
  qrFeedback: string | null;
  fallback?: () => HTMLElement | null;
  onClearQrFeedback: () => void;
  onClose: () => void;
}

export function ManualInput({
  browse,
  vault,
  openedAt,
  qrFeedback,
  fallback,
  onClearQrFeedback,
  onClose,
}: ManualInputProps) {
  const [text, setText] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const handleClose = useCallback(() => {
    setText('');
    onClearQrFeedback();
    onClose();
  }, [onClearQrFeedback, onClose]);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  useEffect(() => {
    browse.getState().pushOverlay({
      id: MANUAL_IMPORT_OVERLAY_ID,
      onClose: () => {
        setText('');
        onClearQrFeedback();
        browse.getState().closeManualImport();
      },
    });
    return () => {
      browse.getState().removeOverlay(MANUAL_IMPORT_OVERLAY_ID);
    };
  }, [browse, onClearQrFeedback]);

  const classification = useMemo(() => classifyManualInput(text), [text]);

  const canProceed =
    classification.kind === 'uri' ||
    classification.kind === 'bulk' ||
    classification.kind === 'secret';

  const errorText =
    classification.kind === 'error' ? importErrorMessage(classification.reasonCode) : null;
  const warningText =
    classification.kind === 'secret' && classification.warning === 'SHORT_SECRET'
      ? SHORT_SECRET_WARNING
      : null;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canProceed) return;
    browse.setState({ hasImportDraft: false });

    if (classification.kind === 'uri') {
      const { parsed } = classification;
      setText('');
      onClearQrFeedback();
      browse.getState().startImport({
        otp: parsed.otp,
        issuer: parsed.issuer,
        account: parsed.account,
        openedAt,
      });
      return;
    }

    if (classification.kind === 'secret') {
      const { otp } = classification;
      setText('');
      onClearQrFeedback();
      browse.getState().startImport({
        otp,
        openedAt,
      });
      return;
    }

    if (classification.kind === 'bulk') {
      const parsed = parseBulkText(classification.text, vault);
      setText('');
      onClearQrFeedback();
      browse.getState().openBulkImport(parsed);
    }
  };

  return (
    <Modal browse={browse} className={styles.screen} label="手動で追加" fallback={fallback}>
      <header className={styles.header}>
        <button type="button" className={styles.backButton} aria-label="戻る" onClick={handleClose}>
          ← 戻る
        </button>
        <h1 className={styles.title}>手動で追加</h1>
      </header>

      <form className={styles.form} onSubmit={handleSubmit}>
        <label className={styles.label} htmlFor="manual-import-input">
          otpauth URI または Base32 シークレット
        </label>
        <p className={styles.hint}>
          1行の otpauth:// URI、複数行の URI 一覧、または Base32 シークレットを貼り付けられます。QR
          画像の貼り付け・ドロップにも対応しています。
        </p>

        <textarea
          data-autofocus
          ref={textareaRef}
          id="manual-import-input"
          className={styles.textarea}
          rows={6}
          value={text}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          placeholder="otpauth://totp/... または JBSWY3DPEHPK3PXP"
          onChange={(event) => {
            setText(event.target.value);
            browse.setState({ hasImportDraft: !!event.target.value.trim() });
            if (qrFeedback) onClearQrFeedback();
          }}
        />

        {errorText && (
          <p className={styles.error} role="alert" data-testid="manual-error">
            {errorText}
          </p>
        )}

        {warningText && (
          <p className={styles.warning} role="status" data-testid="manual-warning">
            {warningText}
          </p>
        )}

        {qrFeedback && (
          <p className={styles.error} role="alert" data-testid="manual-qr-feedback">
            {qrFeedback}
          </p>
        )}

        <div className={styles.actions}>
          <button type="button" className={styles.secondaryButton} onClick={handleClose}>
            キャンセル
          </button>
          <button type="submit" className={styles.primaryButton} disabled={!canProceed}>
            次へ
          </button>
        </div>
      </form>
    </Modal>
  );
}

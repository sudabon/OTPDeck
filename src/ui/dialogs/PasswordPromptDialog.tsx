import { Modal } from './Modal';
import { useEffect, useRef, useState } from 'react';
import { logger } from '../../logging/logger';
import { errorMessage, type BrowseStore } from '../store';
import styles from './PasswordPromptDialog.module.css';

export const PASSWORD_PROMPT_OVERLAY_ID = 'password-prompt-dialog';

export interface PasswordPromptDialogProps {
  browse: BrowseStore;
  overlayId?: string;
  title: string;
  targetDescription: string;
  warningMessage: string;
  confirmLabel: string;
  danger?: boolean;
  verifyPassword: (password: string) => Promise<boolean>;
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
}

export function PasswordPromptDialog({
  browse,
  overlayId = PASSWORD_PROMPT_OVERLAY_ID,
  title,
  targetDescription,
  warningMessage,
  confirmLabel,
  danger = true,
  verifyPassword,
  onConfirm,
  onCancel,
}: PasswordPromptDialogProps) {
  const [password, setPassword] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);

  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  });

  useEffect(() => {
    browse.getState().pushOverlay({
      id: overlayId,
      onClose: () => {
        if (submittingRef.current) return false;
        onCancelRef.current();
      },
    });
    return () => {
      browse.getState().removeOverlay(overlayId);
    };
  }, [browse, overlayId]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submittingRef.current || password.length === 0) return;

    submittingRef.current = true;
    setVerifying(true);
    setError(null);
    const candidate = password;
    try {
      const ok = await verifyPassword(candidate);
      setPassword('');
      if (!ok) {
        setError('パスワードが違います');
        setTimeout(() => inputRef.current?.focus(), 0);
        return;
      }
      await onConfirm();
    } catch (error) {
      logger.error(error);
      setPassword('');
      setError(errorMessage(error));
    } finally {
      submittingRef.current = false;
      setVerifying(false);
    }
  };

  return (
    <Modal browse={browse} className={styles.backdrop} label={title} role="alertdialog">
      <div className={styles.dialog} data-testid="password-prompt-dialog">
        <h2 className={styles.title}>{title}</h2>
        <p className={styles.target}>{targetDescription}</p>
        <p className={styles.warning}>{warningMessage}</p>

        <form onSubmit={handleSubmit} className={styles.form} aria-busy={verifying}>
          <label className={styles.label} htmlFor="password-prompt-input">
            マスターパスワード
          </label>
          <input
            ref={inputRef}
            id="password-prompt-input"
            type="password"
            autoComplete="current-password"
            className={styles.input}
            value={password}
            readOnly={verifying}
            onChange={(event) => {
              setPassword(event.target.value);
              if (error) setError(null);
            }}
          />

          {error && (
            <p className={styles.error} role="alert" data-testid="password-prompt-error">
              {error}
            </p>
          )}

          <footer className={styles.footer}>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={verifying}
              onClick={() => {
                setPassword('');
                onCancel();
              }}
            >
              キャンセル
            </button>
            <button
              type="submit"
              className={danger ? styles.dangerButton : styles.primaryButton}
              disabled={verifying || password.length === 0}
              data-testid="password-prompt-submit"
            >
              {verifying && (
                <span
                  className={styles.spinner}
                  aria-hidden="true"
                  data-testid="password-prompt-spinner"
                />
              )}
              {confirmLabel}
            </button>
          </footer>
        </form>
      </div>
    </Modal>
  );
}

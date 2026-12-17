import { IconButton } from '../components/IconButton';
import { Modal } from './Modal';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { normalizeBase32 } from '../../core/base32';
import { parsePeriodInput } from '../../core/otpParams';
import { isOnTree, trash, updateEntry, type EntryPatch } from '../../core/tree';
import type { Algorithm, EntryNode, NodeId } from '../../core/types';
import { runEdit } from '../edit/editActions';
import { sameNodeIgnoringUsage } from '../edit/undoSnapshot';
import {
  EMPTY_NAME_ERROR,
  SECRET_CHANGE_CONFIRM_MESSAGE,
  formatTrashConfirmMessage,
} from '../edit/messages';
import { importErrorMessage } from '../importMessages';
import type { PanelStore } from '../store';
import { ConfirmDialog } from './ConfirmDialog';
import styles from './EntryEdit.module.css';

export const ENTRY_EDIT_OVERLAY_ID = 'entry-edit';
const SECRET_CONFIRM_OVERLAY_ID = 'entry-edit-secret-confirm';
const TRASH_CONFIRM_OVERLAY_ID = 'entry-edit-trash-confirm';

export interface EntryEditProps {
  store: PanelStore;
  entryId: NodeId;
  fallback?: () => HTMLElement | null;
  onClose: () => void;
}

const ALGORITHMS: readonly Algorithm[] = ['SHA1', 'SHA256', 'SHA512'];
const DIGITS_OPTIONS: readonly (6 | 7 | 8)[] = [6, 7, 8];

export function EntryEdit({ store, entryId, onClose, fallback }: EntryEditProps) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const vault = snapshot.vault;
  const node = vault?.nodes[entryId];
  const entry: EntryNode | null =
    vault && node && node.kind === 'entry' && isOnTree(vault, entryId) ? node : null;

  const [original] = useState(entry);
  const [name, setName] = useState(() => entry?.name ?? '');
  const [issuer, setIssuer] = useState(() => entry?.issuer ?? '');
  const [account, setAccount] = useState(() => entry?.account ?? '');
  const [algorithm, setAlgorithm] = useState<Algorithm>(() => entry?.otp.algorithm ?? 'SHA1');
  const [digits, setDigits] = useState<6 | 7 | 8>(() => entry?.otp.digits ?? 6);
  const [periodText, setPeriodText] = useState(() => String(entry?.otp.period ?? 30));
  const [note, setNote] = useState(() => entry?.note ?? '');

  const [nameError, setNameError] = useState<string | null>(null);
  const [periodError, setPeriodError] = useState<string | null>(null);
  const [secretError, setSecretError] = useState<string | null>(null);

  const [revealingSecret, setRevealingSecret] = useState(false);
  const [pendingSecretPatch, setPendingSecretPatch] = useState<EntryPatch | null>(null);
  const [confirmTrashOpen, setConfirmTrashOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);

  // 06-add-hierarchy-editing D9: 新しいシークレット入力欄は非制御 input にし、DOM の value 属性に同期されないようにする
  const newSecretRef = useRef<HTMLInputElement | null>(null);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  const clearNewSecretInput = useCallback(() => {
    if (newSecretRef.current) {
      newSecretRef.current.value = '';
    }
  }, []);

  const closeDialog = useCallback(() => {
    setRevealingSecret(false);
    clearNewSecretInput();
    onCloseRef.current();
  }, [clearNewSecretInput]);

  const hasEntry = entry !== null;

  useEffect(() => {
    if (!hasEntry) {
      clearNewSecretInput();
      onCloseRef.current();
      return;
    }
    store.browse.getState().pushOverlay({
      id: ENTRY_EDIT_OVERLAY_ID,
      onClose: () => (submitting.current ? false : closeDialog()),
    });
    const unsubscribeLock = store.onLock(() => {
      closeDialog();
    });
    return () => {
      submitting.current = false;
      clearNewSecretInput();
      unsubscribeLock();
      store.browse.getState().removeOverlay(ENTRY_EDIT_OVERLAY_ID);
    };
  }, [store, hasEntry, closeDialog, clearNewSecretInput]);

  if (!entry || !original) return null;
  const changed = !sameNodeIgnoringUsage(original, entry);

  const commit = async (patch: EntryPatch | null) => {
    if (submitting.current) return;
    submitting.current = true;
    setSaving(true);
    try {
      const res = patch
        ? await runEdit(store, 'updateEntry', (v) => {
            const latest = v.nodes[entry.id];
            if (latest && !sameNodeIgnoringUsage(original, latest))
              return { ok: false, error: { code: 'INVALID_TARGET' } };
            return updateEntry(v, entry.id, patch);
          })
        : await runEdit(store, 'trash', (v) => trash(v, [entry.id]));
      if (res?.ok && submitting.current) {
        closeDialog();
      }
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || changed) return;

    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setNameError(EMPTY_NAME_ERROR);
      return;
    }
    setNameError(null);

    const parsedPeriod = parsePeriodInput(periodText);
    if (parsedPeriod === null) {
      setPeriodError('周期は1以上の整数で入力してください');
      return;
    }
    setPeriodError(null);

    const rawNewSecret = newSecretRef.current?.value ?? '';
    let nextSecret = entry.otp.secret;
    let secretChanged = false;

    if (rawNewSecret.trim().length > 0) {
      const normalized = normalizeBase32(rawNewSecret);
      if (!normalized.ok) {
        setSecretError(
          normalized.error.code === 'INVALID_CHAR'
            ? importErrorMessage('BASE32_INVALID_CHAR')
            : importErrorMessage('BASE32_INVALID_FORMAT'),
        );
        return;
      }
      if (normalized.value.length === 0) {
        setSecretError(importErrorMessage('BASE32_INVALID_FORMAT'));
        return;
      }
      const normalizedCurrent = normalizeBase32(entry.otp.secret);
      const currentComparable = normalizedCurrent.ok ? normalizedCurrent.value : entry.otp.secret;
      nextSecret = normalized.value;
      secretChanged = normalized.value !== currentComparable;
    }
    setSecretError(null);

    const trimmedIssuer = issuer.trim();
    const trimmedAccount = account.trim();
    const trimmedNote = note.trim();

    const patch: EntryPatch = {
      name: trimmedName,
      issuer: trimmedIssuer.length > 0 ? trimmedIssuer : undefined,
      account: trimmedAccount.length > 0 ? trimmedAccount : undefined,
      note: trimmedNote.length > 0 ? trimmedNote : undefined,
      otp: {
        secret: nextSecret,
        algorithm,
        digits,
        period: parsedPeriod,
      },
    };

    if (secretChanged) {
      setPendingSecretPatch(patch);
      return;
    }

    void commit(patch);
  };

  const stopReveal = () => setRevealingSecret(false);

  // 06-add-hierarchy-editing D9: 押している間だけストアのボールトから直接読んで描画する
  const displayedSecret = revealingSecret ? entry.otp.secret : '••••••••••••';

  return (
    <Modal
      browse={store.browse}
      className={styles.backdrop}
      label="エントリ詳細の編集"
      fallback={fallback}
    >
      <div className={styles.dialog} data-testid="entry-edit-dialog">
        <header className={styles.header}>
          <h2 className={styles.title}>詳細を編集</h2>
          <IconButton label="閉じる" className="modalClose" onClick={closeDialog} disabled={saving}>
            ×
          </IconButton>
        </header>

        <form className={styles.form} onSubmit={handleSubmit} noValidate inert={saving}>
          <div className={styles.body}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="entry-edit-name">
                名前
              </label>
              <input
                id="entry-edit-name"
                type="text"
                className={styles.input}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  if (nameError) setNameError(null);
                }}
              />
              {nameError && (
                <p className={styles.error} role="alert">
                  {nameError}
                </p>
              )}
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="entry-edit-issuer">
                issuer
              </label>
              <input
                id="entry-edit-issuer"
                type="text"
                className={styles.input}
                value={issuer}
                onChange={(event) => setIssuer(event.target.value)}
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="entry-edit-account">
                account
              </label>
              <input
                id="entry-edit-account"
                type="text"
                className={styles.input}
                value={account}
                onChange={(event) => setAccount(event.target.value)}
              />
            </div>

            <div className={styles.row3}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="entry-edit-algorithm">
                  アルゴリズム
                </label>
                <select
                  id="entry-edit-algorithm"
                  className={styles.select}
                  value={algorithm}
                  onChange={(event) => setAlgorithm(event.target.value as Algorithm)}
                >
                  {ALGORITHMS.map((alg) => (
                    <option key={alg} value={alg}>
                      {alg}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="entry-edit-digits">
                  桁数
                </label>
                <select
                  id="entry-edit-digits"
                  className={styles.select}
                  value={digits}
                  onChange={(event) => setDigits(Number(event.target.value) as 6 | 7 | 8)}
                >
                  {DIGITS_OPTIONS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="entry-edit-period">
                  周期（秒）
                </label>
                <input
                  id="entry-edit-period"
                  type="number"
                  min={1}
                  className={styles.input}
                  value={periodText}
                  onChange={(event) => {
                    setPeriodText(event.target.value);
                    if (periodError) setPeriodError(null);
                  }}
                />
              </div>
            </div>
            {periodError && (
              <p className={styles.error} role="alert">
                {periodError}
              </p>
            )}

            <div className={styles.field}>
              <label className={styles.label} htmlFor="entry-edit-note">
                メモ
              </label>
              <textarea
                id="entry-edit-note"
                rows={2}
                className={styles.textarea}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>

            <div className={styles.field}>
              <span className={styles.label}>現在のシークレット</span>
              <div className={styles.secretRow}>
                <code className={styles.secretValue} data-testid="current-secret-display">
                  {displayedSecret}
                </code>
                <button
                  type="button"
                  className={styles.revealButton}
                  data-testid="reveal-secret-button"
                  onPointerDown={() => setRevealingSecret(true)}
                  onPointerUp={stopReveal}
                  onPointerLeave={stopReveal}
                  onPointerCancel={stopReveal}
                  onKeyDown={(event) => {
                    if (event.key === ' ' && !event.repeat) {
                      event.preventDefault();
                      setRevealingSecret(true);
                    }
                  }}
                  onKeyUp={(event) => {
                    if (event.key === ' ') {
                      event.preventDefault();
                      stopReveal();
                    }
                  }}
                  onBlur={stopReveal}
                >
                  表示
                </button>
              </div>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="entry-edit-new-secret">
                新しいシークレット（変更する場合のみ入力）
              </label>
              <input
                ref={newSecretRef}
                id="entry-edit-new-secret"
                type="password"
                autoComplete="off"
                spellCheck={false}
                className={styles.input}
                onChange={() => {
                  if (secretError) setSecretError(null);
                }}
              />
              {secretError && (
                <p className={styles.error} role="alert" data-testid="secret-error">
                  {secretError}
                </p>
              )}
            </div>
          </div>

          {changed && (
            <p role="alert" className={styles.error}>
              別の操作でこのエントリが変更されました。閉じてから開き直してください。
            </p>
          )}
          <footer className={styles.footer}>
            <button
              type="button"
              className={styles.dangerLink}
              disabled={saving}
              onClick={() => setConfirmTrashOpen(true)}
            >
              ゴミ箱に移動
            </button>
            <div className={styles.footerRight}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={closeDialog}
                disabled={saving}
              >
                キャンセル
              </button>
              <button type="submit" className={styles.primaryButton} disabled={saving || changed}>
                保存
              </button>
            </div>
          </footer>
        </form>
      </div>

      {pendingSecretPatch && (
        <ConfirmDialog
          browse={store.browse}
          overlayId={SECRET_CONFIRM_OVERLAY_ID}
          title="シークレットを変更"
          message={SECRET_CHANGE_CONFIRM_MESSAGE}
          confirmLabel="変更する"
          danger={true}
          onConfirm={() => {
            const patch = pendingSecretPatch;
            setPendingSecretPatch(null);
            void commit(patch);
          }}
          onCancel={() => setPendingSecretPatch(null)}
        />
      )}

      {confirmTrashOpen && (
        <ConfirmDialog
          browse={store.browse}
          overlayId={TRASH_CONFIRM_OVERLAY_ID}
          title="ゴミ箱に移動"
          message={formatTrashConfirmMessage([{ kind: 'entry', name: entry.name }], 1)}
          confirmLabel="ゴミ箱に移動"
          danger={true}
          onConfirm={() => {
            setConfirmTrashOpen(false);
            void commit(null);
          }}
          onCancel={() => setConfirmTrashOpen(false)}
        />
      )}
    </Modal>
  );
}

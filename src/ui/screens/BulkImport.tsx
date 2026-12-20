import { Modal } from '../dialogs/Modal';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import {
  buildBulkImportOp,
  formatLocalDate,
  parseBulkText,
  selectBulkTargetRows,
} from '../../core/bulkImport';
import { countEntries } from '../../core/tree';
import { ROOT_ID, type Vault } from '../../core/types';
import { logger } from '../../logging/logger';
import { treeErrorMessage } from '../edit/messages';
import {
  DISCARDED_IMPORT_MESSAGE,
  importErrorMessage,
  STEAM_BLIZZARD_NOTICE,
} from '../importMessages';
import { errorMessage as storeErrorMessage, type PanelStore } from '../store';
import styles from './BulkImport.module.css';

export const BULK_IMPORT_OVERLAY_ID = 'bulk-import';

export interface BulkImportProps {
  store: PanelStore;
  vault: Vault;
  onClose: () => void;
}

export function BulkImport({ store, vault, onClose }: BulkImportProps) {
  const result = useStore(store.browse, (s) => s.bulkImportResult);
  const [inputText, setInputText] = useState('');
  const [perIssuerFolders, setPerIssuerFolders] = useState(true);
  const [includeDuplicates, setIncludeDuplicates] = useState(false);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const inputRevision = useRef(0);
  const activeRef = useRef(true);

  useEffect(() => {
    activeRef.current = true;
    const offLock = store.onLock(() => {
      activeRef.current = false;
      setInputText('');
      setErrorMessage(null);
    });
    return () => {
      activeRef.current = false;
      offLock();
    };
  }, [store]);

  const handleClose = useCallback(() => {
    if (submitting.current) return false;
    setInputText('');
    setErrorMessage(null);
    onClose();
  }, [onClose]);

  const handleCloseRef = useRef(handleClose);
  useEffect(() => {
    handleCloseRef.current = handleClose;
  });

  useEffect(() => {
    store.browse.getState().pushOverlay({
      id: BULK_IMPORT_OVERLAY_ID,
      onClose: () => handleCloseRef.current(),
    });
    return () => {
      store.browse.getState().removeOverlay(BULK_IMPORT_OVERLAY_ID);
    };
  }, [store]);

  const targetCount = useMemo(
    () => (result ? selectBulkTargetRows(result.rows, includeDuplicates).length : 0),
    [result, includeDuplicates],
  );

  const handleParseText = () => {
    if (inputText.trim().length === 0) return;
    inputRevision.current++;
    const parsed = parseBulkText(inputText, vault);
    store.browse.getState().setBulkImportResult(parsed);
    setInputText('');
    setErrorMessage(null);
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const revision = ++inputRevision.current;
    store.browse.setState({ bulkImportResult: null });
    setErrorMessage(null);
    try {
      const content = await file.text();
      const current = store.getSnapshot().vault;
      if (
        !activeRef.current ||
        submitting.current ||
        revision !== inputRevision.current ||
        !current
      )
        return;
      const parsed = parseBulkText(content, current);
      store.browse.getState().setBulkImportResult(parsed);
      setInputText('');
      setErrorMessage(null);
    } catch (error) {
      logger.error(error);
      if (activeRef.current && revision === inputRevision.current) {
        setErrorMessage('ファイルを読み込めませんでした');
      }
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleImport = async () => {
    if (!result || targetCount === 0 || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setErrorMessage(null);
    try {
      const op = buildBulkImportOp(result.rows, {
        perIssuerFolders,
        includeDuplicates,
        today: formatLocalDate(new Date()),
      });
      let importedCount = 0;
      const res = await store.repo.mutate((current) => {
        const next = op(current);
        if (next.ok) {
          importedCount = countEntries(next.value, ROOT_ID) - countEntries(current, ROOT_ID);
        }
        return next;
      });
      if (!res.ok) {
        logger.error(`Bulk import save failed: ${res.error.code}`);
      }
      if (
        !activeRef.current ||
        store.getSnapshot().status !== 'unlocked' ||
        store.browse.getState().bulkImportResult !== result
      ) {
        if (res.ok) {
          // 保存自体は成功しているため、ロックと重なった場合の「破棄した」警告を取り下げる。
          const snap = store.getSnapshot();
          if (snap.status !== 'unlocked' && snap.importWarning === DISCARDED_IMPORT_MESSAGE) {
            store.dismissImportWarning();
          }
        }
        return;
      }
      if (!res.ok) {
        setErrorMessage(treeErrorMessage(res.error.code));
        return;
      }

      const browseState = store.browse.getState();
      browseState.closeBulkImport();
      browseState.openFolder(ROOT_ID, store.getSnapshot().vault);
      browseState.showToast({
        message: `${importedCount}件を取り込みました`,
        tone: 'default',
      });
    } catch (error) {
      logger.error(error);
      if (activeRef.current && store.getSnapshot().status === 'unlocked') {
        setErrorMessage(storeErrorMessage(error, '取り込みに失敗しました。もう一度お試しください'));
      }
    } finally {
      submitting.current = false;
      if (activeRef.current) {
        setSaving(false);
      }
    }
  };

  return (
    <Modal browse={store.browse} className={styles.screen} label="一括取り込み">
      <header className={styles.header}>
        <button
          type="button"
          className={styles.backButton}
          aria-label="戻る"
          onClick={handleClose}
          disabled={saving}
        >
          ← 戻る
        </button>
        <h1 className={styles.title}>一括取り込み</h1>
      </header>

      <div className={styles.body} inert={saving}>
        <p className={styles.notice} role="note">
          {STEAM_BLIZZARD_NOTICE}
        </p>

        <div className={styles.inputSection}>
          <label className={styles.label} htmlFor="bulk-import-input">
            otpauth URI 一覧（1行に1件）
          </label>
          <textarea
            id="bulk-import-input"
            className={styles.textarea}
            rows={5}
            value={inputText}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            placeholder="otpauth://totp/..."
            onChange={(event) => {
              inputRevision.current++;
              setInputText(event.target.value);
              setErrorMessage(null);
              store.browse.setState({
                bulkImportResult: null,
                hasImportDraft: !!event.target.value.trim(),
              });
            }}
          />
          <div className={styles.inputActions}>
            <label className={styles.fileButton}>
              .txt ファイルを選択
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,text/plain"
                className={styles.hiddenFileInput}
                onChange={handleFileChange}
              />
            </label>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={inputText.trim().length === 0}
              onClick={handleParseText}
            >
              読み込む
            </button>
          </div>
        </div>

        {result && (
          <div className={styles.previewSection} data-testid="bulk-preview">
            <div className={styles.counts} data-testid="bulk-counts">
              <span>取り込み可: {result.counts.ready}件</span>
              <span>重複: {result.counts.duplicate}件</span>
              <span>エラー: {result.counts.error}件</span>
            </div>

            <div className={styles.options}>
              <label className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={perIssuerFolders}
                  onChange={(event) => setPerIssuerFolders(event.target.checked)}
                />
                <span>issuer ごとにサービスフォルダを作る</span>
              </label>

              <label className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={includeDuplicates}
                  onChange={(event) => setIncludeDuplicates(event.target.checked)}
                />
                <span>重複も取り込む</span>
              </label>
            </div>

            <div className={styles.tableWrapper}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>行</th>
                    <th>issuer</th>
                    <th>account</th>
                    <th>状態</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row) => (
                    <tr key={`${row.line}-${row.status}`}>
                      <td>{row.line}</td>
                      <td>{row.issuer}</td>
                      <td>{row.account}</td>
                      <td>
                        {row.status === 'ready' && (
                          <span className={styles.statusReady}>取り込み可</span>
                        )}
                        {row.status === 'duplicate' && (
                          <span className={styles.statusDuplicate}>重複</span>
                        )}
                        {row.status === 'error' && (
                          <span className={styles.statusError}>
                            エラー: {importErrorMessage(row.reasonCode)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {errorMessage && (
          <p className={styles.error} role="alert" data-testid="bulk-error">
            {errorMessage}
          </p>
        )}
      </div>

      <footer className={styles.footer}>
        <button
          type="button"
          className={styles.secondaryButton}
          onClick={handleClose}
          disabled={saving}
        >
          キャンセル
        </button>
        <button
          type="button"
          className={styles.primaryButton}
          disabled={!result || targetCount === 0 || saving}
          onClick={handleImport}
        >
          取り込む
        </button>
      </footer>
    </Modal>
  );
}

import { IconButton } from '../components/IconButton';
import { Modal } from './Modal';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { findDuplicateEntry } from '../../core/duplicates';
import {
  computeImportDefaults,
  findMatchingFolder,
  listChildFolders,
  listRootFolders,
  type FolderChoice,
} from '../../core/importDefaults';
import { applyImport } from '../../core/importOp';
import { parsePeriodInput } from '../../core/otpParams';
import { secondsRemaining } from '../../core/totp';
import { logger } from '../../logging/logger';
import { folderDepth, getPath } from '../../core/tree';
import {
  ROOT_ID,
  type Algorithm,
  type EntryNode,
  type FolderNode,
  type NodeId,
  type OtpParams,
} from '../../core/types';
import { createCodeCache } from '../codeCache';
import { focusable, isFocusLost } from '../focus';
import { CodeDisplay } from '../components/CodeDisplay';
import {
  formatDuplicateEntryWarning,
  SUPERSEDED_SAVE_FAILED_MESSAGE,
  TARGET_NOT_FOUND_MESSAGE,
} from '../importMessages';
import type { ImportRequest, PanelStore } from '../store';
import { FolderPicker } from './FolderPicker';
import styles from './ImportDialog.module.css';

export const IMPORT_DIALOG_OVERLAY_ID = 'import-dialog';

const EMPTY_PATH: readonly string[] = [];
const NOOP = () => {};

// 既定値・ピッカーで選んだ ID は、他のウィンドウで削除されても名前で引き直さない。
function resolveFolder(input: FolderChoice, candidates: FolderNode[]): FolderChoice {
  if (input.kind !== 'new') return input;
  const name = input.name.trim();
  if (!name) return { kind: 'none' };
  const match = findMatchingFolder(candidates, name);
  return match ? { kind: 'existing', id: match.id, name: match.name } : { kind: 'new', name };
}

export interface ImportDialogProps {
  store: PanelStore;
  request: ImportRequest;
  fallback?: () => HTMLElement | null;
}

export function ImportDialog({ store, request, fallback }: ImportDialogProps) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const vault = snapshot.vault;
  const [serviceLabel, envLabel, roleLabel] = snapshot.settings.levelLabels;

  const serviceListId = useId();
  const envListId = useId();

  // ダイアログ専用の一時コード・鍵キャッシュ（閉じるときとロック時に破棄する）
  const tempCodeCache = useMemo(() => createCodeCache(), []);
  useEffect(() => {
    const offLock = store.onLock(() => tempCodeCache.clear());
    return () => {
      offLock();
      tempCodeCache.clear();
    };
  }, [store, tempCodeCache]);

  // 開いた時点で初期値と重複を1回だけ計算する
  const initialData = useMemo(() => {
    if (!vault) {
      return {
        defaults: {
          service: { kind: 'none' } as FolderChoice,
          env: { kind: 'none' } as FolderChoice,
          deepFolderId: null as NodeId | null,
          deepFolderPath: null as string[] | null,
          roleName: request.account?.trim() ?? '',
        },
        duplicate: null,
      };
    }
    return {
      defaults: computeImportDefaults(vault, {
        openedAt: request.openedAt,
        issuer: request.issuer,
        account: request.account,
        source: request.source,
      }),
      duplicate: findDuplicateEntry(vault, request.otp.secret),
    };
    // request が切り替わったときだけ初期計算を行う（ユーザー入力を優先するため vault 更新では再計算しない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  const [serviceInput, setServiceInput] = useState(initialData.defaults.service);
  const [envInput, setEnvInput] = useState(initialData.defaults.env);
  const [deepFolderId, setDeepFolderId] = useState<NodeId | null>(
    initialData.defaults.deepFolderId,
  );
  const [roleName, setRoleName] = useState(initialData.defaults.roleName);
  const [issuer, setIssuer] = useState(request.issuer ?? '');
  const [account, setAccount] = useState(request.account ?? '');
  const [algorithm, setAlgorithm] = useState<Algorithm>(request.otp.algorithm);
  const [digits, setDigits] = useState<6 | 7 | 8>(request.otp.digits);
  const [periodText, setPeriodText] = useState(String(request.otp.period));
  const [note, setNote] = useState('');

  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);

  const duplicate = initialData.duplicate;

  const handleCancel = useCallback(() => {
    if (submitting.current) return false;
    tempCodeCache.clear();
    store.browse.getState().clearPendingImport();
  }, [store, tempCodeCache]);

  const handleCancelRef = useRef(handleCancel);
  useEffect(() => {
    handleCancelRef.current = handleCancel;
  });

  useEffect(() => {
    store.browse.getState().pushOverlay({
      id: IMPORT_DIALOG_OVERLAY_ID,
      onClose: () => handleCancelRef.current(),
    });
    return () => {
      store.browse.getState().removeOverlay(IMPORT_DIALOG_OVERLAY_ID);
    };
  }, [store]);

  const nowMs = useSyncExternalStore(store.clock.subscribe, () => store.clock.getState().nowMs);

  const validatedPeriod = parsePeriodInput(periodText);
  const isPeriodValid = validatedPeriod !== null;
  const parsedPeriod = validatedPeriod ?? request.otp.period;

  const previewOtp = useMemo<OtpParams>(
    () => ({
      secret: request.otp.secret,
      algorithm,
      digits,
      period: parsedPeriod,
    }),
    [request.otp.secret, algorithm, digits, parsedPeriod],
  );

  const previewEntry = useMemo<EntryNode>(
    () => ({
      id: '__import_preview__',
      kind: 'entry',
      parentId: ROOT_ID,
      name: roleName.trim() || roleLabel,
      otp: previewOtp,
      createdAt: 0,
      updatedAt: 0,
    }),
    [previewOtp, roleName, roleLabel],
  );

  const serviceCandidates = useMemo(() => (vault ? listRootFolders(vault) : []), [vault]);
  const serviceChoice = useMemo(
    () => resolveFolder(serviceInput, serviceCandidates),
    [serviceInput, serviceCandidates],
  );

  const envDisabled = serviceChoice.kind === 'none';
  const envCandidates = useMemo(
    () =>
      vault && serviceChoice.kind === 'existing' ? listChildFolders(vault, serviceChoice.id) : [],
    [vault, serviceChoice],
  );
  const envChoice = useMemo<FolderChoice>(
    () => (envDisabled ? { kind: 'none' } : resolveFolder(envInput, envCandidates)),
    [envDisabled, envInput, envCandidates],
  );

  const formRef = useRef<HTMLFormElement | null>(null);
  const otherLocationButtonRef = useRef<HTMLButtonElement | null>(null);
  const showDuplicateBanner = Boolean(duplicate && !allowDuplicate);
  const prevShowDuplicateBanner = useRef(showDuplicateBanner);

  useLayoutEffect(() => {
    const wasShown = prevShowDuplicateBanner.current;
    prevShowDuplicateBanner.current = showDuplicateBanner;
    if (!wasShown || showDuplicateBanner) return;
    if (!isFocusLost() || !formRef.current) return;
    focusable(formRef.current)[0]?.focus();
  }, [showDuplicateBanner]);

  if (!vault) return null;

  const deepFolderDisplayPath = (() => {
    if (!deepFolderId) return null;
    const node = vault.nodes[deepFolderId];
    if (!node || node.kind !== 'folder')
      return initialData.defaults.deepFolderPath?.join(' / ') ?? null;
    return [...getPath(vault, deepFolderId), node.name].join(' / ');
  })();

  const currentInitialPickerFolderId: NodeId =
    deepFolderId ??
    (envChoice.kind === 'existing'
      ? envChoice.id
      : serviceChoice.kind === 'existing'
        ? serviceChoice.id
        : ROOT_ID);

  const duplicateBlocked = duplicate !== null && !allowDuplicate;
  const canSave = !saving && !duplicateBlocked && roleName.trim().length > 0 && isPeriodValid;

  const remaining = secondsRemaining(parsedPeriod, nowMs);

  const handleOpenExisting = () => {
    if (!duplicate) return;
    tempCodeCache.clear();
    const browseState = store.browse.getState();
    browseState.clearPendingImport();
    browseState.closeManualImport();
    browseState.openFolder(duplicate.parentId, vault);
    browseState.highlightEntry(duplicate.entryId);
  };

  const handleSelectFolder = (folderId: NodeId) => {
    setPickerOpen(false);
    setSaveError(null);
    if (folderId === ROOT_ID) {
      setDeepFolderId(null);
      setServiceInput({ kind: 'none' });
      setEnvInput({ kind: 'none' });
      return;
    }

    const depth = folderDepth(vault, folderId);
    const node = vault.nodes[folderId];
    if (!node || node.kind !== 'folder') return;

    if (depth === 1) {
      setDeepFolderId(null);
      setServiceInput({ kind: 'existing', id: node.id, name: node.name });
      setEnvInput({ kind: 'none' });
    } else if (depth === 2) {
      const parent = node.parentId ? vault.nodes[node.parentId] : undefined;
      if (parent?.kind !== 'folder') return;
      setDeepFolderId(null);
      setServiceInput({ kind: 'existing', id: parent.id, name: parent.name });
      setEnvInput({ kind: 'existing', id: node.id, name: node.name });
    } else if (depth >= 3) {
      setDeepFolderId(folderId);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave || submitting.current) return;

    submitting.current = true;
    setSaving(true);
    setSaveError(null);
    const notifySupersededFailure = () => {
      if (store.getSnapshot().status === 'unlocked') {
        store.browse.getState().showToast({
          message: SUPERSEDED_SAVE_FAILED_MESSAGE,
          tone: 'error',
          durationMs: 10_000,
        });
      }
    };
    try {
      let outcome: { targetFolderId: NodeId; entryId: NodeId } | null = null;
      const result = await store.repo.mutate((currentVault) => {
        const applied = applyImport(currentVault, {
          destination: deepFolderId
            ? { kind: 'folder', folderId: deepFolderId }
            : { kind: 'service-env', service: serviceChoice, env: envChoice },
          name: roleName.trim(),
          otp: previewOtp,
          issuer,
          account,
          note,
          sourceOrigin: request.source?.origin,
        });
        if (!applied.ok) return applied;
        outcome = {
          targetFolderId: applied.value.targetFolderId,
          entryId: applied.value.entryId,
        };
        return { ok: true, value: applied.value.vault };
      });

      const isCurrent = store.browse.getState().pendingImport === request;
      if (!result.ok) {
        const { code } = result.error;
        if (code !== 'NOT_FOUND') logger.error(`Import save failed: ${code}`);
        if (!isCurrent) {
          notifySupersededFailure();
          return;
        }
        if (code === 'NOT_FOUND') {
          setSaveError(TARGET_NOT_FOUND_MESSAGE);
        } else {
          setSaveError('保存に失敗しました。もう一度お試しください');
        }
        return;
      }

      tempCodeCache.clear();
      if (!isCurrent) return;
      const browseState = store.browse.getState();
      browseState.clearPendingImport();
      browseState.closeManualImport();
      if (outcome) {
        const savedOutcome: { targetFolderId: NodeId; entryId: NodeId } = outcome;
        browseState.openFolder(savedOutcome.targetFolderId, store.getSnapshot().vault);
        browseState.highlightEntry(savedOutcome.entryId);
      }
    } catch (error) {
      logger.error(error);
      if (store.browse.getState().pendingImport !== request) {
        notifySupersededFailure();
      } else {
        setSaveError('保存に失敗しました。もう一度お試しください');
      }
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  return (
    <>
      <Modal browse={store.browse} className={styles.backdrop} label="取り込み" fallback={fallback}>
        <div className={styles.dialog}>
          <header className={styles.header}>
            <h2 className={styles.title}>アカウントを取り込む</h2>
            <IconButton
              label="閉じる"
              className="modalClose"
              onClick={handleCancel}
              disabled={saving}
            >
              ×
            </IconButton>
          </header>

          <form ref={formRef} className={styles.form} onSubmit={handleSubmit} inert={saving}>
            <div className={styles.codeCard} data-testid="import-code-preview">
              <div className={styles.codeMeta}>
                <span className={styles.codeLabel}>現在のコード</span>
                <span className={styles.remainingText} data-testid="import-remaining">
                  残り {remaining} 秒
                </span>
              </div>
              <CodeDisplay
                entry={previewEntry}
                path={EMPTY_PATH}
                showNextWithin={0}
                clock={store.clock}
                codeCache={tempCodeCache}
                onCopy={NOOP}
                onCopyNext={NOOP}
              />
            </div>

            {duplicate && !allowDuplicate && (
              <div className={styles.duplicateBanner} role="alert" data-testid="duplicate-warning">
                <p className={styles.duplicateText}>
                  {formatDuplicateEntryWarning(duplicate.displayPath)}
                </p>
                <div className={styles.duplicateActions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => setAllowDuplicate(true)}
                  >
                    両方残す
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={handleOpenExisting}
                  >
                    既存を開く
                  </button>
                  <button type="button" className={styles.secondaryButton} onClick={handleCancel}>
                    キャンセル
                  </button>
                </div>
              </div>
            )}

            {deepFolderId ? (
              <div className={styles.deepTarget} data-testid="import-deep-target">
                <div className={styles.deepTargetRow}>
                  <span className={styles.fieldLabel}>保存先</span>
                  <button
                    ref={otherLocationButtonRef}
                    type="button"
                    className={styles.linkButton}
                    onClick={() => setPickerOpen(true)}
                  >
                    その他の場所…
                  </button>
                </div>
                <p className={styles.deepPath}>{deepFolderDisplayPath}</p>
              </div>
            ) : (
              <>
                <div className={styles.field}>
                  <div className={styles.labelRow}>
                    <label className={styles.fieldLabel} htmlFor="import-service">
                      {serviceLabel}
                    </label>
                    {serviceChoice.kind === 'new' && (
                      <span className={styles.newBadge} data-testid="service-new-badge">
                        新規作成
                      </span>
                    )}
                  </div>
                  <input
                    id="import-service"
                    type="text"
                    list={serviceListId}
                    className={styles.input}
                    value={serviceInput.kind === 'none' ? '' : serviceInput.name}
                    placeholder={`${serviceLabel}（空の場合はルート）`}
                    onChange={(event) => {
                      setServiceInput({ kind: 'new', name: event.target.value });
                      if (envInput.kind === 'existing')
                        setEnvInput({ kind: 'new', name: envInput.name });
                      setSaveError(null);
                    }}
                  />
                  <datalist id={serviceListId}>
                    {serviceCandidates.map((folder) => (
                      <option key={folder.id} value={folder.name} />
                    ))}
                  </datalist>
                </div>

                <div className={styles.field}>
                  <div className={styles.labelRow}>
                    <label className={styles.fieldLabel} htmlFor="import-env">
                      {envLabel}
                    </label>
                    {envChoice.kind === 'new' && (
                      <span className={styles.newBadge} data-testid="env-new-badge">
                        新規作成
                      </span>
                    )}
                  </div>
                  <input
                    id="import-env"
                    type="text"
                    list={envListId}
                    className={styles.input}
                    value={envDisabled || envInput.kind === 'none' ? '' : envInput.name}
                    disabled={envDisabled}
                    placeholder={`${envLabel}（省略可）`}
                    onChange={(event) => {
                      setEnvInput({ kind: 'new', name: event.target.value });
                      setSaveError(null);
                    }}
                  />
                  <datalist id={envListId}>
                    {envCandidates.map((folder) => (
                      <option key={folder.id} value={folder.name} />
                    ))}
                  </datalist>
                </div>

                <div className={styles.otherLocationRow}>
                  <button
                    ref={otherLocationButtonRef}
                    type="button"
                    className={styles.linkButton}
                    onClick={() => setPickerOpen(true)}
                  >
                    その他の場所…
                  </button>
                </div>
              </>
            )}

            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="import-role">
                {roleLabel}
              </label>
              <input
                id="import-role"
                type="text"
                className={styles.input}
                value={roleName}
                placeholder={roleLabel}
                required
                onChange={(event) => setRoleName(event.target.value)}
              />
            </div>

            <details className={styles.details}>
              <summary className={styles.detailsSummary}>詳細</summary>
              <div className={styles.detailsBody}>
                <div className={styles.field}>
                  <label className={styles.fieldLabel} htmlFor="import-issuer">
                    issuer
                  </label>
                  <input
                    id="import-issuer"
                    type="text"
                    className={styles.input}
                    value={issuer}
                    onChange={(event) => setIssuer(event.target.value)}
                  />
                </div>

                <div className={styles.field}>
                  <label className={styles.fieldLabel} htmlFor="import-account">
                    account
                  </label>
                  <input
                    id="import-account"
                    type="text"
                    className={styles.input}
                    value={account}
                    onChange={(event) => setAccount(event.target.value)}
                  />
                </div>

                <div className={styles.paramGrid}>
                  <div className={styles.field}>
                    <label className={styles.fieldLabel} htmlFor="import-algorithm">
                      アルゴリズム
                    </label>
                    <select
                      id="import-algorithm"
                      className={styles.select}
                      value={algorithm}
                      onChange={(event) => setAlgorithm(event.target.value as Algorithm)}
                    >
                      <option value="SHA1">SHA1</option>
                      <option value="SHA256">SHA256</option>
                      <option value="SHA512">SHA512</option>
                    </select>
                  </div>

                  <div className={styles.field}>
                    <label className={styles.fieldLabel} htmlFor="import-digits">
                      桁数
                    </label>
                    <select
                      id="import-digits"
                      className={styles.select}
                      value={digits}
                      onChange={(event) => setDigits(Number(event.target.value) as 6 | 7 | 8)}
                    >
                      <option value={6}>6</option>
                      <option value={7}>7</option>
                      <option value={8}>8</option>
                    </select>
                  </div>

                  <div className={styles.field}>
                    <label className={styles.fieldLabel} htmlFor="import-period">
                      周期（秒）
                    </label>
                    <input
                      id="import-period"
                      type="number"
                      min={1}
                      step={1}
                      className={styles.input}
                      value={periodText}
                      aria-invalid={!isPeriodValid}
                      onChange={(event) => setPeriodText(event.target.value)}
                    />
                  </div>
                </div>

                {!isPeriodValid && (
                  <p className={styles.error} role="alert" data-testid="period-error">
                    周期は1以上の整数で入力してください
                  </p>
                )}

                <div className={styles.field}>
                  <label className={styles.fieldLabel} htmlFor="import-note">
                    メモ
                  </label>
                  <textarea
                    id="import-note"
                    className={styles.noteArea}
                    rows={2}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
              </div>
            </details>

            {saveError && (
              <p className={styles.error} role="alert" data-testid="import-save-error">
                {saveError}
              </p>
            )}

            <footer className={styles.footer}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={handleCancel}
                disabled={saving}
              >
                キャンセル
              </button>
              <button type="submit" className={styles.primaryButton} disabled={!canSave}>
                保存
              </button>
            </footer>
          </form>
        </div>
      </Modal>

      {pickerOpen && (
        <FolderPicker
          store={store}
          initialFolderId={currentInitialPickerFolderId}
          placement={{ kind: 'entry' }}
          fallback={() => otherLocationButtonRef.current}
          onSelect={handleSelectFolder}
          onCancel={() => setPickerOpen(false)}
        />
      )}
    </>
  );
}

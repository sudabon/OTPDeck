import { useLayoutEffect, useRef, useState } from 'react';
import { localDate } from '../../core/exportLabel';
import { mergeBackupAsFolder, mergeBackupAtRoot, needsRootRestore } from '../../core/restore';
import { isOnTree, countEntries } from '../../core/tree';
import { ROOT_ID, type FolderNode, type Vault } from '../../core/types';
import { buildUriList } from '../../core/uriList';
import { readBackupForRestore, encryptBackup } from '../../crypto/backupCrypto';
import { logger } from '../../logging/logger';
import { ConfirmDialog } from '../dialogs/ConfirmDialog';
import { ExportFrame } from '../dialogs/ExportFrame';
import { ExportPrompt, prompts } from '../dialogs/ExportPrompt';
import { saveBlob } from '../download';
import { sameIgnoringUsage } from '../edit/undoSnapshot';
import { errorMessage, type PanelStore } from '../store';

const errors = {
  NOT_BACKUP: 'TOTP Tree のバックアップファイルではありません',
  UNSUPPORTED_VERSION:
    'このバックアップのバージョンには対応していません。拡張機能の更新を確認してください。',
  CORRUPTED_BACKUP: 'バックアップファイルが壊れています',
  DECRYPT_FAILED: 'パスワードが違うか、ファイルが壊れています',
  INVALID_CONTENT: 'バックアップの内容を読み込めませんでした',
  UNEXPECTED_ERROR:
    'バックアップの読み込み中に予期しないエラーが発生しました。もう一度お試しください。',
  DEPTH_EXCEEDED:
    'このバックアップには3段目のフォルダがあるため、追加すると階層の上限（3段）を超えます',
};
function counts(v: Vault) {
  const nodes = Object.values(v.nodes).filter((n) => n.id !== ROOT_ID);
  const entries = nodes.filter((n) => n.kind === 'entry').length;
  const trash = nodes.filter((n) => !isOnTree(v, n.id)).length;
  return { entries, folders: nodes.length - entries, trash };
}
type Replacement = { confirmedVault: Vault };
type Step =
  | 'home'
  | 'encrypt'
  | 'restore'
  | 'warn'
  | 'confirm'
  | 'reconfirm'
  | 'confirmRoot'
  | 'list'
  | 'backup'
  | Replacement;
export function Backup({ store, vault }: { store: PanelStore; vault: Vault }) {
  const [step, setStep] = useState<Step>('home');
  const [file, setFile] = useState<File>();
  const [data, setData] = useState<Vault>();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(true);
  const saving = useRef(false);
  const browse = store.browse.getState();
  const summary = data ? counts(data) : null;
  useLayoutEffect(() => {
    active.current = true;
    const off = store.onLock(() => {
      active.current = false;
      setPassword('');
      setRepeat('');
      setData(undefined);
      setFile(undefined);
      setStep('home');
    });
    return () => {
      active.current = false;
      off();
    };
  }, [store]);
  function close(): boolean {
    if (saving.current) return false;
    active.current = false;
    store.browse.setState({ backupOpen: false });
    return true;
  }
  async function run(action: () => Promise<void>) {
    if (!active.current || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (error) {
      logger.error(error);
      if (active.current) setError(errorMessage(error));
    } finally {
      saving.current = false;
      if (active.current) setBusy(false);
    }
  }
  function submit() {
    if (step === 'encrypt') {
      if ([...password].length < 8) {
        setError('8文字以上で入力してください');
        return;
      }
      if (password !== repeat) {
        setError('パスワードが一致しません');
        return;
      }
    }
    setPassword('');
    setRepeat('');
    void run(async () => {
      if (step === 'encrypt') {
        const backup = await encryptBackup(vault, password, { iterations: store.iterations });
        if (!active.current) return;
        saveBlob(
          new Blob([JSON.stringify(backup)], { type: 'application/json' }),
          'totp-tree-backup-' + localDate(new Date()).compact + '.json',
        );
        browse.showToast({ message: '暗号化バックアップのダウンロードを開始しました' });
        setStep('home');
      } else if (file) {
        const text = await file.text();
        if (!active.current) return;
        const result = await readBackupForRestore(text, password);
        if (!active.current) return;
        if (!result.ok) {
          setError(errors[result.error]);
          return;
        }
        setFile(undefined);
        setData(result.value);
      }
    });
  }
  function restore(backup: Vault, mode: Replacement | 'folder' | 'root') {
    return run(async () => {
      const replacing = typeof mode === 'object';
      if (!replacing) await store.flushLastUsed();
      if (!active.current) return;
      const now = Date.now();
      const folderName = '復元 ' + localDate(new Date(now)).day;
      const options = { now, newId: () => crypto.randomUUID() };
      const result = await store.repo.mutate<'DEPTH_EXCEEDED' | 'OUTDATED'>((current) => {
        if (replacing) {
          if (!sameIgnoringUsage(current, mode.confirmedVault))
            return { ok: false, error: 'OUTDATED' };
          return { ok: true, value: backup };
        }
        if (mode === 'root')
          return { ok: true, value: mergeBackupAtRoot(current, backup, options) };
        return mergeBackupAsFolder(current, backup, { ...options, folderName });
      });
      if (!active.current) return;
      if (!result.ok) {
        if (result.error === 'OUTDATED') setStep('reconfirm');
        else setError(errors[result.error]);
        return;
      }
      const root = result.value.nodes[ROOT_ID] as FolderNode;
      browse.reset();
      browse.refreshRecentSnapshot(result.value);
      if (mode === 'folder') browse.openFolder(root.children.at(-1)!, result.value);
      const destination = mode === 'root' ? 'ホーム直下' : '「' + folderName + '」';
      browse.showToast({
        message: replacing
          ? 'バックアップから復元しました'
          : countEntries(backup, ROOT_ID) + '件のエントリを' + destination + 'に追加しました',
      });
    });
  }
  const encrypt = step === 'encrypt';
  const view = data ? 'summary' : encrypt ? 'encrypt' : step === 'restore' ? 'restore' : 'home';
  return (
    <>
      <ExportFrame store={store} title="バックアップ" close={close} screen={!busy && view}>
        {!data && step !== 'restore' && !encrypt && (
          <>
            <button data-initial-focus disabled={busy} onClick={() => setStep('backup')}>
              {prompts.backup}
            </button>
            <button disabled={busy} onClick={() => setStep('restore')}>
              バックアップから復元
            </button>
            <button disabled={busy} onClick={() => setStep('warn')}>
              {prompts.list}
            </button>
          </>
        )}
        {step === 'restore' && !data && (
          <label>
            バックアップファイル
            <input
              type="file"
              accept=".json,application/json"
              disabled={busy}
              onChange={(e) => {
                setFile(e.target.files?.[0]);
                setError('');
                setPassword('');
              }}
            />
          </label>
        )}
        {(encrypt || file) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <label>
              バックアップ用パスワード
              <input
                type="password"
                data-initial-focus={file ? '' : undefined}
                autoComplete={encrypt ? 'new-password' : 'current-password'}
                value={password}
                disabled={busy}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            {encrypt && (
              <>
                <label>
                  バックアップ用パスワード（確認）
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={repeat}
                    disabled={busy}
                    onChange={(e) => setRepeat(e.target.value)}
                  />
                </label>
                <p>このパスワードを忘れるとバックアップを復元できません</p>
              </>
            )}
            <button disabled={busy || (!encrypt && !password)}>
              {encrypt ? '書き出す' : '読み込む'}
            </button>
          </form>
        )}
        {data && summary && (
          <>
            <p>
              フォルダ {summary.folders} 件・エントリ {summary.entries} 件（うちゴミ箱{' '}
              {summary.trash} 件）
            </p>
            <footer>
              <button data-initial-focus disabled={busy} onClick={() => setStep('confirm')}>
                置き換え
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  if (needsRootRestore(data)) setStep('confirmRoot');
                  else void restore(data, 'folder');
                }}
              >
                追加
              </button>
            </footer>
          </>
        )}
        {busy && <progress aria-label="処理中" />}
        {error && <p role="alert">{error}</p>}
      </ExportFrame>
      {step === 'warn' && (
        <ConfirmDialog
          browse={store.browse}
          overlayId="uri-warning"
          title="平文で書き出します"
          message="このファイルにはすべてのシークレットが平文で含まれます。ファイルを手に入れた人は誰でもコードを生成できます。移行が終わったら削除してください"
          confirmLabel="続ける"
          onCancel={() => setStep('home')}
          onConfirm={() => setStep('list')}
        />
      )}
      {step === 'confirmRoot' && data && (
        <ConfirmDialog
          browse={store.browse}
          overlayId="restore-root"
          title="ホーム直下に追加しますか？"
          message="このバックアップには3段目のフォルダがあります。階層を保つため、復元フォルダを作らずにホーム直下に追加します。同名の項目も上書きせず、別の項目として追加します。ゴミ箱の項目は追加しません。"
          confirmLabel="ホーム直下に追加"
          onCancel={() => setStep('restore')}
          onConfirm={() => {
            setStep('restore');
            void restore(data, 'root');
          }}
        />
      )}
      {(step === 'confirm' || step === 'reconfirm') && summary && (
        <ConfirmDialog
          browse={store.browse}
          overlayId="replace"
          title="ボールトの置き換え"
          message={
            (step === 'reconfirm' ? 'ボールトが変更されました。もう一度確認してください。' : '') +
            `現在のエントリ${counts(vault).entries}件（ゴミ箱を含む）が失われ、バックアップの${summary.entries}件に置き換わります。先に現在のボールトのバックアップを書き出すことをおすすめします`
          }
          confirmLabel="続ける"
          danger
          onCancel={() => setStep('restore')}
          onConfirm={() => setStep({ confirmedVault: vault })}
        />
      )}
      {(step === 'backup' || typeof step === 'object' || step === 'list') && (
        <ExportPrompt
          store={store}
          action={typeof step === 'object' ? 'replace' : step}
          onCancel={() => setStep(data ? 'restore' : 'home')}
          onConfirm={() => {
            setError('');
            if (step === 'backup') {
              setStep('encrypt');
              return;
            }
            if (step === 'list') {
              saveBlob(
                new Blob([buildUriList(vault)], { type: 'text/plain;charset=utf-8' }),
                'totp-tree-otpauth-' + localDate(new Date()).compact + '.txt',
              );
              setStep('home');
              return;
            }
            setStep('restore');
            if (data) return restore(data, step);
          }}
        />
      )}
    </>
  );
}

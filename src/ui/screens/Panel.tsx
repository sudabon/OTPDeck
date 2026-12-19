import { Component, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { logger } from '../../logging/logger';
import { QrCaptureBanner } from '../components/QrCaptureBanner';
import { useTopModal } from '../dialogs/Modal';
import type { QrCaptureController } from '../qrCapture';
import { LOCK_FAILED_MESSAGE, type PanelStore } from '../store';
import { Browse } from './Browse';
import { PasswordForm } from './PasswordForm';
import styles from './panel.module.css';

export class PanelErrorBoundary extends Component<
  { store: PanelStore; children: ReactNode },
  { failed: boolean; lockFailed: boolean }
> {
  state = { failed: false, lockFailed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  private async lockAndRetry() {
    try {
      await this.props.store.lockNow();
      this.setState({ failed: false, lockFailed: false });
    } catch (error) {
      logger.error(error);
      this.setState({ lockFailed: true });
    }
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className={styles.panel}>
        <p role="alert">
          {this.state.lockFailed ? LOCK_FAILED_MESSAGE : '画面を表示できませんでした。'}
        </p>
        <button type="button" onClick={() => void this.lockAndRetry()}>
          ロックして再試行
        </button>
      </main>
    );
  }
}

export function Panel({ store, qr }: { store: PanelStore; qr?: QrCaptureController }) {
  const { status, notice, clipboardWarning, importWarning, settingsReadFailed } =
    useSyncExternalStore(store.subscribe, store.getSnapshot);
  const topModal = useTopModal(store.browse);
  const warningBanners = (clipboardWarning || importWarning) && (
    <>
      {clipboardWarning && (
        <div className={styles.clipboardWarning} role="alert">
          <span>{clipboardWarning}</span>
          <button
            type="button"
            aria-label="自動消去の警告を閉じる"
            onClick={() => void store.dismissClipboardWarning()}
          >
            閉じる
          </button>
        </div>
      )}
      {importWarning && (
        <div className={styles.clipboardWarning} role="alert" data-testid="import-warning">
          <span>{importWarning}</span>
          <button
            type="button"
            aria-label="取り込みの警告を閉じる"
            onClick={() => store.dismissImportWarning()}
          >
            閉じる
          </button>
        </div>
      )}
    </>
  );

  // ロック中なども含め、ファイルドロップで拡張ページが遷移しないように既定動作を抑止する
  useEffect(() => {
    const prevent = (event: DragEvent) => {
      event.preventDefault();
    };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  const headerActions = useMemo(
    () => (qr ? { onQrCapture: () => void qr.startFromButton() } : undefined),
    [qr],
  );

  return (
    <div className={styles.root}>
      {topModal && warningBanners
        ? createPortal(<div className={styles.modalBanners}>{warningBanners}</div>, topModal)
        : warningBanners}
      {settingsReadFailed && (
        <div className={styles.clipboardWarning} role="alert">
          <span>
            設定を読み込めませんでした。表示中の設定は保存された値と異なる場合があります。
          </span>
          <button type="button" onClick={() => void store.loadSettings()}>
            設定を再読込
          </button>
        </div>
      )}
      {qr && <QrCaptureBanner qr={qr} locked={status !== 'unlocked'} />}
      <div className={styles.screen}>
        {status === 'unlocked' ? (
          <Browse store={store} headerActions={headerActions} />
        ) : (
          <main className={styles.panel}>
            <div className={styles.content}>
              {notice && <p role="status">{notice}</p>}
              {status === 'loading' && <p role="status">読み込み中…</p>}
              {status === 'error' && (
                <button type="button" onClick={() => void store.initialize()}>
                  再試行
                </button>
              )}
              {status === 'unsupported' && (
                <p role="alert">このボールトの形式には対応していません。</p>
              )}
              {status === 'setup' && <PasswordForm mode="setup" submit={store.setup} />}
              {status === 'locked' && <PasswordForm mode="unlock" submit={store.unlock} />}
              {(status === 'locked' || status === 'unsupported') && (
                <details className={styles.recovery}>
                  <summary>バックアップから復元する手順</summary>
                  <ol>
                    <li>
                      今の環境を残し、別の Chrome プロファイルに TOTP Tree をインストールします。
                    </li>
                    <li>新しいマスターパスワードで空のボールトを作成します。</li>
                    <li>「メニュー」→「バックアップ」→「バックアップから復元」を選びます。</li>
                    <li>
                      バックアップファイルを選び、バックアップ用パスワードで読み込んで「置き換え」を選びます。
                    </li>
                  </ol>
                </details>
              )}
            </div>
          </main>
        )}
      </div>
    </div>
  );
}

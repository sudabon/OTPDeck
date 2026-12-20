import { useEffect, useRef, useState } from 'react';
import { parseSettingInput, type SettingInputKey } from '../../core/settingsInput';
import { logger } from '../../logging/logger';
import {
  NO_INVALID_SETTINGS,
  type InvalidSettings,
  type Settings as Values,
} from '../../storage/settings';
import type { PanelStore } from '../store';
import { useInitialFocus } from '../focus';
import { PasswordForm } from './PasswordForm';
import panel from './panel.module.css';
import styles from './Settings.module.css';

const saveError = '設定を保存できませんでした。もう一度お試しください。';
const labels = {
  autoLockMinutes: '自動ロックまでの時間（分）',
  clipboardClearSeconds: 'クリップボードを自動消去するまでの秒数（0 で無効）',
  showNextCodeWithinSeconds: '次のコードを表示する残り秒数（0 で表示しない）',
};

const invalidMessages = {
  autoLockMinutes:
    '保存された自動ロック時間が不正です（安全のため 1 分として扱っています）。1〜1440 の整数を入力してください。',
  lockOnScreenLock:
    '保存された画面ロック設定が不正です（安全のためオンとして扱っています）。オン／オフを切り替え直して保存してください。',
  clipboardClearSeconds: '保存された消去秒数が不正です。0〜600 の整数を入力してください。',
  showNextCodeWithinSeconds:
    '保存された次のコード表示秒数が不正です。0〜30 の整数を入力してください。',
  levelLabels:
    '保存された階層ラベルが不正です（既定のラベルを表示しています）。ラベルを入力し直してください。',
};

function Field({
  store,
  name,
  index,
  saved,
  invalid = false,
  invalidMessage,
  describedById,
}: {
  store: PanelStore;
  name: SettingInputKey;
  index?: number;
  saved: string | number;
  invalid?: boolean;
  invalidMessage?: string;
  describedById?: string;
}) {
  const id = 'setting-' + name + (index ?? '');
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState('');
  const pending = useRef<string | null>(null);
  const hint = name === 'clipboardClearSeconds';
  const warning = error || (invalid && invalidMessage ? invalidMessage : '');

  async function commit() {
    if (draft === undefined || draft === pending.current) return;
    const parsed = parseSettingInput(name, draft);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError('');
    const value = parsed.value;
    if (!invalid && value === saved && pending.current === null) {
      setDraft(undefined);
      return;
    }
    pending.current = draft;
    try {
      await store.saveSetting((current) => {
        if (typeof value === 'number') return { [name]: value };
        const levelLabels: Values['levelLabels'] = [...current.levelLabels];
        levelLabels[index!] = value;
        return { levelLabels };
      });
      setDraft((latest) => (latest === draft ? undefined : latest));
    } catch (error) {
      logger.error(error);
      if (pending.current === draft) setError(saveError);
    } finally {
      if (pending.current === draft) pending.current = null;
    }
  }

  return (
    <div className={styles.field}>
      <label htmlFor={id}>{name === 'levelLabels' ? `${index! + 1}段目` : labels[name]}</label>
      <input
        id={id}
        inputMode={name === 'levelLabels' ? 'text' : 'numeric'}
        value={draft ?? saved}
        onChange={(event) => {
          const raw = event.target.value;
          setDraft(!invalid && raw === String(saved) && pending.current === null ? undefined : raw);
          setError('');
        }}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void commit();
          }
        }}
        aria-invalid={error || invalid ? true : undefined}
        aria-describedby={
          [warning && id + '-error', !warning && invalid && describedById, hint && id + '-hint']
            .filter(Boolean)
            .join(' ') || undefined
        }
      />
      {warning && (
        <p id={id + '-error'} role="alert">
          {warning}
        </p>
      )}
      {hint && (
        <p id={id + '-hint'}>
          指定した秒数が経つとクリップボードを空にします。その間に別の内容をコピーしていた場合も消えます。
        </p>
      )}
    </div>
  );
}

function Shortcuts() {
  const [commands, setCommands] = useState<chrome.commands.Command[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    void chrome.commands.getAll().then(setCommands, (error) => {
      logger.error(error);
      setError('ショートカットを取得できませんでした');
    });
  }, []);
  return (
    <section>
      <h2>ショートカット</h2>
      <dl>
        {['start-qr-capture', 'open-panel'].map((name) => {
          const command = commands.find((item) => item.name === name);
          return (
            command && (
              <div key={name}>
                <dt>{command.description}</dt>
                <dd>
                  <kbd>{command.shortcut || '未設定'}</kbd>
                </dd>
              </div>
            )
          );
        })}
      </dl>
      <p>キーは chrome://extensions/shortcuts で変更できます。</p>
      <button
        type="button"
        onClick={() =>
          void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }).catch((error) => {
            logger.error(error);
            setError('ショートカットの設定を開けませんでした');
          })
        }
      >
        ショートカットを変更
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function Settings({
  store,
  settings,
  page,
  invalidSettings,
  invalidClipboardDelay,
}: {
  store: PanelStore;
  settings: Values;
  page: 'settings' | 'password';
  invalidSettings?: Partial<InvalidSettings>;
  invalidClipboardDelay?: boolean;
}) {
  const [error, setError] = useState('');
  const [pendingLock, setPendingLock] = useState<boolean>();
  const screenRef = useInitialFocus<HTMLElement>(page === 'settings');
  const invalid: InvalidSettings = {
    ...NO_INVALID_SETTINGS,
    ...invalidSettings,
    clipboardClearSeconds: Boolean(invalidSettings?.clipboardClearSeconds ?? invalidClipboardDelay),
  };
  const lockWarning = error || (invalid.lockOnScreenLock ? invalidMessages.lockOnScreenLock : '');
  const back = () => store.browse.setState({ settingsPage: 'settings' });
  if (page === 'password') {
    return (
      <main className={panel.panel}>
        <div className={panel.content}>
          <PasswordForm
            mode="change"
            cancel={back}
            submit={async (password, current) => {
              await store.repo.changePassword(current, password);
              if (store.getSnapshot().status !== 'unlocked') return;
              store.browse.getState().showToast({ message: 'マスターパスワードを変更しました' });
              if (store.browse.getState().settingsPage === 'password') back();
            }}
          />
        </div>
      </main>
    );
  }

  return (
    <main className={styles.settings} ref={screenRef}>
      <header>
        <button type="button" onClick={() => store.browse.setState({ settingsPage: null })}>
          戻る
        </button>
        <h1>設定</h1>
      </header>
      <section>
        <h2>セキュリティ</h2>
        <Field
          store={store}
          name="autoLockMinutes"
          saved={invalid.autoLockMinutes ? '' : settings.autoLockMinutes}
          invalid={invalid.autoLockMinutes}
          invalidMessage={invalidMessages.autoLockMinutes}
        />
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={pendingLock ?? settings.lockOnScreenLock}
            aria-invalid={lockWarning ? true : undefined}
            aria-describedby={lockWarning ? 'setting-lockOnScreenLock-error' : undefined}
            onChange={(event) => {
              const lockOnScreenLock = event.target.checked;
              setError('');
              setPendingLock(lockOnScreenLock);
              void store
                .saveSetting(() => ({ lockOnScreenLock }))
                .catch((error) => {
                  logger.error(error);
                  setError(saveError);
                })
                .finally(() =>
                  setPendingLock((pending) => (pending === lockOnScreenLock ? undefined : pending)),
                );
            }}
          />
          OSの画面ロックで即ロックする
        </label>
        {lockWarning && (
          <p id="setting-lockOnScreenLock-error" role="alert">
            {lockWarning}
          </p>
        )}
        <Field
          store={store}
          name="clipboardClearSeconds"
          saved={invalid.clipboardClearSeconds ? '' : settings.clipboardClearSeconds}
          invalid={invalid.clipboardClearSeconds}
          invalidMessage={invalidMessages.clipboardClearSeconds}
        />
        <button type="button" onClick={() => store.browse.setState({ settingsPage: 'password' })}>
          マスターパスワードを変更
        </button>
      </section>
      <section>
        <h2>表示</h2>
        <Field
          store={store}
          name="showNextCodeWithinSeconds"
          saved={invalid.showNextCodeWithinSeconds ? '' : settings.showNextCodeWithinSeconds}
          invalid={invalid.showNextCodeWithinSeconds}
          invalidMessage={invalidMessages.showNextCodeWithinSeconds}
        />
        <fieldset>
          <legend>階層ラベル</legend>
          {settings.levelLabels.map((saved, index) => (
            <Field
              key={index}
              store={store}
              name="levelLabels"
              index={index}
              saved={saved}
              invalid={invalid.levelLabels}
              describedById="setting-levelLabels-error"
            />
          ))}
          {invalid.levelLabels && (
            <p id="setting-levelLabels-error" role="alert">
              {invalidMessages.levelLabels}
            </p>
          )}
        </fieldset>
      </section>
      <Shortcuts />
    </main>
  );
}

import { useRef, useState, type FormEvent } from 'react';
import { WrongPasswordError } from '../../crypto/vaultCrypto';
import { logger } from '../../logging/logger';
import { errorMessage } from '../store';
import { useInitialFocus } from '../focus';
import styles from './panel.module.css';

interface Props {
  mode: 'setup' | 'unlock' | 'change';
  submit: (password: string, current: string) => Promise<void>;
  cancel?: () => void;
}

const labels = {
  setup: ['ボールトを作成', '作成する'],
  unlock: ['ボールトはロック中です', 'ロック解除'],
  change: ['パスワードを変更', '変更する'],
};

export function PasswordForm({ mode, submit, cancel }: Props) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [current, setCurrent] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const first = useRef<HTMLInputElement>(null);
  const formRef = useInitialFocus<HTMLFormElement>(mode);
  const setting = mode !== 'unlock';
  const changing = mode === 'change';
  const length = [...password].length;
  const short = setting && length < 8;
  const mismatch = setting && password !== confirm;
  const disabled = busy || !password || short || mismatch || (changing && !current);
  const [title, button] = labels[mode];

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setBusy(true);
    setError('');
    try {
      await submit(password, current);
    } catch (error) {
      if (!(error instanceof WrongPasswordError)) logger.error(error);
      setError(errorMessage(error));
      if (changing) setCurrent('');
      else setPassword('');
      first.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} aria-busy={busy}>
      <h1>{title}</h1>
      {mode === 'setup' && (
        <p className={styles.explanation}>
          マスターパスワードを忘れると、ボールトを復旧できません。バックアップをおすすめします。
        </p>
      )}
      {changing && (
        <label>
          現在のパスワード
          <input
            type="password"
            ref={first}
            autoComplete="current-password"
            required
            readOnly={busy}
            value={current}
            onChange={(e) => {
              setCurrent(e.target.value);
              setError('');
            }}
          />
        </label>
      )}
      <label>
        {changing ? '新しいパスワード' : 'マスターパスワード'}
        <input
          type="password"
          ref={changing ? undefined : first}
          required
          readOnly={busy}
          autoComplete={setting ? 'new-password' : 'current-password'}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError('');
          }}
          aria-invalid={short && length > 0}
          aria-describedby={setting ? 'length' : undefined}
        />
      </label>
      {setting && (
        <>
          <p
            id="length"
            className={short && length ? styles.error : styles.hint}
            aria-live="polite"
          >
            {short && '8文字以上で入力してください。'}
            {length < 12 && '12文字以上を推奨します。'}
          </p>
          <label>
            {changing ? '新しいパスワード（確認）' : 'マスターパスワード（確認）'}
            <input
              type="password"
              autoComplete="new-password"
              required
              readOnly={busy}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              aria-invalid={mismatch && !!confirm}
              aria-describedby="match"
            />
          </label>
          <p id="match" className={styles.error} aria-live="polite">
            {mismatch && confirm && 'パスワードが一致しません。'}
          </p>
        </>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <button type="submit" disabled={disabled}>
        {busy && <span aria-hidden="true" className={styles.spinner} />}
        {button}
      </button>
      {cancel && (
        <button type="button" className={styles.secondary} onClick={cancel} disabled={busy}>
          キャンセル
        </button>
      )}
    </form>
  );
}

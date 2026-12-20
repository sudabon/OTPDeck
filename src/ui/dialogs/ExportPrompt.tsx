import { useLayoutEffect, useRef } from 'react';
import type { PanelStore } from '../store';
import { PasswordPromptDialog } from './PasswordPromptDialog';
export const prompts = {
  single: 'QRコードを表示する',
  sequence: 'QRコードを連続表示する',
  print: '印刷用シートを開く',
  backup: '暗号化バックアップを書き出す',
  list: 'otpauth URI 一覧を書き出す',
  replace: 'ボールトを置き換える',
};
export function ExportPrompt({
  store,
  action,
  onConfirm,
  onCancel,
}: {
  store: PanelStore;
  action: keyof typeof prompts;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    const off = store.onLock(() => {
      active.current = false;
    });
    return () => {
      active.current = false;
      off();
    };
  }, [store]);
  const title = prompts[action];
  return (
    <PasswordPromptDialog
      browse={store.browse}
      title={title}
      targetDescription={title + 'には、マスターパスワードを入力してください。'}
      warningMessage={
        action === 'replace'
          ? 'この操作は元に戻せません。'
          : '周囲に人がいないことを確認してください。'
      }
      danger={action === 'replace'}
      confirmLabel="確認"
      verifyPassword={store.verifyPassword}
      onCancel={onCancel}
      onConfirm={() => {
        if (active.current && store.getSnapshot().status === 'unlocked') return onConfirm();
      }}
    />
  );
}

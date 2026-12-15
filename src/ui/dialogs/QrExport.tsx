import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import {
  applyEnvPrefix,
  collectExportTargets,
  defaultLabel,
  envNameFor,
  isNonStandard,
  pngFilename,
  type ExportLabel,
} from '../../core/exportLabel';
import { buildOtpauth } from '../../core/otpauth';
import { getPath, isOnTree } from '../../core/tree';
import type { EntryNode, Vault } from '../../core/types';
import { fitsQr, renderQrPng, renderQrSvg } from '../../qr/render';
import { logger } from '../../logging/logger';
import { scheduleClipboardClear } from '../clipboardClear';
import { saveBlob } from '../download';
import type { PanelStore, QrExportState } from '../store';
import { ConfirmDialog } from './ConfirmDialog';
import { ExportFrame } from './ExportFrame';
import { ExportPrompt } from './ExportPrompt';

const envOption = 'account の先頭に環境名を付ける';
const overflow = 'QRコードの容量を超えています。ラベルを短くしてください。';
function item(v: Vault, e: EntryNode, prefix: boolean, label = defaultLabel(v, e.id)) {
  const issuer = label.issuer.trim();
  const account = applyEnvPrefix(label.account.trim(), prefix ? envNameFor(v, e.id) : '');
  return {
    issuer,
    account,
    path: [...getPath(v, e.id), e.name].join(' / '),
    nonStandard: isNonStandard(e.otp),
    uri: buildOtpauth(e.otp, { issuer, account }),
  };
}

interface Props {
  store: PanelStore;
  vault: Vault;
  close: () => void;
}
export function QrExport({ store, vault, id, close }: Props & { id: string }) {
  const [step, setStep] = useState<'choose' | 'single' | 'sequence' | 'print' | 'options' | 'show'>(
    vault.nodes[id]?.kind === 'entry' ? 'single' : 'choose',
  );
  const [prefix, setPrefix] = useState(false);
  const [error, setError] = useState('');
  const state = useStore(store.browse, (s) => s.qrExport);
  const targets = collectExportTargets(vault, id);
  const enabled = targets.some((e) => envNameFor(vault, e.id));
  const empty = '書き出すエントリがありません';
  if (step === 'show')
    return state ? <Viewer store={store} vault={vault} state={state} close={close} /> : null;
  if (!targets.length)
    return (
      <ExportFrame store={store} title="QRコードで書き出し" close={close}>
        <p>{empty}</p>
      </ExportFrame>
    );
  if (step === 'choose')
    return (
      <ExportFrame store={store} title="配下をQRで書き出し" close={close}>
        <p>{targets.length} 件</p>
        <button onClick={() => setStep('sequence')}>1件ずつ表示</button>
        <button onClick={() => setStep('print')}>印刷用シート</button>
      </ExportFrame>
    );
  if (step === 'options')
    return (
      <ExportFrame store={store} title="印刷用シート" close={close}>
        <label>
          <input
            type="checkbox"
            disabled={!enabled}
            checked={prefix}
            onChange={(e) => {
              setPrefix(e.target.checked);
              setError('');
            }}
          />
          {envOption}
        </label>
        {error && <p role="alert">{error}</p>}
        <button
          onClick={() => {
            const items = targets.map((e) => item(vault, e, prefix));
            const bad = items.filter((i) => !fitsQr(i.uri));
            if (bad.length) {
              setError(overflow + ' ' + bad.map((i) => i.path).join('、'));
              return;
            }
            void store.printJobs.open({ items, exportedAt: Date.now() }).catch((error) => {
              logger.error(error);
              if (store.getSnapshot().status === 'unlocked')
                store.browse
                  .getState()
                  .showToast({ message: '印刷用シートを開けませんでした', tone: 'error' });
            });
            close();
          }}
        >
          印刷用シートを開く
        </button>
      </ExportFrame>
    );
  return (
    <ExportPrompt
      store={store}
      action={step}
      onCancel={close}
      onConfirm={() => {
        if (step === 'print') {
          setStep('options');
          return;
        }
        store.browse.setState({
          qrExport: {
            mode: step,
            targets: targets.map((e) => e.id),
            index: 0,
            labelOverrides: {},
            envPrefix: false,
            deadline: Date.now() + 60000,
          },
        });
        setStep('show');
      }}
    />
  );
}
function Viewer({ store, vault, state, close }: Props & { state: QrExportState }) {
  const { targets, index, deadline, envPrefix, labelOverrides } = state;
  const id = targets[index]!;
  const entry = vault.nodes[id];
  const sequence = state.mode === 'sequence';
  const [confirm, setConfirm] = useState(false);
  const now = useStore(store.clock, (s) => s.nowMs);
  const ref = useRef<HTMLDivElement>(null);
  const valid = entry?.kind === 'entry' && isOnTree(vault, id);
  const label = valid
    ? (labelOverrides[id] ?? defaultLabel(vault, id))
    : { issuer: '', account: '' };
  const current = valid ? item(vault, entry, envPrefix, label) : null;
  const uri = current?.uri ?? '';
  const error = !current?.account ? 'account を入力してください' : !fitsQr(uri) ? overflow : '';
  useLayoutEffect(() => {
    const el = ref.current!;
    el.replaceChildren(...(error ? [] : [renderQrSvg(uri)]));
    return () => el.replaceChildren();
  }, [error, uri]);
  useEffect(() => {
    if (!valid || deadline <= Date.now()) {
      close();
      return;
    }
    const timer = setTimeout(close, deadline - Date.now());
    return () => clearTimeout(timer);
  }, [close, deadline, valid]);
  function update(patch: Partial<QrExportState>) {
    if (store.browse.getState().qrExport !== state || Date.now() >= deadline) return;
    store.browse.setState({
      qrExport: { ...state, ...patch, deadline: sequence ? Date.now() + 60000 : deadline },
    });
  }
  function move(delta: number) {
    if (sequence && targets[index + delta]) update({ index: index + delta });
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || confirm) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        move(e.key === 'ArrowLeft' ? -1 : 1);
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  function edit(patch: Partial<ExportLabel>) {
    update({ labelOverrides: { ...labelOverrides, [id]: { ...label, ...patch } } });
  }
  function active() {
    return store.browse.getState().qrExport === state && Date.now() < deadline;
  }
  function toast(message: string) {
    if (active()) store.browse.getState().showToast({ message });
  }
  const env = envNameFor(vault, id);
  return (
    <>
      <ExportFrame store={store} title="QRコードで書き出し" close={close}>
        <p>{current?.path}</p>
        {sequence && (
          <footer>
            <button disabled={!index} onClick={() => move(-1)}>
              前へ
            </button>
            {index + 1} / {targets.length}
            <button disabled={index === targets.length - 1} onClick={() => move(1)}>
              次へ
            </button>
          </footer>
        )}
        <div ref={ref} />
        {error && <p role="alert">{error}</p>}
        {current?.nonStandard && <p>一部の認証アプリはこの設定に対応していません</p>}
        <label>
          issuer
          <input value={label.issuer} onChange={(e) => edit({ issuer: e.target.value })} />
        </label>
        <label>
          account
          <input value={label.account} onChange={(e) => edit({ account: e.target.value })} />
        </label>
        <label>
          <input
            type="checkbox"
            checked={!!env && envPrefix}
            disabled={!env}
            onChange={(e) => update({ envPrefix: e.target.checked })}
          />
          {envOption}
        </label>
        <p>URIにはシークレットが含まれます。コピー後はクリップボードの履歴にもご注意ください。</p>
        <footer>
          <button
            disabled={!current?.account}
            onClick={() => {
              if (!active()) return;
              void (async () => {
                const settings = await store.getSettings().catch((error) => {
                  logger.error(error);
                  return null;
                });
                if (!active()) return;
                try {
                  await navigator.clipboard.writeText(uri);
                } catch (error) {
                  logger.error(error);
                  toast('コピーできませんでした');
                  return;
                }
                const message = 'URIをコピーしました';
                const toastId = active() ? store.browse.getState().showToast({ message }) : null;
                if (settings?.clipboardClearSeconds !== 0) {
                  try {
                    if (!settings) throw new Error('Settings unavailable');
                    await scheduleClipboardClear(settings.clipboardClearSeconds);
                  } catch (error) {
                    const warning = 'クリップボードの自動消去を予約できませんでした';
                    logger.warn(warning);
                    logger.error(error);
                    if (store.getSnapshot().status === 'unlocked') {
                      const browse = store.browse.getState();
                      if (toastId !== null && browse.toast?.id === toastId) {
                        browse.showToast({ message: message + '\n' + warning, durationMs: 4000 });
                      } else {
                        browse.showToast({ message: warning, tone: 'error', durationMs: 4000 });
                      }
                    }
                  }
                }
              })();
            }}
          >
            URIをコピー
          </button>
          {!sequence && (
            <button disabled={!!error} onClick={() => setConfirm(true)}>
              PNGで保存
            </button>
          )}
        </footer>
        <p>あと {Math.max(0, Math.min(60, Math.ceil((deadline - now) / 1000)))} 秒で閉じます</p>
      </ExportFrame>
      {confirm && current && (
        <ConfirmDialog
          browse={store.browse}
          overlayId="png"
          title="PNGで保存"
          message="このPNGファイルには平文のシークレットが含まれます。ファイルを手に入れた人は誰でもコードを生成できます。保存しますか？"
          confirmLabel="保存"
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            if (!error && active())
              void renderQrPng(uri)
                .then((blob) => {
                  if (active()) saveBlob(blob, pngFilename(current));
                })
                .catch((error) => {
                  logger.error(error);
                  toast('保存できませんでした');
                });
          }}
        />
      )}
    </>
  );
}

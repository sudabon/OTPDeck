// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { logger } from '../../../src/logging/logger';
import { Panel } from '../../../src/ui/screens/Panel';
import { createSmallVault } from '../../fixtures/vaults';
import { makeQrRgba, makeSolidImage } from '../helpers/qrImage';
import { createUnlockedHarness } from './helpers';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function stubQrBitmap(img: { data: Uint8ClampedArray; width: number; height: number } | 'error') {
  const closeSpy = vi.fn();
  if (img === 'error') {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        throw new Error('broken png');
      }),
    );
  } else {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({
        width: img.width,
        height: img.height,
        close: closeSpy,
      })),
    );
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        constructor(
          public width: number,
          public height: number,
        ) {}
        getContext() {
          return {
            drawImage: vi.fn(),
            getImageData: () => img,
          };
        }
      },
    );
  }
  return closeSpy;
}

function dispatchPaste(target: EventTarget, options: { imageFile?: File; plainText?: string }) {
  const items: Array<{ kind: string; type: string; getAsFile: () => File | null }> = [];
  const types: string[] = [];
  if (options.plainText !== undefined) {
    items.push({ kind: 'string', type: 'text/plain', getAsFile: () => null });
    types.push('text/plain');
  }
  if (options.imageFile) {
    const file = options.imageFile;
    items.push({ kind: 'file', type: file.type, getAsFile: () => file });
    types.push('Files');
  }
  const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', {
    value: { items, types },
  });
  target.dispatchEvent(event);
  return event;
}

function dispatchDrop(files: File[]) {
  const event = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(event, 'dataTransfer', {
    value: { files },
  });
  window.dispatchEvent(event);
  return event;
}

describe('追加メニュー・手動入力・画像貼り付け/ドロップ (6.1–6.3, 7.1–7.4)', () => {
  test('6.1–6.3 追加メニュー、手動入力の属性・自動判別・警告・エラー・入力破棄', async () => {
    const { vault } = createSmallVault();
    const { store, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // 「追加」メニューから「手動で追加」を開く
    await user.click(screen.getByRole('button', { name: '追加' }));
    const menu = screen.getByRole('menu', { name: '追加メニュー' });
    expect(within(menu).getByRole('menuitem', { name: '手動で追加' })).toBeTruthy();
    expect(within(menu).getByRole('menuitem', { name: '一括取り込み' })).toBeTruthy();

    await user.click(within(menu).getByRole('menuitem', { name: '手動で追加' }));

    const input = screen.getByLabelText(
      'otpauth URI または Base32 シークレット',
    ) as HTMLTextAreaElement;
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('autocapitalize')).toBe('off');

    const nextBtn = screen.getByRole('button', { name: '次へ' }) as HTMLButtonElement;
    expect(nextBtn.disabled).toBe(true);

    // 空白のみでは無効
    await user.type(input, '   ');
    expect(nextBtn.disabled).toBe(true);

    // 不正 Base32 文字 -> エラーに入力を含まない
    await user.clear(input);
    await user.type(input, 'JBSW1!Y3DP');
    expect(screen.getByTestId('manual-error').textContent).toBe(
      'Base32 で使えない文字が含まれています',
    );
    expect(screen.getByTestId('manual-error').textContent).not.toContain('JBSW1!Y3DP');
    expect(nextBtn.disabled).toBe(true);

    // 8文字 Base32 -> 警告あり、次へ有効
    await user.clear(input);
    await user.type(input, 'JBSWY3DP');
    expect(screen.getByTestId('manual-warning').textContent).toBe('短すぎる可能性があります');
    expect(nextBtn.disabled).toBe(false);

    // HOTP URI -> エラー
    await user.clear(input);
    await user.type(input, 'otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=0');
    expect(screen.getByTestId('manual-error').textContent).toBe('HOTPは未対応です');
    expect(nextBtn.disabled).toBe(true);

    // Esc で閉じて開き直すと空になっている
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('heading', { name: '手動で追加' })).toBeNull();

    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: '手動で追加' }));
    const reopened = screen.getByLabelText(
      'otpauth URI または Base32 シークレット',
    ) as HTMLTextAreaElement;
    expect(reopened.value).toBe('');

    // TOTP URI 1行で取り込みダイアログが開き、入力欄が空になる
    await user.type(
      reopened,
      'otpauth://totp/ACME%20Co:john@example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME%20Co',
    );
    await user.click(screen.getByRole('button', { name: '次へ' }));
    expect(screen.getByRole('dialog', { name: '取り込み' })).toBeTruthy();
    expect(reopened.value).toBe('');

    // 取り込みダイアログを閉じ、複数行貼り付けで一括取り込み画面へ遷移
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '取り込み' })).toBeNull();

    fireEvent.change(reopened, {
      target: {
        value: [
          'otpauth://totp/A:u1?secret=JBSWY3DPEHPK3PXP&issuer=A',
          'otpauth://totp/B:u2?secret=GEZDGNBVGY3TQOJQ&issuer=B',
        ].join('\n'),
      },
    });
    await user.click(screen.getByRole('button', { name: '次へ' }));
    expect(screen.getByRole('heading', { name: '一括取り込み' })).toBeTruthy();
    expect(screen.getByTestId('bulk-preview')).toBeTruthy();

    disconnect();
  });

  test('7.1–7.4 画像の貼り付け・ドロップ、検索欄のテキスト混在保護、ロック中無視、結果文言とストレージ非保存', async () => {
    const { vault } = createSmallVault();
    const { store, local, session, setupUser, disconnect } = await createUnlockedHarness(vault);
    const user = setupUser();
    render(<Panel store={store} />);

    // 1. 検索欄にフォーカスがあり text/plain + image の両方がある場合は横取りしない
    const searchInput = screen.getByRole('searchbox', { name: '検索' });
    searchInput.focus();
    const mixedEvent = dispatchPaste(searchInput, {
      plainText: 'admin',
      imageFile: new File([new Uint8Array([1])], 'clip.png', { type: 'image/png' }),
    });
    expect(mixedEvent.defaultPrevented).toBe(false);
    expect(screen.queryByRole('dialog', { name: '取り込み' })).toBeNull();

    // 2. ブラウズ画面で TOTP QR 画像を貼り付けると取り込みダイアログが開く
    const totpQr = makeQrRgba('otpauth://totp/ACME:john?secret=JBSWY3DPEHPK3PXP&issuer=ACME', {
      scale: 4,
    });
    const closeSpy = stubQrBitmap(totpQr);
    const pasteEvent = dispatchPaste(document, {
      imageFile: new File([new Uint8Array([1, 2])], 'qr.png', { type: 'image/png' }),
    });
    expect(pasteEvent.defaultPrevented).toBe(true);

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: '取り込み' })).toBeTruthy();
    });
    expect(closeSpy).toHaveBeenCalledTimes(1);

    // ストレージに画像データが含まれていないこと (7.4)
    const localDump = JSON.stringify(local.values);
    const sessionDump = JSON.stringify(session.values);
    expect(localDump).not.toContain('data:image');
    expect(sessionDump).not.toContain('data:image');

    // ダイアログを閉じる
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '取り込み' })).toBeNull();

    // 3. 画像以外のファイル (.pdf) をドロップすると既定動作を止めて文言を出す
    const pdfDrop = dispatchDrop([
      new File([new Uint8Array([37, 80, 68, 70])], 'doc.pdf', { type: 'application/pdf' }),
    ]);
    expect(pdfDrop.defaultPrevented).toBe(true);
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('画像ファイルではありません');
    });
    expect(store.browse.getState().toast?.durationMs).toBe(5000);

    // 4. 壊れた PNG のドロップで「画像を読み込めませんでした」
    stubQrBitmap('error');
    dispatchDrop([new File([new Uint8Array([0, 1])], 'broken.png', { type: 'image/png' })]);
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('画像を読み込めませんでした');
    });

    // 5. QR なし、HOTP、URL、反転 QR の貼り付け
    stubQrBitmap(makeSolidImage(64, 64));
    dispatchPaste(document, {
      imageFile: new File([new Uint8Array([1])], 'empty.png', { type: 'image/png' }),
    });
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain(
        'QRコードを検出できませんでした。少し広めに囲ってください',
      );
    });

    stubQrBitmap(makeQrRgba('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=0', { scale: 4 }));
    dispatchPaste(document, {
      imageFile: new File([new Uint8Array([1])], 'hotp.png', { type: 'image/png' }),
    });
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain('HOTPは未対応です');
    });

    stubQrBitmap(makeQrRgba('https://example.com/very/long/path/to/some/resource', { scale: 4 }));
    dispatchPaste(document, {
      imageFile: new File([new Uint8Array([1])], 'url.png', { type: 'image/png' }),
    });
    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain(
        'TOTP用のQRコードではありません: https://example.com/very/long/',
      );
    });

    // 手動入力画面でのエラーは入力欄の下に出る
    await user.click(screen.getByRole('button', { name: '追加' }));
    await user.click(screen.getByRole('menuitem', { name: '手動で追加' }));
    stubQrBitmap(makeQrRgba('otpauth://steam/a?secret=ABCDEFGH', { scale: 4 }));
    dispatchPaste(document, {
      imageFile: new File([new Uint8Array([1])], 'steam.png', { type: 'image/png' }),
    });
    await waitFor(() => {
      expect(screen.getByTestId('manual-qr-feedback').textContent).toBe(
        'TOTP用のQRコードではありません: otpauth://steam/a',
      );
    });

    // 反転 QR のドロップで取り込みダイアログが開く
    stubQrBitmap(
      makeQrRgba('otpauth://totp/Inv:user?secret=JBSWY3DPEHPK3PXP&issuer=Inv', {
        scale: 4,
        inverted: true,
      }),
    );
    dispatchDrop([new File([new Uint8Array([1])], 'inv.png', { type: 'image/png' })]);
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: '取り込み' })).toBeTruthy();
    });

    // 6. ロック中の貼り付けは何も起きない
    await store.lockNow();
    await waitFor(() => expect(store.getSnapshot().status).toBe('locked'));
    const lockedPaste = dispatchPaste(document, {
      imageFile: new File([new Uint8Array([1])], 'qr.png', { type: 'image/png' }),
    });
    expect(lockedPaste.defaultPrevented).toBe(false);
    expect(store.browse.getState().pendingImport).toBeNull();

    disconnect();
  });

  test('ゴミ箱画面では画像貼り付けを受け付けず、QR取り込み到着時はゴミ箱・設定画面を閉じてダイアログを開く', async () => {
    const { vault } = createSmallVault();
    const { store, disconnect } = await createUnlockedHarness(vault);
    Object.assign(chrome, { commands: { getAll: vi.fn(async () => []) } });
    render(<Panel store={store} />);

    // ゴミ箱画面を開いているときは画像貼り付けを無視する
    store.browse.getState().openTrash();
    await waitFor(() => expect(screen.getByTestId('trash-screen')).toBeTruthy());
    const pasteInTrash = dispatchPaste(document, {
      imageFile: new File([new Uint8Array([1])], 'qr.png', { type: 'image/png' }),
    });
    expect(pasteInTrash.defaultPrevented).toBe(false);
    expect(store.browse.getState().pendingImport).toBeNull();

    // ゴミ箱画面表示中に外部（ショートカット等）から startImport が届くと、ゴミ箱を閉じて取り込みダイアログを開く
    store.browse.getState().startImport({
      otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      issuer: 'ACME',
      account: 'alice',
      openedAt: 'root',
    });
    await waitFor(() => expect(screen.getByRole('dialog', { name: '取り込み' })).toBeTruthy());
    expect(store.browse.getState().trashOpen).toBe(false);
    store.browse.getState().clearPendingImport();

    // 設定画面表示中に startImport が届いても、設定画面を閉じて取り込みダイアログを開く
    store.browse.setState({ settingsPage: 'settings' });
    await waitFor(() => expect(screen.getByRole('heading', { name: '設定' })).toBeTruthy());
    store.browse.getState().startImport({
      otp: { secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA1', digits: 6, period: 30 },
      issuer: 'ACME',
      account: 'bob',
      openedAt: 'root',
    });
    await waitFor(() => expect(screen.getByRole('dialog', { name: '取り込み' })).toBeTruthy());
    expect(store.browse.getState().settingsPage).toBeNull();

    disconnect();
  });

  test('貼り付け処理で画像読み込み以外の予期しない例外が起きたら記録して汎用エラーを表示する', async () => {
    const { vault } = createSmallVault();
    const { store, disconnect } = await createUnlockedHarness(vault);
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    render(<Panel store={store} />);

    const totpQr = makeQrRgba('otpauth://totp/ACME:john?secret=JBSWY3DPEHPK3PXP&issuer=ACME', {
      scale: 4,
    });
    stubQrBitmap(totpQr);
    store.browse.setState({
      startImport: () => {
        throw new Error('unexpected state failure');
      },
    });
    dispatchPaste(document, {
      imageFile: new File([new Uint8Array([1, 2])], 'qr.png', { type: 'image/png' }),
    });

    await waitFor(() => {
      expect(screen.getByRole('status').textContent).toContain(
        '処理に失敗しました。もう一度お試しください。',
      );
    });
    expect(errorSpy).toHaveBeenCalledWith(expect.any(Error));

    disconnect();
  });
});

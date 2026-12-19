import { useEffect } from 'react';
import { logger } from '../logging/logger';
import { decodeQrFromBlob, ImageLoadError, type DecodeOutcome } from '../qr/decode';
import { QR_LOAD_FAILED_MESSAGE, QR_NOT_IMAGE_MESSAGE } from './importMessages';
import { interpretQrOutcome } from './qrResult';
import { MANUAL_IMPORT_OVERLAY_ID } from './screens/ManualInput';
import { QR_TOAST_DURATION_MS, type PanelStore } from './store';

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;
const QR_UNEXPECTED_ERROR_MESSAGE = '処理に失敗しました。もう一度お試しください。';

export interface UseQrPasteDropOptions {
  store: PanelStore;
  onManualQrFeedback: (message: string) => void;
  decodeBlob?: (blob: Blob) => Promise<DecodeOutcome>;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA';
}

function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  if (file.type === '' && IMAGE_EXT_RE.test(file.name)) return true;
  return false;
}

function getAcceptableContext(store: PanelStore): 'browse' | 'manual' | null {
  const browse = store.browse.getState();
  if (store.getSnapshot().status !== 'unlocked' || browse.settingsPage || browse.trashOpen)
    return null;
  const stack = browse.overlayStack;
  if (stack.length === 0) return 'browse';
  const top = stack[stack.length - 1];
  if (top?.id === MANUAL_IMPORT_OVERLAY_ID) return 'manual';
  return null;
}

export function useQrPasteDrop({
  store,
  onManualQrFeedback,
  decodeBlob = decodeQrFromBlob,
}: UseQrPasteDropOptions): void {
  useEffect(() => {
    const reportMessage = (context: 'browse' | 'manual', message: string) => {
      if (context === 'manual') {
        onManualQrFeedback(message);
      } else {
        store.browse.getState().showToast({
          message,
          tone: 'error',
          durationMs: QR_TOAST_DURATION_MS,
        });
      }
    };

    const processImageBlob = async (blob: Blob) => {
      const ref: { blob: Blob | null } = { blob };
      try {
        let outcome: DecodeOutcome;
        try {
          outcome = await decodeBlob(ref.blob!);
        } catch (error) {
          if (error instanceof ImageLoadError) {
            const currentContext = getAcceptableContext(store);
            if (currentContext !== null) reportMessage(currentContext, QR_LOAD_FAILED_MESSAGE);
            return;
          }
          throw error;
        } finally {
          ref.blob = null;
        }

        // デコード完了時点でロックされたり受け付け対象外の画面へ移っていたら無視する
        const currentContext = getAcceptableContext(store);
        if (currentContext === null) return;

        const result = interpretQrOutcome(outcome);
        if (result.kind === 'message') {
          reportMessage(currentContext, result.message);
          return;
        }
        const browseState = store.browse.getState();
        const openedAt =
          currentContext === 'manual' ? browseState.manualOpenedAt : browseState.currentFolderId;
        browseState.startImport({
          otp: result.parsed.otp,
          issuer: result.parsed.issuer,
          account: result.parsed.account,
          openedAt,
        });
      } catch (error) {
        logger.error(error);
        const currentContext = getAcceptableContext(store);
        if (currentContext !== null) {
          reportMessage(currentContext, QR_UNEXPECTED_ERROR_MESSAGE);
        }
      } finally {
        ref.blob = null;
      }
    };

    const handlePaste = (event: ClipboardEvent) => {
      const context = getAcceptableContext(store);
      if (context === null) return;

      const clipboard = event.clipboardData;
      if (!clipboard) return;

      const items = Array.from(clipboard.items ?? []);
      const imageItem = items.find(
        (item) => item.kind === 'file' && item.type.startsWith('image/'),
      );
      if (!imageItem) return;

      const hasPlainText =
        items.some((item) => item.kind === 'string' && item.type === 'text/plain') ||
        Array.from(clipboard.types ?? []).includes('text/plain');
      if (isEditableTarget(event.target) && hasPlainText) {
        return;
      }

      const file = imageItem.getAsFile();
      if (!file) return;

      event.preventDefault();
      void processImageBlob(file);
    };

    const handleDragOver = (event: DragEvent) => {
      event.preventDefault();
    };

    const handleDrop = (event: DragEvent) => {
      event.preventDefault();
      const context = getAcceptableContext(store);
      if (context === null) return;

      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length === 0) return;

      const firstImage = files.find(isImageFile);
      if (!firstImage) {
        reportMessage(context, QR_NOT_IMAGE_MESSAGE);
        return;
      }

      void processImageBlob(firstImage);
    };

    document.addEventListener('paste', handlePaste);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('drop', handleDrop);
    return () => {
      document.removeEventListener('paste', handlePaste);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('drop', handleDrop);
    };
  }, [store, onManualQrFeedback, decodeBlob]);
}

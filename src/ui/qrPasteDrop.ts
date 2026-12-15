import { useEffect } from 'react';
import { decodeQrFromBlob, ImageLoadError, type DecodeOutcome } from '../qr/decode';
import { QR_LOAD_FAILED_MESSAGE, QR_NOT_IMAGE_MESSAGE } from './importMessages';
import { interpretQrOutcome } from './qrResult';
import { MANUAL_IMPORT_OVERLAY_ID } from './screens/ManualInput';
import { QR_TOAST_DURATION_MS, type PanelStore } from './store';

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif)$/i;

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
  if (store.getSnapshot().status !== 'unlocked' || store.browse.getState().settingsPage)
    return null;
  const stack = store.browse.getState().overlayStack;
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

    const processImageBlob = async (context: 'browse' | 'manual', blob: Blob) => {
      const ref: { blob: Blob | null } = { blob };
      try {
        const outcome = await decodeBlob(ref.blob!);
        ref.blob = null;

        // デコード完了時点でロックされたり画面が変わっていたら無視する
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
        const currentContext = getAcceptableContext(store);
        if (currentContext === null) return;
        if (error instanceof ImageLoadError) {
          reportMessage(currentContext, QR_LOAD_FAILED_MESSAGE);
        } else {
          reportMessage(currentContext, QR_LOAD_FAILED_MESSAGE);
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
      void processImageBlob(context, file);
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

      void processImageBlob(context, firstImage);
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

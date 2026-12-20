import type { ParsedOtp } from '../core/otpauth';
import { classifyQrContent } from '../core/qrContent';
import type { DecodeOutcome } from '../qr/decode';
import { formatNotTotpQrMessage, importErrorMessage, QR_NOT_FOUND_MESSAGE } from './importMessages';

export type QrResult = { kind: 'totp'; parsed: ParsedOtp } | { kind: 'message'; message: string };

/**
 * QR のデコード結果を、取り込みダイアログへ進むか案内を出すかに振り分ける。
 * 画像の貼り付け・ドロップと範囲選択の両方から使い、判定と文言を一箇所に保つ。
 */
export function interpretQrOutcome(outcome: DecodeOutcome): QrResult {
  if (!outcome.ok) return { kind: 'message', message: QR_NOT_FOUND_MESSAGE };
  const classified = classifyQrContent(outcome.text);
  switch (classified.kind) {
    case 'totp':
      return { kind: 'totp', parsed: classified.parsed };
    case 'hotp':
      return { kind: 'message', message: importErrorMessage('HOTP_UNSUPPORTED') };
    case 'totp_error':
      return { kind: 'message', message: importErrorMessage(classified.reasonCode) };
    case 'other':
      return { kind: 'message', message: formatNotTotpQrMessage(classified.preview) };
  }
}

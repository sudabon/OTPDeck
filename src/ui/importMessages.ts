import type { ImportErrorCode } from '../core/manualInput';

export const IMPORT_ERROR_MESSAGES: Readonly<Record<ImportErrorCode, string>> = {
  NOT_OTPAUTH: 'otpauth URI ではありません',
  HOTP_UNSUPPORTED: 'HOTPは未対応です',
  UNSUPPORTED_OTP_TYPE: 'TOTP 以外の種類は未対応です',
  MISSING_SECRET: 'シークレットがありません',
  INVALID_SECRET: 'シークレットが正しくありません',
  INVALID_ALGORITHM: 'アルゴリズムが未対応です',
  INVALID_DIGITS: '桁数が未対応です',
  INVALID_PERIOD: '周期が正しくありません',
  INVALID_URI: 'URI の形式が正しくありません',
  BASE32_INVALID_CHAR: 'Base32 で使えない文字が含まれています',
  BASE32_INVALID_FORMAT: 'シークレットの形式が正しくありません',
};

export function importErrorMessage(code: ImportErrorCode): string {
  return IMPORT_ERROR_MESSAGES[code];
}

export const SHORT_SECRET_WARNING = '短すぎる可能性があります';
export const QR_NOT_FOUND_MESSAGE = 'QRコードを検出できませんでした。少し広めに囲ってください';
export const QR_NOT_IMAGE_MESSAGE = '画像ファイルではありません';
export const QR_LOAD_FAILED_MESSAGE = '画像を読み込めませんでした';
export const QR_NOT_TOTP_PREFIX = 'TOTP用のQRコードではありません';
export const DUPLICATE_FOLDER_WARNING = '同じ名前のフォルダが既にあります';
export const DEPTH_EXCEEDED_REASON = '階層の上限(3段)を超えます';
export const CYCLE_REASON = '移動するフォルダ自身とその中には移動できません';
export const TARGET_NOT_FOUND_MESSAGE = '保存先のフォルダが見つかりません。選び直してください';
const REREGISTER_GUIDANCE =
  'サイト側で2段階認証の設定を終えている場合は、QRコードを再表示して登録し直してください。';
export const DISCARDED_IMPORT_MESSAGE = `保存前の取り込みを破棄しました。${REREGISTER_GUIDANCE}`;
export const SUPERSEDED_SAVE_FAILED_MESSAGE = `前の取り込みを保存できませんでした。${REREGISTER_GUIDANCE}`;
export const STEAM_BLIZZARD_NOTICE = 'Steam・Blizzard のアカウントを除いて書き出してください';

export function formatNotTotpQrMessage(preview: string): string {
  return preview.length > 0 ? `${QR_NOT_TOTP_PREFIX}: ${preview}` : QR_NOT_TOTP_PREFIX;
}

export function formatDuplicateEntryWarning(displayPath: string): string {
  return `既に『${displayPath}』として登録済みです`;
}

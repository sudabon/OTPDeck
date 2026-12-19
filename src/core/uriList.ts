import { collectExportTargets, defaultLabel } from './exportLabel';
import { buildOtpauth } from './otpauth';
import { ROOT_ID, type Vault } from './types';
export function buildUriList(v: Vault) {
  return collectExportTargets(v, ROOT_ID)
    .map((e) => buildOtpauth(e.otp, defaultLabel(v, e.id)) + '\n')
    .join('');
}

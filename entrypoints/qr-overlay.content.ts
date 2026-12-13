import { defineContentScript } from 'wxt/utils/define-content-script';
import { startQrOverlay } from '../src/qr/overlay';

// manifest には載せず、範囲選択を始めるときだけ scripting.executeScript で注入する。
// matches を書くと WXT がホスト権限を足すので書かない。
export default defineContentScript({
  registration: 'runtime',
  noScriptStartedPostMessage: true,
  main() {
    startQrOverlay();
  },
});

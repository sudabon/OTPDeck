import '../../src/ui/theme.css';
import { createRoot } from 'react-dom/client';
import { installErrorHandlers } from '../../src/logging/logger';
import { createQrCaptureController } from '../../src/ui/qrCapture';
import { Panel } from '../../src/ui/screens/Panel';
import { createPanelStore } from '../../src/ui/store';

installErrorHandlers();
const store = createPanelStore();
store.connect();
const qr = createQrCaptureController(store);
qr.connect();
if (import.meta.env.DEV) {
  void import('../../src/dev/seed').then(({ installDevSeed }) => installDevSeed(store));
}
createRoot(document.getElementById('root')!).render(<Panel store={store} qr={qr} />);
void store.initialize();

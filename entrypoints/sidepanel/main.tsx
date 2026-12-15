import '../../src/ui/theme.css';
import { createRoot } from 'react-dom/client';
import { installErrorHandlers, reactErrorHandlers } from '../../src/logging/logger';
import { createQrCaptureController } from '../../src/ui/qrCapture';
import { Panel, PanelErrorBoundary } from '../../src/ui/screens/Panel';
import { createPanelStore } from '../../src/ui/store';

installErrorHandlers();
const store = createPanelStore();
store.connect();
const qr = createQrCaptureController(store);
qr.connect();
if (import.meta.env.DEV) {
  void import('../../src/dev/seed').then(({ installDevSeed }) => installDevSeed(store));
}
createRoot(document.getElementById('root')!, reactErrorHandlers).render(
  <PanelErrorBoundary store={store}>
    <Panel store={store} qr={qr} />
  </PanelErrorBoundary>,
);
void store.initialize();

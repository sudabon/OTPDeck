import { createRoot } from 'react-dom/client';
import { installErrorHandlers } from '../../src/logging/logger';

installErrorHandlers();
createRoot(document.getElementById('root')!).render(<h1>{chrome.runtime.getManifest().name}</h1>);

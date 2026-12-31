import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initGlobalPWAInstallListener } from './hooks/usePWAInstall';
import { registerAppServiceWorker } from './lib/notifications';
import { EmpresaProvider } from './contexts/EmpresaContext';
import App from './App.tsx';
import './index.css';

initGlobalPWAInstallListener();

if ('serviceWorker' in navigator) {
  void registerAppServiceWorker();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <EmpresaProvider>
      <App />
    </EmpresaProvider>
  </StrictMode>
);

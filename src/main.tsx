import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerAppServiceWorker } from './lib/notifications';
import App from './App.tsx';
import './index.css';

if ('serviceWorker' in navigator) {
  void registerAppServiceWorker();
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

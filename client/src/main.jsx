import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import './index.css';
import './theme.css';

// Development only: lets you try the encryption helpers in the browser console, e.g.
//   const k = await vcCrypto.generateRoomKey(); await vcCrypto.encryptText(k, 'hi')
if (import.meta.env.DEV) {
  import('./lib/crypto.js').then((m) => {
    window.vcCrypto = m;
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>
);

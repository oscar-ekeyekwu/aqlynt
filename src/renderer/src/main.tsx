import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Fonts are bundled with the app (the CSP only allows same-origin fonts). Both are OFL-1.1.
import '@fontsource-variable/geist/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import './styles.css';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RESOLVED_THEME_KEY, readLocal } from './state';

// Paint the launch screen in the theme last used; settings only arrive over IPC after start-up.
const lastTheme = readLocal(RESOLVED_THEME_KEY);
if (lastTheme === 'dark' || lastTheme === 'light') document.documentElement.setAttribute('data-theme', lastTheme);

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary label="AQLYNT">
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

import { createRoot } from 'react-dom/client';
import { WorkspaceTabsShell } from './components/WorkspaceTabsShell.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AuthProvider } from './context/AuthContext.tsx';
import { LanguageProvider } from './context/LanguageContext.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <AuthProvider>
      <LanguageProvider>
        <WorkspaceTabsShell />
      </LanguageProvider>
    </AuthProvider>
  </ErrorBoundary>
);

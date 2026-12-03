import { StrictMode, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth';
import { Shell } from './components/Shell';
import { FeedbackHost, Spinner } from './components/ui';
import { loadFont } from './lib/assets';
import { AdminAiPage } from './pages/AdminAiPage';
import { AdminLogosPage } from './pages/AdminLogosPage';
import { AdminStyleEditPage } from './pages/AdminStyleEditPage';
import { AdminStylesPage } from './pages/AdminStylesPage';
import { AdminUserBannersPage } from './pages/AdminUserBannersPage';
import { AdminUsersPage } from './pages/AdminUsersPage';
import { EditorPage } from './pages/EditorPage';
import { LibraryPage } from './pages/LibraryPage';
import { LoginPage } from './pages/LoginPage';
import './styles.css';
// Sets the theme on <html> as soon as the module loads, before anything is painted.
import './theme';
import { useLang } from './i18n';

// The interface is set in Be Vietnam Pro, from the same font files the banners use (served by the API server).
for (const weight of [400, 500, 600, 700]) void loadFont('Be Vietnam Pro', weight);

/** Pages behind the sign-in; `admin` pages are for administrators only. */
function Guard({ admin, children }: { admin?: boolean; children: ReactNode }) {
  const user = useAuth((s) => s.user);
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (admin && user.role !== 'admin') return <Navigate to="/" replace />;
  return <>{children}</>;
}

function App() {
  const ready = useAuth((s) => s.ready);
  // Every page reads the language while it renders; a change re-renders the whole tree.
  useLang((s) => s.lang);
  useEffect(() => {
    void useAuth.getState().load();
  }, []);

  if (!ready) {
    return (
      <div className="page-center">
        <Spinner size={22} />
      </div>
    );
  }
  return (
    <>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/banners/:id"
          element={
            <Guard>
              <EditorPage />
            </Guard>
          }
        />
        <Route
          element={
            <Guard>
              <Shell />
            </Guard>
          }
        >
          <Route path="/" element={<LibraryPage />} />
        </Route>
        <Route
          element={
            <Guard admin>
              <Shell />
            </Guard>
          }
        >
          <Route path="/admin/users" element={<AdminUsersPage />} />
          <Route path="/admin/users/:id" element={<AdminUserBannersPage />} />
          <Route path="/admin/styles" element={<AdminStylesPage />} />
          <Route path="/admin/ai" element={<AdminAiPage />} />
          <Route path="/admin/logos" element={<AdminLogosPage />} />
        </Route>
        <Route
          path="/admin/styles/:id"
          element={
            <Guard admin>
              <AdminStyleEditPage />
            </Guard>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <FeedbackHost />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);

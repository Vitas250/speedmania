import { lazy, Suspense } from 'react';
import { Toaster } from "@/components/ui/toaster"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { BrowserRouter as Router, Navigate, Route, Routes } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import ScrollToTop from './components/ScrollToTop';
import Game from './pages/Game';
import ResetPassword from './pages/ResetPassword';
import Mfa from './pages/Mfa';
// The standalone audio audition is lazy-loaded and never mounted in the game.
const MusicTest = lazy(() => import('./pages/MusicTest.jsx'));
// Add page imports here

// The game locks page scrolling; the sign-in pages scroll inside their own frame.
const SignIn = ({ children }) => <div className="h-full overflow-y-auto bg-background text-foreground">{children}</div>;

const AuthenticatedApp = () => {
  const { isLoadingAuth, isLoadingPublicSettings, authError, navigateToLogin } = useAuth();

  // Show loading spinner while checking app public settings or auth
  if (isLoadingPublicSettings || isLoadingAuth) {
    return (
      <div className="boot-loader" role="status" aria-label="Loading">
        <i />
      </div>
    );
  }

  // Handle authentication errors
  if (authError) {
    if (authError.type === 'user_not_registered') {
      return <UserNotRegisteredError />;
    } else if (authError.type === 'auth_required') {
      // Redirect to login automatically
      navigateToLogin();
      return null;
    }
  }

  // Render the main app
  return (
    <Routes>
      {/* Add your page Route elements here */}
      <Route path="/" element={<Game />} />
      <Route path="/music-test" element={<Suspense fallback={null}><MusicTest /></Suspense>} />
      {/* Signing in, creating an account and asking for a password reset happen in the game's own sign-in window. */}
      {['/login', '/register', '/forgot-password'].map((path) => (
        <Route key={path} path={path} element={<Navigate to="/" replace />} />
      ))}
      <Route path="/reset-password" element={<SignIn><ResetPassword /></SignIn>} />
      <Route path="/mfa" element={<SignIn><Mfa /></SignIn>} />
      <Route path="*" element={<PageNotFound />} />
    </Routes>
  );
};


function App() {

  return (
    <AuthProvider>
      <QueryClientProvider client={queryClientInstance}>
        <Router>
          <ScrollToTop />
          <AuthenticatedApp />
        </Router>
        <Toaster />
      </QueryClientProvider>
    </AuthProvider>
  )
}

export default App
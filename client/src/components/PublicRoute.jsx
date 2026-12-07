import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

// Login/Register pages: logged-in users are sent on. If an invite link sent them here,
// that is the room (with its #key); otherwise the lobby.
export default function PublicRoute({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <div className="center-screen">Loading...</div>;
  if (user) {
    const from = location.state?.from;
    const target = from ? `${from.pathname}${from.search || ''}${from.hash || ''}` : '/';
    return <Navigate to={target} replace />;
  }
  return children;
}

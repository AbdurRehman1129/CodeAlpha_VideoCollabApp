import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

// Login/Register pages: logged-in users are sent to the lobby
export default function PublicRoute({ children }) {
  const { user, loading } = useAuth();

  if (loading) return <div className="center-screen">Loading...</div>;
  if (user) return <Navigate to="/" replace />;
  return children;
}

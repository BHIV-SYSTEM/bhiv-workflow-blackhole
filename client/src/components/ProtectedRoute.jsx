import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../context/auth-context";
import { normalizeRole, ROLES } from "../lib/roles";

export const ProtectedRoute = ({ children, allowedRoles }) => {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <div>Loading...</div>;
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  const normalizedRole = normalizeRole(user.role);

  if (
    Array.isArray(allowedRoles) &&
    allowedRoles.length > 0 &&
    !allowedRoles.some((r) => normalizeRole(r) === normalizedRole)
  ) {
    const fallbackPath =
      normalizedRole === ROLES.USER
        ? "/userdashboard"
        : normalizedRole === ROLES.TESTER
        ? "/tester-dashboard"
        : normalizedRole === ROLES.PROCUREMENT_AGENT
        ? "/procurement-dashboard"
        : "/dashboard";
    return <Navigate to={fallbackPath} replace />;
  }

  if (normalizedRole === ROLES.USER) {
    const allowedPaths = [
      "/userdashboard",
      "/knowledge-admin",
      "/my-tasks",
      "/progress",
      "/aims",
      "/todaysaim",
      "/leaderboard",
      "/leave-request",
      "/work-session",
    ];

    const isAllowed =
      allowedPaths.includes(location.pathname) ||
      location.pathname.startsWith("/tasks/") ||
      location.pathname.startsWith("/settings");

    if (!isAllowed) {
      return <Navigate to="/userdashboard" replace />;
    }
  }

  if (normalizedRole === ROLES.TESTER) {
    const testerAllowed = [
      "/tester-dashboard",
      "/tester-tasks",
      "/tester-evaluation",
      "/tester-alerts",
      "/tested-tasks",
      "/knowledge-admin",
      "/settings",
    ];
    const isAllowed =
      testerAllowed.some(
        (p) => location.pathname === p || location.pathname.startsWith(p + "/")
      ) || location.pathname.startsWith("/tasks/");
    if (!isAllowed) {
      return <Navigate to="/tester-dashboard" replace />;
    }
  }

  return children;
};

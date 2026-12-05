import { Navigate, useLocation } from "react-router-dom"
import { useAuth } from "../context/auth-context"

export const ProtectedRoute = ({ children, allowedRoles }) => {
  const { user, loading } = useAuth()
  const location = useLocation()

  if (loading) {
    return <div>Loading...</div>
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  // Role names are matched case-insensitively (DBs may store "admin" while
  // route config uses "Admin"); the privileged sets are unchanged.
  const roleLabel = String(user.role || "").trim().toLowerCase();

  if (Array.isArray(allowedRoles) && allowedRoles.length > 0 &&
      !allowedRoles.some((r) => String(r).trim().toLowerCase() === roleLabel)) {
    return <Navigate to={roleLabel === "user" ? "/userdashboard" : "/dashboard"} replace />
  }

  if (roleLabel === "user") {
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
    ]

    const isAllowed =
      allowedPaths.includes(location.pathname) ||
      location.pathname.startsWith("/tasks/") ||
      location.pathname.startsWith("/settings")

    if (!isAllowed) {
      return <Navigate to="/userdashboard" replace />
    }
  }

  if (roleLabel === "tester") {
    const testerAllowed = ["/tester-dashboard", "/tester-tasks", "/tester-evaluation", "/tester-alerts", "/tested-tasks", "/knowledge-admin", "/settings"]
    const isAllowed = testerAllowed.some(
      (p) => location.pathname === p || location.pathname.startsWith(p + "/")
    ) || location.pathname.startsWith("/tasks/")
    if (!isAllowed) {
      return <Navigate to="/tester-dashboard" replace />
    }
  }

  return children
}

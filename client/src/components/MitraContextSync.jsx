import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "../context/auth-context";
import { syncUserStorageForMitra, clearMitraUserStorage } from "../lib/api";
import { isFloorManagerOrAbove } from "../lib/roles";

const MITRA_ELEMENT_ID = "workflow-mitra-companion";
const MITRA_STORAGE_KEY = "mitra_context_store";

const HIDDEN_AUTH_ROUTES = new Set([
  "/",
  "/landing",
  "/login",
  "/register",
  "/forgot-password",
  "/auth/callback",
  "/account-not-supported",
]);

function isHiddenRoute(pathname) {
  const path = String(pathname || "").toLowerCase();
  if (HIDDEN_AUTH_ROUTES.has(path)) return true;
  if (path.startsWith("/reset-password")) return true;
  if (path.startsWith("/admindashboard") || path.startsWith("/admin/")) return true;
  return false;
}

/**
 * Keeps the single canonical <mitra-companion> orb synchronized with the
 * authenticated workflow user ({ id, email, name } in localStorage "user" +
 * companion attributes for MITRA /api/auth/ecosystem-login) and the active route.
 *
 * Visibility rule:
 * - Hidden on login, signup/register, landing, and password-reset pages.
 * - Hidden for Admin / SuperAdmin / Manager / Floor Manager roles and admin
 *   routes where AdminChatbot is already rendered (prevents bottom-right overlap).
 */
export function MitraContextSync() {
  const { user } = useAuth();
  const location = useLocation();
  const prevIdentityRef = useRef(undefined);

  const userId = user?.id || user?._id || user?.user_id ? String(user.id || user._id || user.user_id) : null;
  const userEmail = user?.email ? String(user.email).trim().toLowerCase() : null;
  const userName = user?.name ? String(user.name).trim() : null;
  const identityKey = userId && userEmail ? `${userId}:${userEmail}` : userId || userEmail || null;

  const isAdminSection = Boolean(user && isFloorManagerOrAbove(user));
  const shouldShowMitra = Boolean(
    identityKey &&
    !isAdminSection &&
    !isHiddenRoute(location.pathname)
  );

  useEffect(() => {
    const el = document.getElementById(MITRA_ELEMENT_ID);
    const prevIdentity = prevIdentityRef.current;

    // Toggle <mitra-companion> visibility cleanly without unmounting the web component
    if (el) {
      if (shouldShowMitra) {
        el.style.display = "block";
        el.removeAttribute("hidden");
      } else {
        el.style.display = "none";
        el.setAttribute("hidden", "true");
      }
    }

    // Reset cached MITRA session/history whenever the active user switches or logs out
    if (prevIdentity !== undefined && prevIdentity !== identityKey) {
      if (!identityKey || (prevIdentity && prevIdentity !== identityKey)) {
        clearMitraUserStorage();
      }

      try {
        const raw = localStorage.getItem(MITRA_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        localStorage.setItem(
          MITRA_STORAGE_KEY,
          JSON.stringify({
            ...parsed,
            userId,
            userEmail,
            sessionId: null,
            history: [],
            dockMode: "floating",
            position: null,
            windowState: "minimized",
          })
        );
      } catch {
        // Ignore storage write errors
      }

      if (window.__mitra_context_store_instance?.clearHistory) {
        try {
          window.__mitra_context_store_instance.clearHistory();
        } catch {
          // Ignore companion store errors
        }
      }
    }

    prevIdentityRef.current = identityKey;

    if (userId || userEmail) {
      syncUserStorageForMitra({ id: userId, email: userEmail, name: userName });
      window.__MITRA_USER_ID__ = userId;
      window.__MITRA_USER_EMAIL__ = userEmail;
      window.__MITRA_USER_NAME__ = userName;

      if (el) {
        if (userId) el.setAttribute("user-id", userId);
        if (userEmail) el.setAttribute("user-email", userEmail);
        if (userName) el.setAttribute("user-name", userName);
      }

      if (window.__mitra_context_store_instance) {
        try {
          if (userId && typeof window.__mitra_context_store_instance.setUserId === "function") {
            window.__mitra_context_store_instance.setUserId(userId);
          }
          if (userEmail && typeof window.__mitra_context_store_instance.setUserEmail === "function") {
            window.__mitra_context_store_instance.setUserEmail(userEmail);
          }
        } catch {
          // Ignore companion store errors
        }
      }
    } else {
      delete window.__MITRA_USER_ID__;
      delete window.__MITRA_USER_EMAIL__;
      delete window.__MITRA_USER_NAME__;
      if (el) {
        el.removeAttribute("user-id");
        el.removeAttribute("user-email");
        el.removeAttribute("user-name");
      }
      if (window.__mitra_context_store_instance) {
        try {
          window.__mitra_context_store_instance.setUserId?.(null);
          window.__mitra_context_store_instance.setUserEmail?.(null);
        } catch {
          // Ignore companion store errors
        }
      }
    }

    const pageContext = {
      app: "workflow",
      hostApp: "workflow",
      route: location.pathname,
      search: location.search || "",
      pageTitle: document.title || "Infiverse - AI Workflow Management",
      userId,
      userEmail,
      userRole: user?.role || null,
      userName,
      branch: user?.branch || null,
    };

    window.__MITRA_PAGE_CONTEXT__ = pageContext;
    window.page_context = pageContext;
    if (el) {
      el.setAttribute("page-context", JSON.stringify(pageContext));
    }

    if (window.__mitra_event_bus?.emit) {
      try {
        window.__mitra_event_bus.emit("context.updated", {
          userId,
          userEmail,
          page_context: pageContext,
        });
      } catch {
        // Ignore companion event bus errors
      }
    }
  }, [shouldShowMitra, identityKey, userId, userEmail, userName, user?.role, user?.branch, location.pathname, location.search]);

  return null;
}

export default MitraContextSync;

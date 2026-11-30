import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

const LOCAL_AGENT_STATUS_URL = 'http://127.0.0.1:48121/status';
const POLL_INTERVAL_MS = 5000;
const LOCAL_TIMEOUT_MS = 1500;

/** Numeric version compare: 1.10.0 > 1.9.0; null/invalid compares equal. */
function compareVersions(a, b) {
  const left = String(a || '').split('.');
  const right = String(b || '').split('.');
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const l = parseInt(left[i] || '0', 10);
    const r = parseInt(right[i] || '0', 10);
    const ln = Number.isNaN(l) ? 0 : l;
    const rn = Number.isNaN(r) ? 0 : r;
    if (ln !== rn) return ln < rn ? -1 : 1;
  }
  return 0;
}

async function readLocalAgent() {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), LOCAL_TIMEOUT_MS);

  try {
    const response = await fetch(LOCAL_AGENT_STATUS_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    if (!response.ok) return null;

    const data = await response.json().catch(() => null);
    if (!data || data.status !== 'ok') return null;

    // The V1 agent exposes `loggedIn`. A running-but-logged-out agent must
    // not count as connected, so the download/sign-in actions come back.
    return {
      running: true,
      // Require an explicit signed-in state. A status server can stay up after
      // logout, so anything other than `true` must be treated as disconnected.
      loggedIn: data.loggedIn === true,
      version: data.version || null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Single source of truth for V1 employee-agent presence in the web app.
 *
 * - Local loopback confirms the agent is running on this laptop and signed in.
 * - Server heartbeat confirms the agent is connected for this account when the
 *   web app is opened from another device.
 */
export function useAgentConnection() {
  const [state, setState] = useState({
    isChecking: true,
    isAgentRunning: false,
    isAgentConnected: false,
    installed: false,
    online: false,
    version: null,
    latestVersion: null,
    updateAvailable: false,
    lastSeen: null,
    lastChecked: null,
  });
  const isMounted = useRef(true);

  const checkAgent = useCallback(async (opts) => {
    const silent = Boolean(opts && opts.silent === true);
    if (!silent && isMounted.current) {
      setState((prev) => ({ ...prev, isChecking: true }));
    }

    const local = await readLocalAgent();

    let remote = null;
    try {
      remote = await api.agent.status();
    } catch {
      // The server check may fail when the user is logged out of the web app.
    }

    // The installer artifact is the source of truth for the latest release so
    // the UI never promises an update that cannot actually be downloaded.
    let installerInfo = null;
    try {
      installerInfo = await api.agent.installerInfo();
    } catch {
      // Offline/server error: keep the known version and suppress Update.
    }

    const localConnected = Boolean(local && local.loggedIn);
    const remoteOnline = Boolean(remote && remote.online);
    const connected = localConnected || remoteOnline;
    const installed = Boolean((remote && remote.installed) || local);
    // A locally running agent is the source of truth for this machine. If its
    // version endpoint is unavailable, leave the version unknown instead of
    // falling back to a stale heartbeat from an earlier install.
    const version = local
      ? (local.version || null)
      : ((remote && remote.version) || null);
    // Only advertise an update when the artifact is actually available to serve.
    const latestVersion = installerInfo?.available === true
      ? (installerInfo.version || null)
      : null;

    const next = {
      isChecking: false,
      isAgentRunning: Boolean(local),
      isAgentConnected: connected,
      installed,
      online: connected,
      version,
      latestVersion,
      // Show Update only when both versions are known and the installed agent
      // is genuinely older. Unknown version hides both Update and "Up to date"
      // rather than nagging after an update or falsely claiming current.
      updateAvailable: Boolean(
        installed && version && latestVersion && compareVersions(latestVersion, version) > 0
      ),
      lastSeen: (remote && remote.lastSeen) || null,
      lastChecked: new Date(),
    };

    if (isMounted.current) setState(next);
    return next;
  }, []);

  useEffect(() => {
    isMounted.current = true;
    checkAgent();

    const intervalId = setInterval(() => checkAgent({ silent: true }), POLL_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') checkAgent({ silent: true });
    };

    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      isMounted.current = false;
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [checkAgent]);

  const openAgent = useCallback(() => {
    window.location.href = 'niyantran://open';
  }, []);

  return { ...state, checkAgent, openAgent };
}

export default useAgentConnection;

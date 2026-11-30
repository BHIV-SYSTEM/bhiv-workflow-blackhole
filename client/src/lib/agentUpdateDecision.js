/**
 * Pure, testable decision logic for the V1 desktop agent update button.
 *
 * Rules:
 * - A locally running agent is the source of truth for this machine.
 * - Update appears only when both versions are known and installed < latest.
 * - Unknown version hides both Update and "Up to date" instead of nagging.
 */

export function compareVersions(a, b) {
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

export function resolveInstalledVersion(local, remote) {
  if (local) return local.version || null;
  return (remote && remote.version) || null;
}

export function agentUpdateDecision({ installed, version, latestVersion } = {}) {
  const comparable = Boolean(installed && version && latestVersion);
  const updateAvailable = comparable && compareVersions(latestVersion, version) > 0;
  return {
    updateAvailable,
    showUpdate: Boolean(updateAvailable),
    // Only claim "Up to date" when both versions were actually checked.
    showUpToDate: Boolean(comparable && !updateAvailable),
  };
}

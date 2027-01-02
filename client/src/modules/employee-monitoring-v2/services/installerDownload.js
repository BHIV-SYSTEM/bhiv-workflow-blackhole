// The V1 employee-agent installer is the only agent package. This module is
// kept as a compatibility shim for legacy imports; it never calls V2 APIs.
import { detectClientPlatform, fetchInstallerInfo } from '@/services/agentInstallerDownload'
export { downloadAgentInstaller, getPlatformDownloadTarget } from '@/services/agentInstallerDownload'

export async function getInstallerInfo(platform = detectClientPlatform(), format = null) {
  try {
    return await fetchInstallerInfo(platform, format)
  } catch (err) {
    console.warn('[installerDownload] Failed to fetch installer info:', err.message)
    return null
  }
}

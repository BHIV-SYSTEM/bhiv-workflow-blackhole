import { useEffect, useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AlertTriangle, ArrowRight, ArrowUpCircle, CheckCircle2, Download, Monitor, RefreshCw, Wifi } from 'lucide-react'
import { useAgentConnection } from '@/hooks/useAgentConnection'
import {
  PLATFORM_DOWNLOAD_OPTIONS,
  detectClientPlatform,
  downloadAgentInstaller,
  getPlatformDownloadTarget,
} from '@/services/agentInstallerDownload'
import AgentInstallHelp from '@/components/attendance/AgentInstallHelp'
import { useToast } from '@/hooks/use-toast'
import api from '@/lib/api'

/**
 * V1 employee-agent status and installer actions.
 *
 * Download/Open actions sit on the left side of the card (header area), not
 * at the bottom. The download button disappears as soon as the web app
 * detects a signed-in V1 agent, and comes back after uninstall or agent
 * logout — detection is live, never a one-shot "already downloaded" flag.
 */
export default function AgentStatusCard({ className = '' }) {
  const { toast } = useToast()
  const [selectedId, setSelectedId] = useState(() => getPlatformDownloadTarget(detectClientPlatform()).id)
  const [isDownloading, setIsDownloading] = useState(false)
  const [network, setNetwork] = useState({ checking: true, ipAddress: null, onOfficeNetwork: false, configured: false, unavailable: false, addressUnavailableReason: null })
  const {
    isAgentConnected,
    isAgentRunning,
    installed,
    version,
    latestVersion,
    updateAvailable,
    showUpToDate: agentUpToDate,
    isChecking,
    lastSeen,
    lastChecked,
    checkAgent,
    openAgent,
  } = useAgentConnection()

  useEffect(() => {
    let active = true
    const checkNetwork = async () => {
      try {
        const response = await api.get('/attendance/office-network')
        const data = response?.data || response || {}
        if (active) {
          setNetwork({
            checking: false,
            ipAddress: data.ipAddress || null,
            onOfficeNetwork: data.onOfficeNetwork === true,
            configured: data.configured === true,
            unavailable: false,
            addressUnavailableReason: data.addressUnavailableReason || null,
          })
        }
      } catch {
        if (active) setNetwork({ checking: false, ipAddress: null, onOfficeNetwork: false, configured: false, unavailable: true, addressUnavailableReason: null })
      }
    }
    checkNetwork()
    const intervalId = setInterval(checkNetwork, 30000)
    return () => {
      active = false
      clearInterval(intervalId)
    }
  }, [])

  const selectedTarget =
    PLATFORM_DOWNLOAD_OPTIONS.find((opt) => opt.id === selectedId) || getPlatformDownloadTarget()

  const handleDownload = async () => {
    setIsDownloading(true)
    try {
      const result = await downloadAgentInstaller(selectedTarget.platform, selectedTarget.format)
      toast({
        title: 'Download started',
        description: `${result.fileName} is downloading in your browser. Once finished, open it from Downloads and sign in.`,
      })
      checkAgent({ silent: true })
    } catch (err) {
      toast({
        title: 'Download failed',
        description: err.message || 'Could not download the desktop agent.',
        variant: 'destructive',
      })
    } finally {
      setIsDownloading(false)
    }
  }

  const statusLabel = isAgentConnected
    ? 'Connected'
    : isAgentRunning
      ? 'Signed out'
      : installed
        ? 'Installed · Offline'
        : 'Not installed'

  const ready = !(isChecking && !lastChecked)
  const showDownload = ready && !installed
  const showUpdate = ready && installed && updateAvailable
  const showUpToDate = ready && agentUpToDate

  return (
    <Card className={`flex flex-col neo-card shadow-lg border-l-4 border-l-purple-500 ${className}`}>
      <CardHeader className="border-b bg-gradient-to-r from-purple-500/5 to-transparent">
        <div className="flex items-start justify-between gap-3">
          {/* Left side: identity, live status and the download/open actions */}
          <div className="flex items-start gap-3 min-w-0">
            <div className="h-10 w-10 rounded-xl bg-purple-600/15 border border-purple-500/30 flex items-center justify-center text-purple-500 shrink-0">
              <Monitor className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <CardTitle className="text-base flex flex-wrap items-center gap-2">
                Niyantran Desktop Agent
                {version && (
                  <Badge variant="outline" className="text-[10px] font-mono">v{version}</Badge>
                )}
              </CardTitle>
              <CardDescription className="mt-0.5">
                Required to start your workday on a laptop/PC. On mobile you can start without it.
              </CardDescription>
            </div>
          </div>

          <Button
            variant="ghost"
            size="sm"
            onClick={checkAgent}
            disabled={isChecking}
            title="Refresh agent status"
            className="shrink-0"
          >
            <RefreshCw className={`h-4 w-4 ${isChecking ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </CardHeader>

      <CardContent className="flex-1 flex flex-col justify-between gap-4 pt-5">
        <div className="space-y-4">
          <div className={`rounded-lg border px-3 py-2.5 text-xs ${network.onOfficeNetwork ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-muted-foreground/25 bg-muted/40 text-muted-foreground'}`}>
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 font-semibold"><Wifi className="h-3.5 w-3.5" />Current network IP</span>
              <span className="font-mono">{network.checking ? 'Checking…' : (network.ipAddress || (network.addressUnavailableReason === 'LOCAL_PROXY_ADDRESS' ? 'Local proxy detected' : 'Unavailable'))}</span>
            </div>
            {!network.checking && (
              <p className="mt-1">
                {network.onOfficeNetwork
                  ? 'Office Wi-Fi/LAN verified.'
                  : network.unavailable
                    ? 'The server has not yet loaded the IP verification endpoint. Restart the backend, then refresh this dashboard.'
                    : network.addressUnavailableReason === 'LOCAL_PROXY_ADDRESS'
                      ? 'The app is running through localhost, so the server cannot see your Wi-Fi public IP. Use the deployed server or configure its reverse proxy to forward the client IP.'
                    : network.configured
                    ? 'Not on the configured office Wi-Fi/LAN.'
                    : 'Office Wi-Fi verification is not configured.'}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={
                isAgentConnected
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
              }
            >
              {isAgentConnected ? (
                <CheckCircle2 className="h-3.5 w-3.5 mr-1 shrink-0" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 mr-1 shrink-0" />
              )}
              {statusLabel}
            </Badge>
            {lastSeen && !isAgentConnected && (
              <span className="text-xs text-muted-foreground">
                Last connected {new Date(lastSeen).toLocaleString()}
              </span>
            )}
          </div>

          {(showDownload || showUpdate) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {PLATFORM_DOWNLOAD_OPTIONS.map((opt) => (
                <Button
                  key={opt.id}
                  type="button"
                  size="sm"
                  variant={selectedTarget.id === opt.id ? 'default' : 'outline'}
                  onClick={() => setSelectedId(opt.id)}
                  className="h-7 px-2.5 text-xs"
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            {showDownload && (
              <Button
                onClick={handleDownload}
                disabled={isDownloading}
                className="bg-purple-600 hover:bg-purple-500 text-white px-4 h-10"
              >
                <Download className="h-4 w-4 shrink-0" />
                <span>{isDownloading ? 'Downloading…' : `Download Agent (${selectedTarget.extLabel})${latestVersion ? ` (v${latestVersion})` : ''}`}</span>
              </Button>
            )}
            {showUpdate && (
              <Button
                onClick={handleDownload}
                disabled={isDownloading}
                className="bg-purple-600 hover:bg-purple-500 text-white px-4 h-10"
              >
                <ArrowUpCircle className="h-4 w-4 shrink-0" />
                <span>{isDownloading ? 'Updating…' : `Update Agent (${selectedTarget.extLabel})${latestVersion ? ` (v${latestVersion})` : ''}`}</span>
              </Button>
            )}
            {showUpToDate && (
              <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 px-3 h-10">
                <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                Up to date
              </Badge>
            )}
            <Button variant="outline" onClick={openAgent} className="px-4 h-10">
              <span>Open Agent</span>
              <ArrowRight className="h-3.5 w-3.5 shrink-0" />
            </Button>
          </div>
        </div>

        {!isAgentConnected && !(isChecking && !lastChecked) && (
          <p className="text-xs text-muted-foreground leading-relaxed">
            {isAgentRunning
              ? 'The agent is running but signed out. Open it and sign in with your account.'
              : `Install the ${selectedTarget.osName} agent (${selectedTarget.extLabel}), then open it and sign in. This page will update automatically.`}
          </p>
        )}
        {isAgentConnected && (
          <p className="text-xs text-muted-foreground leading-relaxed">
            Agent connected — the download button is hidden while it stays signed in. It returns
            automatically if the agent is uninstalled or signs out.
          </p>
        )}
        {!isAgentConnected && showDownload && (
          <AgentInstallHelp compact platform={selectedTarget.platform} format={selectedTarget.format} />
        )}
      </CardContent>
    </Card>
  )
}

import { useEffect, useState } from 'react';
import { ArrowUpCircle, AlertTriangle, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { downloadAgentInstaller } from '@/services/agentInstallerDownload';

export function AgentUpdateBanner({ agentConnection }) {
  const { toast } = useToast();
  const [downloading, setDownloading] = useState(false);
  const [dismissedVersion, setDismissedVersion] = useState(() => {
    try {
      return sessionStorage.getItem('niyantran_agent_banner_dismissed') || '';
    } catch {
      return '';
    }
  });

  const updateAvailable = Boolean(agentConnection?.updateAvailable);
  const updateRequired = Boolean(agentConnection?.updateRequired);
  const version = agentConnection?.version;
  const latestVersion = agentConnection?.latestVersion;
  const releaseNotes = agentConnection?.releaseNotes;

  // Fire a one-time web toast notification when a new agent update is detected
  useEffect(() => {
    if (!updateAvailable || !latestVersion) return;
    try {
      const notified = sessionStorage.getItem('niyantran_agent_toast_notified');
      if (notified === latestVersion) return;
      sessionStorage.setItem('niyantran_agent_toast_notified', latestVersion);
    } catch {
      // continue even if sessionStorage is unavailable
    }

    toast({
      title: updateRequired
        ? `Agent Update Required (v${latestVersion})`
        : `Agent Update Available (v${latestVersion})`,
      description: `Your Desktop Agent is on v${version || '?'}. Please update to v${latestVersion} (running agents also auto-update in the background).`,
      variant: updateRequired ? 'destructive' : 'default',
      duration: 8000,
    });
  }, [updateAvailable, updateRequired, version, latestVersion, toast]);

  if (!updateAvailable || !latestVersion) return null;
  if (!updateRequired && dismissedVersion === latestVersion) return null;

  const handleDismiss = () => {
    setDismissedVersion(latestVersion);
    try {
      sessionStorage.setItem('niyantran_agent_banner_dismissed', latestVersion);
    } catch {
      // ignore
    }
  };

  const handleDownloadUpdate = async () => {
    setDownloading(true);
    try {
      const res = await downloadAgentInstaller('exe');
      toast({
        title: 'Update download started',
        description: `${res.fileName} is downloading in your browser. Run it once finished if your agent did not auto-update.`,
      });
      agentConnection?.checkAgent?.({ silent: true });
    } catch (err) {
      toast({
        title: 'Update download failed',
        description: err.message || 'Could not download the latest agent installer.',
        variant: 'destructive',
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div
      className={`mb-4 rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm ${
        updateRequired
          ? 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
          : 'border-primary/35 bg-primary/10 text-foreground'
      }`}
    >
      <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
        <div
          className={`p-2 rounded-lg shrink-0 ${
            updateRequired ? 'bg-red-500/20 text-red-500' : 'bg-primary/15 text-primary'
          }`}
        >
          {updateRequired ? (
            <AlertTriangle className="h-4 w-4" />
          ) : (
            <ArrowUpCircle className="h-4 w-4" />
          )}
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            <span>
              {updateRequired
                ? `Desktop Agent update required (v${latestVersion})`
                : `New Desktop Agent update available (v${latestVersion})`}
            </span>
            {version && (
              <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-background/70 border border-border/60 text-muted-foreground">
                v{version} → v{latestVersion}
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            {updateRequired
              ? 'Monitoring is paused until you update. Please update your agent now.'
              : 'Please update your Infiverse Agent — or keep the desktop agent open to auto-update silently.'}
            {releaseNotes ? ` · ${releaseNotes}` : ''}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <Button
          size="sm"
          onClick={handleDownloadUpdate}
          disabled={downloading}
          className={`h-8 text-xs ${
            updateRequired
              ? 'bg-red-600 hover:bg-red-700 text-white'
              : 'bg-primary hover:bg-primary/90 text-primary-foreground'
          }`}
        >
          {downloading ? (
            <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" data-spinner="true" />
          ) : (
            <ArrowUpCircle className="h-3.5 w-3.5 mr-1.5" />
          )}
          {downloading ? 'Downloading…' : `Update Agent (v${latestVersion})`}
        </Button>
        {!updateRequired && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={handleDismiss}
            aria-label="Dismiss update notification"
            className="h-8 w-8 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>
    </div>
  );
}

export default AgentUpdateBanner;


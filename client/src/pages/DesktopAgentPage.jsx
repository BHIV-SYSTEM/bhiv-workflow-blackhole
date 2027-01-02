/**
 * NIYANTRAN EMPLOYEE MONITORING
 * Desktop Agent Download Page
 * Provides a permanent, visible entry for employees to download the V1 Desktop Agent
 * across Windows (.exe), macOS (.dmg), and Linux (.AppImage / .deb).
 */

import React, { useEffect, useState } from 'react';
import {
  detectClientPlatform,
  downloadAgentInstaller,
  fetchInstallerInfo,
} from '../services/agentInstallerDownload.js';
import { Button } from '../modules/employee-monitoring-v2/components/ui/Button.jsx';
import Badge from '../modules/employee-monitoring-v2/components/ui/Badge.jsx';
import { ArrowUpCircle, CheckCircle2, Download } from 'lucide-react';
import PrivacyShieldBadge from '../modules/employee-monitoring-v2/components/common/PrivacyShieldBadge.jsx';
import { Card, CardHeader, CardTitle, CardContent } from '../modules/employee-monitoring-v2/components/ui/Card.jsx';
import { useAgentConnection } from '../hooks/useAgentConnection';
import AgentInstallHelp from '../components/attendance/AgentInstallHelp.jsx';

const PLATFORM_OPTIONS = [
  { id: 'win32', format: 'exe', label: 'Windows (.exe)', extLabel: '.exe' },
  { id: 'darwin', format: 'dmg', label: 'macOS (.dmg)', extLabel: '.dmg' },
  { id: 'linux-appimage', platform: 'linux', format: 'appimage', label: 'Linux (.AppImage)', extLabel: '.AppImage' },
  { id: 'linux-deb', platform: 'linux', format: 'deb', label: 'Linux (.deb)', extLabel: '.deb' },
];

function initialOptionId() {
  const detected = detectClientPlatform();
  if (detected === 'darwin') return 'darwin';
  if (detected === 'linux') return 'linux-appimage';
  return 'win32';
}

export const DesktopAgentPage = () => {
  const [selectedId, setSelectedId] = useState(initialOptionId);
  const [platformInfo, setPlatformInfo] = useState(null);
  const [status, setStatus] = useState(null); // null | 'downloading' | 'success' | 'error'
  const [errorDetail, setErrorDetail] = useState(null);
  const {
    installed,
    latestVersion,
    updateAvailable,
    showUpToDate: agentUpToDate,
    isChecking,
    lastChecked,
    checkAgent,
  } = useAgentConnection();

  const selectedOption = PLATFORM_OPTIONS.find((opt) => opt.id === selectedId) || PLATFORM_OPTIONS[0];
  const selectedPlatform = selectedOption.platform || selectedOption.id;
  const selectedFormat = selectedOption.format;

  useEffect(() => {
    let active = true;
    fetchInstallerInfo(selectedPlatform, selectedFormat)
      .then((info) => {
        if (active) setPlatformInfo(info);
      })
      .catch(() => {
        if (active) setPlatformInfo(null);
      });
    return () => {
      active = false;
    };
  }, [selectedPlatform, selectedFormat]);

  // Same live Download / Update / Up-to-date logic as AgentStatusCard.
  const ready = !(isChecking && !lastChecked);
  const showDownload = ready && !installed;
  const showUpdate = ready && installed && updateAvailable;
  const showUpToDate = ready && agentUpToDate;
  const displayVersion = platformInfo?.version || latestVersion;
  const platformUnavailable = platformInfo && platformInfo.available === false;

  const handleDownload = async () => {
    setStatus('downloading');
    setErrorDetail(null);
    try {
      await downloadAgentInstaller(selectedPlatform, selectedFormat);
      setStatus('success');
      checkAgent({ silent: true });
    } catch (err) {
      console.error('Agent download failed:', err);
      setErrorDetail(err.message || 'Unknown error');
      setStatus('error');
    }
  };

  return (
    <div className="space-y-6 max-w-3xl mx-auto p-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-xl">
            <Download className="w-5 h-5" />
            Desktop Agent Download
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Download the Niyantran Desktop Agent for Windows, macOS, or Linux. The agent enforces transparent work-hour tracking on your machine.
          </p>

          <div className="flex flex-wrap gap-2">
            {PLATFORM_OPTIONS.map((opt) => (
              <Button
                key={opt.id}
                type="button"
                variant={selectedId === opt.id ? 'primary' : 'outline'}
                size="sm"
                onClick={() => {
                  setSelectedId(opt.id);
                  setStatus(null);
                  setErrorDetail(null);
                }}
              >
                {opt.label}
              </Button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            {showDownload && (
              <Button
                variant="primary"
                size="md"
                icon={Download}
                onClick={handleDownload}
                disabled={status === 'downloading' || platformUnavailable}
              >
                {status === 'downloading'
                  ? 'Downloading…'
                  : `Download Agent (${selectedOption.extLabel})${displayVersion ? ` (v${displayVersion})` : ''}`}
              </Button>
            )}
            {showUpdate && (
              <Button
                variant="primary"
                size="md"
                icon={ArrowUpCircle}
                onClick={handleDownload}
                disabled={status === 'downloading' || platformUnavailable}
              >
                {status === 'downloading'
                  ? 'Updating…'
                  : `Update Agent (${selectedOption.extLabel})${displayVersion ? ` (v${displayVersion})` : ''}`}
              </Button>
            )}
            {showUpToDate && (
              <Badge variant="success">
                <CheckCircle2 className="w-4 h-4" /> Up to date
              </Badge>
            )}
            {platformUnavailable && (
              <span className="text-sm text-amber-400">
                The {selectedOption.label} build has not been uploaded to this server yet.
              </span>
            )}
            {status === 'success' && (
              <span className="text-sm text-emerald-400">
                ✅ Download started ({platformInfo?.fileName || selectedOption.extLabel}). Check your Downloads folder to install.
              </span>
            )}
            {status === 'error' && (
              <span className="text-sm text-rose-400">
                ❌ Download failed — {errorDetail}
              </span>
            )}
          </div>
          <div className="mt-4">
            {/* Privacy badge – reinforces the 100% privacy guarantee */}
            <PrivacyShieldBadge />
          </div>
          <AgentInstallHelp platform={selectedPlatform} format={selectedFormat} />
        </CardContent>
      </Card>
    </div>
  );
};

export default DesktopAgentPage;

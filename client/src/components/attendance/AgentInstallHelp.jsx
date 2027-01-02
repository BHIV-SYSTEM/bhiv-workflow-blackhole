import React, { useEffect, useState } from 'react';
import { AlertTriangle, Download, MonitorX, ShieldCheck, Terminal } from 'lucide-react';
import { detectClientPlatform, fetchInstallerInfo } from '@/services/agentInstallerDownload';

/**
 * Employee-facing troubleshooting for desktop agent installation across
 * Windows, macOS, and Linux.
 */
export default function AgentInstallHelp({ compact = false, platform: propPlatform = null, format: propFormat = null }) {
  const [meta, setMeta] = useState(null);
  const platform = propPlatform || detectClientPlatform();
  const format = propFormat || (platform === 'darwin' ? 'dmg' : platform === 'linux' ? 'appimage' : 'exe');

  useEffect(() => {
    let active = true;
    fetchInstallerInfo(platform, format)
      .then((info) => {
        if (active && info && info.available !== false) setMeta(info);
        else if (active) setMeta(null);
      })
      .catch(() => {
        // Help panel still works without server metadata.
      });
    return () => {
      active = false;
    };
  }, [platform, format]);

  const stepsByPlatform = {
    darwin: [
      {
        icon: ShieldCheck,
        title: 'macOS says app is from an unidentified developer',
        body: (
          <>
            Open the <code>.dmg</code>, drag <strong>Employee Activity Agent</strong> into{' '}
            <strong>Applications</strong>, then right-click → <strong>Open</strong> (or allow it in{' '}
            <strong>System Settings → Privacy &amp; Security</strong>).
          </>
        ),
      },
      {
        icon: MonitorX,
        title: 'Grant Accessibility, Input Monitoring, Screen Recording & Location',
        body: (
          <>
            In <strong>System Settings → Privacy &amp; Security</strong>, enable{' '}
            <strong>Accessibility</strong>, <strong>Input Monitoring</strong>,{' '}
            <strong>Screen Recording</strong>, and <strong>Location Services</strong> for Employee Activity Agent so tracking and Start Day work properly.
          </>
        ),
      },
    ],
    linux: [
      {
        icon: Download,
        title: format === 'deb' ? 'Installing the .deb package' : 'Running the .AppImage file',
        body: format === 'deb' ? (
          <>
            Run <code>sudo apt install ./Employee-Activity-Agent.deb</code> (or open with your Software Installer), then launch it from the Applications menu.
          </>
        ) : (
          <>
            Make the file executable first: <code>chmod +x &quot;Employee Activity Agent-*.AppImage&quot;</code>, then double-click or run it from terminal.
          </>
        ),
      },
      {
        icon: MonitorX,
        title: 'Wayland vs X11 session note',
        body: (
          <>
            Global input counting and active window detection require an <strong>X11</strong> session (or XWayland). If activity counts stay zero on Wayland, switch to an X11 desktop session on the login screen.
          </>
        ),
      },
    ],
    win32: [
      {
        icon: MonitorX,
        title: 'Windows says "This app can\'t run on your PC"',
        body: (
          <>
            The file was corrupted or truncated during download.{' '}
            <strong>Download it again from the button above</strong> — every download is
            now checked against the server&apos;s SHA-256 checksum before it is saved, so a
            broken file is never written to disk. If it still fails, restart the PC and
            retry, and make sure it is a 64-bit Windows 10/11 machine.
          </>
        ),
      },
      {
        icon: Download,
        title: 'Chrome says the download was blocked',
        body: (
          <>
            Chrome flags uncommon <code>.exe</code> downloads. In Chrome, open{' '}
            <code>chrome://downloads</code>, find the file, and click <strong>Keep</strong>{' '}
            (or re-download and choose <strong>Keep anyway</strong> when the banner appears).
            <br />
            <span className="text-muted-foreground">
              IT: deploy <code>docs/policies/chrome-agent-download-exemption.json</code> via
              Chrome Enterprise policy to allow <code>.exe</code> downloads from this domain
              on managed machines.
            </span>
          </>
        ),
      },
      {
        icon: ShieldCheck,
        title: 'SmartScreen says "Windows protected your PC"',
        body: (
          <>
            The installer is unsigned, so SmartScreen warns on first run. Click{' '}
            <strong>More info → Run anyway</strong>.
            <br />
            <span className="text-muted-foreground">
              IT: apply <code>docs/policies/windows-smartscreen-off.reg</code> on
              company-managed machines to remove the prompt entirely.
            </span>
          </>
        ),
      },
    ],
  };

  const steps = stepsByPlatform[platform] || stepsByPlatform.win32;

  const visible = compact ? steps.slice(0, 1) : steps;

  return (
    <div className="rounded-lg border border-border/60 bg-muted/30 p-4 space-y-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5">
        <AlertTriangle className="h-3.5 w-3.5" />
        Install problems? Try these fixes
      </p>

      <ul className="space-y-3">
        {visible.map(({ icon: Icon, title, body }) => (
          <li key={title} className="flex gap-2.5 text-xs leading-relaxed">
            <Icon className="h-4 w-4 shrink-0 mt-0.5 text-amber-500" />
            <div>
              <p className="font-medium text-foreground">{title}</p>
              <p className="text-muted-foreground mt-0.5">{body}</p>
            </div>
          </li>
        ))}
      </ul>

      {!compact && meta?.sha256 && (
        <p className="text-[11px] text-muted-foreground font-mono break-all flex items-start gap-1.5">
          <Terminal className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>
            SHA-256 ({meta.fileName}): {meta.sha256}
            <br />
            {platform === 'win32'
              ? `Verify manually: PowerShell → Get-FileHash .\\"${meta.fileName}" -Algorithm SHA256`
              : platform === 'darwin'
                ? `Verify manually: shasum -a 256 "${meta.fileName}"`
                : `Verify manually: sha256sum "${meta.fileName}"`}
          </span>
        </p>
      )}
    </div>
  );
}

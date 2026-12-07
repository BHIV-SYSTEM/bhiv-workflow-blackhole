import React, { useEffect, useState } from 'react';
import { AlertTriangle, Download, MonitorX, ShieldCheck, Terminal } from 'lucide-react';
import { fetchInstallerInfo } from '@/services/agentInstallerDownload';

/**
 * Employee-facing troubleshooting for the three real-world installer failures:
 *
 *   1. "This app can't run on your PC"  → corrupted/truncated download.
 *      (Downloads are now SHA-256 verified automatically — this panel explains
 *      what to do if it still happens and exposes the checksum for IT.)
 *   2. Chrome "blocked / not downloaded safely"
 *   3. SmartScreen "Windows protected your PC"
 *
 * The Chrome and SmartScreen fixes are OS/browser-level, so both the
 * click-through steps for employees and the enterprise policy files for IT
 * (docs/policies/*) are listed here — nothing else in the app surfaces them.
 */
export default function AgentInstallHelp({ compact = false }) {
  const [meta, setMeta] = useState(null);

  useEffect(() => {
    let active = true;
    fetchInstallerInfo()
      .then((info) => {
        if (active && info && info.available !== false) setMeta(info);
      })
      .catch(() => {
        // Help panel still works without server metadata.
      });
    return () => {
      active = false;
    };
  }, []);

  const steps = [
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
  ];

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
            Verify manually: PowerShell → Get-FileHash .\&quot;{meta.fileName}&quot; -Algorithm SHA256
          </span>
        </p>
      )}
    </div>
  );
}

# Agent download / install warnings

Two warnings are shown by the browser and operating system. They are not produced by the Niyantran web app, and no JavaScript/header can silently remove them.

## 1. Chrome "suspicious / uncommon download"

Chrome Safe Browsing decides this from file reputation, signer reputation, and download history. The download route already sends a correct `.exe` MIME type and `Content-Disposition`, but Chrome still decides independently.

### Best fix

Sign the installer with a trusted Authenticode certificate and serve it from the stable HTTPS domain already used by the app. Reputation improves after the same signed file is downloaded by managed devices.

Build with a certificate:

```bash
set CSC_LINK=path\to\certificate.pfx
set CSC_KEY_PASSWORD=your-password
cd employee-agent
npm run build:win
```

`win.signingHashAlgorithms` and `win.rfc3161TimeStampServer` are configured in `employee-agent/package.json`.

### Immediate fix for managed devices

Apply `docs/policies/chrome-agent-download-exemption.json` through Chrome Enterprise policy (Google Admin Console, MDM, or Windows registry policy). It exempts only `.exe` downloads from `niyantran.blackholeinfiverse.com`.

## 2. Windows SmartScreen "Windows protected your PC"

SmartScreen is also outside app code. It is based on the signer and reputation of the executable.

### Best fix

Sign the installer with a trusted code-signing certificate as above. After reputation builds, the warning disappears for users.

### Immediate fix for managed devices

Apply `docs/policies/windows-smartscreen-off.reg` as an admin on internal machines. This disables SmartScreen for the device, so use it only on company-managed systems.

## Update button after installing a new agent

The installer now closes a running older agent before replacing it (`employee-agent/build/installer.nsh`). This stops the old process from continuing to answer `127.0.0.1:48121/status` with the old version. The web app also prefers the locally running agent version over stale server heartbeat data, and hides Update/Up-to-date when the version cannot be determined.

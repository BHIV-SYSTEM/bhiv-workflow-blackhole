!macro customInit
  ; Close an older running V1 agent before replacing it. Without this, the old
  ; process keeps owning 127.0.0.1:48121 and the web dashboard keeps reading the
  ; old version from its loopback /status endpoint, so Update never disappears.
  ; Kill the STATUS PORT owner first: that process may run under a different
  ; image name (a dev `electron .` instance or an old install) which taskkill
  ; by image name would miss. NSIS `$$` escapes pass a literal `$` to PowerShell.
  ExecWait 'powershell -NoProfile -NonInteractive -Command "$$p = (Get-NetTCPConnection -LocalPort 48121 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess; if ($$p) { Stop-Process -Id $$p -Force -ErrorAction SilentlyContinue }"' $0
  DetailPrint "Status-port owner check completed (exit $0)."
  ; Do not use /T (tree kill) here: an external auto-updater wrapper spawned
  ; before quit may still be waiting to relaunch the updated agent after /S.
  ExecWait 'taskkill /IM "Employee Activity Agent.exe" /F' $0
  DetailPrint "Previous agent process check completed (taskkill exit $0)."
!macroend

!macro customUnInit
  ; Uninstall-time agent teardown, so the web dashboard's "Download Agent"
  ; button returns the moment this agent is removed:
  ;   1. Ask a RUNNING agent to shut down gracefully — the agent itself then
  ;      notifies the backend with its own session token (/shutdown endpoint).
  ;   2. If the agent was already closed before uninstalling, read the stored
  ;      session token from disk and clear the server-side flag directly.
  ;   3. Force-close whatever is left so no file stays locked for deletion.
  ; Everything is best-effort: the server also heals the flag after 7 days
  ; without a heartbeat, and a failed notify must never block uninstall.
  ; The PowerShell one-liner is backtick-quoted so its own single quotes pass
  ; through verbatim. EVERY dollar sign must be doubled ($$): NSIS expands
  ; $name inside string literals and would otherwise corrupt $tok/$json/etc.,
  ; making the .ps1 unparseable — verified with makensis (zero warnings).
  StrCpy $8 "$TEMP\niyantran-uninstall-notify.ps1"
  FileOpen $9 $8 w
  FileWrite $9 `try { Invoke-WebRequest -Uri 'http://127.0.0.1:48121/shutdown' -Method Post -TimeoutSec 2 -UseBasicParsing | Out-Null } catch {}; Start-Sleep -Milliseconds 700; $$tok = $$null; $$base = $$null; foreach ($$cfg in @($$env:APPDATA + '\Employee Activity Agent\config.json', $$env:APPDATA + '\employee-activity-agent\config.json')) { if (Test-Path -LiteralPath $$cfg) { try { $$json = Get-Content -LiteralPath $$cfg -Raw | ConvertFrom-Json; if ($$json.authToken) { $$tok = $$json.authToken }; if ($$json.apiBaseUrl) { $$base = $$json.apiBaseUrl.TrimEnd('/') }; if ($$tok -and $$base) { break } } catch {} } }; $$targets = @(); if ($$base) { $$targets += ($$base + '/api/agent/uninstall') }; $$targets += 'https://niyantran.blackholeinfiverse.com/api/agent/uninstall'; $$targets += 'http://127.0.0.1:5000/api/agent/uninstall'; if ($$tok) { foreach ($$t in $$targets) { try { $$resp = Invoke-WebRequest -Uri $$t -Method Post -Headers @{'x-auth-token'=$$tok} -ContentType 'application/json' -Body '{}' -TimeoutSec 3 -UseBasicParsing; if ($$resp.StatusCode -ge 200 -and $$resp.StatusCode -lt 300) { break } } catch {} } }`
  FileClose $9
  ExecWait 'powershell -NoProfile -ExecutionPolicy Bypass -File "$8"' $0
  DetailPrint "Agent uninstall notify completed (exit $0)."
  Delete $8
  ; Belt and braces: make sure no agent process survives into the file delete.
  ExecWait 'taskkill /IM "Employee Activity Agent.exe" /F /T' $0
!macroend

!macro customInit
  ; Close an older running V1 agent before replacing it. Without this, the old
  ; process keeps owning 127.0.0.1:48121 and the web dashboard keeps reading the
  ; old version from its loopback /status endpoint, so Update never disappears.
  ExecWait 'taskkill /IM "Employee Activity Agent.exe" /F /T' $0
  DetailPrint "Previous agent process check completed (taskkill exit $0)."
!macroend

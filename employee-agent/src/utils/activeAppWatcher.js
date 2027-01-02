const { spawn, execFile } = require('child_process');

const APP_FRIENDLY_NAMES = {
  code: 'VS Code',
  'visual studio code': 'VS Code',
  chrome: 'Google Chrome',
  'google chrome': 'Google Chrome',
  msedge: 'Microsoft Edge',
  'microsoft edge': 'Microsoft Edge',
  firefox: 'Firefox',
  safari: 'Safari',
  explorer: 'File Explorer',
  finder: 'Finder',
  electron: 'Workflow App',
  slack: 'Slack',
  teams: 'Microsoft Teams',
  'microsoft teams': 'Microsoft Teams',
  notepad: 'Notepad',
  iterm2: 'iTerm2',
  terminal: 'Terminal',
  'gnome-terminal-server': 'Terminal',
  'gnome-terminal': 'Terminal',
  konsole: 'Terminal',
  windowsterminal: 'Windows Terminal'
};

function normalizeAppName(rawName) {
  const cleaned = (rawName || '').trim();
  if (!cleaned) return 'Desktop';
  return APP_FRIENDLY_NAMES[cleaned.toLowerCase()] || cleaned;
}

const MACOS_JXA_SCRIPT = `
try {
  const se = Application('System Events');
  const procs = se.applicationProcesses.whose({ backgroundOnly: false })();
  const front = procs.find((p) => p.frontmost());
  const app = front ? String(front.name() || 'Desktop') : 'Desktop';
  let title = '';
  try {
    if (front && front.windows.length > 0) {
      title = String(front.windows[0].name() || '');
    }
  } catch (e) {}
  const titles = [];
  for (let i = 0; i < procs.length; i += 1) {
    try {
      const p = procs[i];
      if (p.windows.length > 0) {
        const wTitle = String(p.windows[0].name() || '').trim();
        if (wTitle && titles.indexOf(wTitle) === -1) titles.push(wTitle);
      }
    } catch (e) {}
  }
  JSON.stringify({ app, title, titles });
} catch (e) {
  JSON.stringify({ app: 'Desktop', title: '', titles: [] });
}
`;

const LINUX_POLL_SCRIPT = `
app="Desktop"
title=""
if command -v xdotool >/dev/null 2>&1; then
  wid=$(xdotool getactivewindow 2>/dev/null)
  if [ -n "$wid" ]; then
    title=$(xdotool getwindowname "$wid" 2>/dev/null || true)
    wpid=$(xdotool getwindowpid "$wid" 2>/dev/null || true)
    if [ -n "$wpid" ]; then
      app=$(ps -p "$wpid" -o comm= 2>/dev/null || echo "Desktop")
    fi
  fi
elif command -v xprop >/dev/null 2>&1; then
  wid=$(xprop -root _NET_ACTIVE_WINDOW 2>/dev/null | awk '{print $NF}')
  if [ -n "$wid" ] && [ "$wid" != "0x0" ]; then
    title=$(xprop -id "$wid" _NET_WM_NAME 2>/dev/null | sed -n 's/.*= "\\(.*\\)"/\\1/p')
    wpid=$(xprop -id "$wid" _NET_WM_PID 2>/dev/null | awk '{print $NF}')
    if [ -n "$wpid" ] && [ "$wpid" -gt 0 ] 2>/dev/null; then
      app=$(ps -p "$wpid" -o comm= 2>/dev/null || echo "Desktop")
    fi
  fi
fi
printf 'APP:%s\nTITLE:%s\n' "$app" "$title"
if command -v wmctrl >/dev/null 2>&1; then
  wmctrl -l 2>/dev/null | sed 's/^[^ ]* *[^ ]* *[^ ]* /WIN:/'
fi
`;

class ActiveAppWatcher {
  constructor() {
    this.currentApp = 'Desktop';
    this.currentTitle = '';
    this.openWindowTitles = [];
    this.process = null;
    this.pollTimer = null;
    this._polling = false;
  }

  start() {
    if (this.process || this.pollTimer) return;

    if (process.platform === 'win32') {
      this._startWindows();
    } else if (process.platform === 'darwin') {
      this._startMacOS();
    } else if (process.platform === 'linux') {
      this._startLinux();
    }
  }

  _startWindows() {
    const script = `
Add-Type @"
  using System;
  using System.Runtime.InteropServices;
  using System.Text;
  public class WinUtils {
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  }
"@ -ErrorAction SilentlyContinue

while ($true) {
  try {
    $h = [WinUtils]::GetForegroundWindow()
    $p = 0
    [WinUtils]::GetWindowThreadProcessId($h, [ref]$p) | Out-Null
    $proc = Get-Process -Id $p -ErrorAction SilentlyContinue
    $sb = New-Object System.Text.StringBuilder 256
    [WinUtils]::GetWindowText($h, $sb, 256) | Out-Null
    $app = if ($proc) { $proc.ProcessName } else { "Desktop" }
    $title = $sb.ToString()
    $titles = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | ForEach-Object { $_.MainWindowTitle } | Select-Object -Unique | ConvertTo-Json -Compress)
    if (-not $titles -or $titles -eq 'null') { $titles = '[]' }
    Write-Output "APP:$app|$title|$titles"
  } catch {}
  Start-Sleep -Milliseconds 1500
}
`;

    try {
      this.process = spawn('powershell.exe', [
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-Command', script
      ], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      });

      this.process.stdout.on('data', (data) => {
        const lines = data.toString().split('\n');
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith('APP:')) {
            const parts = trimmed.substring(4).split('|');
            const appName = normalizeAppName(parts[0]);
            const title = parts[1] ? parts[1].trim() : '';
            try {
              const titlesJson = parts.slice(2).join('|');
              const titles = JSON.parse(titlesJson || '[]');
              this.openWindowTitles = Array.isArray(titles) ? titles : [String(titles)];
            } catch {
              this.openWindowTitles = [];
            }

            this.currentApp = appName;
            this.currentTitle = title;
          }
        }
      });

      this.process.on('error', (err) => {
        console.warn('ActiveAppWatcher error:', err.message);
      });
    } catch (e) {
      console.warn('Failed to start ActiveAppWatcher:', e.message);
    }
  }

  _startMacOS() {
    const poll = () => {
      if (this._polling) return;
      this._polling = true;
      execFile(
        'osascript',
        ['-l', 'JavaScript', '-e', MACOS_JXA_SCRIPT],
        { timeout: 2000 },
        (err, stdout) => {
          this._polling = false;
          if (err || !stdout) return;
          try {
            const parsed = JSON.parse(stdout.trim());
            this.currentApp = normalizeAppName(parsed.app);
            this.currentTitle = (parsed.title || '').trim();
            this.openWindowTitles = Array.isArray(parsed.titles) ? parsed.titles : [];
          } catch (_) {
            // Ignore malformed JSON from transient accessibility failure
          }
        }
      );
    };
    poll();
    this.pollTimer = setInterval(poll, 1500);
    if (typeof this.pollTimer.unref === 'function') this.pollTimer.unref();
  }

  _startLinux() {
    const poll = () => {
      if (this._polling) return;
      this._polling = true;
      execFile(
        'sh',
        ['-c', LINUX_POLL_SCRIPT],
        { timeout: 2000 },
        (err, stdout) => {
          this._polling = false;
          if (err || !stdout) return;
          const lines = stdout.split(/\r?\n/);
          const titles = [];
          for (const line of lines) {
            if (line.startsWith('APP:')) {
              this.currentApp = normalizeAppName(line.slice(4));
            } else if (line.startsWith('TITLE:')) {
              this.currentTitle = line.slice(6).trim();
            } else if (line.startsWith('WIN:')) {
              const winTitle = line.slice(4).trim();
              if (winTitle && !titles.includes(winTitle)) titles.push(winTitle);
            }
          }
          if (titles.length > 0) {
            this.openWindowTitles = titles;
          } else if (this.currentTitle) {
            this.openWindowTitles = [this.currentTitle];
          }
        }
      );
    };
    poll();
    this.pollTimer = setInterval(poll, 1500);
    if (typeof this.pollTimer.unref === 'function') this.pollTimer.unref();
  }

  getCurrentApp() {
    return this.currentApp;
  }

  getCurrentTitle() {
    return this.currentTitle;
  }

  getOpenWindowTitles() {
    return this.openWindowTitles.slice();
  }

  stop() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this._polling = false;
    if (this.process) {
      try {
        this.process.kill();
      } catch (e) {}
      this.process = null;
    }
  }
}

const instance = new ActiveAppWatcher();
instance.ActiveAppWatcher = ActiveAppWatcher;
instance.normalizeAppName = normalizeAppName;
module.exports = instance;

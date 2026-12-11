/**
 * Office network attestation evidence (Tier 1) for the desktop agent.
 *
 * Many office PCs have no GPS chip, so they can never produce the precise
 * fix the Start Day gate asks for. For those machines the strongest evidence
 * of WHERE the work happens is the network the machine is attached to: the
 * Wi-Fi SSID/BSSID it is joined to, its address on the LAN and the default
 * gateway it reaches the internet through.
 *
 * This module only READS what Windows already exposes (netsh, Get-NetIPConfiguration,
 * arp). It never estimates a position, never calls a geolocation service and
 * never invents coordinates — the backend decides what the evidence means and
 * verifies the request's own address independently.
 */
const { execFile } = require('child_process');

const NETWORK_TIMEOUT_MS = 6000;

const POWERSHELL_NETWORK_PS = `
$ErrorActionPreference = 'SilentlyContinue'
$wlan = (netsh wlan show interfaces) -join "\`n"
$ssid = ''
$bssid = ''
if ($wlan -match '(?m)^\\s*SSID\\s*:\\s*(.+)$') { $ssid = $Matches[1].Trim() }
if ($wlan -match '(?m)^\\s*BSSID\\s*:\\s*(.+)$') { $bssid = $Matches[1].Trim() }
$ip = ''
$gw = ''
$cfg = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | Select-Object -First 1
if ($cfg) {
  $addr = $cfg.IPv4Address | Select-Object -First 1
  if ($addr) { $ip = $addr.IPAddress }
  $route = $cfg.IPv4DefaultGateway | Select-Object -First 1
  if ($route) { $gw = $route.NextHop }
}
$mac = ''
if ($gw) {
  $arpText = (arp -a $gw) -join "\`n"
  $escaped = [regex]::Escape($gw)
  if ($arpText -match ("(?m)^" + $escaped + "\\s+([0-9a-fA-F\\-]{17})")) { $mac = $Matches[1] }
}
'SSID=' + $ssid
'BSSID=' + $bssid
'IP=' + $ip
'GATEWAY=' + $gw
'GATEWAY_MAC=' + $mac
`;

function parseOutput(stdout) {
  const out = {};
  String(stdout || '')
    .split(/\r?\n/)
    .forEach((line) => {
      const idx = line.indexOf('=');
      if (idx === -1) return;
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim();
      if (['SSID', 'BSSID', 'IP', 'GATEWAY', 'GATEWAY_MAC'].includes(key)) out[key] = val;
    });
  return out;
}

let cached = null;
let cachedAt = 0;
const CACHE_TTL_MS = 30 * 1000;

function readNetwork() {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', POWERSHELL_NETWORK_PS],
      { timeout: NETWORK_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (err) return resolve(null);
        const parsed = parseOutput(stdout);
        resolve({
          ssid: parsed.SSID || null,
          bssid: parsed.BSSID || null,
          localIp: parsed.IP || null,
          gatewayIp: parsed.GATEWAY || null,
          gatewayMac: parsed.GATEWAY_MAC || null
        });
      }
    );
  });
}

/**
 * Returns { ssid, bssid, localIp, gatewayIp, gatewayMac } (fields may be null
 * on a wired/no-Wi-Fi machine). Cached briefly so repeated Start Day dialogs
 * do not spawn a PowerShell process each time.
 */
async function getNetworkInfo({ allowCache = true } = {}) {
  const now = Date.now();
  if (allowCache && cached && now - cachedAt < CACHE_TTL_MS) return cached;
  const info = await readNetwork();
  if (info) {
    cached = info;
    cachedAt = now;
  }
  return info || cached || null;
}

module.exports = { getNetworkInfo, parseOutput };

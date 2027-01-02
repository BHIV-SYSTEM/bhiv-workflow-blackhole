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

function execFileText(cmd, args) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { timeout: NETWORK_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (err) return resolve('');
        resolve(String(stdout || ''));
      }
    );
  });
}

function parseArpMac(text) {
  const match = String(text || '').match(/\b([0-9a-fA-F]{1,2}[:-]){5}[0-9a-fA-F]{1,2}\b/);
  return match ? match[0] : null;
}

function parseMacNetworkOutputs({ routeOut = '', ipOut = '', arpOut = '', airportOut = '' } = {}) {
  const ifaceMatch = String(routeOut).match(/interface:\s*(\S+)/);
  const gwMatch = String(routeOut).match(/gateway:\s*(\S+)/);
  const localIp = String(ipOut).trim() || null;
  const gatewayIp = gwMatch ? gwMatch[1].trim() : null;
  const gatewayMac = parseArpMac(arpOut);
  let ssid = null;
  const ssidMatch = String(airportOut).match(/Current Wi-Fi Network:\s*(.+)$/m);
  if (ssidMatch && !/not associated/i.test(ssidMatch[1])) {
    ssid = ssidMatch[1].trim() || null;
  }
  return {
    iface: ifaceMatch ? ifaceMatch[1].trim() : null,
    ssid,
    bssid: null,
    localIp,
    gatewayIp,
    gatewayMac
  };
}

function parseLinuxNetworkOutputs({ routeOut = '', ipOut = '', neighOut = '', nmcliOut = '', iwgetidOut = '' } = {}) {
  const gwMatch = String(routeOut).match(/default\s+via\s+(\S+)\s+dev\s+(\S+)/);
  const gatewayIp = gwMatch ? gwMatch[1] : null;
  const iface = gwMatch ? gwMatch[2] : null;
  const ipMatch = String(ipOut).match(/\binet\s+(\d+\.\d+\.\d+\.\d+)/);
  const localIp = ipMatch ? ipMatch[1] : null;
  const gatewayMac = parseArpMac(neighOut);

  let ssid = null;
  let bssid = null;
  for (const line of String(nmcliOut).split(/\r?\n/)) {
    if (!line.startsWith('yes:')) continue;
    const rest = line.slice(4);
    const bssidMatch = rest.match(/((?:[0-9A-Fa-f]{2}(?:\\:|\:)){5}[0-9A-Fa-f]{2})$/);
    if (bssidMatch) {
      bssid = bssidMatch[1].replace(/\\:/g, ':');
      ssid = rest.slice(0, rest.length - bssidMatch[0].length).replace(/:$/, '').trim() || null;
    } else {
      ssid = rest.replace(/:$/, '').trim() || null;
    }
    break;
  }
  if (!ssid && String(iwgetidOut).trim()) {
    ssid = String(iwgetidOut).trim();
  }

  return { iface, ssid, bssid, localIp, gatewayIp, gatewayMac };
}

async function readWindowsNetwork() {
  const stdout = await execFileText('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', POWERSHELL_NETWORK_PS
  ]);
  if (!stdout) return null;
  const parsed = parseOutput(stdout);
  return {
    ssid: parsed.SSID || null,
    bssid: parsed.BSSID || null,
    localIp: parsed.IP || null,
    gatewayIp: parsed.GATEWAY || null,
    gatewayMac: parsed.GATEWAY_MAC || null
  };
}

async function readMacNetwork() {
  const routeOut = await execFileText('route', ['-n', 'get', 'default']);
  const base = parseMacNetworkOutputs({ routeOut });
  const [ipOut, arpOut, airportOut] = await Promise.all([
    base.iface ? execFileText('ipconfig', ['getifaddr', base.iface]) : Promise.resolve(''),
    base.gatewayIp ? execFileText('arp', ['-n', base.gatewayIp]) : Promise.resolve(''),
    base.iface ? execFileText('networksetup', ['-getairportnetwork', base.iface]) : Promise.resolve('')
  ]);
  const parsed = parseMacNetworkOutputs({ routeOut, ipOut, arpOut, airportOut });
  return {
    ssid: parsed.ssid,
    bssid: parsed.bssid,
    localIp: parsed.localIp,
    gatewayIp: parsed.gatewayIp,
    gatewayMac: parsed.gatewayMac
  };
}

async function readLinuxNetwork() {
  const routeOut = await execFileText('ip', ['route', 'show', 'default']);
  const base = parseLinuxNetworkOutputs({ routeOut });
  const [ipOut, neighOut, nmcliOut, iwgetidOut] = await Promise.all([
    base.iface ? execFileText('ip', ['-o', '-4', 'addr', 'show', 'dev', base.iface]) : Promise.resolve(''),
    base.gatewayIp ? execFileText('ip', ['neigh', 'show', base.gatewayIp]) : Promise.resolve(''),
    execFileText('nmcli', ['-t', '-f', 'active,ssid,bssid', 'dev', 'wifi']),
    execFileText('iwgetid', ['-r'])
  ]);
  const parsed = parseLinuxNetworkOutputs({ routeOut, ipOut, neighOut, nmcliOut, iwgetidOut });
  return {
    ssid: parsed.ssid,
    bssid: parsed.bssid,
    localIp: parsed.localIp,
    gatewayIp: parsed.gatewayIp,
    gatewayMac: parsed.gatewayMac
  };
}

function readNetwork() {
  if (process.platform === 'win32') return readWindowsNetwork();
  if (process.platform === 'darwin') return readMacNetwork();
  if (process.platform === 'linux') return readLinuxNetwork();
  return Promise.resolve(null);
}

/**
 * Returns { ssid, bssid, localIp, gatewayIp, gatewayMac } (fields may be null
 * on a wired/no-Wi-Fi machine). Cached briefly so repeated Start Day dialogs
 * do not spawn a subprocess each time.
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

module.exports = {
  getNetworkInfo,
  parseOutput,
  parseMacNetworkOutputs,
  parseLinuxNetworkOutputs
};

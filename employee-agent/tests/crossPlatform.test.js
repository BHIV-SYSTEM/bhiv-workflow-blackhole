const { test } = require('node:test');
const assert = require('node:assert/strict');
const activeAppWatcher = require('../src/utils/activeAppWatcher');
const networkInfo = require('../src/utils/networkInfo');

test('normalizes friendly app names across Windows, macOS, and Linux', () => {
  assert.equal(activeAppWatcher.normalizeAppName('Code'), 'VS Code');
  assert.equal(activeAppWatcher.normalizeAppName('Visual Studio Code'), 'VS Code');
  assert.equal(activeAppWatcher.normalizeAppName('Google Chrome'), 'Google Chrome');
  assert.equal(activeAppWatcher.normalizeAppName('Safari'), 'Safari');
  assert.equal(activeAppWatcher.normalizeAppName('iTerm2'), 'iTerm2');
  assert.equal(activeAppWatcher.normalizeAppName('gnome-terminal-server'), 'Terminal');
  assert.equal(activeAppWatcher.normalizeAppName(''), 'Desktop');
});

test('parses macOS network outputs (route, ipconfig, arp, networksetup)', () => {
  const parsed = networkInfo.parseMacNetworkOutputs({
    routeOut: [
      '   route to: default',
      'destination: default',
      '    gateway: 192.168.1.1',
      '  interface: en0'
    ].join('\n'),
    ipOut: '192.168.1.42\n',
    arpOut: '? (192.168.1.1) at aa:bb:cc:dd:ee:ff on en0 ifscope [ethernet]\n',
    airportOut: 'Current Wi-Fi Network: Office-5G\n'
  });

  assert.equal(parsed.iface, 'en0');
  assert.equal(parsed.gatewayIp, '192.168.1.1');
  assert.equal(parsed.localIp, '192.168.1.42');
  assert.equal(parsed.gatewayMac, 'aa:bb:cc:dd:ee:ff');
  assert.equal(parsed.ssid, 'Office-5G');
});

test('parses Linux network outputs (ip route, ip addr, ip neigh, nmcli)', () => {
  const parsed = networkInfo.parseLinuxNetworkOutputs({
    routeOut: 'default via 10.0.0.1 dev wlan0 proto dhcp metric 600\n',
    ipOut: '3: wlan0    inet 10.0.0.88/24 brd 10.0.0.255 scope global dynamic noprefixroute wlan0\n',
    neighOut: '10.0.0.1 lladdr 11:22:33:44:55:66 REACHABLE\n',
    nmcliOut: [
      'no:NeighborNet:00\\:11\\:22\\:33\\:44\\:55',
      'yes:BHIV-Office:AA\\:BB\\:CC\\:DD\\:EE\\:FF'
    ].join('\n')
  });

  assert.equal(parsed.iface, 'wlan0');
  assert.equal(parsed.gatewayIp, '10.0.0.1');
  assert.equal(parsed.localIp, '10.0.0.88');
  assert.equal(parsed.gatewayMac, '11:22:33:44:55:66');
  assert.equal(parsed.ssid, 'BHIV-Office');
  assert.equal(parsed.bssid, 'AA:BB:CC:DD:EE:FF');
});


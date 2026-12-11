/**
 * Privacy hard-stop window patterns.
 *
 * A window (application name + title) matching this pattern belongs to a
 * personal/privacy application — messengers, mail, personal photo and cloud
 * storage, password managers. Two invariants are enforced with it:
 *
 *   1. Screenshots of such windows are never captured or stored
 *      (agent capture-time block + server ingest-time block).
 *   2. Their window titles are never rendered on any monitoring surface —
 *      Live Team Overview and friends show "<App> — Private" instead.
 *
 * KEEP IN SYNC WITH:
 *   - employee-agent/src/managers/screenshotEngine.js  (capture-time block)
 *   - client/src/lib/privacyPatterns.js                (display-time redaction)
 *
 * Word-boundary matching is deliberate: "photos" must not block Photoshop,
 * "drive" must not block "driver", but "WhatsApp" must block both the desktop
 * app and a Chrome tab titled "WhatsApp - Google Chrome".
 */
const PRIVACY_WINDOW_REGEX = new RegExp(
  '\\b(' +
    'web\\.whatsapp\\.com|whatsapp(?:\\s+web)?|telegram|signal|' + // personal messengers (incl. WhatsApp Web tabs)
    'gmail|email|outlook|thunderbird|protonmail|mail|' + // mail clients / webmail
    'photos?|google\\s?drive|onedrive|dropbox|drive|' + // personal media + cloud drives
    'keepass|1password|bitwarden' + // password managers
    ')\\b',
  'i'
);

/** True when the window must never be captured or its title displayed. */
function isPrivacyWindow(appName, windowTitle) {
  return PRIVACY_WINDOW_REGEX.test(`${String(appName || '')} ${String(windowTitle || '')}`);
}

module.exports = { PRIVACY_WINDOW_REGEX, isPrivacyWindow };

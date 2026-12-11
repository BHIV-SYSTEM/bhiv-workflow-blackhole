/**
 * Privacy redaction for activity titles (client display layer).
 *
 * Titles matching these patterns belong to personal windows — messengers,
 * mail, personal photos/cloud drives, password managers — and are rendered as
 * "<App> — Private" on every monitoring surface. Everything else is shown in
 * full, including the browser's active tab, so Live Team Overview reports
 * what people are actually working on (e.g. "Video Name - YouTube - Google
 * Chrome").
 *
 * KEEP IN SYNC WITH:
 *   - server/utils/privacyPatterns.js (server-side redaction + capture block)
 *   - employee-agent/src/managers/screenshotEngine.js (capture-time block)
 *
 * Word-boundary matching: "photos" must not redact Photoshop, "drive" must
 * not redact "driver", but "WhatsApp" redacts the desktop app and a Chrome
 * tab titled "WhatsApp - Google Chrome".
 */
export const PRIVACY_WINDOW_REGEX = new RegExp(
  '\\b(' +
    'web\\.whatsapp\\.com|whatsapp(?:\\s+web)?|telegram|signal|' +
    'gmail|email|outlook|thunderbird|protonmail|mail|' +
    'photos?|google\\s?drive|onedrive|dropbox|drive|' +
    'keepass|1password|bitwarden' +
    ')\\b',
  'i'
);

/** True when the window title must never be displayed. */
export function isPrivacyWindow(appName, windowTitle) {
  return PRIVACY_WINDOW_REGEX.test(`${String(appName || '')} ${String(windowTitle || '')}`);
}

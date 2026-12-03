const path = require('path');
const os = require('os');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const isVercel = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const writableRoot = isVercel ? os.tmpdir() : path.join(__dirname, '..');

module.exports = {
  isVercel,
  essUrl: process.env.ESS_ATTENDANCE_URL || 'https://ess.agnesitsolutions.com/modules/attendance/index.php',
  username: process.env.ESS_USERNAME || '',
  password: process.env.ESS_PASSWORD || '',
  selectors: {
    username: process.env.ESS_USERNAME_SELECTOR || 'input[name="username"], input[name="email"], input[type="email"], #username, #email',
    password: process.env.ESS_PASSWORD_SELECTOR || 'input[name="password"], input[type="password"], #password',
    loginButton: process.env.ESS_LOGIN_BUTTON_SELECTOR || 'button[type="submit"], input[type="submit"]',
    checkinButton: process.env.ESS_CHECKIN_BUTTON_SELECTOR || '#checkinBtn, button:has-text("Check In"), button:has-text("Clock In")',
    checkoutButton: process.env.ESS_CHECKOUT_BUTTON_SELECTOR || '#checkoutBtn, button:has-text("Check Out"), button:has-text("Clock Out")',
  },
  schedule: {
    checkinCron: process.env.CHECKIN_CRON || '0 9 * * 1-5',
    checkoutCron: process.env.CHECKOUT_CRON || '0 18 * * 1-5',
    timezone: process.env.TIMEZONE || 'Asia/Kolkata',
    publicHolidays: (process.env.PUBLIC_HOLIDAYS || '2026-01-01,2026-01-26,2026-08-15,2026-10-02,2026-12-25')
      .split(',')
      .map((d) => d.trim())
      .filter(Boolean),
  },
  approvalTimeoutMinutes: Number(process.env.APPROVAL_TIMEOUT_MINUTES || 30),
  approvalSecret: process.env.APPROVAL_SECRET || process.env.TELEGRAM_BOT_TOKEN || 'ess-bot-local-secret-change-me',
  cronSecret: process.env.CRON_SECRET || '',
  telegram: {
    botToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
    chatId: (process.env.TELEGRAM_CHAT_ID || '').trim(),
  },
  webPort: Number(process.env.WEB_PORT || 3456),
  publicUrl: process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : `http://localhost:${Number(process.env.WEB_PORT || 3456)}`),
  headless: isVercel ? true : process.env.HEADLESS !== 'false',
  dryRun: process.env.DRY_RUN !== 'false',
  geolocation:
    process.env.ESS_LATITUDE && process.env.ESS_LONGITUDE
      ? {
          latitude: Number(process.env.ESS_LATITUDE),
          longitude: Number(process.env.ESS_LONGITUDE),
          accuracy: Number(process.env.ESS_GEOLOCATION_ACCURACY || 20),
        }
      : null,
  paths: {
    browserProfile: path.join(writableRoot, 'browser-profile'),
    screenshotsDir: path.join(writableRoot, 'screenshots'),
    historyFile: path.join(writableRoot, 'data', 'history.json'),
  },
};

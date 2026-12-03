const cron = require('node-cron');
const notifier = require('node-notifier');
const { exec } = require('child_process');
const config = require('./config');
const approvalManager = require('./approvalManager');
const { initTelegramNotifier } = require('./telegramNotifier');
const { startWebServer } = require('./webServer');

function openBrowserUrl(url) {
  if (process.platform === 'win32') {
    exec(`start "" "${url}"`);
  }
}

function initDesktopNotifier() {
  approvalManager.on('requested', (req) => {
    const dashboardUrl = `http://localhost:${config.webPort}`;
    console.log(`[Scheduler] Approval requested: ${req.label} (ID: ${req.id}) -> ${dashboardUrl}`);
    notifier.notify(
      {
        title: `ESS Bot: ${req.label}`,
        message: 'Click to open approval dashboard & confirm attendance.',
        wait: true,
        timeout: 20,
      },
      (err, response) => {
        if (!err && (response === 'activate' || response === 'clicked')) {
          openBrowserUrl(dashboardUrl);
        }
      }
    );
  });

  approvalManager.on('completed', (rec) => {
    notifier.notify({
      title: `ESS Bot: ${rec.actionType.toUpperCase()} ${rec.status}`,
      message: rec.message,
    });
  });
}

function isHolidayToday() {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: config.schedule.timezone });
  return config.schedule.publicHolidays.includes(today);
}

function startScheduler() {
  cron.schedule(
    config.schedule.checkinCron,
    () => {
      if (isHolidayToday()) return console.log('[Scheduler] Public holiday today — skipping Check-In.');
      approvalManager.requestApproval('checkin', 'cron-9am');
    },
    { timezone: config.schedule.timezone }
  );

  cron.schedule(
    config.schedule.checkoutCron,
    () => {
      if (isHolidayToday()) return console.log('[Scheduler] Public holiday today — skipping Check-Out.');
      approvalManager.requestApproval('checkout', 'cron-6pm');
    },
    { timezone: config.schedule.timezone }
  );

  console.log(`[Scheduler] Check-In scheduled: "${config.schedule.checkinCron}" (${config.schedule.timezone})`);
  console.log(`[Scheduler] Check-Out scheduled: "${config.schedule.checkoutCron}" (${config.schedule.timezone})`);
}

function main() {
  console.log('=== ESS Attendance Automation Bot ===');
  console.log(`Target URL: ${config.essUrl}`);
  console.log(`Dry Run Mode: ${config.dryRun}`);

  startWebServer(approvalManager);
  initTelegramNotifier(approvalManager);
  initDesktopNotifier();
  startScheduler();

  const triggerIdx = process.argv.indexOf('--trigger');
  if (triggerIdx !== -1 && ['checkin', 'checkout'].includes(process.argv[triggerIdx + 1])) {
    const action = process.argv[triggerIdx + 1];
    console.log(`[CLI] Triggering ${action} approval prompt...`);
    approvalManager.requestApproval(action, 'cli');
  }
}

main();

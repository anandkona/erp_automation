const fs = require('fs');
const { chromium } = require('playwright');
const config = require('./config');

(async () => {
  fs.mkdirSync(config.paths.browserProfile, { recursive: true });
  console.log('Opening ESS Portal in visible Chromium using persistent profile:', config.paths.browserProfile);
  console.log('1. Log in manually (your session/cookies will be saved automatically).');
  console.log('2. Right-click -> Inspect the Check-In / Check-Out button to confirm selectors if needed.');
  console.log('3. Close the browser window when done.\n');

  const context = await chromium.launchPersistentContext(config.paths.browserProfile, {
    headless: false,
    viewport: { width: 1366, height: 850 },
  });

  const page = context.pages()[0] || (await context.newPage());
  await page.goto(config.essUrl, { waitUntil: 'domcontentloaded' });

  await new Promise((resolve) => context.on('close', resolve));
  console.log('Browser closed. Session profile saved.');
})();

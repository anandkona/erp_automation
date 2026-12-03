const fs = require('fs');
const path = require('path');
const config = require('./config');

async function hasCaptchaOrGate(page) {
  return page.evaluate(() => {
    const text = (document.body?.innerText || '').toLowerCase();
    const hasRecaptcha = Boolean(document.querySelector('iframe[src*="recaptcha"], .g-recaptcha, iframe[src*="hcaptcha"], iframe[src*="turnstile"]'));
    const hasChallengeText = text.includes('verify you are human') || text.includes('just a moment');
    return hasRecaptcha || hasChallengeText;
  });
}

async function isLoginFormVisible(page) {
  const pw = page.locator(config.selectors.password).first();
  return (await pw.count()) > 0 && (await pw.isVisible().catch(() => false));
}

async function launchBrowser() {
  const contextOptions = {
    viewport: { width: 1366, height: 850 },
    ...(config.geolocation
      ? { geolocation: config.geolocation, permissions: ['geolocation'] }
      : {}),
  };

  if (config.isVercel) {
    const { chromium } = require('playwright-core');
    const sparticuz = (await import('@sparticuz/chromium')).default;
    const executablePath = await sparticuz.executablePath();
    const browser = await chromium.launch({
      args: sparticuz.args,
      executablePath,
      headless: true,
    });
    const context = await browser.newContext(contextOptions);
    if (config.geolocation) {
      await context.grantPermissions(['geolocation'], { origin: new URL(config.essUrl).origin });
    }
    return {
      context,
      close: async () => {
        await context.close().catch(() => {});
        await browser.close().catch(() => {});
      },
    };
  }

  const { chromium } = require('playwright');
  fs.mkdirSync(config.paths.browserProfile, { recursive: true });
  const context = await chromium.launchPersistentContext(config.paths.browserProfile, {
    headless: config.headless,
    ...contextOptions,
  });
  if (config.geolocation) {
    await context.grantPermissions(['geolocation'], { origin: new URL(config.essUrl).origin });
  }
  return {
    context,
    close: async () => context.close().catch(() => {}),
  };
}

async function performAttendanceAction(actionType) {
  const isCheckin = actionType === 'checkin';
  const targetSelector = isCheckin ? config.selectors.checkinButton : config.selectors.checkoutButton;
  const label = isCheckin ? 'Check-In' : 'Check-Out';

  fs.mkdirSync(config.paths.screenshotsDir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const screenshotName = `${actionType}-${timestamp}.png`;
  const screenshotPath = path.join(config.paths.screenshotsDir, screenshotName);

  let session;
  try {
    session = await launchBrowser();
    const { context } = session;
    const page = context.pages()[0] || (await context.newPage());
    await page.goto(config.essUrl, { waitUntil: 'domcontentloaded', timeout: 40000 });
    await page.waitForTimeout(1500);

    if (await hasCaptchaOrGate(page)) {
      const buf = await page.screenshot({ path: screenshotPath, fullPage: true });
      return {
        success: false,
        screenshotName,
        screenshotPath,
        screenshotDataUrl: `data:image/png;base64,${buf.toString('base64')}`,
        message: 'CAPTCHA or human-verification gate detected. Manual login required.',
      };
    }

    if (await isLoginFormVisible(page)) {
      if (!config.username || !config.password) {
        const buf = await page.screenshot({ path: screenshotPath, fullPage: true });
        return {
          success: false,
          screenshotName,
          screenshotPath,
          screenshotDataUrl: `data:image/png;base64,${buf.toString('base64')}`,
          message: 'Login required. Set ESS_USERNAME and ESS_PASSWORD in Vercel Environment Variables (or .env).',
        };
      }

      await page.locator(config.selectors.username).first().fill(config.username);
      await page.locator(config.selectors.password).first().fill(config.password);
      await page.locator(config.selectors.loginButton).first().click();
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(1500);

      if (page.url() !== config.essUrl && !page.url().includes('attendance')) {
        await page.goto(config.essUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForTimeout(1500);
      }

      if ((await hasCaptchaOrGate(page)) || (await isLoginFormVisible(page))) {
        const buf = await page.screenshot({ path: screenshotPath, fullPage: true });
        return {
          success: false,
          screenshotName,
          screenshotPath,
          screenshotDataUrl: `data:image/png;base64,${buf.toString('base64')}`,
          message: 'Still on login/verification screen after login attempt. Check ESS_USERNAME/ESS_PASSWORD.',
        };
      }
    }

    const actionBtn = page.locator(targetSelector).first();
    const count = await actionBtn.count();

    if (count === 0) {
      const oppositeSelector = isCheckin ? config.selectors.checkoutButton : config.selectors.checkinButton;
      if ((await page.locator(oppositeSelector).count()) > 0) {
        const buf = await page.screenshot({ path: screenshotPath, fullPage: true });
        return {
          success: true,
          dryRun: config.dryRun,
          screenshotName,
          screenshotPath,
          screenshotDataUrl: `data:image/png;base64,${buf.toString('base64')}`,
          message: isCheckin
            ? 'Already checked in! (Check-Out button is currently active on the ESS portal).'
            : 'Already checked out (or not checked in yet). Check-In button is currently active.',
        };
      }

      const candidates = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('button, a.btn, input[type="submit"], input[type="button"]'))
          .map((el) => ({
            tag: el.tagName.toLowerCase(),
            id: el.id || '',
            cls: (el.className || '').toString().slice(0, 60),
            text: (el.innerText || el.value || '').trim().slice(0, 40),
          }))
          .filter((x) => x.text || x.id)
          .slice(0, 15);
      });
      const buf = await page.screenshot({ path: screenshotPath, fullPage: true });
      return {
        success: false,
        screenshotName,
        screenshotPath,
        screenshotDataUrl: `data:image/png;base64,${buf.toString('base64')}`,
        message: `Could not locate ${label} button on ${page.url()}. Found elements: ${JSON.stringify(candidates)}`,
      };
    }

    if (config.dryRun) {
      await actionBtn.scrollIntoViewIfNeeded().catch(() => {});
      const buf = await page.screenshot({ path: screenshotPath, fullPage: true });
      return {
        success: true,
        dryRun: true,
        screenshotName,
        screenshotPath,
        screenshotDataUrl: `data:image/png;base64,${buf.toString('base64')}`,
        message: `[DRY RUN] Located ${label} button on ${page.url()}. Set DRY_RUN=false in Environment Variables to click it for real.`,
      };
    }

    await actionBtn.click();
    await page.waitForTimeout(2500);
    const buf = await page.screenshot({ path: screenshotPath, fullPage: true });

    return {
      success: true,
      dryRun: false,
      screenshotName,
      screenshotPath,
      screenshotDataUrl: `data:image/png;base64,${buf.toString('base64')}`,
      message: `${label} completed successfully at ${new Date().toLocaleTimeString('en-IN', { timeZone: config.schedule.timezone })}.`,
    };
  } catch (err) {
    return {
      success: false,
      screenshotName: null,
      screenshotPath: null,
      screenshotDataUrl: null,
      message: `${label} failed: ${err.message}`,
    };
  } finally {
    if (session) {
      await session.close();
    }
  }
}

module.exports = { performAttendanceAction };

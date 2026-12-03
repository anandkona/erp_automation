const path = require('path');
const express = require('express');
const config = require('./config');
const {
  sendTelegramApprovalPrompt,
  sendTelegramResult,
  handleTelegramUpdate,
  tgApi,
} = require('./telegramNotifier');

function createApp(approvalManager) {
  const app = express();
  app.use(express.json());
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use('/screenshots', express.static(config.paths.screenshotsDir));

  app.get('/api/status', (req, res) => {
    const state = approvalManager.getState();
    const token = req.query.token;
    if (token) {
      const verified = approvalManager.verifyToken(token);
      if (verified && verified.valid) {
        state.tokenPending = {
          token,
          actionType: verified.actionType,
          label: verified.actionType === 'checkin' ? 'Morning Check-In (9:00 AM)' : 'Evening Check-Out (6:00 PM)',
          source: 'approval-link',
          expiresAt: new Date(verified.exp * 1000).toISOString(),
        };
      }
    }
    res.json(state);
  });

  app.post('/api/trigger', async (req, res) => {
    const { actionType } = req.body || {};
    if (!['checkin', 'checkout'].includes(actionType)) {
      return res.status(400).json({ ok: false, message: 'actionType must be checkin or checkout' });
    }
    const pending = approvalManager.requestApproval(actionType, 'web-ui');
    if (config.isVercel) {
      await sendTelegramApprovalPrompt(pending).catch(() => { });
    }
    res.json({ ok: true, pending });
  });

  app.post('/api/approve', async (req, res) => {
    const { id, token } = req.body || {};
    const result = await approvalManager.approve({ id, token }, 'Web Dashboard');
    if (config.isVercel) {
      await sendTelegramResult(result).catch(() => { });
    }
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/reject', (req, res) => {
    const { id, token } = req.body || {};
    const result = approvalManager.reject({ id, token }, 'Web Dashboard');
    res.status(result.ok ? 200 : 400).json(result);
  });

  // Vercel Cron endpoints (9:00 AM IST = 03:30 UTC, 6:00 PM IST = 12:30 UTC)
  app.get('/api/cron/:actionType', async (req, res) => {
    if (config.cronSecret && req.headers.authorization !== `Bearer ${config.cronSecret}`) {
      return res.status(401).json({ ok: false, message: 'Unauthorized cron request' });
    }
    const { actionType } = req.params;
    if (!['checkin', 'checkout'].includes(actionType)) {
      return res.status(400).json({ ok: false, message: 'Invalid actionType' });
    }
    const todayIst = new Date().toLocaleDateString('en-CA', { timeZone: config.schedule.timezone });
    if (config.schedule.publicHolidays.includes(todayIst)) {
      return res.json({ ok: true, skipped: true, date: todayIst, reason: 'Public holiday' });
    }
    const pending = approvalManager.requestApproval(actionType, 'vercel-cron');
    const tgResult = await sendTelegramApprovalPrompt(pending);
    res.json({ ok: true, pending, telegram: tgResult });
  });

  // Telegram Webhook endpoint for Vercel
  app.post('/api/telegram-webhook', async (req, res) => {
    try {
      await handleTelegramUpdate(req.body || {}, approvalManager);
    } catch (err) {
      console.error('[Telegram Webhook Error]', err);
    }
    res.json({ ok: true });
  });

  app.get('/api/setup-telegram-webhook', async (req, res) => {
    if (!config.telegram.botToken) {
      return res.status(400).json({ ok: false, message: 'TELEGRAM_BOT_TOKEN is not configured in environment variables.' });
    }
    const proto = req.headers['x-forwarded-proto'] || 'https';
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const webhookUrl = `${proto}://${host}/api/telegram-webhook`;
    const result = await tgApi('setWebhook', { url: webhookUrl });
    res.json({ ok: true, webhookUrl, telegramResponse: result });
  });

  return app;
}

function startWebServer(approvalManager) {
  const app = createApp(approvalManager);
  return app.listen(config.webPort, () => {
    console.log(`[Web UI] Approval dashboard running at http://localhost:${config.webPort}`);
  });
}

module.exports = { createApp, startWebServer };

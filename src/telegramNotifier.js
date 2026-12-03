const fs = require('fs');
const config = require('./config');

async function tgApi(method, body) {
  if (!config.telegram.botToken) return null;
  const res = await fetch(`https://api.telegram.org/bot${config.telegram.botToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json().catch(() => null);
}

async function sendTelegramApprovalPrompt(req) {
  if (!config.telegram.botToken || !config.telegram.chatId) return { ok: false, reason: 'Telegram not configured' };

  const emoji = req.actionType === 'checkin' ? '☀️' : '🌙';
  const approveUrl = `${config.publicUrl}/?token=${encodeURIComponent(req.token)}`;
  const text =
    `${emoji} <b>Attendance Confirmation Required</b>\n\n` +
    `<b>Action:</b> ${req.label}\n` +
    `<b>Portal:</b> ${config.essUrl}\n` +
    `<b>Mode:</b> ${config.dryRun ? 'DRY RUN (Safe Test)' : 'LIVE'}\n` +
    `<b>Expires:</b> ${new Date(req.expiresAt).toLocaleTimeString('en-IN', { timeZone: config.schedule.timezone })}\n\n` +
    `Tap a button below or open <a href="${approveUrl}">Approval Dashboard</a>:`;

  return tgApi('sendMessage', {
    chat_id: config.telegram.chatId,
    text,
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [
          { text: `✅ Approve ${req.actionType === 'checkin' ? 'Check-In' : 'Check-Out'}`, callback_data: `approve:${req.token}` },
          { text: '❌ Skip Today', callback_data: `reject:${req.token}` },
        ],
      ],
    },
  });
}

async function sendTelegramResult(rec) {
  if (!config.telegram.botToken || !config.telegram.chatId) return;
  const icon = rec.status === 'failed' ? '⚠️' : '✅';
  const caption = `${icon} <b>${(rec.actionType || '').toUpperCase()} Result</b>\n${rec.message}`;

  if (rec.screenshotPath && fs.existsSync(rec.screenshotPath)) {
    try {
      const form = new FormData();
      form.append('chat_id', config.telegram.chatId);
      form.append('caption', caption);
      form.append('parse_mode', 'HTML');
      form.append('photo', new Blob([fs.readFileSync(rec.screenshotPath)], { type: 'image/png' }), 'result.png');
      await fetch(`https://api.telegram.org/bot${config.telegram.botToken}/sendPhoto`, {
        method: 'POST',
        body: form,
      });
      return;
    } catch (err) {
      console.error('[Telegram] Failed to send photo:', err.message);
    }
  }
  await tgApi('sendMessage', { chat_id: config.telegram.chatId, text: caption, parse_mode: 'HTML' });
}

async function handleTelegramUpdate(update, approvalManager) {
  const authorizedChatId = String(config.telegram.chatId);

  if (update.callback_query) {
    const query = update.callback_query;
    if (String(query.message?.chat?.id) !== authorizedChatId) {
      await tgApi('answerCallbackQuery', { callback_query_id: query.id, text: 'Unauthorized chat.' });
      return { ok: false };
    }

    const idx = (query.data || '').indexOf(':');
    const decision = idx !== -1 ? query.data.slice(0, idx) : '';
    const token = idx !== -1 ? query.data.slice(idx + 1) : '';

    await tgApi('editMessageReplyMarkup', {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      reply_markup: { inline_keyboard: [] },
    });

    if (decision === 'approve') {
      await tgApi('answerCallbackQuery', { callback_query_id: query.id, text: 'Approved! Running on ESS portal...' });
      const res = await approvalManager.approve({ token }, 'Telegram');
      await sendTelegramResult(res);
      return res;
    }

    if (decision === 'reject') {
      await tgApi('answerCallbackQuery', { callback_query_id: query.id, text: 'Skipped.' });
      const res = approvalManager.reject({ token }, 'Telegram');
      await tgApi('sendMessage', {
        chat_id: authorizedChatId,
        text: `⏭️ <b>Skipped:</b> ${res.message}`,
        parse_mode: 'HTML',
      });
      return res;
    }
  }

  const msg = update.message;
  if (msg && String(msg.chat?.id) === authorizedChatId && typeof msg.text === 'string') {
    const cmd = msg.text.trim().split(/\s+/)[0];
    if (cmd === '/status') {
      const state = approvalManager.getState();
      await tgApi('sendMessage', {
        chat_id: authorizedChatId,
        parse_mode: 'HTML',
        text:
          `🤖 <b>ESS Attendance Bot Status</b>\n` +
          `<b>Environment:</b> ${state.isVercel ? 'Vercel Serverless' : 'Local'}\n` +
          `<b>Dry Run:</b> ${state.dryRun}\n` +
          `<b>Dashboard:</b> ${config.publicUrl}`,
      });
    } else if (cmd === '/checkin') {
      const req = approvalManager.requestApproval('checkin', 'telegram-command');
      await sendTelegramApprovalPrompt(req);
    } else if (cmd === '/checkout') {
      const req = approvalManager.requestApproval('checkout', 'telegram-command');
      await sendTelegramApprovalPrompt(req);
    }
  }

  return { ok: true };
}

function initTelegramNotifier(approvalManager) {
  if (!config.telegram.botToken || !config.telegram.chatId) {
    console.log('[Telegram] Disabled (TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set).');
    return null;
  }

  if (config.isVercel) {
    return null;
  }

  const TelegramBot = require('node-telegram-bot-api');
  const bot = new TelegramBot(config.telegram.botToken, { polling: true });

  approvalManager.on('requested', (req) => sendTelegramApprovalPrompt(req));
  approvalManager.on('completed', (rec) => sendTelegramResult(rec));
  approvalManager.on('rejected', (rec) =>
    tgApi('sendMessage', { chat_id: config.telegram.chatId, text: `⏭️ <b>Skipped:</b> ${rec.message}`, parse_mode: 'HTML' })
  );
  approvalManager.on('expired', (req) =>
    tgApi('sendMessage', { chat_id: config.telegram.chatId, text: `⏱️ <b>Expired:</b> ${req.label} timed out.`, parse_mode: 'HTML' })
  );

  bot.on('callback_query', (query) => handleTelegramUpdate({ callback_query: query }, approvalManager));
  bot.on('message', (msg) => handleTelegramUpdate({ message: msg }, approvalManager));

  console.log('[Telegram] Local polling started.');
  return bot;
}

module.exports = {
  initTelegramNotifier,
  sendTelegramApprovalPrompt,
  sendTelegramResult,
  handleTelegramUpdate,
  tgApi,
};

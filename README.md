# ESS Attendance Bot (`e:\BOT`)

Automated check-in (**9:00 AM IST**) and check-out (**6:00 PM IST**, Mon–Fri) bot for `https://ess.agnesitsolutions.com/modules/attendance/index.php` with **mandatory approval notifications** via **Telegram** and **Vercel Web Dashboard**.

---

## Vercel Deployment Guide

1. **Deploy with Vercel CLI**:
   ```powershell
   cd e:\BOT
   npx vercel --prod
   ```
2. **Set Environment Variables in Vercel Dashboard** (Project → Settings → Environment Variables):
   - `ESS_USERNAME` — your ESS login email/username
   - `ESS_PASSWORD` — your ESS password
   - `TELEGRAM_BOT_TOKEN` — token from `@BotFather`
   - `TELEGRAM_CHAT_ID` — your chat ID from `@userinfobot`
   - `APPROVAL_SECRET` — any random secret string for signing approval tokens
   - `DRY_RUN` — keep `true` while testing, set `false` when ready for live clicks
   - *(Optional)* `ESS_CHECKIN_BUTTON_SELECTOR` / `ESS_CHECKOUT_BUTTON_SELECTOR`
3. **Register Telegram Webhook**:
   After adding `TELEGRAM_BOT_TOKEN` and redeploying (`npx vercel --prod`), open:
   `https://<your-vercel-domain>/api/setup-telegram-webhook`
4. **Automated Cron Schedule (`vercel.json`)**:
   - Check-In Prompt: `30 3 * * 1-5` UTC (= **9:00 AM IST**, Mon–Fri) → `/api/cron/checkin`
   - Check-Out Prompt: `30 12 * * 1-5` UTC (= **6:00 PM IST**, Mon–Fri) → `/api/cron/checkout`

---

## Local Mode (Optional)
```powershell
cd e:\BOT
npm run inspect   # Open visible Chromium to inspect ESS selectors
npm start         # Local dashboard at http://localhost:3456
```

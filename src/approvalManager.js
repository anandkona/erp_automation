const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');
const config = require('./config');
const { performAttendanceAction } = require('./essAutomation');

class ApprovalManager extends EventEmitter {
  constructor() {
    super();
    this.pending = null;
    this.timeoutHandle = null;
    this.isExecuting = false;
    this.history = this._loadHistory();
  }

  _loadHistory() {
    try {
      if (fs.existsSync(config.paths.historyFile)) {
        return JSON.parse(fs.readFileSync(config.paths.historyFile, 'utf8'));
      }
    } catch (_) {}
    return [];
  }

  _saveHistory() {
    try {
      fs.mkdirSync(path.dirname(config.paths.historyFile), { recursive: true });
      const slim = this.history.slice(0, 25).map((item) => ({
        ...item,
        screenshotDataUrl: undefined,
      }));
      fs.writeFileSync(config.paths.historyFile, JSON.stringify(slim, null, 2));
    } catch (_) {}
  }

  _record(entry) {
    this.history.unshift({
      ...entry,
      recordedAt: new Date().toISOString(),
    });
    this._saveHistory();
  }

  signToken(actionType, expiresUnix) {
    const payload = `${actionType}:${expiresUnix}`;
    const sig = crypto
      .createHmac('sha256', config.approvalSecret)
      .update(payload)
      .digest('hex')
      .slice(0, 16);
    return `${actionType}.${expiresUnix}.${sig}`;
  }

  verifyToken(token) {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [actionType, expStr, sig] = parts;
    if (!['checkin', 'checkout'].includes(actionType)) return null;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || Math.floor(Date.now() / 1000) > exp) {
      return { expired: true, actionType };
    }
    const expected = this.signToken(actionType, exp).split('.')[2];
    if (sig !== expected) return null;
    return { valid: true, actionType, exp };
  }

  requestApproval(actionType, source = 'scheduler') {
    if (this.pending) {
      this._clearTimeout();
    }

    const id = crypto.randomUUID().slice(0, 8);
    const createdAt = new Date();
    const expiresUnix = Math.floor(createdAt.getTime() / 1000) + config.approvalTimeoutMinutes * 60;
    const token = this.signToken(actionType, expiresUnix);

    this.pending = {
      id,
      token,
      actionType,
      label: actionType === 'checkin' ? 'Morning Check-In (9:00 AM)' : 'Evening Check-Out (6:00 PM)',
      source,
      createdAt: createdAt.toISOString(),
      expiresAt: new Date(expiresUnix * 1000).toISOString(),
    };

    if (!config.isVercel) {
      this.timeoutHandle = setTimeout(() => {
        if (this.pending && this.pending.id === id) {
          const expired = this.pending;
          this.pending = null;
          this._record({
            id: expired.id,
            actionType: expired.actionType,
            status: 'expired',
            message: `Approval request expired after ${config.approvalTimeoutMinutes} minutes without response.`,
          });
          this.emit('expired', expired);
        }
      }, config.approvalTimeoutMinutes * 60 * 1000);
    }

    this.emit('requested', this.pending);
    return this.pending;
  }

  _clearTimeout() {
    if (this.timeoutHandle) {
      clearTimeout(this.timeoutHandle);
      this.timeoutHandle = null;
    }
  }

  async approve({ id, token } = {}, approvedBy = 'user') {
    let actionType = null;
    let reqId = id || 'stateless';

    if (token) {
      const verified = this.verifyToken(token);
      if (!verified) {
        return { ok: false, message: 'Invalid approval token.' };
      }
      if (verified.expired) {
        return { ok: false, message: `Approval link expired after ${config.approvalTimeoutMinutes} minutes.` };
      }
      actionType = verified.actionType;
    } else if (this.pending && (!id || this.pending.id === id)) {
      actionType = this.pending.actionType;
      reqId = this.pending.id;
    } else {
      return { ok: false, message: 'No matching pending approval request found (expired or already handled).' };
    }

    if (this.isExecuting) {
      return { ok: false, message: 'Action is already executing, please wait...' };
    }

    this.pending = null;
    this._clearTimeout();
    this.isExecuting = true;

    try {
      const result = await performAttendanceAction(actionType);
      const record = {
        id: reqId,
        actionType,
        approvedBy,
        status: result.success ? (result.dryRun ? 'dry_run_ok' : 'completed') : 'failed',
        screenshotName: result.screenshotName,
        screenshotDataUrl: result.screenshotDataUrl,
        message: result.message,
      };
      this._record(record);
      this.emit('completed', { ...record, screenshotPath: result.screenshotPath });
      return { ok: result.success, ...record };
    } finally {
      this.isExecuting = false;
    }
  }

  reject({ id, token } = {}, rejectedBy = 'user') {
    let actionType = null;
    let reqId = id || 'stateless';

    if (token) {
      const verified = this.verifyToken(token);
      if (!verified || verified.expired) {
        return { ok: false, message: 'Approval token is invalid or expired.' };
      }
      actionType = verified.actionType;
    } else if (this.pending && (!id || this.pending.id === id)) {
      actionType = this.pending.actionType;
      reqId = this.pending.id;
    } else {
      return { ok: false, message: 'No matching pending approval request found.' };
    }

    this.pending = null;
    this._clearTimeout();
    const label = actionType === 'checkin' ? 'Morning Check-In (9:00 AM)' : 'Evening Check-Out (6:00 PM)';
    const record = {
      id: reqId,
      actionType,
      rejectedBy,
      status: 'skipped',
      message: `${label} was skipped by ${rejectedBy}.`,
    };
    this._record(record);
    this.emit('rejected', record);
    return { ok: true, ...record };
  }

  getState() {
    return {
      isVercel: config.isVercel,
      pending: this.pending,
      isExecuting: this.isExecuting,
      dryRun: config.dryRun,
      essUrl: config.essUrl,
      schedule: config.schedule,
      telegramConfigured: Boolean(config.telegram.botToken && config.telegram.chatId),
      credentialsConfigured: Boolean(config.username && config.password),
      history: this.history,
    };
  }
}

module.exports = new ApprovalManager();

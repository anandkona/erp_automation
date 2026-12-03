const approvalManager = require('../src/approvalManager');
const { createApp } = require('../src/webServer');

const app = createApp(approvalManager);

module.exports = app;

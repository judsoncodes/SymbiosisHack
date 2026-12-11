require('dotenv').config({ quiet: true });

const express = require('express');
const cors = require('cors');

const app = express();
const port = process.env.PORT || 5000;
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: '64kb' }));

app.get(['/', '/health'], (_request, response) => {
  response.json({ status: 'ok', environment: process.env.NODE_ENV ?? null });
});

if (process.env.ENABLE_MODEL_B_REPLAY === 'true') {
  app.use('/model-b', require('./modelBProxy')(process.env.MODEL_B_PORT));
}

async function start() {
  if (process.env.ENABLE_BENCH_TELEMETRY === 'true') {
    const risk = await require('./risk')();
    risk.mount(app);
    require('./telemetry')(app, { onSamples: risk.ingest });
  }
  app.listen(port, process.env.VYRA_EXPRESS_HOST, (error) => {
    if (error) {
      console.error(`Express could not start on port ${port}: ${error.code || error.message}`);
      process.exitCode = 1;
      return;
    }
    console.log(`API listening on port ${port}`);
  });
}

start();

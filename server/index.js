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

app.get(['/', '/health'], (_request, response) => {
  response.json({ status: 'ok', environment: process.env.NODE_ENV ?? null });
});

app.listen(port, () => {
  console.log(`API listening on port ${port}`);
});

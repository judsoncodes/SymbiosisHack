// Fixed local research routes. Sensor ingestion is available on the Python loopback port only.
const express = require('express');

module.exports = function createModelBProxy(port = '8001') {
  const router = express.Router();
  const localhost = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
  if (!/^[0-9]{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('MODEL_B_PORT must be a local TCP port');
  }
  router.use((req, res, next) => {
    if (!localhost.has(req.socket.remoteAddress)) return res.status(403).json({ detail: 'Local replay only' });
    res.set('Cache-Control', 'no-store');
    next();
  });
  const forward = (endpoint, method = 'GET') => async (req, res) => {
    try {
      const url = new URL(endpoint, 'http://127.0.0.1:' + port);
      const response = await fetch(url, {
        method,
        ...(method === 'POST' && {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req.body),
        }),
        signal: AbortSignal.timeout(8000),
      });
      const body = await response.json();
      return res.status(response.status).json(body);
    } catch {
      return res.status(503).json({ detail: 'Local Model B service unavailable' });
    }
  };
  router.get('/ready', forward('/ready'));
  router.get('/metadata', forward('/v1/model-b/metadata'));
  router.get('/replay', forward('/v1/model-b/replay'));
  router.post('/observations', forward('/v1/model-b/observations', 'POST'));
  router.post('/reset', forward('/v1/model-b/reset', 'POST'));
  return router;
};

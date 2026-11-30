const express = require('express');
const { pool } = require('./db');
const redis = require('./redis');
const { encode } = require('./base62');
const { clickQueue } = require('./queue');
const rateLimit = require('./rateLimit');
const app = express();
app.use(express.json());

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

app.get('/health', (req, res) => res.send('ok'));

app.post('/shorten', rateLimit({ prefix: 'shorten', limit: Number(process.env.SHORTEN_LIMIT || 20) }), async (req, res) => {
  let parsed;
  try {
    parsed = new URL((req.body || {}).url);
  } catch {
    return res.status(400).json({ error: 'Invalid URL' });
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return res.status(400).json({ error: 'Only http/https URLs allowed' });
  }

  const ins = await pool.query(
    'INSERT INTO links(long_url) VALUES($1) RETURNING id',
    [parsed.href]
  );
  const code = encode(ins.rows[0].id);
  await pool.query('UPDATE links SET code=$1 WHERE id=$2', [code, ins.rows[0].id]);
  res.status(201).json({ code, short_url: `${BASE_URL}/${code}` });
});

app.get('/stats/:code', async (req, res) => {
  const r = await pool.query(
    'SELECT count(*)::int AS clicks FROM clicks WHERE code=$1',
    [req.params.code]
  );
  res.json({ code: req.params.code, clicks: r.rows[0].clicks });
});

// This route must stay LAST, after /health and /stats
app.get('/:code', rateLimit({ prefix: 'redirect', limit: Number(process.env.REDIRECT_LIMIT || 600) }), async (req, res) => {
  const { code } = req.params;
  const key = `url:${code}`;

  let longUrl = await redis.get(key); // 1. look in the cache first
  if (!longUrl) {
    const r = await pool.query('SELECT long_url FROM links WHERE code=$1', [code]);
    if (!r.rows.length) return res.status(404).json({ error: 'Not found' });
    longUrl = r.rows[0].long_url;
    await redis.set(key, longUrl, 'EX', 3600); // 2. save in cache for 1 hour
  }

  // Send the click to the queue; the worker saves it later
  clickQueue
    .add('click', {
      code,
      ip: req.ip,
      userAgent: req.get('user-agent') || '',
      at: Date.now(),
    })
    .catch((e) => console.error('enqueue failed', e.message));

  res.redirect(302, longUrl);
});

module.exports = app;
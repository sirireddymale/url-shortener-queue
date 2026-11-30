// Set a high limit BEFORE loading the app, so the tests are not blocked
process.env.SHORTEN_LIMIT = '1000';
process.env.REDIRECT_LIMIT = '1000';

const request = require('supertest');
const app = require('../src/app');
const redis = require('../src/redis');
const { pool } = require('../src/db');
const { clickQueue } = require('../src/queue');

afterAll(async () => {
  await clickQueue.close();
  await redis.quit();
  await pool.end();
});

test('health check works', async () => {
  const res = await request(app).get('/health');
  expect(res.status).toBe(200);
});

test('rejects an invalid URL', async () => {
  const res = await request(app).post('/shorten').send({ url: 'not a url' });
  expect(res.status).toBe(400);
});

test('rejects non-http URLs', async () => {
  const res = await request(app).post('/shorten').send({ url: 'javascript:alert(1)' });
  expect(res.status).toBe(400);
});

test('shortens a URL and redirects to it', async () => {
  const created = await request(app).post('/shorten').send({ url: 'https://example.com' });
  expect(created.status).toBe(201);
  expect(created.body.code).toBeDefined();

  const redirect = await request(app).get('/' + created.body.code);
  expect(redirect.status).toBe(302);
  expect(redirect.headers.location).toBe('https://example.com/');
});

test('unknown code returns 404', async () => {
  const res = await request(app).get('/doesnotexist');
  expect(res.status).toBe(404);
});

test('rate limit headers are present', async () => {
  const res = await request(app).post('/shorten').send({ url: 'https://example.com' });
  expect(res.headers['x-ratelimit-limit']).toBe('1000');
});
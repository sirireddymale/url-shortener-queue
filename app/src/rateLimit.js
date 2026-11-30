const redis = require('./redis');
const { randomUUID } = require('crypto');

// This script runs inside Redis in one step, so two requests can never
// be counted at the same moment (no race conditions).
const SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count >= limit then return {0, count} end
redis.call('ZADD', key, now, ARGV[4])
redis.call('PEXPIRE', key, window)
return {1, count + 1}
`;

function rateLimit({ prefix, limit, windowMs = 60000 }) {
  return async (req, res, next) => {
    try {
      const [allowed, count] = await redis.eval(
        SCRIPT, 1, `rl:${prefix}:${req.ip}`, Date.now(), windowMs, limit, randomUUID()
      );
      res.set('X-RateLimit-Limit', String(limit));
      res.set('X-RateLimit-Remaining', String(Math.max(0, limit - count)));
      if (!allowed) {
        res.set('Retry-After', String(Math.ceil(windowMs / 1000)));
        return res.status(429).json({ error: 'Too many requests' });
      }
    } catch (e) {
      // If Redis is down, let the request through instead of breaking the site
    }
    next();
  };
}

module.exports = rateLimit;
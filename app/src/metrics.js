const client = require('prom-client');
const { clickQueue } = require('./queue');

client.collectDefaultMetrics();

const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2],
});

const cacheHits = new client.Counter({ name: 'cache_hits_total', help: 'Cache hits' });
const cacheMisses = new client.Counter({ name: 'cache_misses_total', help: 'Cache misses' });

new client.Gauge({
  name: 'click_queue_waiting',
  help: 'Click jobs waiting in the queue',
  async collect() {
    this.set(await clickQueue.getWaitingCount());
  },
});

function middleware(req, res, next) {
  const end = httpDuration.startTimer();
  res.on('finish', () => {
    end({
      method: req.method,
      route: (req.route && req.route.path) || 'unknown',
      status: res.statusCode,
    });
  });
  next();
}

module.exports = { client, middleware, cacheHits, cacheMisses };
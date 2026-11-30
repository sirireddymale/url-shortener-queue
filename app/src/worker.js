const { Worker } = require('bullmq');
const connection = require('./redis');
const { pool } = require('./db');

const worker = new Worker(
  'clicks',
  async (job) => {
    const { code, ip, userAgent, at } = job.data;
    await pool.query(
      'INSERT INTO clicks(code, ip, user_agent, clicked_at) VALUES($1,$2,$3,to_timestamp($4/1000.0))',
      [code, ip, userAgent, at]
    );
  },
  { connection, concurrency: 10 }
);

worker.on('failed', (job, err) => console.error('job failed', job && job.id, err.message));
console.log('Worker started');
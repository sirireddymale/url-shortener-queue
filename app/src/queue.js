const { Queue } = require('bullmq');
const connection = require('./redis');

const clickQueue = new Queue('clicks', {
  connection,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: 'exponential', delay: 1000 },
    removeOnComplete: true,
    removeOnFail: false,
  },
});

module.exports = { clickQueue };
import { Worker } from './worker.js';

const worker = new Worker();
await worker.start();

const shutdown = (signal: string) => {
  void worker.shutdown(signal).finally(() => process.exit(0));
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

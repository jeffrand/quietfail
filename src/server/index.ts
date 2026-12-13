import { openDatabase } from './db/database.js';
import { createApp } from './app.js';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || process.env.APP_PORT || 3000);

const db = openDatabase();
const app = createApp({ db });

const server = app.listen(port, host, () => {
  console.log(`QuietFail server listening on http://${host}:${port}`);
});

function shutdown(signal: string) {
  console.log(`Received ${signal}, shutting down QuietFail...`);
  server.close(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

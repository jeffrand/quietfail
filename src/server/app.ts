import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createAuthRouter } from './routes/auth.js';
import { createPingRouter } from './routes/ping.js';
import { createWorkspaceRouter } from './routes/monitors.js';

export interface CreateAppOptions {
  db: DatabaseSync;
  clientDistDir?: string;
}

export function createApp({ db, clientDistDir }: CreateAppOptions): express.Express {
  const app = express();

  app.disable('x-powered-by');

  // Support both stripped and unstripped subpath reverse proxy mounts (/preview/quietfail/)
  app.use((req, _res, next) => {
    const prefix = '/preview/quietfail';
    if (req.url === prefix) {
      req.url = '/';
    } else if (req.url.startsWith(`${prefix}/`)) {
      req.url = req.url.slice(prefix.length) || '/';
    }
    next();
  });

  app.use(express.json({ limit: '128kb' }));
  app.use(express.urlencoded({ extended: false, limit: '128kb' }));
  app.use(express.text({ type: 'text/*', limit: '64kb' }));

  // Healthcheck endpoint (public)
  app.get('/api/health', (_req, res) => {
    try {
      const agencyRow = db.prepare('SELECT COUNT(*) as c FROM agencies').get() as { c: number };
      const monitorRow = db.prepare('SELECT COUNT(*) as c FROM monitors').get() as { c: number };
      res.json({
        status: 'ok',
        service: 'quietfail',
        stage: 1,
        db: 'connected',
        seeded: Number(agencyRow.c) > 0,
        monitorCount: Number(monitorRow.c),
        timestamp: new Date().toISOString()
      });
    } catch (err) {
      res.status(500).json({
        status: 'error',
        service: 'quietfail',
        db: 'disconnected',
        error: err instanceof Error ? err.message : 'Database error'
      });
    }
  });

  // Public ping ingestion API
  app.use('/api/ping', createPingRouter(db));

  // Auth API (cookie + X-Session-Token header fallback)
  app.use('/api/auth', createAuthRouter(db));

  // Authenticated agency workspace endpoints
  app.use('/api', createWorkspaceRouter(db));

  // API 404 fallback (never return HTML for unknown /api routes)
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Static frontend serving (production built Vite SPA)
  const resolvedClientDir = clientDistDir ?? path.resolve(process.cwd(), 'dist', 'client');
  if (fs.existsSync(resolvedClientDir)) {
    app.use(express.static(resolvedClientDir, { index: 'index.html' }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(resolvedClientDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.status(200).send('QuietFail API running. Build client with `npm run build:client`.');
    });
  }

  // Centralized error handler
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const message = err instanceof Error ? err.message : 'Internal server error';
      res.status(500).json({ error: message });
    }
  );

  return app;
}

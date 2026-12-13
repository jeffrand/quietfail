import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { generateId, hashPassword, slugify, verifyPassword } from '../auth/crypto.js';
import {
  buildAuthSessionResponse,
  clearSessionCookie,
  createRequireAuth,
  createSession,
  extractSessionToken,
  revokeSessionByToken,
  setSessionCookie
} from '../auth/session.js';
import { DEMO_EMAIL } from '../db/seed.js';

export function createAuthRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createRequireAuth(db);

  router.post('/signup', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const agencyName = String(body.agencyName ?? '').trim();
    const name = String(body.name ?? '').trim();
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const planTier = body.planTier === 'agency' ? 'agency' : 'starter';

    if (!agencyName || agencyName.length < 2) {
      res.status(400).json({ error: 'Agency or workspace name must be at least 2 characters.' });
      return;
    }
    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }
    if (!email || !email.includes('@') || !email.includes('.')) {
      res.status(400).json({ error: 'Please enter a valid work email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }

    const existingUser = db
      .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
      .get(email) as { id: string } | undefined;
    if (existingUser) {
      res.status(409).json({ error: 'An account with that email already exists.' });
      return;
    }

    const plan = db
      .prepare('SELECT monitor_limit, alert_quota_monthly FROM billing_plans WHERE code = ?')
      .get(planTier) as { monitor_limit: number; alert_quota_monthly: number } | undefined;

    const agencyId = generateId('ag');
    const userId = generateId('usr');
    const folderId = generateId('fld');
    const chainId = generateId('esc');
    const responderId = generateId('rsp');
    const baseSlug = slugify(agencyName);
    const slug = `${baseSlug}-${agencyId.slice(-4)}`;
    const nowIso = new Date().toISOString();

    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO agencies (
          id, name, slug, plan_tier, plan_status, monitor_limit,
          alert_quota_monthly, alerts_used_monthly, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'active', ?, ?, 0, ?, ?)
      `).run(
        agencyId,
        agencyName,
        slug,
        planTier,
        plan?.monitor_limit ?? (planTier === 'agency' ? 250 : 50),
        plan?.alert_quota_monthly ?? (planTier === 'agency' ? 150 : 30),
        nowIso,
        nowIso
      );

      db.prepare(`
        INSERT INTO users (id, agency_id, email, name, password_hash, role, created_at)
        VALUES (?, ?, ?, ?, ?, 'admin', ?)
      `).run(userId, agencyId, email, name, hashPassword(password), nowIso);

      db.prepare(`
        INSERT INTO client_folders (id, agency_id, name, slug, color, description, created_at, updated_at)
        VALUES (?, ?, 'Primary Workflows', 'primary-workflows', '#6366f1', 'Default folder for your automation monitors', ?, ?)
      `).run(folderId, agencyId, nowIso, nowIso);

      db.prepare(`
        INSERT INTO responders (
          id, agency_id, name, role_title, email, phone, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, 'Primary On-Call Admin', ?, '', 1, ?, ?)
      `).run(responderId, agencyId, name, email, nowIso, nowIso);

      db.prepare(`
        INSERT INTO escalation_chains (id, agency_id, name, description, is_default, created_at, updated_at)
        VALUES (?, ?, 'Default On-Call Chain', 'Primary agency admin escalation path', 1, ?, ?)
      `).run(chainId, agencyId, nowIso, nowIso);

      db.prepare(`
        INSERT INTO escalation_steps (
          id, chain_id, step_order, target_type, responder_id, delay_sec, notify_methods_json, created_at
        ) VALUES (?, ?, 1, 'responder', ?, 0, '["voice","sms"]', ?)
      `).run(generateId('est'), chainId, responderId, nowIso);

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const session = createSession(db, userId, agencyId);
    setSessionCookie(res, session.rawToken);
    res.status(201).json(buildAuthSessionResponse(db, userId, agencyId, session.rawToken));
  });

  router.post('/login', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = db
      .prepare('SELECT id, agency_id, password_hash FROM users WHERE LOWER(email) = ?')
      .get(email) as { id: string; agency_id: string; password_hash: string } | undefined;

    if (!user || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const session = createSession(db, user.id, user.agency_id);
    setSessionCookie(res, session.rawToken);
    res.json(buildAuthSessionResponse(db, user.id, user.agency_id, session.rawToken));
  });

  router.post('/demo', (_req, res) => {
    const demoUser = db
      .prepare('SELECT id, agency_id FROM users WHERE LOWER(email) = ?')
      .get(DEMO_EMAIL) as { id: string; agency_id: string } | undefined;

    if (!demoUser) {
      res.status(404).json({ error: 'Demo workspace is not seeded.' });
      return;
    }

    const session = createSession(db, demoUser.id, demoUser.agency_id);
    setSessionCookie(res, session.rawToken);
    res.json(buildAuthSessionResponse(db, demoUser.id, demoUser.agency_id, session.rawToken));
  });

  router.post('/logout', (req, res) => {
    const token = extractSessionToken(req);
    if (token) {
      revokeSessionByToken(db, token);
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    const auth = req.auth!;
    res.json(buildAuthSessionResponse(db, auth.userId, auth.agencyId));
  });

  return router;
}

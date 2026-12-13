import type { Request, Response, NextFunction } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { generateId, generateSessionToken, hashToken } from './crypto.js';
import type { AuthSessionResponse, BillingPlan } from '../../shared/types.js';

export const SESSION_COOKIE_NAME = 'qf_session';
export const SESSION_HEADER_NAME = 'x-session-token';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface AuthContext {
  sessionId: string;
  userId: string;
  agencyId: string;
  email: string;
  name: string;
  role: string;
  rawToken: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

export function extractSessionToken(req: Request): string | null {
  const headerToken = req.header(SESSION_HEADER_NAME);
  if (headerToken && headerToken.trim().length > 0) {
    return headerToken.trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME] && cookies[SESSION_COOKIE_NAME].trim().length > 0) {
    return cookies[SESSION_COOKIE_NAME].trim();
  }
  return null;
}

export function setSessionCookie(res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`
  );
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

export function createSession(
  db: DatabaseSync,
  userId: string,
  agencyId: string
): { sessionId: string; rawToken: string; expiresAt: string } {
  const sessionId = generateId('ses');
  const rawToken = generateSessionToken();
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  const nowIso = now.toISOString();

  db.prepare(`
    INSERT INTO sessions (id, token_hash, user_id, agency_id, expires_at, created_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(sessionId, tokenHash, userId, agencyId, expiresAt, nowIso, nowIso);

  return { sessionId, rawToken, expiresAt };
}

export function revokeSessionByToken(db: DatabaseSync, rawToken: string): void {
  const tokenHash = hashToken(rawToken);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function resolveSession(db: DatabaseSync, rawToken: string): AuthContext | null {
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(`
      SELECT
        s.id AS session_id,
        s.expires_at,
        u.id AS user_id,
        u.agency_id,
        u.email,
        u.name,
        u.role
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `)
    .get(tokenHash) as
    | {
        session_id: string;
        expires_at: string;
        user_id: string;
        agency_id: string;
        email: string;
        name: string;
        role: string;
      }
    | undefined;

  if (!row) {
    return null;
  }

  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    return null;
  }

  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    row.session_id
  );

  return {
    sessionId: row.session_id,
    userId: row.user_id,
    agencyId: row.agency_id,
    email: row.email,
    name: row.name,
    role: row.role,
    rawToken
  };
}

export function createRequireAuth(db: DatabaseSync) {
  return function requireAuth(req: Request, res: Response, next: NextFunction): void {
    const token = extractSessionToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const auth = resolveSession(db, token);
    if (!auth) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }
    req.auth = auth;
    next();
  };
}

export function buildAuthSessionResponse(
  db: DatabaseSync,
  userId: string,
  agencyId: string,
  sessionToken?: string
): AuthSessionResponse {
  const user = db
    .prepare('SELECT id, agency_id, email, name, role, created_at FROM users WHERE id = ?')
    .get(userId) as {
    id: string;
    agency_id: string;
    email: string;
    name: string;
    role: string;
    created_at: string;
  };

  const agency = db
    .prepare(`
      SELECT id, name, slug, plan_tier, plan_status, monitor_limit,
             alert_quota_monthly, alerts_used_monthly, created_at
      FROM agencies WHERE id = ?
    `)
    .get(agencyId) as {
    id: string;
    name: string;
    slug: string;
    plan_tier: 'starter' | 'agency';
    plan_status: string;
    monitor_limit: number;
    alert_quota_monthly: number;
    alerts_used_monthly: number;
    created_at: string;
  };

  const planRow = db
    .prepare('SELECT * FROM billing_plans WHERE code = ?')
    .get(agency.plan_tier) as
    | {
        id: string;
        code: 'starter' | 'agency';
        name: string;
        price_cents: number;
        interval: string;
        monitor_limit: number;
        alert_quota_monthly: number;
        escalation_step_limit: number;
        client_folders_enabled: number;
        unlimited_responders: number;
        features_json: string;
      }
    | undefined;

  const plan: BillingPlan | null = planRow
    ? {
        id: planRow.id,
        code: planRow.code,
        name: planRow.name,
        priceCents: planRow.price_cents,
        interval: planRow.interval,
        monitorLimit: planRow.monitor_limit,
        alertQuotaMonthly: planRow.alert_quota_monthly,
        escalationStepLimit: planRow.escalation_step_limit,
        clientFoldersEnabled: Boolean(planRow.client_folders_enabled),
        unlimitedResponders: Boolean(planRow.unlimited_responders),
        features: JSON.parse(planRow.features_json || '[]') as string[]
      }
    : null;

  const monitorCount = (
    db.prepare('SELECT COUNT(*) as c FROM monitors WHERE agency_id = ?').get(agencyId) as {
      c: number;
    }
  ).c;
  const folderCount = (
    db.prepare('SELECT COUNT(*) as c FROM client_folders WHERE agency_id = ?').get(agencyId) as {
      c: number;
    }
  ).c;
  const responderCount = (
    db.prepare('SELECT COUNT(*) as c FROM responders WHERE agency_id = ?').get(agencyId) as {
      c: number;
    }
  ).c;
  const openIncidentCount = (
    db
      .prepare("SELECT COUNT(*) as c FROM incidents WHERE agency_id = ? AND status != 'resolved'")
      .get(agencyId) as { c: number }
  ).c;

  const payload: AuthSessionResponse = {
    user: {
      id: user.id,
      agencyId: user.agency_id,
      email: user.email,
      name: user.name,
      role: user.role,
      createdAt: user.created_at
    },
    agency: {
      id: agency.id,
      name: agency.name,
      slug: agency.slug,
      planTier: agency.plan_tier,
      planStatus: agency.plan_status,
      monitorLimit: agency.monitor_limit,
      alertQuotaMonthly: agency.alert_quota_monthly,
      alertsUsedMonthly: agency.alerts_used_monthly,
      createdAt: agency.created_at
    },
    plan,
    counts: {
      monitors: Number(monitorCount),
      folders: Number(folderCount),
      responders: Number(responderCount),
      openIncidents: Number(openIncidentCount)
    }
  };

  if (sessionToken) {
    payload.sessionToken = sessionToken;
  }

  return payload;
}

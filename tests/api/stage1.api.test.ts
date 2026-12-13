import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../src/server/db/database.js';
import { createApp } from '../../src/server/app.js';
import { DEMO_EMAIL, DEMO_PASSWORD } from '../../src/server/db/seed.js';

describe('QuietFail Stage 1 HTTP API', () => {
  let db: DatabaseSync;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    db = openDatabase({ dbPath: ':memory:', seed: true });
    const app = createApp({ db });
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  it('serves healthcheck with DB readiness and seeded monitor count', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      status: string;
      db: string;
      seeded: boolean;
      monitorCount: number;
    };
    expect(data.status).toBe('ok');
    expect(data.db).toBe('connected');
    expect(data.seeded).toBe(true);
    expect(data.monitorCount).toBe(9);
  });

  it('supports full signup, cookie auth, X-Session-Token fallback, logout, and login', async () => {
    // 1. Signup
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        agencyName: 'SignalOps Agency',
        name: 'Jordan Lee',
        email: 'jordan@signalops.test',
        password: 'StrongPassword99!',
        planTier: 'starter'
      })
    });
    expect(signupRes.status).toBe(201);
    const setCookie = signupRes.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('qf_session=');
    expect(setCookie).toContain('HttpOnly');

    const signupJson = (await signupRes.json()) as {
      sessionToken: string;
      agency: { name: string; planTier: string; monitorLimit: number };
      user: { email: string };
    };
    expect(signupJson.sessionToken).toBeTruthy();
    expect(signupJson.agency.name).toBe('SignalOps Agency');
    expect(signupJson.agency.planTier).toBe('starter');
    expect(signupJson.agency.monitorLimit).toBe(50);

    // 2. Authenticate using ONLY HttpOnly cookie
    const cookiePair = setCookie.split(';')[0];
    const meByCookie = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: cookiePair }
    });
    expect(meByCookie.status).toBe(200);

    // 3. Authenticate using ONLY X-Session-Token (simulating Mission Control stripping Cookie)
    const meByHeader = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'X-Session-Token': signupJson.sessionToken }
    });
    expect(meByHeader.status).toBe(200);
    const meData = (await meByHeader.json()) as { user: { email: string }; counts: { monitors: number } };
    expect(meData.user.email).toBe('jordan@signalops.test');
    // Tenant isolation: new agency starts with 0 monitors (does not see demo agency monitors)
    expect(meData.counts.monitors).toBe(0);

    // 4. Logout revokes session
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { 'X-Session-Token': signupJson.sessionToken }
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { 'X-Session-Token': signupJson.sessionToken }
    });
    expect(afterLogout.status).toBe(401);

    // 5. Login with wrong password fails, valid password succeeds
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'jordan@signalops.test', password: 'WrongPassword' })
    });
    expect(badLogin.status).toBe(401);

    const goodLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'jordan@signalops.test', password: 'StrongPassword99!' })
    });
    expect(goodLogin.status).toBe(200);
  });

  it('ingests POST and GET pings on /api/ping/:token and updates monitor telemetry', async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: DEMO_EMAIL, password: DEMO_PASSWORD })
    });
    expect(loginRes.status).toBe(200);
    const { sessionToken } = (await loginRes.json()) as { sessionToken: string };

    // Create a fresh monitor
    const createRes = await fetch(`${baseUrl}/api/monitors`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Session-Token': sessionToken
      },
      body: JSON.stringify({
        name: 'Stripe Invoice Webhook',
        platform: 'n8n',
        expectedIntervalSec: 900,
        gracePeriodSec: 300,
        maxPingsPerMin: 20
      })
    });
    expect(createRes.status).toBe(201);
    const { monitor } = (await createRes.json()) as {
      monitor: { id: string; pingToken: string; status: string };
    };
    expect(monitor.status).toBe('new');

    // Public POST ping (no session header!)
    const postPing = await fetch(`${baseUrl}/api/ping/${monitor.pingToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workflow: 'stripe_invoice', latency_ms: 134, status: 'ok' })
    });
    expect(postPing.status).toBe(200);
    const postJson = (await postPing.json()) as {
      ok: boolean;
      status: string;
      latencyMs: number;
      totalPings: number;
      pingsLastHour: number;
    };
    expect(postJson.ok).toBe(true);
    expect(postJson.status).toBe('healthy');
    expect(postJson.latencyMs).toBe(134);
    expect(postJson.totalPings).toBe(1);
    expect(postJson.pingsLastHour).toBe(1);

    // Public GET ping with query params
    const getPing = await fetch(
      `${baseUrl}/api/ping/${monitor.pingToken}?status=ok&latency_ms=42`
    );
    expect(getPing.status).toBe(200);
    const getJson = (await getPing.json()) as { method: string; latencyMs: number; totalPings: number };
    expect(getJson.method).toBe('GET');
    expect(getJson.latencyMs).toBe(42);
    expect(getJson.totalPings).toBe(2);

    // Verify monitor detail reflects both pings
    const detailRes = await fetch(`${baseUrl}/api/monitors/${monitor.id}`, {
      headers: { 'X-Session-Token': sessionToken }
    });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      monitor: { status: string; totalPings: number; sparkline24h: number[] };
      recentPings: Array<{ method: string; latencyMs: number }>;
    };
    expect(detail.monitor.status).toBe('healthy');
    expect(detail.monitor.totalPings).toBe(2);
    expect(detail.monitor.sparkline24h[23]).toBeGreaterThanOrEqual(2);
    expect(detail.recentPings).toHaveLength(2);

    // Invalid token returns 404
    const badPing = await fetch(`${baseUrl}/api/ping/qf_live_does_not_exist`);
    expect(badPing.status).toBe(404);
  });

  it('serves subpath /preview/quietfail/ routes cleanly with X-Session-Token', async () => {
    const health = await fetch(`${baseUrl}/preview/quietfail/api/health`);
    expect(health.status).toBe(200);

    const demo = await fetch(`${baseUrl}/preview/quietfail/api/auth/demo`, { method: 'POST' });
    expect(demo.status).toBe(200);
    const { sessionToken } = (await demo.json()) as { sessionToken: string };

    const monitorsRes = await fetch(`${baseUrl}/preview/quietfail/api/monitors`, {
      headers: { 'X-Session-Token': sessionToken }
    });
    expect(monitorsRes.status).toBe(200);
    const { monitors } = (await monitorsRes.json()) as { monitors: Array<{ id: string }> };
    expect(monitors.length).toBeGreaterThanOrEqual(9);
  });
});

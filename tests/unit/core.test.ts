import { describe, it, expect } from 'vitest';
import {
  generatePingToken,
  hashPassword,
  hashToken,
  slugify,
  verifyPassword
} from '../../src/server/auth/crypto.js';
import { openDatabase } from '../../src/server/db/database.js';
import { runMigrations } from '../../src/server/db/migrations.js';
import { seedDatabase } from '../../src/server/db/seed.js';
import { computeSparkline24h } from '../../src/server/services/monitors.js';

describe('Crypto & Identifiers', () => {
  it('hashes and verifies passwords with unique salts', () => {
    const h1 = hashPassword('SuperSecretPass123!');
    const h2 = hashPassword('SuperSecretPass123!');
    expect(h1).not.toEqual(h2);
    expect(verifyPassword('SuperSecretPass123!', h1)).toBe(true);
    expect(verifyPassword('WrongPassword', h1)).toBe(false);
    expect(verifyPassword('SuperSecretPass123!', 'malformed')).toBe(false);
  });

  it('produces deterministic SHA-256 token hashes and valid ping tokens', () => {
    expect(hashToken('abc')).toEqual(hashToken('abc'));
    expect(hashToken('abc')).not.toEqual(hashToken('abd'));
    const tok = generatePingToken();
    expect(tok.startsWith('qf_live_')).toBe(true);
    expect(tok.length).toBeGreaterThan(20);
    expect(slugify('Acme RevOps — Stripe Sync!')).toBe('acme-revops-stripe-sync');
  });
});

describe('Sparkline Bucketing', () => {
  it('buckets timestamps accurately across 24 hourly slots', () => {
    const now = Date.parse('2026-12-13T12:00:00.000Z');
    const timestamps = [
      new Date(now - 5 * 60_000).toISOString(), // bucket 23
      new Date(now - 20 * 60_000).toISOString(), // bucket 23
      new Date(now - 2 * 3_600_000 - 10_000).toISOString(), // bucket 21
      new Date(now - 25 * 3_600_000).toISOString() // out of 24h range
    ];
    const buckets = computeSparkline24h(timestamps, now);
    expect(buckets).toHaveLength(24);
    expect(buckets[23]).toBe(2);
    expect(buckets[21]).toBe(1);
    expect(buckets.reduce((a, b) => a + b, 0)).toBe(3);
  });
});

describe('Database Migrations & Idempotent Seed', () => {
  it('creates all required tables and seeds realistic demo workspace idempotently', () => {
    const db = openDatabase({ dbPath: ':memory:', seed: true });
    try {
      // Running migrations and seed again must be a no-op
      runMigrations(db);
      const secondSeed = seedDatabase(db);
      expect(secondSeed.seeded).toBe(false);

      const tables = (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
          .all() as Array<{ name: string }>
      ).map((r) => r.name);

      for (const expectedTable of [
        'agencies',
        'billing_invoices',
        'billing_plans',
        'client_folders',
        'escalation_chains',
        'escalation_steps',
        'incident_events',
        'incidents',
        'monitors',
        'notification_channels',
        'ping_events',
        'responders',
        'schema_migrations',
        'sessions',
        'users'
      ]) {
        expect(tables).toContain(expectedTable);
      }

      const folderCount = (db.prepare('SELECT COUNT(*) as c FROM client_folders').get() as { c: number }).c;
      const monitorCount = (db.prepare('SELECT COUNT(*) as c FROM monitors').get() as { c: number }).c;
      const incidentCount = (db.prepare('SELECT COUNT(*) as c FROM incidents').get() as { c: number }).c;
      const responderCount = (db.prepare('SELECT COUNT(*) as c FROM responders').get() as { c: number }).c;
      const planCount = (db.prepare('SELECT COUNT(*) as c FROM billing_plans').get() as { c: number }).c;

      expect(folderCount).toBe(3);
      expect(monitorCount).toBe(9);
      expect(incidentCount).toBe(2);
      expect(responderCount).toBe(4);
      expect(planCount).toBe(2);
    } finally {
      db.close();
    }
  });
});

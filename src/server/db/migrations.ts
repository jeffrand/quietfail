import type { DatabaseSync } from 'node:sqlite';

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_foundation_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS billing_plans (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        price_cents INTEGER NOT NULL,
        interval TEXT NOT NULL DEFAULT 'month',
        monitor_limit INTEGER NOT NULL,
        alert_quota_monthly INTEGER NOT NULL,
        escalation_step_limit INTEGER NOT NULL,
        client_folders_enabled INTEGER NOT NULL DEFAULT 1,
        unlimited_responders INTEGER NOT NULL DEFAULT 1,
        features_json TEXT NOT NULL DEFAULT '[]'
      );

      CREATE TABLE IF NOT EXISTS agencies (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        plan_tier TEXT NOT NULL DEFAULT 'starter',
        plan_status TEXT NOT NULL DEFAULT 'active',
        stripe_customer_id TEXT,
        stripe_subscription_id TEXT,
        monitor_limit INTEGER NOT NULL DEFAULT 50,
        alert_quota_monthly INTEGER NOT NULL DEFAULT 30,
        alerts_used_monthly INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        agency_id TEXT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'admin',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        agency_id TEXT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS client_folders (
        id TEXT PRIMARY KEY,
        agency_id TEXT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        slug TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#6366f1',
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(agency_id, slug)
      );

      CREATE TABLE IF NOT EXISTS responders (
        id TEXT PRIMARY KEY,
        agency_id TEXT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        role_title TEXT NOT NULL DEFAULT 'On-Call Responder',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        slack_handle TEXT,
        whatsapp_number TEXT,
        telegram_chat_id TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notification_channels (
        id TEXT PRIMARY KEY,
        agency_id TEXT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        channel_type TEXT NOT NULL,
        config_json TEXT NOT NULL DEFAULT '{}',
        is_enabled INTEGER NOT NULL DEFAULT 1,
        last_tested_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS escalation_chains (
        id TEXT PRIMARY KEY,
        agency_id TEXT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS escalation_steps (
        id TEXT PRIMARY KEY,
        chain_id TEXT NOT NULL REFERENCES escalation_chains(id) ON DELETE CASCADE,
        step_order INTEGER NOT NULL,
        target_type TEXT NOT NULL,
        responder_id TEXT REFERENCES responders(id) ON DELETE SET NULL,
        channel_id TEXT REFERENCES notification_channels(id) ON DELETE SET NULL,
        delay_sec INTEGER NOT NULL DEFAULT 0,
        notify_methods_json TEXT NOT NULL DEFAULT '["voice","sms"]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS monitors (
        id TEXT PRIMARY KEY,
        agency_id TEXT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
        folder_id TEXT REFERENCES client_folders(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        slug TEXT NOT NULL,
        platform TEXT NOT NULL DEFAULT 'n8n',
        ping_token TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'new',
        expected_interval_sec INTEGER NOT NULL DEFAULT 3600,
        grace_period_sec INTEGER NOT NULL DEFAULT 600,
        max_pings_per_min INTEGER NOT NULL DEFAULT 15,
        runaway_multiplier REAL NOT NULL DEFAULT 4.0,
        baseline_pings_per_min REAL NOT NULL DEFAULT 0,
        last_ping_at TEXT,
        last_status_code INTEGER,
        last_latency_ms INTEGER,
        last_payload_preview TEXT,
        total_pings INTEGER NOT NULL DEFAULT 0,
        pings_last_hour INTEGER NOT NULL DEFAULT 0,
        pings_last_24h INTEGER NOT NULL DEFAULT 0,
        escalation_chain_id TEXT REFERENCES escalation_chains(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ping_events (
        id TEXT PRIMARY KEY,
        monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
        agency_id TEXT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
        method TEXT NOT NULL,
        status_code INTEGER NOT NULL DEFAULT 200,
        latency_ms INTEGER NOT NULL DEFAULT 0,
        source_ip TEXT,
        payload_json TEXT,
        headers_preview TEXT,
        is_error INTEGER NOT NULL DEFAULT 0,
        received_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        agency_id TEXT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
        monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        severity TEXT NOT NULL DEFAULT 'critical',
        title TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        trigger_value TEXT,
        threshold_value TEXT,
        current_step_index INTEGER NOT NULL DEFAULT 0,
        acked_by_responder_id TEXT REFERENCES responders(id) ON DELETE SET NULL,
        acked_via TEXT,
        ack_token TEXT NOT NULL UNIQUE,
        opened_at TEXT NOT NULL,
        acked_at TEXT,
        resolved_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incident_events (
        id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
        event_type TEXT NOT NULL,
        actor TEXT NOT NULL DEFAULT 'system',
        detail_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS billing_invoices (
        id TEXT PRIMARY KEY,
        agency_id TEXT NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
        plan_code TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'paid',
        mode TEXT NOT NULL DEFAULT 'sandbox',
        external_id TEXT,
        period_start TEXT NOT NULL,
        period_end TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
      CREATE INDEX IF NOT EXISTS idx_monitors_agency_folder ON monitors(agency_id, folder_id);
      CREATE INDEX IF NOT EXISTS idx_monitors_ping_token ON monitors(ping_token);
      CREATE INDEX IF NOT EXISTS idx_ping_events_monitor_time ON ping_events(monitor_id, received_at DESC);
      CREATE INDEX IF NOT EXISTS idx_incidents_agency_status ON incidents(agency_id, status);
      CREATE INDEX IF NOT EXISTS idx_incidents_monitor_status ON incidents(monitor_id, status);
      CREATE INDEX IF NOT EXISTS idx_incident_events_incident ON incident_events(incident_id, created_at ASC);
    `
  }
];

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedStmt = db.prepare('SELECT version FROM schema_migrations');
  const appliedVersions = new Set<number>(
    (appliedStmt.all() as Array<{ version: number }>).map((row) => Number(row.version))
  );

  for (const migration of MIGRATIONS) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    db.exec('BEGIN');
    try {
      db.exec(migration.sql);
      db.prepare(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
      ).run(migration.version, migration.name, new Date().toISOString());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

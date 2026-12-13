import type { DatabaseSync } from 'node:sqlite';
import { generateId, generatePingToken, slugify } from '../auth/crypto.js';
import type {
  MonitorDetailResponse,
  MonitorPlatform,
  MonitorStatus,
  MonitorSummary,
  PingEventRecord
} from '../../shared/types.js';

const VALID_PLATFORMS: Set<string> = new Set(['n8n', 'make', 'zapier', 'cron', 'saas']);

export function computeSparkline24h(timestamps: string[], nowMs = Date.now()): number[] {
  const buckets = new Array<number>(24).fill(0);
  const windowStart = nowMs - 24 * 3_600_000;
  for (const ts of timestamps) {
    const ms = Date.parse(ts);
    if (Number.isNaN(ms) || ms < windowStart || ms > nowMs + 60_000) continue;
    const elapsed = Math.max(0, ms - windowStart);
    const idx = Math.min(23, Math.floor(elapsed / 3_600_000));
    buckets[idx] += 1;
  }
  return buckets;
}

interface RawMonitorRow {
  id: string;
  agency_id: string;
  folder_id: string | null;
  folder_name: string | null;
  folder_color: string | null;
  name: string;
  slug: string;
  platform: MonitorPlatform;
  ping_token: string;
  status: MonitorStatus;
  expected_interval_sec: number;
  grace_period_sec: number;
  max_pings_per_min: number;
  runaway_multiplier: number;
  baseline_pings_per_min: number;
  last_ping_at: string | null;
  last_status_code: number | null;
  last_latency_ms: number | null;
  last_payload_preview: string | null;
  total_pings: number;
  pings_last_hour: number;
  pings_last_24h: number;
  escalation_chain_id: string | null;
  created_at: string;
  updated_at: string;
}

function mapMonitorRow(
  row: RawMonitorRow,
  sparkline24h: number[],
  openIncident: MonitorSummary['openIncident']
): MonitorSummary {
  return {
    id: row.id,
    agencyId: row.agency_id,
    folderId: row.folder_id,
    folderName: row.folder_name,
    folderColor: row.folder_color,
    name: row.name,
    slug: row.slug,
    platform: row.platform,
    pingToken: row.ping_token,
    status: row.status,
    expectedIntervalSec: Number(row.expected_interval_sec),
    gracePeriodSec: Number(row.grace_period_sec),
    maxPingsPerMin: Number(row.max_pings_per_min),
    runawayMultiplier: Number(row.runaway_multiplier),
    baselinePingsPerMin: Number(row.baseline_pings_per_min),
    lastPingAt: row.last_ping_at,
    lastStatusCode: row.last_status_code !== null ? Number(row.last_status_code) : null,
    lastLatencyMs: row.last_latency_ms !== null ? Number(row.last_latency_ms) : null,
    lastPayloadPreview: row.last_payload_preview,
    totalPings: Number(row.total_pings),
    pingsLastHour: Number(row.pings_last_hour),
    pingsLast24h: Number(row.pings_last_24h),
    escalationChainId: row.escalation_chain_id,
    sparkline24h,
    openIncident,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function listMonitors(
  db: DatabaseSync,
  agencyId: string,
  filters: { folderId?: string; status?: string; q?: string } = {}
): MonitorSummary[] {
  const clauses: string[] = ['m.agency_id = ?'];
  const params: Array<string> = [agencyId];

  if (filters.folderId) {
    clauses.push('m.folder_id = ?');
    params.push(filters.folderId);
  }
  if (filters.status && filters.status !== 'all') {
    clauses.push('m.status = ?');
    params.push(filters.status);
  }
  if (filters.q && filters.q.trim().length > 0) {
    clauses.push('(LOWER(m.name) LIKE ? OR LOWER(m.platform) LIKE ? OR LOWER(COALESCE(f.name, \'\')) LIKE ?)');
    const like = `%${filters.q.trim().toLowerCase()}%`;
    params.push(like, like, like);
  }

  const rows = db
    .prepare(`
      SELECT
        m.*,
        f.name AS folder_name,
        f.color AS folder_color
      FROM monitors m
      LEFT JOIN client_folders f ON f.id = m.folder_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY
        CASE m.status
          WHEN 'runaway' THEN 0
          WHEN 'silent' THEN 1
          WHEN 'new' THEN 2
          WHEN 'healthy' THEN 3
          ELSE 4
        END,
        m.name ASC
    `)
    .all(...params) as unknown as RawMonitorRow[];

  if (rows.length === 0) return [];

  const nowMs = Date.now();
  const since24h = new Date(nowMs - 24 * 3_600_000).toISOString();

  const recentPingRows = db
    .prepare(`
      SELECT monitor_id, received_at
      FROM ping_events
      WHERE agency_id = ? AND received_at >= ?
    `)
    .all(agencyId, since24h) as Array<{ monitor_id: string; received_at: string }>;

  const pingsByMonitor = new Map<string, string[]>();
  for (const p of recentPingRows) {
    const arr = pingsByMonitor.get(p.monitor_id);
    if (arr) arr.push(p.received_at);
    else pingsByMonitor.set(p.monitor_id, [p.received_at]);
  }

  const incidentRows = db
    .prepare(`
      SELECT id, monitor_id, kind, status, title, opened_at
      FROM incidents
      WHERE agency_id = ? AND status != 'resolved'
      ORDER BY opened_at DESC
    `)
    .all(agencyId) as Array<{
    id: string;
    monitor_id: string;
    kind: 'silence' | 'runaway';
    status: 'open' | 'acknowledged' | 'resolved';
    title: string;
    opened_at: string;
  }>;

  const openIncidentByMonitor = new Map<string, MonitorSummary['openIncident']>();
  for (const inc of incidentRows) {
    if (!openIncidentByMonitor.has(inc.monitor_id)) {
      openIncidentByMonitor.set(inc.monitor_id, {
        id: inc.id,
        kind: inc.kind,
        status: inc.status,
        title: inc.title,
        openedAt: inc.opened_at
      });
    }
  }

  return rows.map((row) =>
    mapMonitorRow(
      row,
      computeSparkline24h(pingsByMonitor.get(row.id) ?? [], nowMs),
      openIncidentByMonitor.get(row.id) ?? null
    )
  );
}

export function getMonitorDetail(
  db: DatabaseSync,
  agencyId: string,
  monitorId: string
): MonitorDetailResponse | null {
  const row = db
    .prepare(`
      SELECT
        m.*,
        f.name AS folder_name,
        f.color AS folder_color
      FROM monitors m
      LEFT JOIN client_folders f ON f.id = m.folder_id
      WHERE m.agency_id = ? AND m.id = ?
    `)
    .get(agencyId, monitorId) as unknown as RawMonitorRow | undefined;

  if (!row) return null;

  const nowMs = Date.now();
  const since24h = new Date(nowMs - 24 * 3_600_000).toISOString();

  const pingTimestamps = (
    db
      .prepare('SELECT received_at FROM ping_events WHERE monitor_id = ? AND received_at >= ?')
      .all(monitorId, since24h) as Array<{ received_at: string }>
  ).map((r) => r.received_at);

  const openIncidentRow = db
    .prepare(`
      SELECT id, kind, status, title, opened_at
      FROM incidents
      WHERE monitor_id = ? AND status != 'resolved'
      ORDER BY opened_at DESC
      LIMIT 1
    `)
    .get(monitorId) as
    | {
        id: string;
        kind: 'silence' | 'runaway';
        status: 'open' | 'acknowledged' | 'resolved';
        title: string;
        opened_at: string;
      }
    | undefined;

  const recentPingsRows = db
    .prepare(`
      SELECT id, monitor_id, method, status_code, latency_ms, source_ip,
             payload_json, headers_preview, is_error, received_at
      FROM ping_events
      WHERE monitor_id = ?
      ORDER BY received_at DESC
      LIMIT 30
    `)
    .all(monitorId) as Array<{
    id: string;
    monitor_id: string;
    method: string;
    status_code: number;
    latency_ms: number;
    source_ip: string | null;
    payload_json: string | null;
    headers_preview: string | null;
    is_error: number;
    received_at: string;
  }>;

  const recentPings: PingEventRecord[] = recentPingsRows.map((r) => ({
    id: r.id,
    monitorId: r.monitor_id,
    method: r.method,
    statusCode: Number(r.status_code),
    latencyMs: Number(r.latency_ms),
    sourceIp: r.source_ip,
    payloadJson: r.payload_json,
    headersPreview: r.headers_preview,
    isError: Boolean(r.is_error),
    receivedAt: r.received_at
  }));

  const monitor = mapMonitorRow(
    row,
    computeSparkline24h(pingTimestamps, nowMs),
    openIncidentRow
      ? {
          id: openIncidentRow.id,
          kind: openIncidentRow.kind,
          status: openIncidentRow.status,
          title: openIncidentRow.title,
          openedAt: openIncidentRow.opened_at
        }
      : null
  );

  return {
    monitor,
    recentPings,
    pingPath: `./api/ping/${monitor.pingToken}`
  };
}

export interface CreateMonitorInput {
  name: string;
  platform?: string;
  folderId?: string | null;
  expectedIntervalSec?: number;
  gracePeriodSec?: number;
  maxPingsPerMin?: number;
  runawayMultiplier?: number;
}

export function createMonitor(
  db: DatabaseSync,
  agencyId: string,
  input: CreateMonitorInput
): MonitorSummary {
  const name = input.name.trim();
  const platform: MonitorPlatform =
    input.platform && VALID_PLATFORMS.has(input.platform)
      ? (input.platform as MonitorPlatform)
      : 'n8n';

  let folderId: string | null = input.folderId ?? null;
  if (folderId) {
    const folder = db
      .prepare('SELECT id FROM client_folders WHERE id = ? AND agency_id = ?')
      .get(folderId, agencyId) as { id: string } | undefined;
    if (!folder) {
      folderId = null;
    }
  } else {
    const firstFolder = db
      .prepare('SELECT id FROM client_folders WHERE agency_id = ? ORDER BY created_at ASC LIMIT 1')
      .get(agencyId) as { id: string } | undefined;
    folderId = firstFolder?.id ?? null;
  }

  const defaultChain = db
    .prepare(
      'SELECT id FROM escalation_chains WHERE agency_id = ? ORDER BY is_default DESC, created_at ASC LIMIT 1'
    )
    .get(agencyId) as { id: string } | undefined;

  const id = generateId('mon');
  const slug = `${slugify(name)}-${id.slice(-4)}`;
  const pingToken = generatePingToken();
  const nowIso = new Date().toISOString();

  const expectedIntervalSec = Math.max(60, Math.min(86400 * 7, Number(input.expectedIntervalSec) || 1800));
  const gracePeriodSec = Math.max(30, Math.min(86400, Number(input.gracePeriodSec) || 300));
  const maxPingsPerMin = Math.max(1, Math.min(10000, Number(input.maxPingsPerMin) || 15));
  const runawayMultiplier = Math.max(1.5, Math.min(50, Number(input.runawayMultiplier) || 4));

  db.prepare(`
    INSERT INTO monitors (
      id, agency_id, folder_id, name, slug, platform, ping_token, status,
      expected_interval_sec, grace_period_sec, max_pings_per_min, runaway_multiplier,
      baseline_pings_per_min, total_pings, pings_last_hour, pings_last_24h,
      escalation_chain_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?)
  `).run(
    id,
    agencyId,
    folderId,
    name,
    slug,
    platform,
    pingToken,
    expectedIntervalSec,
    gracePeriodSec,
    maxPingsPerMin,
    runawayMultiplier,
    defaultChain?.id ?? null,
    nowIso,
    nowIso
  );

  const detail = getMonitorDetail(db, agencyId, id);
  return detail!.monitor;
}

export interface IngestPingInput {
  token: string;
  method: string;
  statusCode: number;
  latencyMs: number;
  sourceIp: string | null;
  payloadPreview: string | null;
  headersPreview: string | null;
}

export interface IngestPingResult {
  ok: true;
  pingId: string;
  monitorId: string;
  monitorName: string;
  status: MonitorStatus;
  method: string;
  statusCode: number;
  latencyMs: number;
  receivedAt: string;
  totalPings: number;
  pingsLastHour: number;
  pingsLast24h: number;
}

export function ingestPing(db: DatabaseSync, input: IngestPingInput): IngestPingResult | null {
  const monitor = db
    .prepare(`
      SELECT id, agency_id, name, status, total_pings, max_pings_per_min
      FROM monitors
      WHERE ping_token = ?
    `)
    .get(input.token) as
    | {
        id: string;
        agency_id: string;
        name: string;
        status: MonitorStatus;
        total_pings: number;
        max_pings_per_min: number;
      }
    | undefined;

  if (!monitor) {
    return null;
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const oneHourAgoIso = new Date(now - 3_600_000).toISOString();
  const twentyFourHoursAgoIso = new Date(now - 24 * 3_600_000).toISOString();
  const pingId = generateId('png');
  const isError = input.statusCode >= 400 ? 1 : 0;

  db.exec('BEGIN');
  try {
    db.prepare(`
      INSERT INTO ping_events (
        id, monitor_id, agency_id, method, status_code, latency_ms,
        source_ip, payload_json, headers_preview, is_error, received_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      pingId,
      monitor.id,
      monitor.agency_id,
      input.method,
      input.statusCode,
      input.latencyMs,
      input.sourceIp,
      input.payloadPreview,
      input.headersPreview,
      isError,
      nowIso
    );

    const pingsLastHour = Number(
      (
        db
          .prepare('SELECT COUNT(*) as c FROM ping_events WHERE monitor_id = ? AND received_at >= ?')
          .get(monitor.id, oneHourAgoIso) as { c: number }
      ).c
    );

    const pingsLast24h = Number(
      (
        db
          .prepare('SELECT COUNT(*) as c FROM ping_events WHERE monitor_id = ? AND received_at >= ?')
          .get(monitor.id, twentyFourHoursAgoIso) as { c: number }
      ).c
    );

    const totalPings = Number(monitor.total_pings) + 1;
    // Stage 1 state transition: mark 'new' or 'silent' monitor as 'healthy' on valid ping;
    // full dual anomaly evaluation & incident auto-resolution ships in Stage 2.
    const nextStatus: MonitorStatus =
      monitor.status === 'new' || monitor.status === 'silent' ? 'healthy' : monitor.status;

    const baselinePingsPerMin = Number((pingsLast24h / (24 * 60)).toFixed(4));

    db.prepare(`
      UPDATE monitors
      SET
        status = ?,
        last_ping_at = ?,
        last_status_code = ?,
        last_latency_ms = ?,
        last_payload_preview = ?,
        total_pings = ?,
        pings_last_hour = ?,
        pings_last_24h = ?,
        baseline_pings_per_min = ?,
        updated_at = ?
      WHERE id = ?
    `).run(
      nextStatus,
      nowIso,
      input.statusCode,
      input.latencyMs,
      input.payloadPreview,
      totalPings,
      pingsLastHour,
      pingsLast24h,
      baselinePingsPerMin,
      nowIso,
      monitor.id
    );

    db.exec('COMMIT');

    return {
      ok: true,
      pingId,
      monitorId: monitor.id,
      monitorName: monitor.name,
      status: nextStatus,
      method: input.method,
      statusCode: input.statusCode,
      latencyMs: input.latencyMs,
      receivedAt: nowIso,
      totalPings,
      pingsLastHour,
      pingsLast24h
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

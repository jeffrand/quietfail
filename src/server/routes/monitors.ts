import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createRequireAuth } from '../auth/session.js';
import { createMonitor, getMonitorDetail, listMonitors } from '../services/monitors.js';
import type {
  ClientFolder,
  EscalationChainRecord,
  IncidentSummary,
  NotificationChannelRecord,
  ResponderRecord
} from '../../shared/types.js';

export function createWorkspaceRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createRequireAuth(db);

  router.use(requireAuth);

  router.get('/monitors', (req, res) => {
    const agencyId = req.auth!.agencyId;
    const folderId = typeof req.query.folder_id === 'string' ? req.query.folder_id : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;

    const monitors = listMonitors(db, agencyId, { folderId, status, q });
    res.json({ monitors });
  });

  router.post('/monitors', (req, res) => {
    const agencyId = req.auth!.agencyId;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = String(body.name ?? '').trim();

    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Monitor name must be at least 2 characters.' });
      return;
    }

    const agency = db
      .prepare('SELECT monitor_limit FROM agencies WHERE id = ?')
      .get(agencyId) as { monitor_limit: number };
    const currentCount = Number(
      (
        db.prepare('SELECT COUNT(*) as c FROM monitors WHERE agency_id = ?').get(agencyId) as {
          c: number;
        }
      ).c
    );

    if (currentCount >= Number(agency.monitor_limit)) {
      res.status(403).json({
        error: `Plan monitor limit (${agency.monitor_limit}) reached. Upgrade to Agency for up to 250 monitors.`
      });
      return;
    }

    const monitor = createMonitor(db, agencyId, {
      name,
      platform: typeof body.platform === 'string' ? body.platform : undefined,
      folderId: typeof body.folderId === 'string' ? body.folderId : null,
      expectedIntervalSec:
        body.expectedIntervalSec !== undefined ? Number(body.expectedIntervalSec) : undefined,
      gracePeriodSec: body.gracePeriodSec !== undefined ? Number(body.gracePeriodSec) : undefined,
      maxPingsPerMin: body.maxPingsPerMin !== undefined ? Number(body.maxPingsPerMin) : undefined,
      runawayMultiplier:
        body.runawayMultiplier !== undefined ? Number(body.runawayMultiplier) : undefined
    });

    res.status(201).json({ monitor });
  });

  router.get('/monitors/:id', (req, res) => {
    const agencyId = req.auth!.agencyId;
    const detail = getMonitorDetail(db, agencyId, req.params.id);
    if (!detail) {
      res.status(404).json({ error: 'Monitor not found.' });
      return;
    }
    res.json(detail);
  });

  router.get('/folders', (req, res) => {
    const agencyId = req.auth!.agencyId;
    const rows = db
      .prepare(`
        SELECT
          f.id, f.agency_id, f.name, f.slug, f.color, f.description, f.created_at,
          COUNT(m.id) AS monitor_count,
          SUM(CASE WHEN m.status IN ('silent', 'runaway') THEN 1 ELSE 0 END) AS alert_count
        FROM client_folders f
        LEFT JOIN monitors m ON m.folder_id = f.id
        WHERE f.agency_id = ?
        GROUP BY f.id
        ORDER BY f.name ASC
      `)
      .all(agencyId) as Array<{
      id: string;
      agency_id: string;
      name: string;
      slug: string;
      color: string;
      description: string;
      created_at: string;
      monitor_count: number;
      alert_count: number;
    }>;

    const folders: ClientFolder[] = rows.map((r) => ({
      id: r.id,
      agencyId: r.agency_id,
      name: r.name,
      slug: r.slug,
      color: r.color,
      description: r.description,
      monitorCount: Number(r.monitor_count),
      alertCount: Number(r.alert_count ?? 0),
      createdAt: r.created_at
    }));

    res.json({ folders });
  });

  router.get('/responders', (req, res) => {
    const agencyId = req.auth!.agencyId;
    const responderRows = db
      .prepare(`
        SELECT id, agency_id, name, role_title, email, phone,
               slack_handle, whatsapp_number, telegram_chat_id, is_active, created_at
        FROM responders
        WHERE agency_id = ?
        ORDER BY created_at ASC
      `)
      .all(agencyId) as Array<{
      id: string;
      agency_id: string;
      name: string;
      role_title: string;
      email: string;
      phone: string;
      slack_handle: string | null;
      whatsapp_number: string | null;
      telegram_chat_id: string | null;
      is_active: number;
      created_at: string;
    }>;

    const responders: ResponderRecord[] = responderRows.map((r) => ({
      id: r.id,
      agencyId: r.agency_id,
      name: r.name,
      roleTitle: r.role_title,
      email: r.email,
      phone: r.phone,
      slackHandle: r.slack_handle,
      whatsappNumber: r.whatsapp_number,
      telegramChatId: r.telegram_chat_id,
      isActive: Boolean(r.is_active),
      createdAt: r.created_at
    }));

    const chainRows = db
      .prepare(`
        SELECT id, name, description, is_default
        FROM escalation_chains
        WHERE agency_id = ?
        ORDER BY is_default DESC, name ASC
      `)
      .all(agencyId) as Array<{
      id: string;
      name: string;
      description: string;
      is_default: number;
    }>;

    const stepRows = db
      .prepare(`
        SELECT
          s.id, s.chain_id, s.step_order, s.target_type, s.responder_id, s.channel_id,
          s.delay_sec, s.notify_methods_json,
          r.name AS responder_name,
          c.name AS channel_name
        FROM escalation_steps s
        LEFT JOIN responders r ON r.id = s.responder_id
        LEFT JOIN notification_channels c ON c.id = s.channel_id
        JOIN escalation_chains ec ON ec.id = s.chain_id
        WHERE ec.agency_id = ?
        ORDER BY s.step_order ASC
      `)
      .all(agencyId) as Array<{
      id: string;
      chain_id: string;
      step_order: number;
      target_type: 'responder' | 'channel';
      responder_id: string | null;
      channel_id: string | null;
      delay_sec: number;
      notify_methods_json: string;
      responder_name: string | null;
      channel_name: string | null;
    }>;

    const chains: EscalationChainRecord[] = chainRows.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      isDefault: Boolean(c.is_default),
      steps: stepRows
        .filter((s) => s.chain_id === c.id)
        .map((s) => ({
          id: s.id,
          stepOrder: Number(s.step_order),
          targetType: s.target_type,
          responderId: s.responder_id,
          responderName: s.responder_name,
          channelId: s.channel_id,
          channelName: s.channel_name,
          delaySec: Number(s.delay_sec),
          notifyMethods: JSON.parse(s.notify_methods_json || '[]') as string[]
        }))
    }));

    const channelRows = db
      .prepare(`
        SELECT id, name, channel_type, is_enabled, last_tested_at
        FROM notification_channels
        WHERE agency_id = ?
        ORDER BY created_at ASC
      `)
      .all(agencyId) as Array<{
      id: string;
      name: string;
      channel_type: NotificationChannelRecord['channelType'];
      is_enabled: number;
      last_tested_at: string | null;
    }>;

    const channels: NotificationChannelRecord[] = channelRows.map((c) => ({
      id: c.id,
      name: c.name,
      channelType: c.channel_type,
      isEnabled: Boolean(c.is_enabled),
      lastTestedAt: c.last_tested_at
    }));

    res.json({ responders, chains, channels });
  });

  router.get('/incidents', (req, res) => {
    const agencyId = req.auth!.agencyId;
    const rows = db
      .prepare(`
        SELECT
          i.id, i.agency_id, i.monitor_id, i.kind, i.status, i.severity,
          i.title, i.summary, i.trigger_value, i.threshold_value,
          i.opened_at, i.acked_at, i.resolved_at,
          m.name AS monitor_name,
          f.name AS folder_name
        FROM incidents i
        JOIN monitors m ON m.id = i.monitor_id
        LEFT JOIN client_folders f ON f.id = m.folder_id
        WHERE i.agency_id = ?
        ORDER BY
          CASE i.status WHEN 'open' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END,
          i.opened_at DESC
        LIMIT 50
      `)
      .all(agencyId) as Array<{
      id: string;
      agency_id: string;
      monitor_id: string;
      kind: 'silence' | 'runaway';
      status: 'open' | 'acknowledged' | 'resolved';
      severity: 'critical' | 'warning';
      title: string;
      summary: string;
      trigger_value: string | null;
      threshold_value: string | null;
      opened_at: string;
      acked_at: string | null;
      resolved_at: string | null;
      monitor_name: string;
      folder_name: string | null;
    }>;

    const incidents: IncidentSummary[] = rows.map((r) => ({
      id: r.id,
      agencyId: r.agency_id,
      monitorId: r.monitor_id,
      monitorName: r.monitor_name,
      folderName: r.folder_name,
      kind: r.kind,
      status: r.status,
      severity: r.severity,
      title: r.title,
      summary: r.summary,
      triggerValue: r.trigger_value,
      thresholdValue: r.threshold_value,
      openedAt: r.opened_at,
      ackedAt: r.acked_at,
      resolvedAt: r.resolved_at
    }));

    res.json({ incidents });
  });

  return router;
}

import type { DatabaseSync } from 'node:sqlite';
import { hashPassword } from '../auth/crypto.js';

export const DEMO_EMAIL = 'ops@quietfail.demo';
export const DEMO_PASSWORD = 'QuietFailDemo123!';
export const DEMO_AGENCY_ID = 'ag_apex_ops';
export const DEMO_USER_ID = 'usr_apex_admin';

interface SeedMonitorSpec {
  id: string;
  folderId: string;
  name: string;
  slug: string;
  platform: 'n8n' | 'make' | 'zapier' | 'cron' | 'saas';
  pingToken: string;
  status: 'healthy' | 'silent' | 'runaway';
  expectedIntervalSec: number;
  gracePeriodSec: number;
  maxPingsPerMin: number;
  runawayMultiplier: number;
  baselinePingsPerMin: number;
  chainId: string;
  hourlyBuckets: number[]; // 24 buckets from 23h ago -> current hour
  avgLatencyMs: number;
  lastPingMinutesAgo: number;
  samplePayload: Record<string, unknown>;
}

export function seedBillingPlans(db: DatabaseSync): void {
  const upsertPlan = db.prepare(`
    INSERT OR IGNORE INTO billing_plans (
      id, code, name, price_cents, interval, monitor_limit,
      alert_quota_monthly, escalation_step_limit, client_folders_enabled,
      unlimited_responders, features_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  upsertPlan.run(
    'plan_starter',
    'starter',
    'Starter',
    2900,
    'month',
    50,
    30,
    2,
    0,
    1,
    JSON.stringify([
      'Up to 50 workflow monitors',
      '30 Voice IVR & SMS alerts / month',
      '2-step primary -> backup escalation',
      'Unlimited responder seats',
      'Slack, Telegram & WhatsApp webhooks'
    ])
  );

  upsertPlan.run(
    'plan_agency',
    'agency',
    'Agency',
    7900,
    'month',
    250,
    150,
    5,
    1,
    1,
    JSON.stringify([
      'Up to 250 workflow monitors',
      '150 Voice IVR & SMS alerts / month',
      'Client folders & multi-client isolation',
      'Unlimited responder seats & multi-step chains',
      'Priority TwiML IVR + 1-tap .vcf bypass cards'
    ])
  );
}

export function seedDatabase(db: DatabaseSync): { seeded: boolean } {
  seedBillingPlans(db);

  const existing = db.prepare('SELECT COUNT(*) as count FROM agencies').get() as {
    count: number;
  };
  if (Number(existing.count) > 0) {
    return { seeded: false };
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();
  const minsAgo = (m: number) => new Date(now - m * 60_000).toISOString();

  db.exec('BEGIN');
  try {
    // 1. Agency & Admin User
    db.prepare(`
      INSERT INTO agencies (
        id, name, slug, plan_tier, plan_status, monitor_limit,
        alert_quota_monthly, alerts_used_monthly, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      DEMO_AGENCY_ID,
      'Apex Automation Ops',
      'apex-automation-ops',
      'agency',
      'active',
      250,
      150,
      19,
      daysAgo(14),
      nowIso
    );

    db.prepare(`
      INSERT INTO users (id, agency_id, email, name, password_hash, role, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      DEMO_USER_ID,
      DEMO_AGENCY_ID,
      DEMO_EMAIL,
      'Maya Chen',
      hashPassword(DEMO_PASSWORD),
      'admin',
      daysAgo(14)
    );

    // 2. Client Folders (3 realistic agency clients)
    const insertFolder = db.prepare(`
      INSERT INTO client_folders (id, agency_id, name, slug, color, description, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertFolder.run(
      'fld_acme_revops',
      DEMO_AGENCY_ID,
      'Acme RevOps',
      'acme-revops',
      '#6366f1',
      'CRM, Stripe invoicing & inbound lead enrichment pipelines',
      daysAgo(14),
      nowIso
    );
    insertFolder.run(
      'fld_northstar_shopify',
      DEMO_AGENCY_ID,
      'Northstar Shopify',
      'northstar-shopify',
      '#f59e0b',
      'Order fulfillment, ShipStation sync, refunds & low-stock alerts',
      daysAgo(12),
      nowIso
    );
    insertFolder.run(
      'fld_core_saas',
      DEMO_AGENCY_ID,
      'Core SaaS Ops',
      'core-saas-ops',
      '#06b6d4',
      'Dunning recovery, database heartbeats & metering rollups',
      daysAgo(10),
      nowIso
    );

    // 3. Unlimited Responder Directory (4 responders)
    const insertResponder = db.prepare(`
      INSERT INTO responders (
        id, agency_id, name, role_title, email, phone,
        slack_handle, whatsapp_number, telegram_chat_id, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    insertResponder.run(
      'rsp_maya',
      DEMO_AGENCY_ID,
      'Maya Chen',
      'Primary On-Call Engineer',
      'maya@apexops.demo',
      '+14155550142',
      '@maya.ops',
      '+14155550142',
      'tg_maya_9042',
      daysAgo(14),
      nowIso
    );
    insertResponder.run(
      'rsp_devon',
      DEMO_AGENCY_ID,
      'Devon Brooks',
      'Backup Automation Lead',
      'devon@apexops.demo',
      '+14155550188',
      '@devon.auto',
      '+14155550188',
      'tg_devon_4410',
      daysAgo(13),
      nowIso
    );
    insertResponder.run(
      'rsp_elena',
      DEMO_AGENCY_ID,
      'Elena Rostova',
      'Client Solutions Architect',
      'elena@apexops.demo',
      '+14155550193',
      '@elena.revops',
      '+14155550193',
      'tg_elena_7821',
      daysAgo(11),
      nowIso
    );
    insertResponder.run(
      'rsp_marcus',
      DEMO_AGENCY_ID,
      'Marcus Vance',
      'Agency Principal',
      'marcus@apexops.demo',
      '+14155550109',
      '@marcus',
      '+14155550109',
      'tg_marcus_1001',
      daysAgo(14),
      nowIso
    );

    // 4. Notification Channels
    const insertChannel = db.prepare(`
      INSERT INTO notification_channels (
        id, agency_id, name, channel_type, config_json, is_enabled, last_tested_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
    `);

    insertChannel.run(
      'chn_slack_ops',
      DEMO_AGENCY_ID,
      'Slack #ops-alerts',
      'slack',
      JSON.stringify({ webhookUrl: 'https://hooks.slack.com/services/SANDBOX/OPS/ALERTS', channel: '#ops-alerts' }),
      daysAgo(1),
      daysAgo(14),
      nowIso
    );
    insertChannel.run(
      'chn_telegram_war',
      DEMO_AGENCY_ID,
      'Telegram Ops War-Room',
      'telegram',
      JSON.stringify({ chatId: '-100198273645', botLabel: '@QuietFailOpsBot' }),
      daysAgo(2),
      daysAgo(12),
      nowIso
    );
    insertChannel.run(
      'chn_whatsapp_esc',
      DEMO_AGENCY_ID,
      'WhatsApp Critical Escalations',
      'whatsapp',
      JSON.stringify({ recipientGroup: 'Apex On-Call Bridge' }),
      daysAgo(3),
      daysAgo(10),
      nowIso
    );

    // 5. Escalation Chains & Steps
    const insertChain = db.prepare(`
      INSERT INTO escalation_chains (id, agency_id, name, description, is_default, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertChain.run(
      'esc_standard',
      DEMO_AGENCY_ID,
      'Standard On-Call (2-Step)',
      'Ring primary on-call via Voice IVR, escalate to backup after 2 minutes, mirror to Slack',
      1,
      daysAgo(14),
      nowIso
    );
    insertChain.run(
      'esc_vip_client',
      DEMO_AGENCY_ID,
      'High-Priority Client Escalation',
      'Immediate Voice IVR to Primary -> Solutions Architect -> Agency Principal + WhatsApp',
      0,
      daysAgo(11),
      nowIso
    );

    const insertStep = db.prepare(`
      INSERT INTO escalation_steps (
        id, chain_id, step_order, target_type, responder_id, channel_id, delay_sec, notify_methods_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertStep.run('est_1', 'esc_standard', 1, 'responder', 'rsp_maya', null, 0, JSON.stringify(['voice', 'sms']), daysAgo(14));
    insertStep.run('est_2', 'esc_standard', 2, 'responder', 'rsp_devon', null, 120, JSON.stringify(['voice', 'sms']), daysAgo(14));
    insertStep.run('est_3', 'esc_standard', 3, 'channel', null, 'chn_slack_ops', 180, JSON.stringify(['slack']), daysAgo(14));

    insertStep.run('est_4', 'esc_vip_client', 1, 'responder', 'rsp_maya', null, 0, JSON.stringify(['voice', 'sms']), daysAgo(11));
    insertStep.run('est_5', 'esc_vip_client', 2, 'responder', 'rsp_elena', null, 90, JSON.stringify(['voice', 'whatsapp']), daysAgo(11));
    insertStep.run('est_6', 'esc_vip_client', 3, 'responder', 'rsp_marcus', null, 180, JSON.stringify(['voice', 'sms']), daysAgo(11));

    // 6. 9 Realistic Monitors with 24h Ping History
    const monitorSpecs: SeedMonitorSpec[] = [
      {
        id: 'mon_hubspot_stripe',
        folderId: 'fld_acme_revops',
        name: 'HubSpot -> Stripe Invoice Sync',
        slug: 'hubspot-stripe-invoice-sync',
        platform: 'n8n',
        pingToken: 'qf_live_acme_hubspot_stripe',
        status: 'healthy',
        expectedIntervalSec: 900,
        gracePeriodSec: 300,
        maxPingsPerMin: 10,
        runawayMultiplier: 4,
        baselinePingsPerMin: 0.07,
        chainId: 'esc_standard',
        hourlyBuckets: [4, 4, 4, 3, 4, 4, 4, 4, 4, 4, 5, 4, 4, 4, 4, 4, 3, 4, 4, 4, 4, 4, 4, 4],
        avgLatencyMs: 215,
        lastPingMinutesAgo: 4,
        samplePayload: { workflow: 'hubspot_stripe_sync', invoices_synced: 6, currency: 'USD' }
      },
      {
        id: 'mon_lead_enrichment',
        folderId: 'fld_acme_revops',
        name: 'Lead Enrichment & Scoring Webhook',
        slug: 'lead-enrichment-scoring-webhook',
        platform: 'make',
        pingToken: 'qf_live_acme_lead_enrich',
        status: 'runaway',
        expectedIntervalSec: 600,
        gracePeriodSec: 180,
        maxPingsPerMin: 15,
        runawayMultiplier: 4,
        baselinePingsPerMin: 0.12,
        chainId: 'esc_vip_client',
        hourlyBuckets: [5, 6, 5, 7, 6, 5, 6, 8, 7, 6, 5, 6, 7, 6, 5, 6, 6, 7, 6, 5, 6, 7, 14, 54],
        avgLatencyMs: 890,
        lastPingMinutesAgo: 0.2,
        samplePayload: { scenario: 'clearbit_enrich', contact_id: 'hs_99481', loop_warning: 'duplicate_webhook_retrigger' }
      },
      {
        id: 'mon_crm_digest',
        folderId: 'fld_acme_revops',
        name: 'Nightly CRM Deal Digest',
        slug: 'nightly-crm-deal-digest',
        platform: 'zapier',
        pingToken: 'qf_live_acme_crm_digest',
        status: 'healthy',
        expectedIntervalSec: 86400,
        gracePeriodSec: 1800,
        maxPingsPerMin: 5,
        runawayMultiplier: 4,
        baselinePingsPerMin: 0.01,
        chainId: 'esc_standard',
        hourlyBuckets: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        avgLatencyMs: 430,
        lastPingMinutesAgo: 540,
        samplePayload: { zap: 'nightly_deal_digest', deals_summarized: 28, slack_posted: true }
      },
      {
        id: 'mon_shipstation_sync',
        folderId: 'fld_northstar_shopify',
        name: 'Order Fulfillment -> ShipStation Sync',
        slug: 'order-fulfillment-shipstation-sync',
        platform: 'n8n',
        pingToken: 'qf_live_northstar_shipstation',
        status: 'silent',
        expectedIntervalSec: 1800,
        gracePeriodSec: 600,
        maxPingsPerMin: 12,
        runawayMultiplier: 4,
        baselinePingsPerMin: 0.04,
        chainId: 'esc_vip_client',
        hourlyBuckets: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 0, 0, 0],
        avgLatencyMs: 340,
        lastPingMinutesAgo: 202,
        samplePayload: { workflow: 'shopify_shipstation', batch_orders: 14, warehouse: 'US-EAST-1' }
      },
      {
        id: 'mon_shopify_refund',
        folderId: 'fld_northstar_shopify',
        name: 'Shopify Refund -> Slack Finance',
        slug: 'shopify-refund-slack-finance',
        platform: 'zapier',
        pingToken: 'qf_live_northstar_refunds',
        status: 'healthy',
        expectedIntervalSec: 3600,
        gracePeriodSec: 600,
        maxPingsPerMin: 10,
        runawayMultiplier: 4,
        baselinePingsPerMin: 0.03,
        chainId: 'esc_standard',
        hourlyBuckets: [1, 1, 2, 1, 1, 1, 2, 1, 1, 1, 2, 1, 2, 1, 1, 1, 2, 1, 1, 1, 2, 1, 1, 1],
        avgLatencyMs: 185,
        lastPingMinutesAgo: 18,
        samplePayload: { zap: 'refund_notifier', order_id: '#NS-48210', refund_usd: 49.0 }
      },
      {
        id: 'mon_inventory_reorder',
        folderId: 'fld_northstar_shopify',
        name: 'Inventory Low-Stock Reorder Bot',
        slug: 'inventory-low-stock-reorder-bot',
        platform: 'make',
        pingToken: 'qf_live_northstar_inventory',
        status: 'healthy',
        expectedIntervalSec: 3600,
        gracePeriodSec: 900,
        maxPingsPerMin: 12,
        runawayMultiplier: 4,
        baselinePingsPerMin: 0.02,
        chainId: 'esc_standard',
        hourlyBuckets: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
        avgLatencyMs: 268,
        lastPingMinutesAgo: 22,
        samplePayload: { scenario: 'sku_reorder_check', skus_checked: 142, low_stock: 3 }
      },
      {
        id: 'mon_stripe_dunning',
        folderId: 'fld_core_saas',
        name: 'Stripe Dunning & Churn Recovery',
        slug: 'stripe-dunning-churn-recovery',
        platform: 'n8n',
        pingToken: 'qf_live_saas_dunning',
        status: 'healthy',
        expectedIntervalSec: 1800,
        gracePeriodSec: 600,
        maxPingsPerMin: 10,
        runawayMultiplier: 4,
        baselinePingsPerMin: 0.04,
        chainId: 'esc_standard',
        hourlyBuckets: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
        avgLatencyMs: 192,
        lastPingMinutesAgo: 9,
        samplePayload: { workflow: 'stripe_dunning', retries_scheduled: 2, recovered_mrr: 158 }
      },
      {
        id: 'mon_pg_backup',
        folderId: 'fld_core_saas',
        name: 'Postgres Backup Heartbeat',
        slug: 'postgres-backup-heartbeat',
        platform: 'cron',
        pingToken: 'qf_live_saas_pg_backup',
        status: 'healthy',
        expectedIntervalSec: 21600,
        gracePeriodSec: 1800,
        maxPingsPerMin: 4,
        runawayMultiplier: 4,
        baselinePingsPerMin: 0.01,
        chainId: 'esc_standard',
        hourlyBuckets: [0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0],
        avgLatencyMs: 64,
        lastPingMinutesAgo: 175,
        samplePayload: { job: 'pg_dump_s3', size_mb: 1482, checksum_ok: true }
      },
      {
        id: 'mon_usage_metering',
        folderId: 'fld_core_saas',
        name: 'Usage Metering Rollup Pipeline',
        slug: 'usage-metering-rollup-pipeline',
        platform: 'saas',
        pingToken: 'qf_live_saas_metering',
        status: 'healthy',
        expectedIntervalSec: 900,
        gracePeriodSec: 300,
        maxPingsPerMin: 15,
        runawayMultiplier: 4,
        baselinePingsPerMin: 0.07,
        chainId: 'esc_standard',
        hourlyBuckets: [4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
        avgLatencyMs: 118,
        lastPingMinutesAgo: 6,
        samplePayload: { pipeline: 'usage_rollup', events_aggregated: 48210, status: 'ok' }
      }
    ];

    const insertMonitor = db.prepare(`
      INSERT INTO monitors (
        id, agency_id, folder_id, name, slug, platform, ping_token, status,
        expected_interval_sec, grace_period_sec, max_pings_per_min, runaway_multiplier,
        baseline_pings_per_min, last_ping_at, last_status_code, last_latency_ms,
        last_payload_preview, total_pings, pings_last_hour, pings_last_24h,
        escalation_chain_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertPing = db.prepare(`
      INSERT INTO ping_events (
        id, monitor_id, agency_id, method, status_code, latency_ms,
        source_ip, payload_json, headers_preview, is_error, received_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let pingSeq = 1;
    for (const spec of monitorSpecs) {
      const pings24h = spec.hourlyBuckets.reduce((acc, v) => acc + v, 0);
      const pingsLastHour = spec.hourlyBuckets[23];
      const lastPingIso = minsAgo(spec.lastPingMinutesAgo);
      const payloadStr = JSON.stringify(spec.samplePayload);

      insertMonitor.run(
        spec.id,
        DEMO_AGENCY_ID,
        spec.folderId,
        spec.name,
        spec.slug,
        spec.platform,
        spec.pingToken,
        spec.status,
        spec.expectedIntervalSec,
        spec.gracePeriodSec,
        spec.maxPingsPerMin,
        spec.runawayMultiplier,
        spec.baselinePingsPerMin,
        lastPingIso,
        200,
        spec.avgLatencyMs,
        payloadStr,
        pings24h + 180,
        pingsLastHour,
        pings24h,
        spec.chainId,
        daysAgo(10),
        nowIso
      );

      // Generate deterministic ping_events for each of the 24 hourly buckets
      for (let bucketIdx = 0; bucketIdx < 24; bucketIdx++) {
        const count = spec.hourlyBuckets[bucketIdx];
        if (count <= 0) continue;

        const hoursAgo = 23 - bucketIdx;
        const bucketEndMs = now - hoursAgo * 3_600_000;
        const bucketStartMs = bucketEndMs - 3_600_000;

        for (let i = 0; i < count; i++) {
          let eventTimeMs: number;
          if (spec.status === 'runaway' && bucketIdx === 23 && i >= count - 18) {
            // Concentrate recent spike in the final 2 minutes to represent an active runaway loop
            const offsetSec = Math.floor(((count - 1 - i) / 18) * 110) + 2;
            eventTimeMs = now - offsetSec * 1000;
          } else if (bucketIdx === 23 && i === count - 1) {
            eventTimeMs = now - Math.round(spec.lastPingMinutesAgo * 60_000);
          } else {
            const fraction = (i + 0.5) / count;
            eventTimeMs = Math.round(bucketStartMs + fraction * 3_540_000);
            if (eventTimeMs > now - Math.round(spec.lastPingMinutesAgo * 60_000)) {
              eventTimeMs = now - Math.round(spec.lastPingMinutesAgo * 60_000) - (count - i) * 15_000;
            }
          }

          const jitter = ((pingSeq * 37) % 70) - 35;
          const latency = Math.max(18, spec.avgLatencyMs + jitter);
          const eventId = `png_seed_${String(pingSeq++).padStart(5, '0')}`;

          insertPing.run(
            eventId,
            spec.id,
            DEMO_AGENCY_ID,
            spec.platform === 'cron' ? 'GET' : 'POST',
            200,
            latency,
            '34.201.88.14',
            payloadStr,
            JSON.stringify({ 'user-agent': `${spec.platform}-runner/2.4`, 'content-type': 'application/json' }),
            0,
            new Date(eventTimeMs).toISOString()
          );
        }
      }
    }

    // 7. Seeded Active Incidents (1 runaway + 1 silent failure)
    const insertIncident = db.prepare(`
      INSERT INTO incidents (
        id, agency_id, monitor_id, kind, status, severity, title, summary,
        trigger_value, threshold_value, current_step_index, ack_token,
        opened_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertIncidentEvent = db.prepare(`
      INSERT INTO incident_events (id, incident_id, event_type, actor, detail_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    insertIncident.run(
      'inc_seed_runaway',
      DEMO_AGENCY_ID,
      'mon_lead_enrichment',
      'runaway',
      'open',
      'critical',
      'Runaway loop on Lead Enrichment & Scoring Webhook',
      'Detected 54 executions in the last hour (18 pings/min peak) — 9x above rolling 24h baseline and exceeding 15/min ceiling.',
      '18 pings/min (54/hr)',
      '15 pings/min ceiling · >4x baseline',
      0,
      'ack_seed_runaway_lead_enrich',
      minsAgo(8),
      nowIso
    );
    insertIncidentEvent.run(
      'iev_seed_1',
      'inc_seed_runaway',
      'incident_opened',
      'anomaly-engine',
      JSON.stringify({ kind: 'runaway', observedPerMin: 18, ceiling: 15, multiplier: 9.0 }),
      minsAgo(8)
    );
    insertIncidentEvent.run(
      'iev_seed_2',
      'inc_seed_runaway',
      'alert_dispatched',
      'escalation-router',
      JSON.stringify({ step: 1, responder: 'Maya Chen', channel: 'voice_ivr', status: 'ringing' }),
      minsAgo(7)
    );

    insertIncident.run(
      'inc_seed_silence',
      DEMO_AGENCY_ID,
      'mon_shipstation_sync',
      'silence',
      'open',
      'critical',
      'Silent failure on Order Fulfillment -> ShipStation Sync',
      'No heartbeat received for 3h 22m (expected every 30m + 10m grace window). ShipStation orders may be stalled.',
      '202 min silent',
      '40 min max window (30m + 10m grace)',
      0,
      'ack_seed_silence_shipstation',
      minsAgo(162),
      nowIso
    );
    insertIncidentEvent.run(
      'iev_seed_3',
      'inc_seed_silence',
      'incident_opened',
      'anomaly-engine',
      JSON.stringify({ kind: 'silence', minutesSinceLastPing: 202, allowedMinutes: 40 }),
      minsAgo(162)
    );
    insertIncidentEvent.run(
      'iev_seed_4',
      'inc_seed_silence',
      'alert_dispatched',
      'escalation-router',
      JSON.stringify({ step: 1, responder: 'Maya Chen', channel: 'voice_ivr', status: 'awaiting_ack' }),
      minsAgo(161)
    );

    // 8. Seeded Billing Invoice
    db.prepare(`
      INSERT INTO billing_invoices (
        id, agency_id, plan_code, amount_cents, status, mode, external_id, period_start, period_end, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'inv_seed_001',
      DEMO_AGENCY_ID,
      'agency',
      7900,
      'paid',
      'sandbox',
      'sbx_inv_apex_001',
      daysAgo(14),
      new Date(now + 16 * 86_400_000).toISOString(),
      daysAgo(14)
    );

    db.exec('COMMIT');
    return { seeded: true };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

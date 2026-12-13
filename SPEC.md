# QuietFail — V1 Technical & Product Specification

## 1. Product Goal
**QuietFail** is a Silent-Failure & Runaway-Loop Watchdog built for n8n, Make, Zapier, cron, and SaaS operations teams and automation agencies.

- **Pricing Tiers:**
  - **Starter — $29/mo:** 50 monitors, 30 voice/SMS alerts/month, 2-step escalation chains, unlimited responder seats.
  - **Agency — $79/mo:** 250 monitors, 150 voice/SMS alerts/month, client folders, multi-step escalation chains, unlimited responder seats.
- **Core Value Proposition:** Catch both *silent dead-man's-switch failures* (0 executions past expected schedule + grace window) and *runaway-loop spikes* (hard per-minute ceiling + rolling 24h `>Nx` baseline anomaly), then alert responders via real TwiML Voice IVR ("Press 1 to ack" vs auto-escalate to backup) and Slack/Telegram/WhatsApp webhooks.

## 2. Locked Architecture & Key Tradeoffs

| Area | Decision | Rationale |
|---|---|---|
| **Runtime & Packaging** | Single Node.js + TypeScript service (Express backend serving a built React + Vite SPA) | Zero external service dependencies; binds `127.0.0.1:{port}` identically in local dev and `.orchestrator/preview.json`. |
| **Database** | Embedded SQLite via Node 23 built-in `node:sqlite` (`DatabaseSync`, WAL mode, foreign keys on) with startup auto-migrations | No Postgres/Redis setup or native C++ compilation required; deterministic local persistence and fast test isolation (`:memory:` or temp DB files). |
| **Reverse-Proxy & Subpath Parity** | Vite `base: './'`, strictly relative `./api/...` fetches, hash/state-based client routing | Works identically at `http://127.0.0.1:<port>/` and `http://127.0.0.1:8765/preview/quietfail/`. Never emits root-anchored `/api/...` or `/assets/...` requests. |
| **Auth & Session Transport** | Dual `HttpOnly` cookie (`qf_session`) + `X-Session-Token` header stored in `localStorage` | Mission Control's reverse proxy strips `Cookie` and `Authorization` headers; `X-Session-Token` guarantees seamless auth persistence under `/preview/quietfail/` while keeping `HttpOnly` cookies on direct hosts. |
| **RBAC Scope (V1)** | Agency admin accounts log in; unlimited responders live in the responder directory without login seats | Matches agency operations workflow — responders acknowledge incidents via TwiML DTMF or signed ack URLs with zero seat tax. |
| **Anomaly Detection Cold Start** | Stage 2 evaluator runs every 15s + manual `POST ./api/evaluate`; runaway enforces immediate hard `max_pings_per_min` ceiling from ping #1 and layers rolling 24h `>Nx` baseline multiplier once `>= 10` historical pings exist | Prevents blind spots on brand-new monitors while avoiding false positives once steady-state baselines form. |
| **Zero-Key Sandbox Parity** | Twilio (`POST ./api/twiml/voice`, `POST ./api/twiml/gather`), Stripe Checkout, and Slack/Telegram/WhatsApp webhooks run live when env keys exist and fall back cleanly to interactive Call/Escalation Simulator and Billing Sandbox modes when absent | App is 100% demonstrable out of the box without external API credentials. |
| **Latency Budget** | All synchronous HTTP handlers stay well under 30s | Prevents reverse-proxy 502 timeouts. |

## 3. Data Model (SQLite Auto-Migrating Schema)

All tables are created by idempotent numbered migrations tracked in `schema_migrations`:

1. **`billing_plans`**: Catalog for `starter` ($29/mo) and `agency` ($79/mo) limits and features.
2. **`agencies`**: Tenant workspace (`name`, `slug`, `plan_tier`, `plan_status`, `stripe_customer_id`, `stripe_subscription_id`, `monitor_limit`, `alert_quota_monthly`, `alerts_used_monthly`).
3. **`users`**: Agency admin login records (`agency_id`, `email`, `name`, `password_hash` via `scrypt`, `role`).
4. **`sessions`**: Persistent session hashes (`token_hash` SHA-256, `user_id`, `agency_id`, `expires_at`, `last_seen_at`).
5. **`client_folders`**: Agency client grouping (`agency_id`, `name`, `slug`, `color`, `description`).
6. **`responders`**: Unlimited on-call directory (`agency_id`, `name`, `role_title`, `email`, `phone`, `slack_handle`, `whatsapp_number`, `telegram_chat_id`, `is_active`).
7. **`notification_channels`**: Outbound channels (`slack`, `telegram`, `whatsapp`, `webhook`, `voice`, `sms`) with JSON config.
8. **`escalation_chains` & `escalation_steps`**: Ordered primary -> backup -> channel escalation steps with delay windows.
9. **`monitors`**: Watchdog targets (`agency_id`, `folder_id`, `name`, `slug`, `platform`, unique `ping_token`, `status`, `expected_interval_sec`, `grace_period_sec`, `max_pings_per_min`, `runaway_multiplier`, `baseline_pings_per_min`, `last_ping_at`, `last_status_code`, `last_latency_ms`, `last_payload_preview`, `total_pings`, `pings_last_hour`, `pings_last_24h`, `escalation_chain_id`).
10. **`ping_events`**: Immutable heartbeat/webhook event log (`monitor_id`, `agency_id`, `method`, `status_code`, `latency_ms`, `source_ip`, `payload_json`, `headers_preview`, `is_error`, `received_at`).
11. **`incidents` & `incident_events`**: Silence/runaway alert lifecycle (`open` -> `acknowledged` -> `resolved`), ack metadata, signed `ack_token`, and full audit timeline.
12. **`billing_invoices`**: Recorded sandbox and Stripe invoice history.

## 4. API Contracts

### Stage 1 (Implemented in this PR)
- `GET ./api/health` — Public service & DB readiness check.
- `POST ./api/auth/signup` — Create agency + admin user + session (returns `sessionToken` + sets `HttpOnly` cookie).
- `POST ./api/auth/login` — Authenticate admin user + create session.
- `POST ./api/auth/demo` — Bootstrap session for the pre-seeded demo workspace (`ops@quietfail.demo`).
- `POST ./api/auth/logout` — Revoke current session and clear cookie.
- `GET ./api/auth/me` — Return current user, agency, billing plan, and workspace counts (accepts `X-Session-Token` or `qf_session` cookie).
- `POST|GET ./api/ping/:token` — Public token-authenticated webhook/heartbeat ingestion recording latency, status, payload metadata, and updating monitor state & rolling counts.
- `GET ./api/monitors` — List agency monitors with folder metadata, 24h hourly sparkline buckets, and active incident indicator.
- `POST ./api/monitors` — Create a new monitor with auto-generated unique `ping_token`.
- `GET ./api/monitors/:id` — Monitor detail, recent ping events, 24h sparkline buckets, and integration snippet metadata.
- `GET ./api/folders` — List client folders with monitor counts.
- `GET ./api/responders` — List responder directory and escalation chain summary.
- `GET ./api/incidents` — List seeded/active incidents for dashboard status visibility.

### Planned in Subsequent Stages (Out of Scope for Stage 1)
- **Stage 2:** `POST ./api/evaluate`, background 15s dual anomaly evaluator (silence + runaway detection & auto-recovery), full CRUD for client folders, monitors, responders, and escalation chains.
- **Stage 3:** `POST ./api/twiml/voice`, `POST ./api/twiml/gather`, signed ack links, interactive Call/Escalation Simulator, Slack/Telegram/WhatsApp channel dispatch & testing, `GET ./api/onboarding/alert-contact.vcf`.
- **Stage 4:** Pricing & billing UI, live Stripe Checkout + Billing Sandbox checkout/upgrade/downgrade, simulated invoice history, plan-limit enforcement, and final subpath verification polish.

## 5. Pre-Seeded Demo Workspace
On clean startup, QuietFail idempotently seeds **Apex Automation Ops** (`ops@quietfail.demo` / `QuietFailDemo123!`, Agency tier):
- **3 Client Folders:** *Acme RevOps*, *Northstar Shopify*, *Core SaaS Ops*
- **9 Monitors** across n8n, Make, Zapier, cron, and SaaS with realistic 24-hour ping history sparklines
- **1 Active Runaway-Loop Alert:** *Lead Enrichment & Scoring Webhook* (Make) spiking far above its 24h baseline
- **1 Active Silent-Failure Incident:** *Order Fulfillment -> ShipStation Sync* (n8n) overdue past schedule + grace window
- **4 Unlimited Responders** + **2 Escalation Chains** + **3 Notification Channels**

## 6. Verification Plan
Every stage verifies:
- TypeScript typecheck & production build (`npm run build`)
- Automated unit & API integration tests (Node test runner / Vitest)
- Automated Playwright E2E tests covering desktop (`1440x900`) and mobile (`390x844`) viewports, auth lifecycle, subpath proxy simulation (`/preview/quietfail/`), ping ingestion live UI updates, and zero horizontal overflow.

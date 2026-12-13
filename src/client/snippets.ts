import type { MonitorSummary } from '../shared/types';
import { resolveRelativeApiUrl } from './api';

export type SnippetTab = 'n8n' | 'make' | 'zapier' | 'curl';

export function buildPingUrl(token: string): string {
  return resolveRelativeApiUrl(`./api/ping/${encodeURIComponent(token)}`);
}

export function buildSnippets(monitor: MonitorSummary): Record<SnippetTab, { title: string; subtitle: string; code: string }> {
  const url = buildPingUrl(monitor.pingToken);

  return {
    n8n: {
      title: 'n8n HTTP Request Node',
      subtitle: 'Place at the final step of your n8n workflow (enable Continue On Fail if monitoring errors).',
      code: `{
  "method": "POST",
  "url": "${url}",
  "sendBody": true,
  "specifyBody": "json",
  "jsonBody": {
    "workflow": "{{ $workflow.name }}",
    "execution_id": "{{ $execution.id }}",
    "status": "ok",
    "items_processed": "{{ $items().length }}"
  }
}`
    },
    make: {
      title: 'Make.com HTTP Module',
      subtitle: 'Add an HTTP "Make a request" module at the end of your scenario route.',
      code: `URL:     ${url}
Method:  POST
Body:    Raw (application/json)
Payload:
{
  "scenario": "${monitor.name}",
  "status": "ok",
  "operations": "{{1.bundles}}",
  "latency_ms": 140
}`
    },
    zapier: {
      title: 'Zapier Webhooks by Zapier (POST)',
      subtitle: 'Append a Webhooks POST action with Payload Type = JSON to send heartbeats on every Zap run.',
      code: `Action Event: POST
URL:          ${url}
Payload Type: json
Data Fields:
  zap_name    -> ${monitor.name}
  status      -> ok
  run_id      -> {{zap_meta_human_now}}`
    },
    curl: {
      title: 'curl / Cron Heartbeat',
      subtitle: 'Append to any cron job, GitHub Action, or backend script (GET or POST both supported).',
      code: `# POST with JSON metadata
curl -fsS -X POST "${url}" \\
  -H "Content-Type: application/json" \\
  -d '{"job":"${monitor.slug}","status":"ok","latency_ms":92}'

# Or lightweight GET heartbeat
curl -fsS "${url}?status=ok"`
    }
  };
}

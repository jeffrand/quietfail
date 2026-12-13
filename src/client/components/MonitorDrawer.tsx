import { useEffect, useState } from 'react';
import { Check, Copy, Play, RefreshCw, X } from 'lucide-react';
import type { MonitorDetailResponse } from '../../shared/types';
import { api } from '../api';
import { buildPingUrl, buildSnippets, type SnippetTab } from '../snippets';
import { Sparkline } from './Sparkline';

interface MonitorDrawerProps {
  monitorId: string | null;
  onClose: () => void;
  onPingRecorded: () => void;
}

function formatDuration(sec: number): string {
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  return `${(sec / 3600).toFixed(sec % 3600 === 0 ? 0 : 1)}h`;
}

export function MonitorDrawer({ monitorId, onClose, onPingRecorded }: MonitorDrawerProps) {
  const [detail, setDetail] = useState<MonitorDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [pinging, setPinging] = useState(false);
  const [snippetTab, setSnippetTab] = useState<SnippetTab>('n8n');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [pingFeedback, setPingFeedback] = useState<string | null>(null);

  async function loadDetail(id: string) {
    setLoading(true);
    try {
      const data = await api.getMonitorDetail(id);
      setDetail(data);
      const platform = data.monitor.platform;
      if (platform === 'n8n' || platform === 'make' || platform === 'zapier') {
        setSnippetTab(platform);
      } else {
        setSnippetTab('curl');
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!monitorId) {
      setDetail(null);
      setPingFeedback(null);
      return;
    }
    void loadDetail(monitorId);
  }, [monitorId]);

  useEffect(() => {
    if (!monitorId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [monitorId, onClose]);

  if (!monitorId) return null;

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // fallback ignore
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  async function handleTestPing() {
    if (!detail) return;
    setPinging(true);
    setPingFeedback(null);
    try {
      const res = await api.sendTestPing(detail.monitor.pingToken, {
        source: 'quietfail-drawer',
        monitor: detail.monitor.slug,
        status: 'ok',
        latency_ms: Math.floor(65 + Math.random() * 120)
      });
      setPingFeedback(
        `Ping recorded (${res.latencyMs}ms · 24h count: ${res.pingsLast24h} · status: ${res.status})`
      );
      await loadDetail(detail.monitor.id);
      onPingRecorded();
    } finally {
      setPinging(false);
    }
  }

  const monitor = detail?.monitor;
  const pingUrl = monitor ? buildPingUrl(monitor.pingToken) : '';
  const snippets = monitor ? buildSnippets(monitor) : null;
  const activeSnippet = snippets ? snippets[snippetTab] : null;

  return (
    <div className="drawer-backdrop" role="presentation" onClick={onClose}>
      <aside
        className="drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label={monitor ? `${monitor.name} details` : 'Monitor details'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <div>
            <span className="eyebrow">Heartbeat Ingestion &amp; Snippets</span>
            <h2>{monitor ? monitor.name : 'Loading monitor...'}</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close drawer">
            <X size={18} />
          </button>
        </div>

        {loading && !monitor ? (
          <div className="drawer-body">
            <p className="muted">Loading monitor telemetry...</p>
          </div>
        ) : monitor ? (
          <div className="drawer-body">
            <div className="drawer-meta-grid">
              <div className="meta-box">
                <span className="meta-label">Status</span>
                <span className={`status-pill status-${monitor.status}`}>{monitor.status}</span>
              </div>
              <div className="meta-box">
                <span className="meta-label">Silence rule</span>
                <strong>
                  Every {formatDuration(monitor.expectedIntervalSec)} +{' '}
                  {formatDuration(monitor.gracePeriodSec)} grace
                </strong>
              </div>
              <div className="meta-box">
                <span className="meta-label">Runaway ceiling</span>
                <strong>
                  {monitor.maxPingsPerMin}/min or &gt;{monitor.runawayMultiplier}x baseline
                </strong>
              </div>
              <div className="meta-box">
                <span className="meta-label">24h Sparkline</span>
                <Sparkline buckets={monitor.sparkline24h} status={monitor.status} />
              </div>
            </div>

            <section className="drawer-section">
              <div className="section-row">
                <h3>Webhook / Heartbeat URL</h3>
                <div className="button-group">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={handleTestPing}
                    disabled={pinging}
                  >
                    {pinging ? <RefreshCw size={14} className="spin" /> : <Play size={14} />}
                    Send Test Ping
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() => copyText('url', pingUrl)}
                  >
                    {copiedKey === 'url' ? <Check size={14} /> : <Copy size={14} />}
                    {copiedKey === 'url' ? 'Copied' : 'Copy URL'}
                  </button>
                </div>
              </div>
              <div className="url-box">
                <code>{pingUrl}</code>
              </div>
              {pingFeedback && (
                <div className="alert-banner alert-success" role="status">
                  {pingFeedback}
                </div>
              )}
            </section>

            <section className="drawer-section">
              <div className="section-row">
                <h3>Copy-Paste Integration Snippets</h3>
                <div className="snippet-tabs" role="tablist" aria-label="Platform snippets">
                  {(['n8n', 'make', 'zapier', 'curl'] as SnippetTab[]).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      role="tab"
                      aria-selected={snippetTab === tab}
                      className={`snippet-tab ${snippetTab === tab ? 'is-active' : ''}`}
                      onClick={() => setSnippetTab(tab)}
                    >
                      {tab}
                    </button>
                  ))}
                </div>
              </div>
              {activeSnippet && (
                <div className="snippet-card">
                  <div className="snippet-header">
                    <div>
                      <strong>{activeSnippet.title}</strong>
                      <p>{activeSnippet.subtitle}</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => copyText(snippetTab, activeSnippet.code)}
                    >
                      {copiedKey === snippetTab ? <Check size={14} /> : <Copy size={14} />}
                      {copiedKey === snippetTab ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <pre className="code-block">
                    <code>{activeSnippet.code}</code>
                  </pre>
                </div>
              )}
            </section>

            <section className="drawer-section">
              <h3>Recent Ping History ({detail.recentPings.length})</h3>
              {detail.recentPings.length === 0 ? (
                <p className="muted">No pings recorded yet. Click "Send Test Ping" to verify ingestion.</p>
              ) : (
                <ul className="ping-list">
                  {detail.recentPings.slice(0, 15).map((ping) => (
                    <li key={ping.id} className="ping-item">
                      <div className="ping-item-top">
                        <span className={`method-badge method-${ping.method.toLowerCase()}`}>
                          {ping.method}
                        </span>
                        <span className={`code-badge ${ping.isError ? 'is-error' : 'is-ok'}`}>
                          HTTP {ping.statusCode}
                        </span>
                        <span className="mono">{ping.latencyMs} ms</span>
                        <span className="muted ping-time">
                          {new Date(ping.receivedAt).toLocaleString()}
                        </span>
                      </div>
                      {ping.payloadJson && (
                        <code className="ping-payload">{ping.payloadJson}</code>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </aside>
    </div>
  );
}

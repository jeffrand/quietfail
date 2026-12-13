import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Code2,
  Flame,
  FolderKanban,
  LogOut,
  Play,
  Plus,
  Radio,
  Search,
  Users
} from 'lucide-react';
import type {
  AuthSessionResponse,
  ClientFolder,
  EscalationChainRecord,
  IncidentSummary,
  MonitorSummary,
  NotificationChannelRecord,
  ResponderRecord
} from '../shared/types';
import { api, wasExplicitlyLoggedOut } from './api';
import { AuthScreen } from './components/AuthScreen';
import { Sparkline } from './components/Sparkline';
import { MonitorDrawer } from './components/MonitorDrawer';
import { CreateMonitorModal } from './components/CreateMonitorModal';

type ActiveTab = 'monitors' | 'directory';

function formatRelativeTime(iso: string | null): string {
  if (!iso) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ${diffMin % 60}m ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function statusLabel(status: MonitorSummary['status']): string {
  switch (status) {
    case 'runaway':
      return 'Runaway Loop';
    case 'silent':
      return 'Silent Failure';
    case 'healthy':
      return 'Healthy';
    case 'new':
      return 'Awaiting Ping';
    default:
      return 'Paused';
  }
}

export function App() {
  const [session, setSession] = useState<AuthSessionResponse | null>(null);
  const [booting, setBooting] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>('monitors');

  const [monitors, setMonitors] = useState<MonitorSummary[]>([]);
  const [folders, setFolders] = useState<ClientFolder[]>([]);
  const [incidents, setIncidents] = useState<IncidentSummary[]>([]);
  const [responders, setResponders] = useState<ResponderRecord[]>([]);
  const [chains, setChains] = useState<EscalationChainRecord[]>([]);
  const [channels, setChannels] = useState<NotificationChannelRecord[]>([]);

  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedMonitorId, setSelectedMonitorId] = useState<string | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [pingingId, setPingingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3500);
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    const [monRes, fldRes, incRes, rspRes] = await Promise.all([
      api.getMonitors(),
      api.getFolders(),
      api.getIncidents(),
      api.getResponders()
    ]);
    setMonitors(monRes.monitors);
    setFolders(fldRes.folders);
    setIncidents(incRes.incidents);
    setResponders(rspRes.responders);
    setChains(rspRes.chains);
    setChannels(rspRes.channels);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      try {
        const me = await api.getMe();
        if (!cancelled) {
          setSession(me);
          await loadWorkspaceData();
        }
      } catch {
        // On initial load (unless user explicitly signed out), auto-bootstrap the seeded demo workspace
        if (!wasExplicitlyLoggedOut()) {
          try {
            const demo = await api.loginDemo();
            if (!cancelled) {
              setSession(demo);
              await loadWorkspaceData();
            }
          } catch {
            // Fall back to AuthScreen
          }
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    }
    void boot();
    return () => {
      cancelled = true;
    };
  }, [loadWorkspaceData]);

  async function handleAuthenticated(nextSession: AuthSessionResponse) {
    setSession(nextSession);
    setSelectedFolderId('all');
    setSelectedStatus('all');
    setSearchQuery('');
    setSelectedMonitorId(null);
    await loadWorkspaceData();
  }

  async function handleLogout() {
    await api.logout();
    setSession(null);
    setMonitors([]);
    setFolders([]);
    setIncidents([]);
    setResponders([]);
    setSelectedMonitorId(null);
  }

  async function handleQuickPing(monitor: MonitorSummary) {
    setPingingId(monitor.id);
    try {
      const res = await api.sendTestPing(monitor.pingToken, {
        source: 'quietfail-quick-ping',
        workflow: monitor.slug,
        status: 'ok',
        latency_ms: Math.floor(72 + Math.random() * 110)
      });
      await loadWorkspaceData();
      showToast(
        `Pinged ${monitor.name} · HTTP 200 (${res.latencyMs}ms · ${res.pingsLast24h} pings/24h)`
      );
    } finally {
      setPingingId(null);
    }
  }

  const filteredMonitors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return monitors.filter((m) => {
      if (selectedFolderId !== 'all' && m.folderId !== selectedFolderId) return false;
      if (selectedStatus !== 'all' && m.status !== selectedStatus) return false;
      if (q) {
        const hay = `${m.name} ${m.platform} ${m.folderName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [monitors, selectedFolderId, selectedStatus, searchQuery]);

  const metrics = useMemo(() => {
    const healthy = monitors.filter((m) => m.status === 'healthy').length;
    const silent = monitors.filter((m) => m.status === 'silent').length;
    const runaway = monitors.filter((m) => m.status === 'runaway').length;
    const total24h = monitors.reduce((acc, m) => acc + m.pingsLast24h, 0);
    return { total: monitors.length, healthy, silent, runaway, total24h };
  }, [monitors]);

  const activeIncidents = useMemo(
    () => incidents.filter((inc) => inc.status !== 'resolved'),
    [incidents]
  );

  if (booting) {
    return (
      <div className="boot-screen">
        <Activity size={24} className="spin" />
        <span>Loading QuietFail control room...</span>
      </div>
    );
  }

  if (!session) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="header-inner">
          <div className="header-brand">
            <div className="brand-mark" aria-hidden="true">
              <Activity size={18} />
            </div>
            <div className="brand-copy">
              <span className="brand-name">QuietFail</span>
              <span className="workspace-pill">
                {session.agency.name} ·{' '}
                {session.agency.planTier === 'agency' ? 'Agency $79/mo' : 'Starter $29/mo'}
              </span>
            </div>
          </div>

          <nav className="site-nav" aria-label="Primary">
            <button
              type="button"
              className="nav-link"
              aria-current={activeTab === 'monitors' ? 'page' : undefined}
              onClick={() => setActiveTab('monitors')}
            >
              <Radio size={15} aria-hidden="true" />
              <span>Monitors</span>
              <span className="nav-count">{monitors.length}</span>
            </button>
            <button
              type="button"
              className="nav-link"
              aria-current={activeTab === 'directory' ? 'page' : undefined}
              onClick={() => setActiveTab('directory')}
            >
              <Users size={15} aria-hidden="true" />
              <span>Folders &amp; Team</span>
              <span className="nav-count">{responders.length}</span>
            </button>
          </nav>

          <div className="header-actions">
            <span className="user-badge" title={session.user.email}>
              {session.user.name}
            </span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={handleLogout}>
              <LogOut size={14} aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="main-content">
        {toast && (
          <div className="toast-banner" role="status" aria-live="polite">
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>{toast}</span>
          </div>
        )}

        {activeTab === 'monitors' ? (
          <>
            <div className="page-header">
              <div>
                <h1>Workflow Watchdog</h1>
                <p className="page-subtitle">
                  Dead-man&apos;s-switch silence monitoring and runaway-loop detection across{' '}
                  {folders.length} client folder{folders.length === 1 ? '' : 's'}.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setCreateModalOpen(true)}
              >
                <Plus size={16} aria-hidden="true" />
                New Monitor
              </button>
            </div>

            {activeIncidents.length > 0 && (
              <section className="incidents-strip" aria-label="Active incidents">
                {activeIncidents.map((inc) => (
                  <div
                    key={inc.id}
                    className={`incident-card incident-${inc.kind}`}
                    role="alert"
                  >
                    <div className="incident-card-icon" aria-hidden="true">
                      {inc.kind === 'runaway' ? <Flame size={18} /> : <AlertTriangle size={18} />}
                    </div>
                    <div className="incident-card-body">
                      <div className="incident-card-top">
                        <strong>{inc.title}</strong>
                        <span className={`status-pill status-${inc.kind === 'runaway' ? 'runaway' : 'silent'}`}>
                          {inc.kind === 'runaway' ? 'Runaway Loop' : 'Silent Failure'}
                        </span>
                      </div>
                      <p>{inc.summary}</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => setSelectedMonitorId(inc.monitorId)}
                    >
                      Inspect
                    </button>
                  </div>
                ))}
              </section>
            )}

            <section className="kpi-grid" aria-label="Workspace telemetry summary">
              <div className="kpi-card">
                <span className="kpi-label">Monitors</span>
                <strong className="kpi-value">{metrics.total}</strong>
                <span className="kpi-sub">
                  of {session.agency.monitorLimit} plan limit
                </span>
              </div>
              <div className="kpi-card kpi-healthy">
                <span className="kpi-label">Healthy</span>
                <strong className="kpi-value">{metrics.healthy}</strong>
                <span className="kpi-sub">Within cadence &amp; baseline</span>
              </div>
              <div className="kpi-card kpi-silent">
                <span className="kpi-label">Silent Failures</span>
                <strong className="kpi-value">{metrics.silent}</strong>
                <span className="kpi-sub">Past schedule + grace</span>
              </div>
              <div className="kpi-card kpi-runaway">
                <span className="kpi-label">Runaway Loops</span>
                <strong className="kpi-value">{metrics.runaway}</strong>
                <span className="kpi-sub">{metrics.total24h} pings ingested (24h)</span>
              </div>
            </section>

            <section className="toolbar" aria-label="Monitor filters">
              <div className="filter-pills" role="group" aria-label="Filter by client folder">
                <button
                  type="button"
                  className={`pill ${selectedFolderId === 'all' ? 'is-active' : ''}`}
                  onClick={() => setSelectedFolderId('all')}
                >
                  All Folders
                </button>
                {folders.map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    className={`pill ${selectedFolderId === folder.id ? 'is-active' : ''}`}
                    onClick={() => setSelectedFolderId(folder.id)}
                  >
                    <span
                      className="folder-dot"
                      style={{ backgroundColor: folder.color }}
                      aria-hidden="true"
                    />
                    <span>{folder.name}</span>
                    {folder.alertCount > 0 && (
                      <span className="pill-alert-dot">{folder.alertCount}</span>
                    )}
                  </button>
                ))}
              </div>

              <div className="toolbar-right">
                <div className="search-box">
                  <Search size={15} aria-hidden="true" />
                  <input
                    type="search"
                    aria-label="Search monitors"
                    enterKeyHint="search"
                    placeholder="Filter workflows..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

                <select
                  aria-label="Filter by status"
                  className="status-select"
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value)}
                >
                  <option value="all">All statuses</option>
                  <option value="runaway">Runaway Loop</option>
                  <option value="silent">Silent Failure</option>
                  <option value="healthy">Healthy</option>
                  <option value="new">Awaiting Ping</option>
                </select>
              </div>
            </section>

            <div
              tabIndex={0}
              role="region"
              aria-labelledby="monitors-table-caption"
              className="table-wrapper"
            >
              <table className="monitors-table">
                <caption id="monitors-table-caption" className="sr-only">
                  Workflow monitors with 24-hour ping sparklines and ingestion controls
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Workflow Monitor</th>
                    <th scope="col">Status</th>
                    <th scope="col">24h Activity</th>
                    <th scope="col">Last Ping &amp; Volume</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMonitors.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="empty-cell">
                        No monitors match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredMonitors.map((mon) => (
                      <tr key={mon.id} data-monitor-id={mon.id}>
                        <th scope="row" className="monitor-name-cell">
                          <button
                            type="button"
                            className="monitor-title-btn"
                            onClick={() => setSelectedMonitorId(mon.id)}
                          >
                            {mon.name}
                          </button>
                          <div className="monitor-tags">
                            <span className={`platform-tag platform-${mon.platform}`}>
                              {mon.platform}
                            </span>
                            {mon.folderName && (
                              <span className="folder-tag">
                                <span
                                  className="folder-dot"
                                  style={{ backgroundColor: mon.folderColor ?? '#6366f1' }}
                                  aria-hidden="true"
                                />
                                {mon.folderName}
                              </span>
                            )}
                          </div>
                        </th>

                        <td className="cell-status">
                          <span className={`status-pill status-${mon.status}`}>
                            <span className="status-dot" aria-hidden="true" />
                            {statusLabel(mon.status)}
                          </span>
                        </td>

                        <td className="cell-sparkline">
                          <Sparkline
                            buckets={mon.sparkline24h}
                            status={mon.status}
                            label={`${mon.name}: ${mon.pingsLast24h} pings in last 24 hours`}
                          />
                        </td>

                        <td className="cell-telemetry">
                          <div className="telemetry-primary">
                            <span>{formatRelativeTime(mon.lastPingAt)}</span>
                            {mon.lastLatencyMs !== null && (
                              <span className="mono muted">{mon.lastLatencyMs}ms</span>
                            )}
                          </div>
                          <div className="telemetry-secondary mono">
                            {mon.pingsLastHour}/hr · {mon.pingsLast24h}/24h
                          </div>
                        </td>

                        <td className="cell-actions">
                          <div className="row-actions">
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              onClick={() => handleQuickPing(mon)}
                              disabled={pingingId === mon.id}
                            >
                              <Play size={13} aria-hidden="true" />
                              {pingingId === mon.id ? 'Pinging...' : 'Test Ping'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              onClick={() => setSelectedMonitorId(mon.id)}
                            >
                              <Code2 size={13} aria-hidden="true" />
                              Snippets
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <section className="directory-view">
            <div className="page-header">
              <div>
                <h1>Client Folders &amp; Responder Directory</h1>
                <p className="page-subtitle">
                  Unlimited responder seats included on every plan. Folder management, responder
                  editing, and live escalation routing arrive in Stage 2 &amp; Stage 3.
                </p>
              </div>
            </div>

            <div className="directory-grid">
              <div className="panel-card">
                <div className="panel-card-header">
                  <FolderKanban size={18} aria-hidden="true" />
                  <h2>Client Folders ({folders.length})</h2>
                </div>
                <ul className="simple-list">
                  {folders.map((folder) => (
                    <li key={folder.id} className="simple-list-item">
                      <div>
                        <div className="item-title-row">
                          <span
                            className="folder-dot"
                            style={{ backgroundColor: folder.color }}
                            aria-hidden="true"
                          />
                          <strong>{folder.name}</strong>
                        </div>
                        <p className="muted">{folder.description}</p>
                      </div>
                      <span className="count-badge">{folder.monitorCount} monitors</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="panel-card">
                <div className="panel-card-header">
                  <Users size={18} aria-hidden="true" />
                  <h2>Unlimited Responder Directory ({responders.length})</h2>
                </div>
                <ul className="simple-list">
                  {responders.map((r) => (
                    <li key={r.id} className="simple-list-item">
                      <div>
                        <strong>{r.name}</strong>
                        <p className="muted">
                          {r.roleTitle} · {r.phone || r.email}
                        </p>
                      </div>
                      <span className="seat-badge">Free seat</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="panel-card panel-card-wide">
                <div className="panel-card-header">
                  <Activity size={18} aria-hidden="true" />
                  <h2>Seeded Escalation Chains &amp; Alert Channels</h2>
                </div>
                <div className="chains-grid">
                  {chains.map((chain) => (
                    <div key={chain.id} className="chain-card">
                      <div className="chain-title-row">
                        <strong>{chain.name}</strong>
                        {chain.isDefault && <span className="seat-badge">Default</span>}
                      </div>
                      <p className="muted">{chain.description}</p>
                      <ol className="chain-steps">
                        {chain.steps.map((step) => (
                          <li key={step.id}>
                            <span className="step-num">Step {step.stepOrder}</span>
                            <span>
                              {step.responderName ?? step.channelName} ({step.notifyMethods.join(', ')})
                            </span>
                            <span className="mono muted">+{step.delaySec}s</span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  ))}
                </div>
                {channels.length > 0 && (
                  <div className="channels-row">
                    {channels.map((ch) => (
                      <span key={ch.id} className="channel-chip">
                        <strong>{ch.channelType.toUpperCase()}</strong> · {ch.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}
      </main>

      <MonitorDrawer
        monitorId={selectedMonitorId}
        onClose={() => setSelectedMonitorId(null)}
        onPingRecorded={() => {
          void loadWorkspaceData();
        }}
      />

      <CreateMonitorModal
        open={createModalOpen}
        folders={folders}
        onClose={() => setCreateModalOpen(false)}
        onCreated={async (created) => {
          setCreateModalOpen(false);
          await loadWorkspaceData();
          setSelectedMonitorId(created.id);
          showToast(`Created monitor "${created.name}". Copy its webhook URL to start pinging.`);
        }}
      />
    </div>
  );
}

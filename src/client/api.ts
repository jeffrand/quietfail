import type {
  AuthSessionResponse,
  ClientFolder,
  EscalationChainRecord,
  IncidentSummary,
  MonitorDetailResponse,
  MonitorSummary,
  NotificationChannelRecord,
  ResponderRecord
} from '../shared/types';

const SESSION_STORAGE_KEY = 'qf_session_token';
const LOGGED_OUT_KEY = 'qf_logged_out';

export function getStoredSessionToken(): string | null {
  try {
    return window.localStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredSessionToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, token);
      window.localStorage.removeItem(LOGGED_OUT_KEY);
    } else {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function markLoggedOut(flag: boolean): void {
  try {
    if (flag) {
      window.localStorage.setItem(LOGGED_OUT_KEY, '1');
    } else {
      window.localStorage.removeItem(LOGGED_OUT_KEY);
    }
  } catch {
    // ignore
  }
}

export function wasExplicitlyLoggedOut(): boolean {
  try {
    return window.localStorage.getItem(LOGGED_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Resolve a subpath-safe URL relative to the current app mount.
 * Works identically on http://127.0.0.1:<port>/ and http://127.0.0.1:8765/preview/quietfail/
 */
export function resolveRelativeApiUrl(relativePath: string): string {
  const clean = relativePath.startsWith('./') ? relativePath : `./${relativePath.replace(/^\/+/, '')}`;
  const { origin, pathname } = window.location;
  const basePath = pathname.endsWith('/') ? pathname : `${pathname}/`;
  return new URL(clean, `${origin}${basePath}`).toString();
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(relativePath: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getStoredSessionToken();
  if (token) {
    headers.set('X-Session-Token', token);
  }

  const res = await fetch(relativePath, {
    ...init,
    headers,
    credentials: 'same-origin'
  });

  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed with status ${res.status}`;
    throw new ApiError(res.status, errMsg);
  }

  return data as T;
}

export const api = {
  getHealth() {
    return requestJson<{ status: string; service: string; db: string; monitorCount: number }>(
      './api/health'
    );
  },

  getMe() {
    return requestJson<AuthSessionResponse>('./api/auth/me');
  },

  async login(email: string, password: string): Promise<AuthSessionResponse> {
    const data = await requestJson<AuthSessionResponse>('./api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });
    if (data.sessionToken) setStoredSessionToken(data.sessionToken);
    return data;
  },

  async signup(input: {
    agencyName: string;
    name: string;
    email: string;
    password: string;
    planTier: 'starter' | 'agency';
  }): Promise<AuthSessionResponse> {
    const data = await requestJson<AuthSessionResponse>('./api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(input)
    });
    if (data.sessionToken) setStoredSessionToken(data.sessionToken);
    return data;
  },

  async loginDemo(): Promise<AuthSessionResponse> {
    const data = await requestJson<AuthSessionResponse>('./api/auth/demo', {
      method: 'POST'
    });
    if (data.sessionToken) setStoredSessionToken(data.sessionToken);
    return data;
  },

  async logout(): Promise<void> {
    try {
      await requestJson<{ ok: boolean }>('./api/auth/logout', { method: 'POST' });
    } finally {
      setStoredSessionToken(null);
      markLoggedOut(true);
    }
  },

  getMonitors(params?: { folderId?: string; status?: string; q?: string }) {
    const qs = new URLSearchParams();
    if (params?.folderId) qs.set('folder_id', params.folderId);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ monitors: MonitorSummary[] }>(`./api/monitors${suffix}`);
  },

  getMonitorDetail(id: string) {
    return requestJson<MonitorDetailResponse>(`./api/monitors/${encodeURIComponent(id)}`);
  },

  createMonitor(input: {
    name: string;
    platform: string;
    folderId?: string | null;
    expectedIntervalSec: number;
    gracePeriodSec: number;
    maxPingsPerMin: number;
  }) {
    return requestJson<{ monitor: MonitorSummary }>('./api/monitors', {
      method: 'POST',
      body: JSON.stringify(input)
    });
  },

  getFolders() {
    return requestJson<{ folders: ClientFolder[] }>('./api/folders');
  },

  getResponders() {
    return requestJson<{
      responders: ResponderRecord[];
      chains: EscalationChainRecord[];
      channels: NotificationChannelRecord[];
    }>('./api/responders');
  },

  getIncidents() {
    return requestJson<{ incidents: IncidentSummary[] }>('./api/incidents');
  },

  sendTestPing(token: string, payload?: Record<string, unknown>) {
    return requestJson<{
      ok: boolean;
      pingId: string;
      monitorId: string;
      monitorName: string;
      status: string;
      latencyMs: number;
      totalPings: number;
      pingsLastHour: number;
      pingsLast24h: number;
      receivedAt: string;
    }>(`./api/ping/${encodeURIComponent(token)}`, {
      method: 'POST',
      body: JSON.stringify(
        payload ?? {
          source: 'quietfail-console',
          test_ping: true,
          latency_ms: Math.floor(85 + Math.random() * 90)
        }
      )
    });
  }
};

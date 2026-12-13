export type PlanTier = 'starter' | 'agency';
export type MonitorPlatform = 'n8n' | 'make' | 'zapier' | 'cron' | 'saas';
export type MonitorStatus = 'healthy' | 'silent' | 'runaway' | 'paused' | 'new';
export type IncidentKind = 'silence' | 'runaway';
export type IncidentStatus = 'open' | 'acknowledged' | 'resolved';
export type IncidentSeverity = 'critical' | 'warning';
export type ChannelType = 'slack' | 'telegram' | 'whatsapp' | 'webhook' | 'voice' | 'sms';

export interface BillingPlan {
  id: string;
  code: PlanTier;
  name: string;
  priceCents: number;
  interval: string;
  monitorLimit: number;
  alertQuotaMonthly: number;
  escalationStepLimit: number;
  clientFoldersEnabled: boolean;
  unlimitedResponders: boolean;
  features: string[];
}

export interface AgencySummary {
  id: string;
  name: string;
  slug: string;
  planTier: PlanTier;
  planStatus: string;
  monitorLimit: number;
  alertQuotaMonthly: number;
  alertsUsedMonthly: number;
  createdAt: string;
}

export interface UserSummary {
  id: string;
  agencyId: string;
  email: string;
  name: string;
  role: string;
  createdAt: string;
}

export interface AuthSessionResponse {
  user: UserSummary;
  agency: AgencySummary;
  plan: BillingPlan | null;
  sessionToken?: string;
  counts: {
    monitors: number;
    folders: number;
    responders: number;
    openIncidents: number;
  };
}

export interface ClientFolder {
  id: string;
  agencyId: string;
  name: string;
  slug: string;
  color: string;
  description: string;
  monitorCount: number;
  alertCount: number;
  createdAt: string;
}

export interface MonitorSummary {
  id: string;
  agencyId: string;
  folderId: string | null;
  folderName: string | null;
  folderColor: string | null;
  name: string;
  slug: string;
  platform: MonitorPlatform;
  pingToken: string;
  status: MonitorStatus;
  expectedIntervalSec: number;
  gracePeriodSec: number;
  maxPingsPerMin: number;
  runawayMultiplier: number;
  baselinePingsPerMin: number;
  lastPingAt: string | null;
  lastStatusCode: number | null;
  lastLatencyMs: number | null;
  lastPayloadPreview: string | null;
  totalPings: number;
  pingsLastHour: number;
  pingsLast24h: number;
  escalationChainId: string | null;
  sparkline24h: number[];
  openIncident: {
    id: string;
    kind: IncidentKind;
    status: IncidentStatus;
    title: string;
    openedAt: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface PingEventRecord {
  id: string;
  monitorId: string;
  method: string;
  statusCode: number;
  latencyMs: number;
  sourceIp: string | null;
  payloadJson: string | null;
  headersPreview: string | null;
  isError: boolean;
  receivedAt: string;
}

export interface MonitorDetailResponse {
  monitor: MonitorSummary;
  recentPings: PingEventRecord[];
  pingPath: string;
}

export interface ResponderRecord {
  id: string;
  agencyId: string;
  name: string;
  roleTitle: string;
  email: string;
  phone: string;
  slackHandle: string | null;
  whatsappNumber: string | null;
  telegramChatId: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface EscalationStepRecord {
  id: string;
  stepOrder: number;
  targetType: 'responder' | 'channel';
  responderId: string | null;
  responderName: string | null;
  channelId: string | null;
  channelName: string | null;
  delaySec: number;
  notifyMethods: string[];
}

export interface EscalationChainRecord {
  id: string;
  name: string;
  description: string;
  isDefault: boolean;
  steps: EscalationStepRecord[];
}

export interface NotificationChannelRecord {
  id: string;
  name: string;
  channelType: ChannelType;
  isEnabled: boolean;
  lastTestedAt: string | null;
}

export interface IncidentSummary {
  id: string;
  agencyId: string;
  monitorId: string;
  monitorName: string;
  folderName: string | null;
  kind: IncidentKind;
  status: IncidentStatus;
  severity: IncidentSeverity;
  title: string;
  summary: string;
  triggerValue: string | null;
  thresholdValue: string | null;
  openedAt: string;
  ackedAt: string | null;
  resolvedAt: string | null;
}

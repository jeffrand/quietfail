import { Router } from 'express';
import type { Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { ingestPing } from '../services/monitors.js';

const MAX_PAYLOAD_LENGTH = 4096;

function safeSerializePayload(req: Request): string | null {
  if (req.method === 'GET') {
    const queryEntries = Object.entries(req.query);
    if (queryEntries.length === 0) return null;
    const raw = JSON.stringify(req.query);
    return raw.length > MAX_PAYLOAD_LENGTH ? `${raw.slice(0, MAX_PAYLOAD_LENGTH)}...` : raw;
  }
  if (req.body === undefined || req.body === null) return null;
  if (typeof req.body === 'string') {
    const trimmed = req.body.trim();
    if (!trimmed) return null;
    return trimmed.length > MAX_PAYLOAD_LENGTH
      ? `${trimmed.slice(0, MAX_PAYLOAD_LENGTH)}...`
      : trimmed;
  }
  if (typeof req.body === 'object' && Object.keys(req.body as object).length === 0) {
    return null;
  }
  const serialized = JSON.stringify(req.body);
  return serialized.length > MAX_PAYLOAD_LENGTH
    ? `${serialized.slice(0, MAX_PAYLOAD_LENGTH)}...`
    : serialized;
}

function parseNumericField(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value === 'string' && value.trim().length > 0) {
    const n = Number(value);
    if (Number.isFinite(n)) return Math.round(n);
  }
  return null;
}

function extractStatusCode(req: Request): number {
  const body = typeof req.body === 'object' && req.body !== null ? (req.body as Record<string, unknown>) : {};
  const explicit =
    parseNumericField(req.query.status_code) ??
    parseNumericField(body.status_code) ??
    parseNumericField(body.statusCode);
  if (explicit !== null && explicit >= 100 && explicit <= 599) {
    return explicit;
  }
  const statusStr = String(req.query.status ?? body.status ?? '').toLowerCase();
  if (statusStr === 'fail' || statusStr === 'error' || statusStr === 'failed') {
    return 500;
  }
  return 200;
}

function extractLatencyMs(req: Request, startedAtMs: number): number {
  const body = typeof req.body === 'object' && req.body !== null ? (req.body as Record<string, unknown>) : {};
  const reported =
    parseNumericField(req.query.latency_ms) ??
    parseNumericField(req.query.duration_ms) ??
    parseNumericField(body.latency_ms) ??
    parseNumericField(body.duration_ms) ??
    parseNumericField(body.latencyMs);
  if (reported !== null && reported >= 0 && reported <= 3_600_000) {
    return reported;
  }
  return Math.max(1, Date.now() - startedAtMs);
}

export function createPingRouter(db: DatabaseSync): Router {
  const router = Router();

  const handlePing = (req: Request, res: Response): void => {
    const startedAtMs = Date.now();
    const token = String(req.params.token ?? '').trim();
    if (!token) {
      res.status(400).json({ ok: false, error: 'Missing monitor ping token.' });
      return;
    }

    const statusCode = extractStatusCode(req);
    const latencyMs = extractLatencyMs(req, startedAtMs);
    const payloadPreview = safeSerializePayload(req);
    const headersPreview = JSON.stringify({
      'user-agent': req.header('user-agent') ?? 'unknown',
      'content-type': req.header('content-type') ?? 'none'
    });
    const sourceIp =
      req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.socket.remoteAddress ||
      null;

    const result = ingestPing(db, {
      token,
      method: req.method,
      statusCode,
      latencyMs,
      sourceIp,
      payloadPreview,
      headersPreview
    });

    if (!result) {
      res.status(404).json({ ok: false, error: 'Unknown monitor ping token.' });
      return;
    }

    res.status(200).json(result);
  };

  router.post('/:token', handlePing);
  router.get('/:token', handlePing);

  return router;
}

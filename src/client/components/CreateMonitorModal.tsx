import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { ClientFolder, MonitorSummary } from '../../shared/types';
import { api, ApiError } from '../api';

interface CreateMonitorModalProps {
  open: boolean;
  folders: ClientFolder[];
  onClose: () => void;
  onCreated: (monitor: MonitorSummary) => void;
}

export function CreateMonitorModal({ open, folders, onClose, onCreated }: CreateMonitorModalProps) {
  const [name, setName] = useState('');
  const [platform, setPlatform] = useState('n8n');
  const [folderId, setFolderId] = useState<string>(folders[0]?.id ?? '');
  const [expectedIntervalMin, setExpectedIntervalMin] = useState('30');
  const [gracePeriodMin, setGracePeriodMin] = useState('10');
  const [maxPingsPerMin, setMaxPingsPerMin] = useState('15');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const { monitor } = await api.createMonitor({
        name,
        platform,
        folderId: folderId || folders[0]?.id || null,
        expectedIntervalSec: Math.max(1, Number(expectedIntervalMin) || 30) * 60,
        gracePeriodSec: Math.max(1, Number(gracePeriodMin) || 10) * 60,
        maxPingsPerMin: Math.max(1, Number(maxPingsPerMin) || 15)
      });
      setName('');
      onCreated(monitor);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create monitor.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-monitor-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h2 id="create-monitor-title">New Workflow Monitor</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        {error && (
          <div className="alert-banner alert-danger" role="alert">
            {error}
          </div>
        )}

        <form className="modal-form" onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="mon-name">Workflow name</label>
            <input
              id="mon-name"
              type="text"
              required
              minLength={2}
              placeholder="e.g., Stripe Webhook -> QuickBooks Sync"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="form-row-2">
            <div className="field">
              <label htmlFor="mon-platform">Platform</label>
              <select
                id="mon-platform"
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
              >
                <option value="n8n">n8n</option>
                <option value="make">Make</option>
                <option value="zapier">Zapier</option>
                <option value="cron">Cron / Script</option>
                <option value="saas">SaaS Webhook</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="mon-folder">Client folder</label>
              <select
                id="mon-folder"
                value={folderId || folders[0]?.id || ''}
                onChange={(e) => setFolderId(e.target.value)}
              >
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-row-3">
            <div className="field">
              <label htmlFor="mon-interval">Expected every (min)</label>
              <input
                id="mon-interval"
                type="number"
                min={1}
                max={10080}
                value={expectedIntervalMin}
                onChange={(e) => setExpectedIntervalMin(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="mon-grace">Grace window (min)</label>
              <input
                id="mon-grace"
                type="number"
                min={1}
                max={1440}
                value={gracePeriodMin}
                onChange={(e) => setGracePeriodMin(e.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="mon-max">Runaway max / min</label>
              <input
                id="mon-max"
                type="number"
                min={1}
                max={5000}
                value={maxPingsPerMin}
                onChange={(e) => setMaxPingsPerMin(e.target.value)}
              />
            </div>
          </div>

          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Creating...' : 'Create monitor & get webhook URL'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

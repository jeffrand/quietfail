import { useState, type FormEvent } from 'react';
import { Activity, Eye, EyeOff, ShieldAlert, Sparkles } from 'lucide-react';
import { api, ApiError } from '../api';
import type { AuthSessionResponse } from '../../shared/types';

interface AuthScreenProps {
  onAuthenticated: (session: AuthSessionResponse) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [agencyName, setAgencyName] = useState('');
  const [planTier, setPlanTier] = useState<'starter' | 'agency'>('agency');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const session =
        mode === 'login'
          ? await api.login(email, password)
          : await api.signup({ agencyName, name, email, password, planTier });
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to authenticate right now.');
    } finally {
      setLoading(false);
    }
  }

  async function handleDemoLaunch() {
    setError(null);
    setLoading(true);
    try {
      const session = await api.loginDemo();
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to launch demo workspace.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="brand-mark" aria-hidden="true">
            <Activity size={20} />
          </div>
          <div>
            <h1 className="auth-title">QuietFail</h1>
            <p className="auth-subtitle">Silent-Failure &amp; Runaway-Loop Watchdog</p>
          </div>
        </div>

        <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`auth-tab ${mode === 'login' ? 'is-active' : ''}`}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            className={`auth-tab ${mode === 'signup' ? 'is-active' : ''}`}
            onClick={() => {
              setMode('signup');
              setError(null);
            }}
          >
            Create agency account
          </button>
        </div>

        {error && (
          <div className="alert-banner alert-danger" role="alert">
            <ShieldAlert size={16} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          {mode === 'signup' && (
            <>
              <div className="field">
                <label htmlFor="agency-name">Agency or ops workspace name</label>
                <input
                  id="agency-name"
                  name="organization"
                  type="text"
                  autoComplete="organization"
                  enterKeyHint="next"
                  required
                  minLength={2}
                  placeholder="Acme Automation Agency"
                  value={agencyName}
                  onChange={(e) => setAgencyName(e.target.value)}
                />
              </div>

              <div className="field">
                <label htmlFor="full-name">Your full name</label>
                <input
                  id="full-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  enterKeyHint="next"
                  required
                  minLength={2}
                  placeholder="Alex Rivera"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            </>
          )}

          <div className="field">
            <label htmlFor="auth-email">Work email</label>
            <input
              id="auth-email"
              name="email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              enterKeyHint="next"
              required
              placeholder="ops@youragency.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="field">
            <div className="field-label-row">
              <label htmlFor="auth-password">Password</label>
              <button
                type="button"
                className="text-button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-pressed={showPassword}
              >
                {showPassword ? (
                  <>
                    <EyeOff size={14} aria-hidden="true" /> Hide password
                  </>
                ) : (
                  <>
                    <Eye size={14} aria-hidden="true" /> Show password
                  </>
                )}
              </button>
            </div>
            <input
              id="auth-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              enterKeyHint="done"
              required
              minLength={mode === 'signup' ? 8 : 1}
              placeholder={mode === 'signup' ? 'At least 8 characters' : 'Enter your password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {mode === 'signup' && (
            <fieldset className="plan-fieldset">
              <legend>Starting plan</legend>
              <div className="plan-options">
                <label className={`plan-option ${planTier === 'starter' ? 'is-selected' : ''}`}>
                  <input
                    type="radio"
                    name="planTier"
                    value="starter"
                    checked={planTier === 'starter'}
                    onChange={() => setPlanTier('starter')}
                  />
                  <div>
                    <strong>Starter · $29/mo</strong>
                    <span>50 monitors · unlimited responders</span>
                  </div>
                </label>
                <label className={`plan-option ${planTier === 'agency' ? 'is-selected' : ''}`}>
                  <input
                    type="radio"
                    name="planTier"
                    value="agency"
                    checked={planTier === 'agency'}
                    onChange={() => setPlanTier('agency')}
                  />
                  <div>
                    <strong>Agency · $79/mo</strong>
                    <span>250 monitors · client folders · unlimited seats</span>
                  </div>
                </label>
              </div>
            </fieldset>
          )}

          <button type="submit" className="btn btn-primary btn-full" disabled={loading}>
            {loading
              ? 'Working...'
              : mode === 'login'
                ? 'Sign in'
                : 'Create agency account'}
          </button>
        </form>

        <div className="auth-divider">
          <span>or explore seeded agency data</span>
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-full"
          onClick={handleDemoLaunch}
          disabled={loading}
        >
          <Sparkles size={16} aria-hidden="true" />
          Open Live Demo Workspace (Apex Automation Ops)
        </button>

        <p className="auth-hint">
          Demo credentials: <code>ops@quietfail.demo</code> / <code>QuietFailDemo123!</code>
        </p>
      </div>
    </div>
  );
}

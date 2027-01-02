import { useState, type FormEvent } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ThemeLangControls } from '../components/Layout.tsx';
import { Badge, Button, INPUT_CLS, PANEL_CLS } from '../components/ui.tsx';
import { ApiError } from '../lib/api.ts';

export function LoginScreen() {
  const { login, t, tError, sessionExpiredNotice, isStaging } = useApp();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState<unknown>(null);

  const errorMsg = submitErr ? tError(submitErr) : null;
  const requestId =
    submitErr instanceof ApiError && submitErr.requestId
      ? submitErr.requestId
      : null;

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    setSubmitErr(null);
    setSubmitting(true);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setSubmitErr(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[var(--bg-canvas)] text-[var(--fg-primary)] flex flex-col">
      <header className="flex flex-wrap min-h-13 items-center justify-between gap-2 px-3 py-2 sm:px-6">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[var(--accent-solid)] text-xs font-bold text-white">
            FJ
          </span>
          <span className="truncate text-sm font-semibold tracking-tight">
            {t('app.name')}
          </span>
          {isStaging ? (
            <Badge tone="warning" data-testid="staging-badge">
              {t('env.stagingBadge')}
            </Badge>
          ) : null}
        </div>
        <ThemeLangControls />
      </header>

      <main className="flex flex-1 items-center justify-center p-4">
        <div className={`w-full max-w-sm p-6 ${PANEL_CLS}`}>
          <div className="mb-5">
            <h1 className="text-lg font-semibold tracking-tight text-[var(--fg-primary)]">
              {t('login.title')}
            </h1>
            <p className="mt-1 text-[13px] text-[var(--fg-muted)]">{t('login.subtitle')}</p>
          </div>

          {sessionExpiredNotice && !errorMsg ? (
            <div
              role="status"
              className="mb-4 rounded-md border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-3 py-2.5 text-[13px] text-[var(--status-warn)]"
            >
              {t('login.sessionExpired')}
            </div>
          ) : null}

          {errorMsg ? (
            <div
              role="alert"
              className="mb-4 rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2.5 text-[13px] text-[var(--status-err)]"
            >
              <p className="font-medium">{errorMsg}</p>
              {requestId ? (
                <p className="mt-1 font-mono text-xs opacity-85">
                  {t('common.requestId')}: {requestId}
                </p>
              ) : null}
            </div>
          ) : null}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
            <div>
              <label
                htmlFor="login-username"
                className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
              >
                {t('login.username')}
              </label>
              <input
                id="login-username"
                name="username"
                type="text"
                required
                maxLength={64}
                autoComplete="username"
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
              >
                {t('login.password')}
              </label>
              <input
                id="login-password"
                name="password"
                type="password"
                required
                maxLength={200}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={INPUT_CLS}
              />
            </div>

            <Button
              type="submit"
              variant="primary"
              disabled={submitting}
              className="w-full mt-2"
            >
              {submitting ? t('login.submitting') : t('login.submit')}
            </Button>
          </form>
        </div>
      </main>
    </div>
  );
}

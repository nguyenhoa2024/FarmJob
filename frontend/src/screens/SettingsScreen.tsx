import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { canEditSettings } from '../lib/permissions.ts';
import type { Settings, SettingsPatch } from '../types/api.ts';
import {
  Badge,
  Button,
  ErrorState,
  INPUT_CLS,
  PANEL_CLS,
  Skeleton,
} from '../components/ui.tsx';
import { IconRefresh } from '../components/icons.tsx';

const VERSION_PATTERN = /^[0-9]+(\.[0-9]+){0,3}$/;

export function SettingsScreen() {
  const {
    session,
    devicesEnabled,
    t,
    tError,
    fmtDateTime,
    pushToast,
  } = useApp();

  const editable = canEditSettings(session?.user.role);

  const [settings, setSettings] = useState<Settings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<unknown>(null);

  const [heartbeatSec, setHeartbeatSec] = useState(60);
  const [offlineSec, setOfflineSec] = useState(180);
  const [minAppVersion, setMinAppVersion] = useState('');
  const [cpuAlert, setCpuAlert] = useState(90);
  const [memAlert, setMemAlert] = useState(90);
  const [diskAlert, setDiskAlert] = useState(80);
  const [retentionDays, setRetentionDays] = useState(90);

  const [saving, setSaving] = useState(false);
  const [validationKey, setValidationKey] = useState<
    'settings.validationOfflineRatio' | 'settings.validationVersionFormat' | null
  >(null);
  const [saveErr, setSaveErr] = useState<unknown>(null);
  const [conflictReloaded, setConflictReloaded] = useState(false);

  const applySettingsToForm = useCallback((s: Settings) => {
    setSettings(s);
    setHeartbeatSec(s.heartbeat_interval_seconds);
    setOfflineSec(s.offline_after_seconds);
    setMinAppVersion(s.min_app_version ?? '');
    setCpuAlert(s.cpu_alert_percent);
    setMemAlert(s.memory_alert_percent);
    setDiskAlert(s.disk_alert_percent);
    setRetentionDays(s.activity_retention_days);
  }, []);

  const loadSettings = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setLoadErr(null);
      try {
        const res = await apiClient.getSettings();
        applySettingsToForm(res);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        setLoadErr(err);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [applySettingsToForm],
  );

  useEffect(() => {
    void loadSettings(false);
  }, [loadSettings]);

  const handleSave = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!settings || !editable) return;

    setValidationKey(null);
    setSaveErr(null);
    setConflictReloaded(false);

    const patch: SettingsPatch = {
      version: settings.version,
      cpu_alert_percent: cpuAlert,
      memory_alert_percent: memAlert,
      disk_alert_percent: diskAlert,
      activity_retention_days: retentionDays,
    };

    if (devicesEnabled) {
      if (offlineSec < 2 * heartbeatSec) {
        setValidationKey('settings.validationOfflineRatio');
        return;
      }
      const trimmedMinVer = minAppVersion.trim();
      if (trimmedMinVer && !VERSION_PATTERN.test(trimmedMinVer)) {
        setValidationKey('settings.validationVersionFormat');
        return;
      }
      patch.heartbeat_interval_seconds = heartbeatSec;
      patch.offline_after_seconds = offlineSec;
      patch.min_app_version = trimmedMinVer === '' ? null : trimmedMinVer;
    }

    setSaving(true);
    try {
      const updated = await apiClient.patchSettings(patch);
      applySettingsToForm(updated);
      pushToast({ kind: 'success', message: t('settings.savedToast') });
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.status === 409 || err.code === 'VERSION_CONFLICT')
      ) {
        try {
          const fresh = await apiClient.getSettings();
          applySettingsToForm(fresh);
          setConflictReloaded(true);
          pushToast({
            kind: 'error',
            message: tError(err),
            requestId: err.requestId,
          });
        } catch (reloadErr) {
          pushToast({ kind: 'error', message: tError(reloadErr) });
        }
      } else {
        setSaveErr(err);
        pushToast({
          kind: 'error',
          message: tError(err),
          requestId: err instanceof ApiError ? err.requestId : null,
        });
      }
    } finally {
      setSaving(false);
    }
  };

  if (loading && !settings) {
    return (
      <div className="space-y-4" role="status" aria-busy="true">
        <Skeleton className="h-6 w-44" />
        <div className={`p-5 ${PANEL_CLS}`}>
          <Skeleton className="h-56 w-full" />
        </div>
      </div>
    );
  }

  if (loadErr && !settings) {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-semibold">{t('settings.title')}</h1>
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => void loadSettings(false)}
        />
      </div>
    );
  }

  if (!settings) return null;

  const validationErrorMsg = validationKey
    ? t(validationKey)
    : saveErr
      ? tError(saveErr)
      : null;

  return (
    <div className="space-y-5 max-w-3xl">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold tracking-tight">
              {t('settings.title')}
            </h1>
            <Badge tone="neutral">
              {t('settings.versionBadge', { version: settings.version })}
            </Badge>
          </div>
          <p className="mt-0.5 text-[13px] text-[var(--fg-muted)]">
            {t('settings.subtitle')} ·{' '}
            {t('settings.updatedAt', { time: fmtDateTime(settings.updated_at) })}
          </p>
        </div>

        <Button
          onClick={() => {
            setConflictReloaded(false);
            void loadSettings(false);
          }}
          className="self-start sm:self-auto"
        >
          <IconRefresh width={14} height={14} />
          <span>{t('common.refresh')}</span>
        </Button>
      </div>

      {!editable ? (
        <div
          role="status"
          data-testid="settings-readonly-banner"
          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 text-[13px] text-[var(--fg-secondary)]"
        >
          {t('settings.readOnlyBanner')}
        </div>
      ) : null}

      {conflictReloaded ? (
        <div
          role="alert"
          data-testid="settings-conflict-banner"
          className="rounded-md border border-[var(--status-warn-border)] bg-[var(--status-warn-bg)] px-4 py-2.5 text-[13px] text-[var(--status-warn)]"
        >
          {t('settings.conflictBanner')}
        </div>
      ) : null}

      {validationErrorMsg ? (
        <div
          role="alert"
          className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-4 py-2.5 text-[13px] text-[var(--status-err)]"
        >
          {validationErrorMsg}
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
        <section className={`p-4 space-y-4 ${PANEL_CLS}`}>
          <h2 className="text-sm font-semibold">
            {t('settings.section.thresholds')}
          </h2>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="cfg-cpu-alert"
                className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
              >
                {t('settings.cpuAlert')}
              </label>
              <input
                id="cfg-cpu-alert"
                type="number"
                required
                min={10}
                max={100}
                disabled={!editable}
                value={cpuAlert}
                onChange={(e) =>
                  setCpuAlert(Number.parseInt(e.target.value, 10) || 10)
                }
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>

            <div>
              <label
                htmlFor="cfg-mem-alert"
                className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
              >
                {t('settings.memoryAlert')}
              </label>
              <input
                id="cfg-mem-alert"
                type="number"
                required
                min={10}
                max={100}
                disabled={!editable}
                value={memAlert}
                onChange={(e) =>
                  setMemAlert(Number.parseInt(e.target.value, 10) || 10)
                }
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>

            <div>
              <label
                htmlFor="cfg-disk-alert"
                className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
              >
                {t('settings.diskAlert')}
              </label>
              <input
                id="cfg-disk-alert"
                type="number"
                required
                min={10}
                max={100}
                disabled={!editable}
                value={diskAlert}
                onChange={(e) =>
                  setDiskAlert(Number.parseInt(e.target.value, 10) || 10)
                }
                className={`${INPUT_CLS} tabular-nums`}
              />
            </div>

            <div>
              <label
                htmlFor="cfg-retention"
                className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
              >
                {t('settings.retentionDays')}
              </label>
              <input
                id="cfg-retention"
                type="number"
                required
                min={7}
                max={730}
                disabled={!editable}
                value={retentionDays}
                onChange={(e) =>
                  setRetentionDays(Number.parseInt(e.target.value, 10) || 7)
                }
                className={`${INPUT_CLS} tabular-nums`}
              />
              <p className="mt-1 text-xs text-[var(--fg-muted)]">
                {t('settings.retentionHint')}
              </p>
            </div>
          </div>
        </section>

        {/* Device-only settings shown ONLY when devices module is enabled */}
        {devicesEnabled ? (
          <section className={`p-4 space-y-4 ${PANEL_CLS}`}>
            <h2 className="text-sm font-semibold">
              {t('settings.section.heartbeat')}
            </h2>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="cfg-hb-interval"
                  className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
                >
                  {t('settings.heartbeatInterval')}
                </label>
                <input
                  id="cfg-hb-interval"
                  type="number"
                  required
                  min={5}
                  max={3600}
                  disabled={!editable}
                  value={heartbeatSec}
                  onChange={(e) =>
                    setHeartbeatSec(Number.parseInt(e.target.value, 10) || 5)
                  }
                  className={`${INPUT_CLS} tabular-nums`}
                />
                <p className="mt-1 text-xs text-[var(--fg-muted)]">
                  {t('settings.heartbeatIntervalHint')}
                </p>
              </div>

              <div>
                <label
                  htmlFor="cfg-offline-after"
                  className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
                >
                  {t('settings.offlineAfter')}
                </label>
                <input
                  id="cfg-offline-after"
                  type="number"
                  required
                  min={30}
                  max={86400}
                  disabled={!editable}
                  value={offlineSec}
                  onChange={(e) =>
                    setOfflineSec(Number.parseInt(e.target.value, 10) || 30)
                  }
                  className={`${INPUT_CLS} tabular-nums`}
                />
                <p className="mt-1 text-xs text-[var(--fg-muted)]">
                  {t('settings.offlineAfterHint')}
                </p>
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="cfg-min-version"
                  className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
                >
                  {t('settings.minAppVersion')}
                </label>
                <input
                  id="cfg-min-version"
                  type="text"
                  disabled={!editable}
                  placeholder="1.4.0"
                  value={minAppVersion}
                  onChange={(e) => setMinAppVersion(e.target.value)}
                  className={`${INPUT_CLS} font-mono`}
                />
                <p className="mt-1 text-xs text-[var(--fg-muted)]">
                  {t('settings.minAppVersionHint')}
                </p>
              </div>
            </div>
          </section>
        ) : null}

        {editable ? (
          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        ) : null}
      </form>
    </div>
  );
}

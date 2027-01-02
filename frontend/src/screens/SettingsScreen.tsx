import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLiveLoad } from '../lib/useLiveLoad.ts';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient } from '../lib/api.ts';
import { parseWhole } from '../lib/numbers.ts';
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
import { IconBoard, IconChevronRight, IconRefresh } from '../components/icons.tsx';

const VERSION_PATTERN = /^[0-9]+(\.[0-9]+){0,3}$/;

export function SettingsScreen() {
  const {
    session,
    devicesEnabled,
    navigate,
    t,
    tError,
    fmtDateTime,
    pushToast,
  } = useApp();

  const editable = canEditSettings(session?.user.role);

  const [settings, setSettings] = useState<Settings | null>(null);

  const [heartbeatSec, setHeartbeatSec] = useState('60');
  const [offlineSec, setOfflineSec] = useState('180');
  const [minAppVersion, setMinAppVersion] = useState('');
  const [cpuAlert, setCpuAlert] = useState('90');
  const [memAlert, setMemAlert] = useState('90');
  const [diskAlert, setDiskAlert] = useState('80');
  const [retentionDays, setRetentionDays] = useState('90');

  const [saving, setSaving] = useState(false);
  const [validationKey, setValidationKey] = useState<
    | 'settings.validationOfflineRatio'
    | 'settings.validationVersionFormat'
    | 'settings.validationWholeNumber'
    | null
  >(null);
  const [saveErr, setSaveErr] = useState<unknown>(null);
  const [conflictReloaded, setConflictReloaded] = useState(false);

  const applySettingsToForm = useCallback((s: Settings) => {
    setSettings(s);
    setHeartbeatSec(String(s.heartbeat_interval_seconds));
    setOfflineSec(String(s.offline_after_seconds));
    setMinAppVersion(s.min_app_version ?? '');
    setCpuAlert(String(s.cpu_alert_percent));
    setMemAlert(String(s.memory_alert_percent));
    setDiskAlert(String(s.disk_alert_percent));
    setRetentionDays(String(s.activity_retention_days));
  }, []);

  const dirty =
    settings !== null &&
    (heartbeatSec !== String(settings.heartbeat_interval_seconds) ||
      offlineSec !== String(settings.offline_after_seconds) ||
      minAppVersion !== (settings.min_app_version ?? '') ||
      cpuAlert !== String(settings.cpu_alert_percent) ||
      memAlert !== String(settings.memory_alert_percent) ||
      diskAlert !== String(settings.disk_alert_percent) ||
      retentionDays !== String(settings.activity_retention_days));
  const [incoming, setIncoming] = useState<Settings | null>(null); // newest version from the server
  const fetchSettings = useCallback((signal: AbortSignal) => apiClient.getSettings(signal), []);
  const { loading, loadErr, reload } = useLiveLoad(
    true,
    fetchSettings,
    setIncoming,
    (patch) => (patch.activities.some((a) => a.action.startsWith('settings.')) ? 300 : null),
  );

  // Never overwrite what someone is typing. Saving an old version is refused with 409 and explained.
  // As soon as nothing is unsaved, the newest version is shown.
  useEffect(() => {
    if (incoming && !dirty && !saving && (!settings || incoming.version > settings.version)) {
      applySettingsToForm(incoming);
    }
  }, [incoming, dirty, saving, settings, applySettingsToForm]);

  const handleSave = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!settings || !editable) return;

    setValidationKey(null);
    setSaveErr(null);
    setConflictReloaded(false);

    const cpuNum = parseWhole(cpuAlert, 10, 100);
    const memNum = parseWhole(memAlert, 10, 100);
    const diskNum = parseWhole(diskAlert, 10, 100);
    const retentionNum = parseWhole(retentionDays, 7, 730);
    if (cpuNum === null || memNum === null || diskNum === null || retentionNum === null) {
      setValidationKey('settings.validationWholeNumber');
      return;
    }

    const patch: SettingsPatch = {
      version: settings.version,
      cpu_alert_percent: cpuNum,
      memory_alert_percent: memNum,
      disk_alert_percent: diskNum,
      activity_retention_days: retentionNum,
    };

    if (devicesEnabled) {
      const hbNum = parseWhole(heartbeatSec, 5, 3600);
      const offlineNum = parseWhole(offlineSec, 30, 86400);
      if (hbNum === null || offlineNum === null) {
        setValidationKey('settings.validationWholeNumber');
        return;
      }
      if (offlineNum < 2 * hbNum) {
        setValidationKey('settings.validationOfflineRatio');
        return;
      }
      const trimmedMinVer = minAppVersion.trim();
      if (trimmedMinVer && !VERSION_PATTERN.test(trimmedMinVer)) {
        setValidationKey('settings.validationVersionFormat');
        return;
      }
      patch.heartbeat_interval_seconds = hbNum;
      patch.offline_after_seconds = offlineNum;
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

  if (!settings && !loadErr) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4" role="status" aria-busy="true">
        <Skeleton className="h-6 w-44" />
        <div className={`p-5 ${PANEL_CLS}`}>
          <Skeleton className="h-56 w-full" />
        </div>
      </div>
    );
  }

  if (loadErr && !settings) {
    return (
      <div className="flex flex-col h-full overflow-y-auto gap-4 p-4">
        <h1 className="text-lg font-semibold">{t('settings.title')}</h1>
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => reload()}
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
    <div className="flex flex-col h-full overflow-y-auto gap-5 p-4">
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
            applySettingsToForm(incoming && incoming.version > settings.version ? incoming : settings); // drops unsaved edits
            reload();
          }}
          className="self-start sm:self-auto"
        >
          <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
          <span>{t('common.refresh')}</span>
        </Button>
      </div>

      {loadErr ? (
        <ErrorState
          message={tError(loadErr)}
          requestId={loadErr instanceof ApiError ? loadErr.requestId : null}
          retryLabel={t('common.retry')}
          requestIdLabel={t('common.requestId')}
          onRetry={() => reload(true)}
        />
      ) : null}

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
        <div
          className={
            devicesEnabled ? 'grid grid-cols-1 gap-4 xl:grid-cols-2 items-start' : 'space-y-4'
          }
        >
        <section className={`p-4 space-y-4 ${PANEL_CLS}`}>
          <h2 className="text-sm font-semibold">
            {t('settings.section.thresholds')}
          </h2>

          <div
            className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${
              devicesEnabled ? '' : 'xl:grid-cols-4'
            }`}
          >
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
                disabled={!editable || saving}
                value={cpuAlert}
                onChange={(e) => setCpuAlert(e.target.value)}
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
                disabled={!editable || saving}
                value={memAlert}
                onChange={(e) => setMemAlert(e.target.value)}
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
                disabled={!editable || saving}
                value={diskAlert}
                onChange={(e) => setDiskAlert(e.target.value)}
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
                disabled={!editable || saving}
                value={retentionDays}
                onChange={(e) => setRetentionDays(e.target.value)}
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
                  disabled={!editable || saving}
                  value={heartbeatSec}
                  onChange={(e) => setHeartbeatSec(e.target.value)}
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
                  disabled={!editable || saving}
                  value={offlineSec}
                  onChange={(e) => setOfflineSec(e.target.value)}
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
                  disabled={!editable || saving}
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
        </div>

        {editable ? (
          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={saving || !dirty}>
              {saving ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        ) : null}
      </form>

      {editable ? (
        <section
          className={`p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${PANEL_CLS}`}
        >
          <div className="flex items-start gap-3">
            <span className="mt-0.5 text-[var(--fg-muted)]">
              <IconBoard width={18} height={18} />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-[var(--fg-primary)]">
                {t('settings.aiBoardSectionTitle')}
              </h2>
              <p className="mt-0.5 text-[13px] text-[var(--fg-muted)]">
                {t('settings.aiBoardSectionDesc')}
              </p>
            </div>
          </div>
          <a
            href="#/ai"
            onClick={(ev) => {
              ev.preventDefault();
              navigate('/ai');
            }}
            data-testid="settings-ai-board-link"
            className="inline-flex min-h-10 lg:min-h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[13px] font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)] self-start sm:self-auto"
          >
            <span>{t('settings.aiBoardLink')}</span>
            <IconChevronRight width={14} height={14} />
          </a>
        </section>
      ) : null}
    </div>
  );
}

import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { ApiError, apiClient, triggerFileDownload } from '../lib/api.ts';
import {
  buildImportTemplate,
  detectImportFormat,
  readFileAsUtf8,
} from '../lib/importUtils.ts';
import type {
  DataKind,
  DuplicatePolicy,
  ImportFormat,
  ImportResult,
} from '../types/api.ts';
import type { TranslationKey } from '../i18n/index.ts';
import { Dialog } from './Dialog.tsx';
import { Badge, Button, INPUT_CLS } from './ui.tsx';
import { IconDownload, IconUpload } from './icons.tsx';

type WizardStep = 'input' | 'preview' | 'result';

export function ImportWizardDialog({
  open,
  kind,
  onClose,
  onCompleted,
}: {
  open: boolean;
  kind: DataKind;
  onClose: () => void;
  onCompleted: () => void;
}) {
  const { navigate, t, tError, pushToast } = useApp();

  const [step, setStep] = useState<WizardStep>('input');
  const [format, setFormat] = useState<ImportFormat>('csv');
  const [fileName, setFileName] = useState('');
  const [content, setContent] = useState('');
  const [onDuplicate, setOnDuplicate] = useState<DuplicatePolicy>('skip');
  const [dragOver, setDragOver] = useState(false);

  const [busy, setBusy] = useState(false);
  const [clientErr, setClientErr] = useState<string | null>(null);
  const [forbiddenErr, setForbiddenErr] = useState(false);
  const [apiErr, setApiErr] = useState<unknown>(null);

  const [previewResult, setPreviewResult] = useState<ImportResult | null>(null);
  const [finalResult, setFinalResult] = useState<ImportResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setStep('input');
      setFormat('csv');
      setFileName('');
      setContent('');
      setOnDuplicate('skip');
      setDragOver(false);
      setBusy(false);
      setClientErr(null);
      setForbiddenErr(false);
      setApiErr(null);
      setPreviewResult(null);
      setFinalResult(null);
    }
  }, [open]);

  const loadFile = async (file: File) => {
    setClientErr(null);
    setForbiddenErr(false);
    setApiErr(null);
    const decoded = await readFileAsUtf8(file);
    if (!decoded.ok) {
      setClientErr(
        decoded.reason === 'TOO_LARGE'
          ? t('import.errorTooLarge')
          : t('import.errorInvalidUtf8'),
      );
      setFileName('');
      setContent('');
      return;
    }
    const detected = detectImportFormat(file.name);
    if (detected) setFormat(detected);
    setFileName(file.name);
    setContent(decoded.text);
  };

  const handleDrop = (ev: DragEvent<HTMLDivElement>) => {
    ev.preventDefault();
    setDragOver(false);
    const file = ev.dataTransfer.files[0];
    if (file) void loadFile(file);
  };

  const handleDownloadTemplate = () => {
    const tpl = buildImportTemplate(kind, format);
    triggerFileDownload(tpl.content, tpl.filename, tpl.mimeType);
  };

  const executeImport = async (dryRun: boolean, policy: DuplicatePolicy = onDuplicate) => {
    setClientErr(null);
    setForbiddenErr(false);
    setApiErr(null);

    const trimmed = content.trim();
    if (!trimmed) {
      setClientErr(t('import.errorEmpty'));
      return;
    }

    setBusy(true);
    try {
      const res = await apiClient.runImport({
        kind,
        format,
        file_name: fileName || `pasted.${format}`,
        content,
        on_duplicate: policy,
        dry_run: dryRun,
      });
      if (dryRun) {
        setPreviewResult(res);
        setStep('preview');
      } else {
        setFinalResult(res);
        setStep('result');
        pushToast({ kind: 'success', message: t('import.completedToast') });
        onCompleted();
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'FORBIDDEN_FIELD') {
        // Never show or echo the offending value
        setForbiddenErr(true);
      } else {
        setApiErr(err);
      }
    } finally {
      setBusy(false);
    }
  };

  const schemaDesc =
    format === 'txt'
      ? t('import.schemaTxt')
      : format === 'csv'
        ? kind === 'accounts'
          ? t('import.schemaCsvAccounts')
          : t('import.schemaCsvPages')
        : kind === 'accounts'
          ? t('import.schemaJsonAccounts')
          : t('import.schemaJsonPages');

  const renderSummaryMetrics = (res: ImportResult) => (
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
      {(
        [
          ['total', res.total, 'neutral'],
          ['created', res.created, 'success'],
          ['updated', res.updated, 'accent'],
          ['unchanged', res.unchanged, 'neutral'],
          ['skipped', res.skipped, 'neutral'],
          ['failed', res.failed, res.failed > 0 ? 'danger' : 'neutral'],
        ] as const
      ).map(([key, count, tone]) => (
        <div
          key={key}
          data-import-metric={key}
          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-2 text-center"
        >
          <p className="text-xs text-[var(--fg-muted)]">
            {t(`import.metric.${key}` as TranslationKey)}
          </p>
          <p className="mt-0.5 text-base font-semibold tabular-nums text-[var(--fg-primary)]">
            <Badge tone={tone}>{count}</Badge>
          </p>
        </div>
      ))}
    </div>
  );

  const renderRowErrors = (res: ImportResult) => {
    if (res.errors.length === 0) return null;
    return (
      <div className="space-y-1.5" data-testid="import-row-errors">
        <p className="text-xs font-semibold uppercase tracking-wider text-[var(--status-err)]">
          {t('import.errorsTitle', { count: res.failed })}
        </p>
        <div className="max-h-48 overflow-y-auto rounded-md border border-[var(--border-subtle)]">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--fg-muted)]">
              <tr>
                <th className="px-3 py-1.5 font-semibold">{t('import.col.line')}</th>
                <th className="px-3 py-1.5 font-semibold">{t('import.col.uid')}</th>
                <th className="px-3 py-1.5 font-semibold">{t('import.col.reason')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {res.errors.map((e, idx) => (
                <tr key={`${e.line}-${idx}`}>
                  <td className="px-3 py-1.5 font-mono tabular-nums text-[var(--fg-muted)]">
                    {e.line}
                  </td>
                  <td className="px-3 py-1.5 font-mono text-[var(--fg-primary)]">
                    {e.uid ?? t('common.none')}
                  </td>
                  <td className="px-3 py-1.5 text-[var(--status-err)]">
                    {t(`rowError.${e.code}` as TranslationKey)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <Dialog
      open={open}
      title={kind === 'accounts' ? t('import.titleAccounts') : t('import.titlePages')}
      description={t('import.subtitle')}
      closeLabel={t('common.close')}
      busy={busy}
      onClose={onClose}
      maxWidthClass="max-w-2xl"
    >
      <div className="space-y-4">
        {/* Step indicator */}
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] pb-3 text-xs">
          {(['input', 'preview', 'result'] as const).map((s) => (
            <Badge key={s} tone={step === s ? 'accent' : 'neutral'}>
              {t(`import.step.${s}` as TranslationKey)}
            </Badge>
          ))}
        </div>

        {/* Forbidden field plain explanation (no value shown!) */}
        {forbiddenErr ? (
          <div
            role="alert"
            data-testid="import-forbidden-alert"
            className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] p-3.5 text-[13px] text-[var(--status-err)] space-y-1"
          >
            <p className="font-semibold">{t('import.forbiddenTitle')}</p>
            <p>{t('import.forbiddenDesc')}</p>
          </div>
        ) : null}

        {clientErr ? (
          <div
            role="alert"
            data-testid="import-client-error"
            className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2.5 text-[13px] text-[var(--status-err)]"
          >
            {clientErr}
          </div>
        ) : null}

        {apiErr ? (
          <div
            role="alert"
            className="rounded-md border border-[var(--status-err-border)] bg-[var(--status-err-bg)] px-3 py-2.5 text-[13px] text-[var(--status-err)]"
          >
            {tError(apiErr)}
          </div>
        ) : null}

        {step === 'input' ? (
          <div className="space-y-3.5">
            {/* Format tabs + Template download */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="group"
                aria-label={t('import.formatLabel')}
                className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5"
              >
                {(['csv', 'txt', 'json'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    aria-pressed={format === fmt}
                    onClick={() => setFormat(fmt)}
                    className={`min-h-9 lg:min-h-7 rounded px-3 text-xs font-semibold uppercase cursor-pointer ${
                      format === fmt
                        ? 'bg-[var(--bg-surface)] text-[var(--fg-primary)] shadow-xs'
                        : 'text-[var(--fg-muted)] hover:text-[var(--fg-primary)]'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>

              <Button compact onClick={handleDownloadTemplate} data-testid="import-download-template">
                <IconDownload width={13} height={13} />
                <span>{t('import.downloadTemplate', { format: format.toUpperCase() })}</span>
              </Button>
            </div>

            {/* Schema & Security note */}
            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs space-y-1">
              <p className="font-semibold text-[var(--fg-primary)]">
                {t('import.schemaTitle')}
              </p>
              <p className="text-[var(--fg-secondary)]">{schemaDesc}</p>
              <p className="text-[var(--fg-muted)]">{t('import.securityNotice')}</p>
            </div>

            {/* Dropzone */}
            <div
              onDragOver={(ev) => {
                ev.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`rounded-md border border-dashed p-4 text-center cursor-pointer transition-colors ${
                dragOver
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.csv,.json,text/plain,text/csv,application/json"
                data-testid="import-file-input"
                className="sr-only"
                onChange={(ev) => {
                  const file = ev.target.files?.[0];
                  if (file) void loadFile(file);
                  ev.target.value = '';
                }}
              />
              <div className="flex flex-col items-center gap-1">
                <IconUpload width={18} height={18} className="text-[var(--fg-muted)]" />
                <p className="text-[13px] font-medium text-[var(--fg-primary)]">
                  {t('import.dropzoneTitle')}
                </p>
                <p className="text-xs text-[var(--fg-muted)]">{t('import.dropzoneHint')}</p>
                {fileName ? (
                  <Badge tone="accent" className="mt-1">
                    {t('import.selectedFile', { name: fileName })}
                  </Badge>
                ) : null}
              </div>
            </div>

            {/* Paste textarea */}
            <div>
              <label
                htmlFor="import-paste-content"
                className="mb-1 block text-[13px] font-medium text-[var(--fg-secondary)]"
              >
                {t('import.pasteLabel')}
              </label>
              <textarea
                id="import-paste-content"
                rows={6}
                placeholder={t('import.pastePlaceholder')}
                value={content}
                onChange={(e) => {
                  setContent(e.target.value);
                  setClientErr(null);
                  setForbiddenErr(false);
                }}
                className={`${INPUT_CLS} py-2 font-mono text-xs`}
              />
            </div>

            {/* Duplicate policy */}
            <fieldset className="space-y-1.5">
              <legend className="text-[13px] font-medium text-[var(--fg-secondary)]">
                {t('import.duplicatePolicy')}
              </legend>
              <div className="flex flex-col gap-2 sm:flex-row sm:gap-4 text-[13px]">
                <label className="inline-flex min-h-9 items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="import-dup-policy"
                    checked={onDuplicate === 'skip'}
                    onChange={() => setOnDuplicate('skip')}
                    className="accent-[var(--accent)]"
                  />
                  <span>{t('import.duplicateSkip')}</span>
                </label>
                <label className="inline-flex min-h-9 items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="import-dup-policy"
                    checked={onDuplicate === 'update'}
                    onChange={() => setOnDuplicate('update')}
                    className="accent-[var(--accent)]"
                  />
                  <span>{t('import.duplicateUpdate')}</span>
                </label>
              </div>
            </fieldset>

            <div className="flex justify-end gap-2 pt-2">
              <Button disabled={busy} onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                disabled={busy || !content.trim()}
                onClick={() => void executeImport(true)}
                data-testid="import-dry-run-btn"
              >
                {busy ? t('import.dryRunning') : t('import.dryRunBtn')}
              </Button>
            </div>
          </div>
        ) : step === 'preview' && previewResult ? (
          <div className="space-y-4">
            {renderSummaryMetrics(previewResult)}
            {renderRowErrors(previewResult)}

            {/* Allow switching skip vs update right from dry-run preview */}
            <fieldset className="rounded-md border border-[var(--border-subtle)] p-3 space-y-1.5">
              <legend className="px-1 text-xs font-medium text-[var(--fg-muted)]">
                {t('import.duplicatePolicy')}
              </legend>
              <div className="flex flex-col gap-2 sm:flex-row sm:gap-4 text-[13px]">
                <label className="inline-flex min-h-9 items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="preview-dup-policy"
                    checked={onDuplicate === 'skip'}
                    disabled={busy}
                    onChange={() => {
                      setOnDuplicate('skip');
                      void executeImport(true, 'skip');
                    }}
                    className="accent-[var(--accent)]"
                  />
                  <span>{t('import.duplicateSkip')}</span>
                </label>
                <label className="inline-flex min-h-9 items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name="preview-dup-policy"
                    checked={onDuplicate === 'update'}
                    disabled={busy}
                    onChange={() => {
                      setOnDuplicate('update');
                      void executeImport(true, 'update');
                    }}
                    className="accent-[var(--accent)]"
                  />
                  <span>{t('import.duplicateUpdate')}</span>
                </label>
              </div>
            </fieldset>

            <div className="flex flex-wrap justify-between gap-2 pt-2">
              <Button disabled={busy} onClick={() => setStep('input')}>
                {t('import.backBtn')}
              </Button>
              <div className="flex items-center gap-2">
                <Button disabled={busy} onClick={onClose}>
                  {t('common.cancel')}
                </Button>
                <Button
                  variant="primary"
                  disabled={busy || previewResult.total === 0}
                  onClick={() => void executeImport(false)}
                  data-testid="import-confirm-btn"
                >
                  {busy ? t('import.confirming') : t('import.confirmBtn')}
                </Button>
              </div>
            </div>
          </div>
        ) : step === 'result' && finalResult ? (
          <div className="space-y-4" data-testid="import-result-panel">
            {renderSummaryMetrics(finalResult)}
            {renderRowErrors(finalResult)}

            {finalResult.run_id ? (
              <div className="rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-[var(--fg-secondary)]">
                  Run ID: {finalResult.run_id}
                </span>
                <a
                  href={`#/sync-history?run_id=${encodeURIComponent(finalResult.run_id)}`}
                  onClick={(ev) => {
                    ev.preventDefault();
                    const id = finalResult.run_id!;
                    onClose();
                    navigate(`/sync-history?run_id=${encodeURIComponent(id)}`);
                  }}
                  data-testid="import-result-run-link"
                  className="text-[13px] font-medium text-[var(--accent)] hover:underline"
                >
                  {t('import.viewRunLink')}
                </a>
              </div>
            ) : null}

            <div className="flex justify-end pt-2">
              <Button variant="primary" onClick={onClose}>
                {t('import.doneBtn')}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

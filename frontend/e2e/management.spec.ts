import { expect, test } from '@playwright/test';
import {
  createTestHarness,
  loginAs,
  maybeScreenshot,
  trackPageErrors,
} from './console.spec.ts';

test.describe('FarmJob Accounts, Pages, Import, Sync, Integrations, Stats, Permissions, Roles & Live E2E', () => {
  test('Accounts & Pages CRUD, URL filters + chips, Account groups dialog, searchable AccountPicker, bulk actions, typed DELETE & detail history', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginAs(page, harness.baseUrl, 'admin', 'admin-password-123');
      await page.getByRole('button', { name: 'en', exact: true }).click();

      // 1. Accounts screen
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Accounts' }).click();
      await expect(page.getByRole('heading', { name: 'Accounts' })).toBeVisible();

      // Combined URL filters + removable chips
      await page.getByLabel('Access status').selectOption('AUTHORIZED');
      await page.getByLabel('Source').selectOption('api');
      await expect(page).toHaveURL(/status=AUTHORIZED/);
      await expect(page).toHaveURL(/source=api/);
      const chips = page.getByTestId('active-filter-chips');
      await expect(chips.locator('[data-filter-chip="status"]')).toBeVisible();
      await expect(chips.locator('[data-filter-chip="source"]')).toBeVisible();

      // Remove one chip -> URL updates
      await chips.locator('[data-filter-chip="source"] button').click();
      await expect(page).not.toHaveURL(/source=api/);
      await expect(page).toHaveURL(/status=AUTHORIZED/);
      await chips.getByRole('button', { name: 'Clear filters' }).click();
      await expect(page).toHaveURL(/#\/accounts$/);

      // Account Groups dialog on Accounts screen
      await page.getByTestId('manage-account-groups-btn').click();
      const grpDialog = page.getByRole('dialog');
      await expect(grpDialog).toBeVisible();
      await grpDialog.getByLabel('Group name').fill('VIP Partners');
      await grpDialog.getByRole('button', { name: 'New group' }).click();
      await expect(grpDialog.getByText('VIP Partners')).toBeVisible();
      await page.keyboard.press('Escape');

      // Create new Account
      await page.getByTestId('create-account-btn').click();
      await page.locator('#acc-form-uid').fill('777771234567');
      await page.locator('#acc-form-name').fill('E2E New Account');
      await page.locator('#acc-form-status').selectOption('AUTHORIZED');
      await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
      await expect(page.getByText('E2E New Account')).toBeVisible();

      // Bulk set status on Accounts
      await page.locator('[data-account-row="acc-03"] input[type="checkbox"]').check();
      await expect(page.getByTestId('accounts-bulk-bar')).toContainText('1 selected');
      await page.getByTestId('accounts-bulk-bar').getByLabel('Set status').selectOption('AUTHORIZED');
      await page.getByTestId('accounts-bulk-bar').getByRole('button', { name: 'Set status' }).click();
      await expect(page.getByText('Updated 1, skipped 0.')).toBeVisible();

      // Account Detail: linked pages + change history (old -> new)
      await page.goto(`${harness.baseUrl}/#/accounts/acc-01`);
      await expect(page.getByRole('heading', { name: 'Minh Brand Owner' })).toBeVisible();
      await expect(page.getByTestId('account-linked-pages')).toContainText('FarmJob Official Store');
      await expect(page.getByTestId('change-history-panel')).toContainText('PENDING');
      await expect(page.getByTestId('change-history-panel')).toContainText('AUTHORIZED');

      // Admin typed DELETE confirmation on created account
      await page.goto(`${harness.baseUrl}/#/accounts`);
      const createdRow = page.getByRole('row').filter({ hasText: 'E2E New Account' });
      await createdRow.getByRole('button', { name: /Delete/ }).click();
      const delBtn = page.getByRole('dialog').getByRole('button', { name: 'Delete' });
      await expect(delBtn).toBeDisabled();
      await page.locator('#confirm-delete-input').fill('DELETE');
      await expect(delBtn).toBeEnabled();
      await delBtn.click();
      await expect(page.getByText('E2E New Account')).toHaveCount(0);

      // 2. Pages screen with server-backed searchable AccountPicker
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Authorized Pages' }).click();
      await expect(page.getByRole('heading', { name: 'Authorized Pages' })).toBeVisible();
      await maybeScreenshot(page, '05-pages-light-en-1440');

      await page.getByTestId('create-page-btn').click();
      await page.locator('#page-form-uid').fill('666661234567');
      await page.locator('#page-form-name').fill('E2E Managed Page');
      // Use searchable AccountPicker (asks server with q=Minh)
      const picker = page.getByTestId('page-form-account-picker');
      await picker.locator('button').first().click();
      await picker.getByPlaceholder('Search account by name or UID…').fill('Minh');
      await picker.getByRole('option', { name: /Minh Brand Owner/ }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
      await expect(page.getByText('E2E Managed Page')).toBeVisible();

      // Page Detail: linked account + change history
      await page.goto(`${harness.baseUrl}/#/pages/pg-01`);
      await expect(page.getByTestId('page-linked-account')).toContainText('Minh Brand Owner');
      await expect(page.getByTestId('change-history-panel')).toBeVisible();

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });

  test('Import wizard: UTF-8 rejection, FORBIDDEN_FIELD without value leak, template download, dry run, skip/update & run link', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginAs(page, harness.baseUrl, 'operator', 'operator-password-123');
      await page.getByRole('button', { name: 'en', exact: true }).click();

      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Accounts' }).click();
      await page.getByTestId('import-accounts-btn').click();

      // 1. Download template generated in browser
      const tplDl = page.waitForEvent('download');
      await page.getByTestId('import-download-template').click();
      expect((await tplDl).suggestedFilename()).toBe('accounts-template.csv');

      // 2. Non-UTF-8 file rejected client-side
      await page.getByTestId('import-file-input').setInputFiles({
        name: 'bad-utf16.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from([0xff, 0xfe, 0x75, 0x00, 0x69, 0x00, 0x64, 0x00]),
      });
      await expect(page.getByTestId('import-client-error')).toContainText('UTF-8');

      // 3. FORBIDDEN_FIELD rejected with plain explanation and NO value echoed
      const forbiddenSecret = 'EAAGNeverShowThisSecretToken12345';
      await page.locator('#import-paste-content').fill(
        `uid,name,password\n123456789,Demo,${forbiddenSecret}`,
      );
      await page.getByTestId('import-dry-run-btn').click();
      await expect(page.getByTestId('import-forbidden-alert')).toBeVisible();
      await expect(page.getByRole('dialog')).not.toContainText(forbiddenSecret);

      // 4. Valid CSV dry run with 1 new row, 1 existing row, 1 bad UID -> preview counts & row errors
      await page.locator('#import-paste-content').fill(
        [
          'uid,name,status,group,note',
          '555551234567,Fresh Imported Brand,AUTHORIZED,Brand Core,From wizard',
          '100001111111111,Minh Brand Owner Updated,AUTHORIZED,Brand Core,Updated note',
          'bad,Broken Row,PENDING,,',
        ].join('\n'),
      );
      await page.getByTestId('import-dry-run-btn').click();
      await expect(page.locator('[data-import-metric="created"]')).toContainText('1');
      await expect(page.locator('[data-import-metric="skipped"]')).toContainText('1');
      await expect(page.locator('[data-import-metric="failed"]')).toContainText('1');
      await expect(page.getByTestId('import-row-errors')).toContainText('Invalid UID');
      await maybeScreenshot(page, '06-import-wizard-dryrun-en');

      // Switch to Update existing -> re-runs dry run cleanly
      await page.getByRole('radio', { name: /Update fields/ }).check();
      await expect(page.locator('[data-import-metric="updated"]')).toContainText('1');

      // Confirm import -> result step with link to Sync History run
      await page.getByTestId('import-confirm-btn').click();
      await expect(page.getByTestId('import-result-panel')).toBeVisible();
      await page.getByTestId('import-result-run-link').click();
      await expect(page).toHaveURL(/#\/sync-history\?run_id=/);

      // Open row errors modal on Sync History
      await page.locator('[data-highlighted="true"]').getByRole('button', { name: /Errors \(1\)/ }).click();
      await expect(page.getByTestId('sync-run-errors-dialog')).toContainText('Invalid UID');
      await page.keyboard.press('Escape');

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });

  test('Sync Status, Integrations (unconfigured + OAuth connect/link/sync/disconnect), Permissions Matrix, Stats (charts + table)', async ({
    page,
  }) => {
    const harness = await createTestHarness({ integrationsConfigured: false });
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginAs(page, harness.baseUrl, 'admin', 'admin-password-123');
      await page.getByRole('button', { name: 'en', exact: true }).click();

      // 1. Sync Status
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sync Status' }).click();
      await expect(page.getByRole('heading', { name: 'Sync Status' })).toBeVisible();
      await expect(page.getByText('Latest file import')).toBeVisible();

      // 2. Integrations unconfigured -> setup instructions & redirect URI
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Authorized API Connections' }).click();
      await expect(page.getByTestId('integrations-setup-panel')).toBeVisible();
      await expect(page.getByTestId('integrations-redirect-uri')).toContainText('/integrations/meta/callback');
      await maybeScreenshot(page, '07-integrations-unconfigured-en');

      // Enable Meta OAuth config -> Connect -> callback redirect -> ?result=connected banner
      harness.mock.setIntegrationsConfigured(true);
      await page.getByRole('button', { name: 'Refresh' }).click();
      await expect(page.getByTestId('integrations-connect-btn')).toBeVisible();
      await page.getByTestId('integrations-connect-btn').click();
      await expect(page).toHaveURL(/#\/integrations\?result=connected/);
      await expect(page.getByTestId('integrations-oauth-result')).toContainText('connected successfully');

      // Link to account, Sync pages, Disconnect with confirmation
      const firstCard = page.locator('[data-integration-row]').first();
      await firstCard.getByRole('button', { name: 'Link account' }).click();
      const linkPicker = page.getByTestId('integration-link-account-picker');
      await linkPicker.locator('button').first().click();
      await linkPicker.getByRole('option', { name: /Minh Brand Owner/ }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByText('Linked account updated.')).toBeVisible();

      await firstCard.getByRole('button', { name: 'Sync pages' }).click();
      await expect(page.getByText(/Started page sync run/)).toBeVisible();

      await firstCard.getByRole('button', { name: 'Disconnect' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
      await expect(page.getByText('Integration disconnected.')).toBeVisible();

      // 3. Permissions Matrix
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Permissions' }).click();
      await expect(page.getByRole('heading', { name: 'Permissions' })).toBeVisible();
      await expect(page.locator('[data-permission-area="accounts"]')).toBeVisible();
      await expect(page.locator('[data-permission-area="pages"]')).toBeVisible();
      await maybeScreenshot(page, '08-permissions-matrix-en');

      // 4. Statistics: SVG charts + Table view of the same numbers
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Statistics' }).click();
      await expect(page.getByRole('heading', { name: 'Statistics' })).toBeVisible();
      await expect(page.locator('svg[aria-label="Account changes / day"]')).toBeVisible();
      await page.getByRole('button', { name: '7 days' }).click();
      await expect(page).toHaveURL(/days=7/);
      await page.getByTestId('stats-view-table').click();
      await expect(page).toHaveURL(/view=table/);
      await expect(page.getByTestId('stats-daily-table')).toBeVisible();
      await expect(page.getByTestId('stats-daily-table').locator('tbody tr')).toHaveCount(7);
      await maybeScreenshot(page, '09-stats-table-en');

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });

  test('Live data.changed reloads visible Accounts list without losing focus, typed text, or selection', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1366, height: 768 });
      await loginAs(page, harness.baseUrl, 'operator', 'operator-password-123');
      await page.getByRole('button', { name: 'en', exact: true }).click();
      await expect(page.getByTestId('sse-status')).toContainText('Live');

      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Accounts' }).click();
      await expect(page.locator('[data-account-row="acc-01"]')).toBeVisible();

      // Select a row and focus search input with partial typed text
      await page.locator('[data-account-row="acc-01"] input[type="checkbox"]').check();
      const searchBox = page.getByPlaceholder('Search UID, name, or note…');
      await searchBox.focus();
      await searchBox.fill('Minh');
      await expect(searchBox).toBeFocused();

      // Server broadcasts data.changed for accounts
      harness.mock.updateAccountAndBroadcast('acc-01', {
        name: 'Minh Live Reloaded',
      });

      await expect(page.locator('[data-account-row="acc-01"]')).toContainText('Minh Live Reloaded');
      await expect(searchBox).toBeFocused();
      await expect(searchBox).toHaveValue('Minh');
      await expect(page.locator('[data-account-row="acc-01"] input[type="checkbox"]')).toBeChecked();

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });

  test('Role boundaries hide restricted controls for Viewer and Operator across all new screens', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1366, height: 768 });

      // Viewer role
      await loginAs(page, harness.baseUrl, 'viewer', 'viewer-password-123');
      await page.getByRole('button', { name: 'en', exact: true }).click();
      const nav = page.getByRole('navigation', { name: 'Main' });
      await expect(nav.getByRole('link', { name: 'Authorized API Connections' })).toHaveCount(0);
      await expect(nav.getByRole('link', { name: 'Users' })).toHaveCount(0);
      await expect(nav.getByRole('link', { name: 'Backups' })).toHaveCount(0);

      await nav.getByRole('link', { name: 'Accounts' }).click();
      await expect(page.getByTestId('create-account-btn')).toHaveCount(0);
      await expect(page.getByTestId('import-accounts-btn')).toHaveCount(0);
      await expect(page.getByTestId('manage-account-groups-btn')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);

      await nav.getByRole('link', { name: 'Phones', exact: true }).click();
      await expect(page.getByTestId('open-enrollment-codes-btn')).toHaveCount(0);

      await page.goto(`${harness.baseUrl}/#/integrations`);
      await expect(page.getByText('Insufficient permissions')).toBeVisible();

      await page.getByRole('button', { name: 'Sign out' }).click();

      // Operator role: can create/import/export, CANNOT delete accounts/pages or access Integrations/Users/Backups
      await loginAs(page, harness.baseUrl, 'operator', 'operator-password-123');
      await page.getByRole('button', { name: 'en', exact: true }).click();
      await expect(nav.getByRole('link', { name: 'Authorized API Connections' })).toHaveCount(0);
      await expect(nav.getByRole('link', { name: 'Users' })).toHaveCount(0);

      await nav.getByRole('link', { name: 'Accounts' }).click();
      await expect(page.getByTestId('create-account-btn')).toBeVisible();
      await expect(page.getByTestId('import-accounts-btn')).toBeVisible();
      await expect(page.getByRole('button', { name: /Delete/ })).toHaveCount(0);

      await nav.getByRole('link', { name: 'Settings' }).click();
      await expect(page.getByTestId('settings-readonly-banner')).toBeVisible();
      await expect(page.getByTestId('settings-ai-board-link')).toHaveCount(0);

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });
});

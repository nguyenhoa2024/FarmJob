import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { preview, type PreviewServer } from 'vite';
import { startMockServer, type MockServerInstance } from './mock-server.ts';

const FRONTEND_ROOT = path.resolve(import.meta.dirname, '..');
const SCREENSHOT_DIR = process.env.FARMJOB_SCREENSHOT_DIR
  ? path.resolve(process.env.FARMJOB_SCREENSHOT_DIR)
  : null;

const SIX_VIEWPORTS = [
  { width: 375, height: 667, label: '375x667' },
  { width: 390, height: 844, label: '390x844' },
  { width: 768, height: 1024, label: '768x1024' },
  { width: 1366, height: 768, label: '1366x768' },
  { width: 1440, height: 900, label: '1440x900' },
  { width: 1920, height: 1080, label: '1920x1080' },
] as const;

interface TestHarness {
  mock: MockServerInstance;
  previewServer: PreviewServer;
  baseUrl: string;
  close: () => Promise<void>;
}

async function createTestHarness(): Promise<TestHarness> {
  const mock = await startMockServer();
  const previewServer = await preview({
    root: FRONTEND_ROOT,
    configFile: path.join(FRONTEND_ROOT, 'vite.config.ts'),
    preview: {
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
      open: false,
      proxy: {
        '/api': {
          target: mock.url,
          changeOrigin: true,
        },
      },
    },
  });

  const addr = previewServer.httpServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    mock,
    previewServer,
    baseUrl,
    close: async () => {
      if ('closeAllConnections' in previewServer.httpServer) {
        previewServer.httpServer.closeAllConnections();
      }
      await new Promise<void>((resolve) => {
        previewServer.httpServer.close(() => resolve());
      });
      await mock.close();
    },
  };
}

function trackPageErrors(page: Page): { pageErrors: string[]; cspErrors: string[] } {
  const pageErrors: string[] = [];
  const cspErrors: string[] = [];
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (/Content Security Policy|script-src/i.test(txt)) {
        cspErrors.push(txt);
      }
    }
  });
  return { pageErrors, cspErrors };
}

async function assertNoHorizontalOverflow(page: Page, contextLabel: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow on ${contextLabel}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

async function maybeScreenshot(page: Page, name: string): Promise<void> {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, `${name}.png`),
    fullPage: false,
  });
}

async function loginAs(
  page: Page,
  baseUrl: string,
  username: string,
  password: string,
  initialHash = '#/login',
): Promise<void> {
  await page.goto(`${baseUrl}/${initialHash}`);
  await page.locator('#login-username').fill(username);
  await page.locator('#login-password').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page.getByTestId('sse-status')).toBeVisible();
}

test.describe('FarmJob Device Console E2E', () => {
  test('Login error translation, 401 intended route preservation, VI/EN & Light/Dark no-flash CSP', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });

      // Navigate unauthenticated to a deep route -> must redirect to login and keep intended route
      await page.goto(`${harness.baseUrl}/#/devices/dev-03`);
      await expect(page.locator('#login-username')).toBeVisible();
      expect(page.url()).toContain('next=%2Fdevices%2Fdev-03');

      // Default language is VI and theme-init.js resolved theme before paint
      const htmlAttrs = await page.evaluate(() => ({
        lang: document.documentElement.lang,
        theme: document.documentElement.dataset.theme,
      }));
      expect(htmlAttrs.lang).toBe('vi');
      expect(['light', 'dark']).toContain(htmlAttrs.theme);

      // Bad password -> translated VI error message
      await page.locator('#login-username').fill('admin');
      await page.locator('#login-password').fill('wrong-pass');
      await page.locator('button[type="submit"]').click();
      await expect(page.getByRole('alert')).toContainText(
        'Tên đăng nhập hoặc mật khẩu không đúng.',
      );

      // Switch to EN and Dark theme on Login screen
      await page.getByRole('button', { name: 'en', exact: true }).click();
      await page.getByRole('button', { name: 'Dark' }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

      await maybeScreenshot(page, '01-login-dark-en');

      // Valid login -> lands directly on intended route /devices/dev-03!
      await page.locator('#login-password').fill('admin-password-123');
      await page.locator('button[type="submit"]').click();
      await expect(page).toHaveURL(/#\/devices\/dev-03$/);
      await expect(page.getByRole('heading', { name: 'Rack-A-iOS-03' })).toBeVisible();

      // Reload page in Dark theme -> verify theme is applied immediately via /theme-init.js with zero CSP errors
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(page.getByRole('heading', { name: 'Rack-A-iOS-03' })).toBeVisible();

      // Expire session server-side -> SSE stream closes -> client checks /auth/me (401) and redirects to login keeping current route
      await page.goto(`${harness.baseUrl}/#/settings`);
      await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
      harness.mock.expireAllSessions();
      await expect(page.locator('#login-username')).toBeVisible();
      expect(page.url()).toContain('next=%2Fsettings');

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });

  test('All admin screens, dialogs (focus trap, Escape, restore focus), settings 409 reload, AI board states, password & logout', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginAs(page, harness.baseUrl, 'admin', 'admin-password-123');

      // Switch to EN for deterministic label checks, test VI too
      await page.getByRole('button', { name: 'en', exact: true }).click();

      // 1. Overview screen
      await expect(page.getByRole('heading', { name: 'Server Overview' })).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'Device events (last 24h)' }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'App version distribution' }),
      ).toBeVisible();
      await maybeScreenshot(page, '02-overview-light-en');

      // Switch to Dark + VI for Overview screenshot too
      await page.getByRole('button', { name: 'Dark' }).click();
      await page.getByRole('button', { name: 'vi', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Tổng quan máy chủ' })).toBeVisible();
      await maybeScreenshot(page, '03-overview-dark-vi');

      // Back to EN + Light for full workflow walkthrough
      await page.getByRole('button', { name: 'en', exact: true }).click();
      await page.getByRole('button', { name: 'Light' }).click();

      // 2. Devices screen: search, URL filter sync, column visibility, CSV export
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Devices', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Devices' })).toBeVisible();

      const statusSelect = page.getByLabel('Status');
      await statusSelect.selectOption('ONLINE');
      await expect(page).toHaveURL(/status=ONLINE/);

      // Column visibility toggle: enable Install ID column
      await page.getByRole('button', { name: 'Columns' }).click();
      await page.getByRole('checkbox', { name: 'Install ID' }).check();
      await expect(page.getByRole('columnheader', { name: 'Install ID' })).toBeVisible();
      await page.keyboard.press('Escape');

      // CSV export download check
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export CSV' }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe('devices.csv');
      await maybeScreenshot(page, '04-devices-desktop');

      // 3. Device Detail: edit name/note, accessible dialog Escape + focus restore, approve pending device
      await page.goto(`${harness.baseUrl}/#/devices/dev-03`);
      await expect(page.getByRole('heading', { name: 'Rack-A-iOS-03' })).toBeVisible();

      const editTrigger = page.getByRole('button', { name: 'Edit' });
      await editTrigger.focus();
      await editTrigger.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();

      // Escape closes dialog and restores focus to Edit trigger
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(editTrigger).toBeFocused();

      // Edit and save name/note
      await editTrigger.click();
      await page.locator('#dev-edit-name').fill('Rack-A-iOS-03-Verified');
      await page.locator('#dev-edit-note').fill('Inspected on Rack A');
      await dialog.getByRole('button', { name: 'Save changes' }).click();
      await expect(
        page.getByRole('heading', { name: 'Rack-A-iOS-03-Verified' }),
      ).toBeVisible();

      // Approve pending device with confirm dialog
      await page.getByRole('button', { name: 'Approve device' }).click();
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'Approve device' })
        .click();
      await expect(page.getByText('Approved').first()).toBeVisible();

      // Open dev-01 to verify heartbeat SVG charts
      await page.goto(`${harness.baseUrl}/#/devices/dev-01`);
      await expect(page.getByText('Heartbeat history')).toBeVisible();
      await expect(page.locator('svg[aria-label="Battery (%)"]')).toBeVisible();
      await maybeScreenshot(page, '05-device-detail-charts');

      // 4. Enrollment Codes: create & show one-time code
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Enrollment Codes' }).click();
      await page.locator('#enroll-label').fill('Lab Bench Unit 19');
      await page.getByRole('button', { name: 'Generate code' }).click();
      const revealed = page.getByTestId('revealed-enrollment-code');
      await expect(revealed).toBeVisible();
      expect(await revealed.textContent()).toMatch(/^FJ-[A-F0-9]+$/);
      await maybeScreenshot(page, '06-enrollment-codes');
      await page.getByRole('button', { name: 'I saved it, dismiss' }).click();
      await expect(revealed).toBeHidden();

      // 5. Alerts: filter & acknowledge
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Alerts' }).click();
      await page.getByLabel('State').selectOption('OPEN');
      await expect(page).toHaveURL(/state=OPEN/);
      const ackButtons = page.getByRole('button', { name: 'Acknowledge' });
      const initialOpenCount = await ackButtons.count();
      expect(initialOpenCount).toBeGreaterThan(0);
      await ackButtons.first().click();
      await expect(page.getByText('Alert acknowledged.')).toBeVisible();

      // 6. Activity Log: filter & admin CSV export
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Activity Log' }).click();
      await expect(page.getByRole('heading', { name: 'Activity Log' })).toBeVisible();
      const actDownloadPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export CSV' }).click();
      const actDownload = await actDownloadPromise;
      expect(actDownload.suggestedFilename()).toBe('activity.csv');

      // 7. System Monitoring: range switch & 4 SVG charts
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'System Monitoring' }).click();
      await expect(page.getByRole('heading', { name: 'System Monitoring' })).toBeVisible();
      await page.getByRole('button', { name: '24h' }).click();
      await expect(page).toHaveURL(/range=24h/);
      await expect(page.locator('svg[aria-label="CPU Utilization"]')).toBeVisible();
      await maybeScreenshot(page, '07-system-monitoring');

      // 8. AI Development Board: grouped tasks + honest available=false state
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'AI Dev Board' }).click();
      await expect(page.getByRole('heading', { name: 'AI Development Board' })).toBeVisible();
      await expect(page.getByText('Waiting for FJ-02 and FJ-03 branch handoff SHAs')).toBeVisible();
      await maybeScreenshot(page, '08-ai-board-populated');

      harness.mock.setAiAvailable(false);
      await page.getByRole('button', { name: 'Refresh' }).click();
      await expect(page.getByTestId('ai-unavailable-state')).toBeVisible();
      await maybeScreenshot(page, '09-ai-board-unavailable');
      harness.mock.setAiAvailable(true);

      // 9. Users (Admin): create user & LAST_ADMIN protection
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Users' }).click();
      await page.getByRole('button', { name: 'New user' }).click();
      await page.locator('#new-user-username').fill('ops.lead');
      await page.locator('#new-user-password').fill('ops-lead-pass-123');
      await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
      await expect(page.getByRole('cell', { name: 'ops.lead' })).toBeVisible();

      // Attempting to disable sole admin triggers translated LAST_ADMIN error
      const adminRow = page.getByRole('row').filter({ has: page.getByRole('cell', { name: /^admin/ }) });
      await adminRow.getByRole('button', { name: 'Disable' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Disable' }).click();
      await expect(
        page.getByText('Cannot demote or disable the last enabled administrator.'),
      ).toBeVisible();
      await maybeScreenshot(page, '10-users-admin');

      // 10. Settings: 409 VERSION_CONFLICT auto-reload & subsequent save
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
      await expect(page.getByText('Config version #3')).toBeVisible();

      // Bump settings externally on server to v4 with cpu_alert_percent=77
      harness.mock.bumpSettingsVersionExternally({ cpu_alert_percent: 77 });

      // Saving stale v3 triggers 409 -> reloads v4 automatically!
      await page.locator('#cfg-cpu-alert').fill('85');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByTestId('settings-conflict-banner')).toBeVisible();
      await expect(page.getByText('Config version #4')).toBeVisible();
      await expect(page.locator('#cfg-cpu-alert')).toHaveValue('77');
      await maybeScreenshot(page, '11-settings-conflict-reloaded');

      // Now save cleanly on v4 -> increments to v5
      await page.locator('#cfg-cpu-alert').fill('84');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByText('Config version #5')).toBeVisible();

      // 11. Change own password & Sign out
      await page.getByRole('button', { name: 'Change password' }).click();
      await page.locator('#pw-current').fill('admin-password-123');
      await page.locator('#pw-new').fill('admin-new-pass-456');
      await page.locator('#pw-confirm').fill('admin-new-pass-456');
      await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByText('Password updated successfully.')).toBeVisible();

      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page.locator('#login-username')).toBeVisible();

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });

  test('SSE live patching preserves focus & scroll, and SSE reconnect refetches visible data', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1366, height: 768 });
      await loginAs(page, harness.baseUrl, 'operator', 'operator-password-123');
      await page.getByRole('button', { name: 'en', exact: true }).click();
      await expect(page.getByTestId('sse-status')).toContainText('Live');

      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Devices', exact: true }).click();
      await expect(page.locator('[data-device-row="dev-14"]')).toBeVisible();

      // Focus search input and Verify live SSE burst patch updates row in-place without losing focus!
      const searchBox = page.getByPlaceholder('Search name, model, or install ID…');
      await searchBox.focus();
      await expect(searchBox).toBeFocused();

      for (let i = 1; i <= 5; i++) {
        harness.mock.updateDeviceAndBroadcast('dev-14', {
          name: `Live-Patched-Unit-${i}`,
        });
      }

      await expect(page.locator('[data-device-row="dev-14"]')).toContainText(
        'Live-Patched-Unit-5',
      );
      await expect(searchBox).toBeFocused();

      // Mutate device on server WITHOUT SSE broadcast after dropping active SSE stream -> client must show Reconnecting, reconnect, and refetch!
      harness.mock.dropSseConnections();
      await expect(page.getByTestId('sse-status')).toContainText('Reconnecting…');
      harness.mock.updateDeviceAndBroadcast('dev-13', {
        name: 'Refetched-After-Reconnect-13',
      });

      await expect(page.getByTestId('sse-status')).toContainText('Live', {
        timeout: 6000,
      });
      await expect(page.locator('[data-device-row="dev-13"]')).toContainText(
        'Refetched-After-Reconnect-13',
      );

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });

  test('Role permissions for Viewer and Operator hide/disable restricted actions', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1366, height: 768 });

      // Viewer role checks
      await loginAs(page, harness.baseUrl, 'viewer', 'viewer-password-123');
      await page.getByRole('button', { name: 'en', exact: true }).click();

      await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Users' })).toHaveCount(0);
      await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Enrollment Codes' })).toHaveCount(0);

      // Devices: no Export CSV for viewer
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Devices', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);

      // Device detail: no Edit, Approve, or Revoke buttons, IP hidden
      await page.goto(`${harness.baseUrl}/#/devices/dev-03`);
      await expect(page.getByRole('heading', { name: 'Rack-A-iOS-03' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Approve device' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Revoke access' })).toHaveCount(0);
      await expect(page.getByText('Hidden for viewer')).toBeVisible();

      // Settings: read-only banner & disabled inputs, no Save button
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
      await expect(page.getByTestId('settings-readonly-banner')).toBeVisible();
      await expect(page.locator('#cfg-hb-interval')).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);

      // Direct navigation to /users shows clean Forbidden state
      await page.goto(`${harness.baseUrl}/#/users`);
      await expect(page.getByText('Insufficient permissions')).toBeVisible();

      await page.getByRole('button', { name: 'Sign out' }).click();

      // Operator role checks
      await loginAs(page, harness.baseUrl, 'operator', 'operator-password-123');
      await page.getByRole('button', { name: 'en', exact: true }).click();
      await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Enrollment Codes' })).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Users' })).toHaveCount(0);

      // Activity log: no Export CSV for operator (admin only)
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Activity Log' }).click();
      await expect(page.getByRole('heading', { name: 'Activity Log' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });

  test('Responsive across all 6 viewports with automatic overflow & mobile touch target checks', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginAs(page, harness.baseUrl, 'admin', 'admin-password-123');

      const routesToCheck = [
        '#/overview',
        '#/devices',
        '#/devices/dev-01',
        '#/enrollment-codes',
        '#/alerts',
        '#/activity',
        '#/system',
        '#/ai',
        '#/users',
        '#/settings',
      ];

      for (const vp of SIX_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });

        for (const hash of routesToCheck) {
          await page.goto(`${harness.baseUrl}/${hash}`);
          await expect(page.locator('main h1')).toBeVisible();
          await assertNoHorizontalOverflow(page, `${vp.label} ${hash}`);
        }

        if (vp.width === 375) {
          // Test mobile drawer open/close & touch targets >= 40px on mobile
          await page.goto(`${harness.baseUrl}/#/devices`);
          await expect(page.locator('main h1')).toBeVisible();

          const menuBtn = page.locator('header button').first();
          const menuBox = await menuBtn.boundingBox();
          expect(menuBox).not.toBeNull();
          expect(menuBox!.height).toBeGreaterThanOrEqual(40);
          expect(menuBox!.width).toBeGreaterThanOrEqual(40);

          await maybeScreenshot(page, '12-mobile-375x667-devices');

          await menuBtn.click();
          await expect(page.getByRole('dialog')).toBeVisible();
          await maybeScreenshot(page, '13-mobile-375x667-drawer');
          await page.keyboard.press('Escape');
          await expect(page.getByRole('dialog')).toBeHidden();
        }

        if (vp.width === 768) {
          await page.goto(`${harness.baseUrl}/#/overview`);
          await expect(page.locator('main h1')).toBeVisible();
          await maybeScreenshot(page, '14-tablet-768x1024-overview');
        }

        if (vp.width === 1366) {
          // Test desktop collapsible sidebar toggle
          await page.goto(`${harness.baseUrl}/#/overview`);
          const aside = page.locator('aside');
          await expect(aside).toBeVisible();
          const expandedBox = await aside.boundingBox();
          await aside.locator('button').first().click();
          await expect
            .poll(async () => (await aside.boundingBox())?.width ?? 999)
            .toBeLessThan(expandedBox!.width);
          await aside.locator('button').first().click();
          await expect
            .poll(async () => (await aside.boundingBox())?.width ?? 0)
            .toBe(expandedBox!.width);
        }
      }

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });

  test('Staging environment badge & title prefix, plus live alert menu badge & toast navigation', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });

      // 1. Production shows nothing extra
      await loginAs(page, harness.baseUrl, 'admin', 'admin-password-123');
      await expect(page.getByTestId('staging-badge')).toHaveCount(0);
      await expect(page).toHaveTitle('FarmJob Console');

      // 2. Live alert count in menu + toast with link when a new alert opens
      const navAlerts = page.getByRole('navigation', { name: 'Menu chính' }).getByTestId('nav-alerts-count');
      await expect(navAlerts).toHaveText('2');

      const opened = harness.mock.openAlertAndBroadcast({
        type: 'HOST_CPU',
        severity: 'critical',
        value: 97.2,
      });
      await expect(navAlerts).toHaveText('3');
      const alertToast = page.getByTestId('alert-toast');
      await expect(alertToast).toBeVisible();
      await alertToast.getByTestId('toast-action-link').click();
      await expect(page).toHaveURL(new RegExp(`#/alerts\\?state=OPEN&highlight=${opened.id}`));
      await expect(page.locator(`[data-highlighted="true"]`)).toBeVisible();

      // Acknowledge the highlighted alert -> menu badge decrements back to 2
      await page.locator('[data-highlighted="true"]').getByRole('button').click();
      await expect(navAlerts).toHaveText('2');

      // Sign out and switch server to staging
      await page.getByRole('button', { name: 'Đăng xuất' }).click();
      await expect(page.locator('#login-username')).toBeVisible();
      await expect(page.getByTestId('staging-badge')).toHaveCount(0);

      harness.mock.setEnvironment('staging');
      await loginAs(page, harness.baseUrl, 'admin', 'admin-password-123');

      // Staging badge & title prefix in VI
      await expect(page.getByTestId('staging-badge').first()).toContainText('Dữ liệu thử nghiệm');
      await expect(page).toHaveTitle('[Dữ liệu thử nghiệm] FarmJob Console');

      // Switch to EN -> badge and title switch to EN
      await page.getByRole('button', { name: 'en', exact: true }).click();
      await expect(page.getByTestId('staging-badge').first()).toContainText('Test data');
      await expect(page).toHaveTitle('[Test data] FarmJob Console');

      // Sign out -> staging badge and title prefix persist on login screen after first session
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page.locator('#login-username')).toBeVisible();
      await expect(page.getByTestId('staging-badge')).toContainText('Test data');
      await expect(page).toHaveTitle('[Test data] FarmJob Console');

      // Check 375x667 mobile login with staging badge has zero horizontal overflow
      await page.setViewportSize({ width: 375, height: 667 });
      await expect(page.getByTestId('staging-badge')).toBeVisible();
      await assertNoHorizontalOverflow(page, '375x667 staging login');

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });

  test('A late alert list, odd numbers, a rotated tablet and the next person at the screen', async ({ page }) => {
    const harness = await createTestHarness();
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      // the first list is answered only after a new alert was announced
      let release = () => {};
      const held = new Promise<void>((done) => (release = done));
      let first = true;
      await page.route('**/api/v1/alerts?*page_size=100*', async (route) => {
        if (!first) return route.continue();
        first = false;
        const answer = await route.fetch();
        await held;
        await route.fulfill({ response: answer });
      });
      await loginAs(page, harness.baseUrl, 'admin', 'admin-password-123');
      await expect(page.getByTestId('sse-status').first()).toContainText('Trực tuyến');
      expect(first).toBe(false);
      harness.mock.openAlertAndBroadcast({ type: 'HOST_CPU', severity: 'critical', value: 97 });
      await expect(page.getByTestId('alert-toast')).toBeVisible();
      const answered = page.waitForResponse((r) => r.url().includes('page_size=100'));
      release();
      await answered;
      await page.waitForTimeout(300);
      await expect(page.getByRole('navigation', { name: 'Menu chính' }).getByTestId('nav-alerts-count')).toHaveText('3');

      // signing out takes the alert away at once
      await expect(page.getByTestId('alert-toast')).toBeVisible();
      await page.getByRole('button', { name: 'Đăng xuất' }).click();
      await expect(page.locator('#login-username')).toBeVisible();
      await expect(page.getByTestId('alert-toast')).toHaveCount(0, { timeout: 500 });

      // 10e1 is 100 to the browser: it is refused, not saved as 10
      await loginAs(page, harness.baseUrl, 'admin', 'admin-password-123');
      await page.goto(`${harness.baseUrl}/#/settings`);
      const save = page.getByRole('button', { name: 'Lưu', exact: false }).last();
      await expect(save).toBeDisabled();
      let patches = 0;
      page.on('request', (r) => { if (r.method() === 'PATCH') patches++; });
      await page.locator('#cfg-retention').fill('10e1');
      await save.click();
      await expect(page.getByText('Chỉ nhập số nguyên')).toBeVisible();
      expect(patches).toBe(0);

      // an open menu does not lock the page when the tablet is turned
      await page.setViewportSize({ width: 900, height: 1200 });
      await page.locator('header button').first().click();
      await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('hidden');
      await page.setViewportSize({ width: 1200, height: 900 });
      await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('');
    } finally {
      await harness.close();
    }
  });
});

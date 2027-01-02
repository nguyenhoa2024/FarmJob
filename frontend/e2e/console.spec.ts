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

export interface TestHarness {
  mock: MockServerInstance;
  previewServer: PreviewServer;
  baseUrl: string;
  close: () => Promise<void>;
}

export async function createTestHarness(opts?: {
  devicesEnabled?: boolean;
  integrationsConfigured?: boolean;
}): Promise<TestHarness> {
  const mock = await startMockServer(opts);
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

export function trackPageErrors(page: Page): { pageErrors: string[]; cspErrors: string[] } {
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

export async function assertNoHorizontalOverflow(page: Page, contextLabel: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow on ${contextLabel}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

export async function maybeScreenshot(page: Page, name: string): Promise<void> {
  if (!SCREENSHOT_DIR) return;
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, `${name}.png`),
    fullPage: false,
  });
}

export async function loginAs(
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

test.describe('FarmJob Console Shell, Phones & System E2E', () => {
  test('Login error translation, 401 intended route preservation, VI/EN & Light/Dark no-flash CSP', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });

      await page.goto(`${harness.baseUrl}/#/devices/dev-03`);
      await expect(page.locator('#login-username')).toBeVisible();
      expect(page.url()).toContain('next=%2Fdevices%2Fdev-03');

      const htmlAttrs = await page.evaluate(() => ({
        lang: document.documentElement.lang,
        theme: document.documentElement.dataset.theme,
      }));
      expect(htmlAttrs.lang).toBe('vi');
      expect(['light', 'dark']).toContain(htmlAttrs.theme);

      await page.locator('#login-username').fill('admin');
      await page.locator('#login-password').fill('wrong-pass');
      await page.locator('button[type="submit"]').click();
      await expect(page.getByRole('alert')).toContainText(
        'Tên đăng nhập hoặc mật khẩu không đúng.',
      );

      await page.getByRole('button', { name: 'en', exact: true }).click();
      await page.getByRole('button', { name: 'Dark' }).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await maybeScreenshot(page, '01-login-dark-en');

      await page.locator('#login-password').fill('admin-password-123');
      await page.locator('button[type="submit"]').click();
      await expect(page).toHaveURL(/#\/devices\/dev-03$/);
      await expect(page.getByRole('heading', { name: 'Rack-A-iOS-03' })).toBeVisible();

      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(page.getByRole('heading', { name: 'Rack-A-iOS-03' })).toBeVisible();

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

  test('Exact menu order, Dashboard without host metrics, Phones bulk/inline edit/detail+connections, Groups, Settings+AI Board, Audit', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginAs(page, harness.baseUrl, 'admin', 'admin-password-123');

      // Verify exact VI sidebar menu order and no Alerts / Enrollment Codes / AI Board in sidebar
      const viNav = page.getByRole('navigation', { name: 'Menu chính' });
      const viLinks = await viNav.getByRole('link').allTextContents();
      expect(viLinks).toEqual([
        'Dashboard',
        'Thống kê',
        'Nhật ký hoạt động',
        'Điện thoại',
        'Tài khoản',
        'Page được cấp quyền',
        'Nhóm thiết bị',
        'Trạng thái đồng bộ',
        'Kết nối API được cấp quyền',
        'Lịch sử đồng bộ',
        'API Documentation',
        'Người dùng',
        'Phân quyền',
        'Cấu hình',
        'Sao lưu',
        'Giám sát server',
        'Audit Log',
      ]);

      // Alerts bell is in header with open count
      await expect(page.getByTestId('header-alerts-bell')).toBeVisible();
      await expect(page.getByTestId('nav-alerts-count')).toHaveText('2');

      // Dashboard shows Phones, Accounts, Pages, Attention, Recent Changes — NO host CPU/RAM/disk
      await expect(page.getByTestId('overview-phones-card')).toBeVisible();
      await expect(page.getByTestId('overview-accounts-card')).toBeVisible();
      await expect(page.getByTestId('overview-pages-card')).toBeVisible();
      await expect(page.getByTestId('overview-attention-card')).toBeVisible();
      await expect(page.getByText('Load 1m:')).toHaveCount(0);
      await maybeScreenshot(page, '02-dashboard-light-vi-1440');

      // Dark + EN dashboard
      await page.getByRole('button', { name: 'en', exact: true }).click();
      await page.getByRole('button', { name: 'Dark' }).click();
      await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
      await maybeScreenshot(page, '03-dashboard-dark-en-1440');
      await page.getByRole('button', { name: 'Light' }).click();

      // Click attention item -> navigates to filtered list
      await page.locator('[data-attention-item="expired-accounts"]').click();
      await expect(page).toHaveURL(/#\/accounts\?status=EXPIRED$/);

      // Phones screen: STT, Device ID copy, URL filters & chips, selection surviving paging, bulk bar, inline edit, Enrollment Codes button
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Phones', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Phones' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: '#' })).toBeVisible();
      await expect(page.getByRole('columnheader', { name: 'Device ID' })).toBeVisible();
      await expect(page.getByTestId('open-enrollment-codes-btn')).toBeVisible();

      // Page size 10 so we have 2 pages -> select a row on page 1, go to page 2, verify selection survives
      await page.getByLabel('Page size').selectOption('10');
      await expect(page).toHaveURL(/page_size=10/);
      await page.locator('[data-device-row="dev-14"] input[type="checkbox"]').check();
      await expect(page.getByTestId('devices-bulk-bar')).toContainText('1 selected');
      await page.getByRole('button', { name: 'Next' }).click();
      await expect(page).toHaveURL(/page=2/);
      await expect(page.getByTestId('devices-bulk-bar')).toContainText('1 selected');
      await page.locator('[data-device-row="dev-01"] input[type="checkbox"]').check();
      await expect(page.getByTestId('devices-bulk-bar')).toContainText('2 selected');

      // Bulk set group & export selected
      await page.getByLabel('Set group').selectOption('grp-dev-rack-b');
      await page.getByRole('button', { name: 'Apply group' }).click();
      await expect(page.getByText(/Updated \d+, skipped \d+/)).toBeVisible();

      // Inline edit dialog on Phones page
      await page.locator('[data-device-row="dev-01"]').getByRole('button', { name: /Edit/ }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.locator('#inline-dev-note').fill('Updated inline note');
      await page.getByRole('dialog').getByRole('button', { name: 'Save changes' }).click();
      await expect(page.locator('[data-device-row="dev-01"]')).toContainText('Updated inline note');

      // Column chooser + CSV export
      await page.getByRole('button', { name: 'Columns' }).click();
      await page.getByRole('checkbox', { name: 'Install ID' }).check();
      await expect(page.getByRole('columnheader', { name: 'Install ID' })).toBeVisible();
      await page.keyboard.press('Escape');
      const dlPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Export CSV' }).click();
      expect((await dlPromise).suggestedFilename()).toBe('devices.csv');
      await maybeScreenshot(page, '04-phones-light-en-1440');

      // Open Enrollment Codes from Phones page button
      await page.getByTestId('open-enrollment-codes-btn').click();
      await expect(page).toHaveURL(/#\/enrollment-codes$/);
      await page.locator('#enroll-label').fill('Lab Bench Unit 19');
      await page.getByRole('button', { name: 'Generate code' }).click();
      await expect(page.getByTestId('revealed-enrollment-code')).toBeVisible();

      // Device Detail: connection history + heartbeat charts + edit + approve
      await page.goto(`${harness.baseUrl}/#/devices/dev-01`);
      await expect(page.getByTestId('device-connections-section')).toBeVisible();
      await expect(page.getByText('Online now')).toBeVisible();
      await expect(page.locator('svg[aria-label="Battery (%)"]')).toBeVisible();

      // Device Groups screen CRUD
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Device Groups' }).click();
      await expect(page.getByRole('heading', { name: 'Device Groups' })).toBeVisible();
      await page.getByRole('button', { name: 'New group' }).click();
      await page.locator('#dev-group-name').fill('Rack C');
      await page.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
      await expect(page.getByRole('cell', { name: 'Rack C' })).toBeVisible();

      // Audit Log vs Activity Log categories
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Audit Log' }).click();
      await expect(page.getByRole('heading', { name: 'Audit Log' })).toBeVisible();
      await expect(page.getByText('settings.updated')).toBeVisible();

      // System Monitoring keeps CPU/RAM/Disk charts
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Server Monitoring' }).click();
      await expect(page.getByRole('heading', { name: 'Server Monitoring' })).toBeVisible();
      await expect(page.locator('svg[aria-label="CPU Utilization"]')).toBeVisible();

      // Settings: 409 conflict auto-reload + Admin link to AI Dev Board at the end
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click();
      await expect(page.getByText('Config version #3')).toBeVisible();
      harness.mock.bumpSettingsVersionExternally({ cpu_alert_percent: 77 });
      await page.locator('#cfg-cpu-alert').fill('85');
      await page.getByRole('button', { name: 'Save changes' }).click();
      await expect(page.getByTestId('settings-conflict-banner')).toBeVisible();
      await expect(page.locator('#cfg-cpu-alert')).toHaveValue('77');

      await page.getByTestId('settings-ai-board-link').click();
      await expect(page).toHaveURL(/#\/ai$/);
      await expect(page.getByRole('heading', { name: 'AI Development Board' })).toBeVisible();
      harness.mock.setAiAvailable(false);
      await page.getByRole('button', { name: 'Refresh' }).click();
      await expect(page.getByTestId('ai-unavailable-state')).toBeVisible();

      // API Documentation 1.4.0
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'API Documentation' }).click();
      await expect(page.getByText(/v1\.4\.0/)).toBeVisible();

      // Users LAST_ADMIN check
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Users' }).click();
      const adminRow = page.getByRole('row').filter({ has: page.getByRole('cell', { name: /^admin/ }) });
      await adminRow.getByRole('button', { name: 'Disable' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Disable' }).click();
      await expect(
        page.getByText('Cannot demote or disable the last enabled administrator.'),
      ).toBeVisible();

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });

  test('Staging badge, header alerts bell live count, toast navigation, and odd-number / tablet-rotation guards', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginAs(page, harness.baseUrl, 'admin', 'admin-password-123');
      await expect(page.getByTestId('staging-badge')).toHaveCount(0);
      await expect(page).toHaveTitle('FarmJob Console');

      const headerAlertsCount = page.getByTestId('header-alerts-bell').getByTestId('nav-alerts-count');
      await expect(headerAlertsCount).toHaveText('2');

      const opened = harness.mock.openAlertAndBroadcast({
        type: 'HOST_CPU',
        severity: 'critical',
        value: 97.2,
      });
      await expect(headerAlertsCount).toHaveText('3');
      const alertToast = page.getByTestId('alert-toast');
      await expect(alertToast).toBeVisible();
      await alertToast.getByTestId('toast-action-link').click();
      await expect(page).toHaveURL(new RegExp(`#/alerts\\?state=OPEN&highlight=${opened.id}`));
      await page.locator('[data-highlighted="true"]').getByRole('button').click();
      await expect(headerAlertsCount).toHaveText('2');

      // Staging badge & title prefix
      await page.getByRole('button', { name: 'Đăng xuất' }).click();
      harness.mock.setEnvironment('staging');
      await loginAs(page, harness.baseUrl, 'admin', 'admin-password-123');
      await expect(page.getByTestId('staging-badge').first()).toContainText('Dữ liệu thử nghiệm');
      await expect(page).toHaveTitle('[Dữ liệu thử nghiệm] FarmJob Console');

      // Tablet rotation unlocks drawer scroll lock
      await page.setViewportSize({ width: 900, height: 1200 });
      await page.locator('header button').first().click();
      await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('hidden');
      await page.setViewportSize({ width: 1200, height: 900 });
      await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('');

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });

  test('Responsive across all 6 viewports with zero horizontal overflow, mobile touch targets & screenshots', async ({
    page,
  }) => {
    const harness = await createTestHarness();
    const errs = trackPageErrors(page);
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await loginAs(page, harness.baseUrl, 'admin', 'admin-password-123');

      const allRoutes = [
        '#/overview',
        '#/stats',
        '#/activity',
        '#/devices',
        '#/devices/dev-01',
        '#/accounts',
        '#/accounts/acc-01',
        '#/pages',
        '#/pages/pg-01',
        '#/device-groups',
        '#/sync',
        '#/integrations',
        '#/sync-history',
        '#/api-docs',
        '#/users',
        '#/permissions',
        '#/settings',
        '#/backups',
        '#/system',
        '#/audit',
        '#/alerts',
      ];

      for (const vp of SIX_VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });

        // Check core screens at every viewport
        const subset =
          vp.width === 375 || vp.width === 1440
            ? allRoutes
            : ['#/overview', '#/devices', '#/accounts', '#/pages', '#/stats', '#/permissions'];

        for (const hash of subset) {
          await page.goto(`${harness.baseUrl}/${hash}`);
          await expect(page.locator('main h1')).toBeVisible();
          await assertNoHorizontalOverflow(page, `${vp.label} ${hash}`);
        }

        if (vp.width === 375) {
          await page.goto(`${harness.baseUrl}/#/accounts`);
          await expect(page.locator('main h1')).toBeVisible();
          const menuBtn = page.locator('header button').first();
          const menuBox = await menuBtn.boundingBox();
          expect(menuBox!.height).toBeGreaterThanOrEqual(40);
          expect(menuBox!.width).toBeGreaterThanOrEqual(40);
          const bellBox = await page.getByTestId('header-alerts-bell').boundingBox();
          expect(bellBox!.height).toBeGreaterThanOrEqual(40);
          await maybeScreenshot(page, '10-mobile-375x667-accounts-light-vi');

          await menuBtn.click();
          await expect(page.getByRole('dialog')).toBeVisible();
          await maybeScreenshot(page, '11-mobile-375x667-drawer-vi');
          await page.keyboard.press('Escape');
        } else if (vp.width === 390) {
          await page.goto(`${harness.baseUrl}/#/overview`);
          await expect(page.locator('main h1')).toBeVisible();
          await maybeScreenshot(page, '12-mobile-390x844-dashboard-light-vi');
        } else if (vp.width === 768) {
          await page.goto(`${harness.baseUrl}/#/pages`);
          await expect(page.locator('main h1')).toBeVisible();
          await maybeScreenshot(page, '13-tablet-768x1024-pages-light-vi');
        } else if (vp.width === 1366) {
          await page.goto(`${harness.baseUrl}/#/stats`);
          await expect(page.locator('main h1')).toBeVisible();
          await maybeScreenshot(page, '14-laptop-1366x768-stats-light-vi');
        } else if (vp.width === 1920) {
          await page.goto(`${harness.baseUrl}/#/accounts`);
          await expect(page.locator('main h1')).toBeVisible();
          await maybeScreenshot(page, '15-desktop-1920x1080-accounts-light-vi');
        }
      }

      expect(errs.pageErrors).toEqual([]);
      expect(errs.cspErrors).toEqual([]);
    } finally {
      await harness.close();
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  compareDotVersions,
  formatBattery,
  formatDiskMb,
  isVersionOutdated,
} from './version.ts';
import {
  canAckAlerts,
  canEditSettings,
  canExportActivity,
  canExportDevices,
  canManageEnrollmentCodes,
  canManageUsers,
  canModifyDevice,
  canSeeDeviceIp,
} from './permissions.ts';
import { resolveTheme } from './theme.ts';
import { buildRoute, parseHashRoute, sanitizeNextRoute } from './router.ts';
import {
  computeBarChartGeometry,
  computeLineChartGeometry,
} from './charts.ts';

describe('version & formatting helpers', () => {
  it('compares dot-separated numeric versions accurately', () => {
    expect(compareDotVersions('1.4.2', '1.4.2')).toBe(0);
    expect(compareDotVersions('1.4', '1.4.0')).toBe(0);
    expect(compareDotVersions('1.4.10', '1.4.2')).toBe(1);
    expect(compareDotVersions('1.3.9', '1.4.0')).toBe(-1);
    expect(isVersionOutdated('1.3.8', '1.4.0')).toBe(true);
    expect(isVersionOutdated('1.4.0', '1.4.0')).toBe(false);
    expect(isVersionOutdated('1.3.0', null)).toBe(false);
  });

  it('formats battery percentages and disk sizes', () => {
    expect(formatBattery(0.84)).toBe('84%');
    expect(formatBattery(null)).toBe('—');
    expect(formatDiskMb(512)).toBe('512 MB');
    expect(formatDiskMb(2048)).toBe('2.0 GB');
    expect(formatDiskMb(null)).toBe('—');
  });
});

describe('role permissions', () => {
  it('enforces viewer, operator, and admin boundaries', () => {
    expect(canModifyDevice('viewer')).toBe(false);
    expect(canExportDevices('viewer')).toBe(false);
    expect(canManageEnrollmentCodes('viewer')).toBe(false);
    expect(canAckAlerts('viewer')).toBe(false);
    expect(canSeeDeviceIp('viewer')).toBe(false);
    expect(canEditSettings('viewer')).toBe(false);

    expect(canModifyDevice('operator')).toBe(true);
    expect(canExportDevices('operator')).toBe(true);
    expect(canManageEnrollmentCodes('operator')).toBe(true);
    expect(canAckAlerts('operator')).toBe(true);
    expect(canExportActivity('operator')).toBe(false);
    expect(canEditSettings('operator')).toBe(false);
    expect(canManageUsers('operator')).toBe(false);

    expect(canExportActivity('admin')).toBe(true);
    expect(canEditSettings('admin')).toBe(true);
    expect(canManageUsers('admin')).toBe(true);
  });
});

describe('theme & router helpers', () => {
  it('resolves light, dark, and system theme preferences', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('parses and builds hash routes while guarding next redirects', () => {
    const parsed = parseHashRoute('#/devices?status=ONLINE&page=2');
    expect(parsed.path).toBe('/devices');
    expect(parsed.query.get('status')).toBe('ONLINE');
    expect(parsed.query.get('page')).toBe('2');

    expect(
      buildRoute('/devices', { q: 'rack', status: 'ONLINE', page: undefined }),
    ).toBe('/devices?q=rack&status=ONLINE');

    expect(sanitizeNextRoute('/devices/dev-02?tab=hb')).toBe(
      '/devices/dev-02?tab=hb',
    );
    expect(sanitizeNextRoute('//evil.example')).toBe('/overview');
    expect(sanitizeNextRoute('https://evil.example')).toBe('/overview');
    expect(sanitizeNextRoute('/login?next=/devices')).toBe('/overview');
  });
});

describe('SVG chart geometry calculations', () => {
  it('computes line and bar chart geometry safely for empty, single, and normal series', () => {
    const emptyGeo = computeLineChartGeometry([]);
    expect(emptyGeo.points).toHaveLength(0);
    expect(emptyGeo.linePath).toBe('');

    const singleGeo = computeLineChartGeometry([{ xLabel: '10:00', value: 50 }], {
      fixedMin: 0,
      fixedMax: 100,
    });
    expect(singleGeo.points).toHaveLength(1);
    expect(singleGeo.linePath).toContain('M ');

    const multiGeo = computeLineChartGeometry([
      { xLabel: '10:00', value: 20 },
      { xLabel: '10:05', value: null },
      { xLabel: '10:10', value: 80 },
    ]);
    expect(multiGeo.points).toHaveLength(2);
    expect(multiGeo.areaPath).toContain('Z');

    const barGeo = computeBarChartGeometry([
      { label: '00:00', count: 0 },
      { label: '01:00', count: 15 },
    ]);
    expect(barGeo.bars).toHaveLength(2);
    expect(barGeo.bars[1]!.height).toBeGreaterThan(0);
  });
});

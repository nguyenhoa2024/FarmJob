import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMockServer, type MockServerInstance } from './mock-server.ts';

describe('e2e mock-server OpenAPI contract compliance', () => {
  let mock: MockServerInstance;

  beforeAll(async () => {
    mock = await startMockServer();
  });

  afterAll(async () => {
    await mock.close();
  });

  it('binds to an ephemeral port on 127.0.0.1 and enforces auth + CSRF + roles + 409 conflict', async () => {
    expect([3000, 3001, 4001, 8090]).not.toContain(mock.port);

    // Unauthenticated /auth/me -> 401
    const unauth = await fetch(`${mock.url}/api/v1/auth/me`);
    expect(unauth.status).toBe(401);

    // Login as viewer -> check last_ip redacted + 403 on export.csv
    const viewerLogin = await fetch(`${mock.url}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'viewer',
        password: 'viewer-password-123',
      }),
    });
    expect(viewerLogin.status).toBe(200);
    const viewerCookie = viewerLogin.headers.get('set-cookie')?.split(';')[0] ?? '';

    const viewerDevs = await fetch(`${mock.url}/api/v1/devices?page=1&page_size=5`, {
      headers: { Cookie: viewerCookie },
    });
    const viewerDevsJson = (await viewerDevs.json()) as {
      items: Array<{ last_ip: string | null }>;
    };
    expect(viewerDevsJson.items[0]!.last_ip).toBeNull();

    const viewerExport = await fetch(`${mock.url}/api/v1/devices/export.csv`, {
      headers: { Cookie: viewerCookie },
    });
    expect(viewerExport.status).toBe(403);

    // Login as admin -> test CSRF requirement + 409 VERSION_CONFLICT on settings
    const adminLogin = await fetch(`${mock.url}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'admin-password-123',
      }),
    });
    const adminSession = (await adminLogin.json()) as { csrf_token: string };
    const adminCookie = adminLogin.headers.get('set-cookie')?.split(';')[0] ?? '';

    const missingCsrf = await fetch(`${mock.url}/api/v1/settings`, {
      method: 'PATCH',
      headers: {
        Cookie: adminCookie,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ version: 3, cpu_alert_percent: 85 }),
    });
    expect(missingCsrf.status).toBe(403);

    const stalePatch = await fetch(`${mock.url}/api/v1/settings`, {
      method: 'PATCH',
      headers: {
        Cookie: adminCookie,
        'Content-Type': 'application/json',
        'x-csrf-token': adminSession.csrf_token,
      },
      body: JSON.stringify({ version: 1, cpu_alert_percent: 85 }),
    });
    expect(stalePatch.status).toBe(409);
    const staleBody = (await stalePatch.json()) as { error: { code: string } };
    expect(staleBody.error.code).toBe('VERSION_CONFLICT');
  });
});

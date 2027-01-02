import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startMockServer, type MockServerInstance } from './mock-server.ts';

async function login(url: string, username: string, password: string) {
  const res = await fetch(`${url}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    csrf_token: string;
    environment: string;
    modules: { devices: boolean };
  };
  const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
  return { cookie, csrf: body.csrf_token, body };
}

describe('e2e mock-server OpenAPI 1.4.0 contract compliance', () => {
  let mock: MockServerInstance;

  beforeAll(async () => {
    mock = await startMockServer();
  });

  afterAll(async () => {
    await mock.close();
  });

  it('enforces auth, CSRF, roles, staging env, and 409 VERSION_CONFLICT', async () => {
    expect([3000, 3001, 4001, 8090, 8870, 8871]).not.toContain(mock.port);

    const unauth = await fetch(`${mock.url}/api/v1/auth/me`);
    expect(unauth.status).toBe(401);

    const viewer = await login(mock.url, 'viewer', 'viewer-password-123');
    const viewerDevs = await fetch(`${mock.url}/api/v1/devices?page=1&page_size=5`, {
      headers: { Cookie: viewer.cookie },
    });
    const viewerDevsJson = (await viewerDevs.json()) as {
      items: Array<{ last_ip: string | null; group_id: string | null; group_name: string | null }>;
    };
    expect(viewerDevsJson.items[0]!.last_ip).toBeNull();
    expect('group_id' in viewerDevsJson.items[0]!).toBe(true);

    expect(
      (await fetch(`${mock.url}/api/v1/devices/export.csv`, { headers: { Cookie: viewer.cookie } })).status,
    ).toBe(403);
    expect(
      (await fetch(`${mock.url}/api/v1/integrations`, { headers: { Cookie: viewer.cookie } })).status,
    ).toBe(403);

    const admin = await login(mock.url, 'admin', 'admin-password-123');
    expect(admin.body.environment).toBe('production');

    // OpenAPI 1.4.0 spec endpoint
    const openapiRes = await fetch(`${mock.url}/api/v1/openapi.json`, {
      headers: { Cookie: admin.cookie },
    });
    expect(openapiRes.status).toBe(200);
    const openapiDoc = (await openapiRes.json()) as { info: { version: string } };
    expect(openapiDoc.info.version).toBe('1.4.0');

    // Users newest first
    const usersRes = await fetch(`${mock.url}/api/v1/users`, {
      headers: { Cookie: admin.cookie },
    });
    expect(usersRes.status).toBe(200);
    const usersBody = (await usersRes.json()) as { items: Array<{ username: string }> };
    expect(usersBody.items.map((u) => u.username)).toEqual(['viewer', 'operator', 'admin']);

    // Staging environment flows through /auth/me
    mock.setEnvironment('staging');
    const meStaging = await fetch(`${mock.url}/api/v1/auth/me`, {
      headers: { Cookie: admin.cookie },
    });
    expect(((await meStaging.json()) as { environment: string }).environment).toBe('staging');
    mock.setEnvironment('production');

    // Missing CSRF -> 403
    const missingCsrf = await fetch(`${mock.url}/api/v1/settings`, {
      method: 'PATCH',
      headers: { Cookie: admin.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 3, cpu_alert_percent: 85 }),
    });
    expect(missingCsrf.status).toBe(403);

    // Stale settings version -> 409 VERSION_CONFLICT
    const stalePatch = await fetch(`${mock.url}/api/v1/settings`, {
      method: 'PATCH',
      headers: {
        Cookie: admin.cookie,
        'Content-Type': 'application/json',
        'x-csrf-token': admin.csrf,
      },
      body: JSON.stringify({ version: 1, cpu_alert_percent: 85 }),
    });
    expect(stalePatch.status).toBe(409);
    expect(((await stalePatch.json()) as { error: { code: string } }).error.code).toBe(
      'VERSION_CONFLICT',
    );
  });

  it('serves Overview 1.4.0, Groups, Device bulk & connections, Accounts, Pages, Imports, Sync, Integrations, Stats, Permissions', async () => {
    const admin = await login(mock.url, 'admin', 'admin-password-123');
    const operator = await login(mock.url, 'operator', 'operator-password-123');
    const authAdmin = {
      Cookie: admin.cookie,
      'Content-Type': 'application/json',
      'x-csrf-token': admin.csrf,
    };
    const authOp = {
      Cookie: operator.cookie,
      'Content-Type': 'application/json',
      'x-csrf-token': operator.csrf,
    };

    // Overview has accounts, pages, sync_failed_24h
    const ov = (await (
      await fetch(`${mock.url}/api/v1/overview`, { headers: { Cookie: admin.cookie } })
    ).json()) as {
      accounts: { total: number; authorized: number };
      pages: { total: number };
      sync_failed_24h: number;
    };
    expect(ov.accounts.total).toBeGreaterThan(0);
    expect(ov.pages.total).toBeGreaterThan(0);
    expect(typeof ov.sync_failed_24h).toBe('number');

    // Device connections
    const connRes = await fetch(`${mock.url}/api/v1/devices/dev-01/connections`, {
      headers: { Cookie: admin.cookie },
    });
    expect(connRes.status).toBe(200);
    const connBody = (await connRes.json()) as { items: Array<{ duration_seconds: number }> };
    expect(connBody.items.length).toBeGreaterThan(0);

    // Groups CRUD + duplicate NAME_TAKEN
    const createGrp = await fetch(`${mock.url}/api/v1/groups`, {
      method: 'POST',
      headers: authOp,
      body: JSON.stringify({ kind: 'device', name: 'Rack Z', note: 'Test rack' }),
    });
    expect(createGrp.status).toBe(201);
    const grp = (await createGrp.json()) as { id: string };

    const dupGrp = await fetch(`${mock.url}/api/v1/groups`, {
      method: 'POST',
      headers: authOp,
      body: JSON.stringify({ kind: 'device', name: 'rack z' }),
    });
    expect(dupGrp.status).toBe(409);

    // Device bulk set_group
    const bulkDev = await fetch(`${mock.url}/api/v1/devices/bulk`, {
      method: 'POST',
      headers: authOp,
      body: JSON.stringify({ ids: ['dev-01', 'dev-02'], action: 'set_group', group_id: grp.id }),
    });
    expect(bulkDev.status).toBe(200);
    expect(await bulkDev.json()).toEqual({ changed: 2, skipped: 0 });

    // Accounts CRUD + operator cannot delete (403) + admin can delete
    const createAcc = await fetch(`${mock.url}/api/v1/accounts`, {
      method: 'POST',
      headers: authOp,
      body: JSON.stringify({ uid: '9999912345', name: 'Contract Test Account', status: 'AUTHORIZED' }),
    });
    expect(createAcc.status).toBe(201);
    const acc = (await createAcc.json()) as { id: string };

    const opDel = await fetch(`${mock.url}/api/v1/accounts/${acc.id}`, {
      method: 'DELETE',
      headers: authOp,
    });
    expect(opDel.status).toBe(403);

    const accHist = await fetch(`${mock.url}/api/v1/accounts/${acc.id}/history`, {
      headers: { Cookie: admin.cookie },
    });
    expect(accHist.status).toBe(200);
    expect(((await accHist.json()) as { items: unknown[] }).items.length).toBeGreaterThan(0);

    // Import FORBIDDEN_FIELD refused without leaking value
    const secretMarker = 'EAAGSecretTokenNeverEcho99999';
    const forbiddenImp = await fetch(`${mock.url}/api/v1/imports`, {
      method: 'POST',
      headers: authOp,
      body: JSON.stringify({
        kind: 'accounts',
        format: 'csv',
        file_name: 'bad.csv',
        content: `uid,name,password\n123456,Test,${secretMarker}`,
        on_duplicate: 'skip',
        dry_run: true,
      }),
    });
    expect(forbiddenImp.status).toBe(400);
    const forbiddenText = await forbiddenImp.text();
    expect(forbiddenText).toContain('FORBIDDEN_FIELD');
    expect(forbiddenText).not.toContain(secretMarker);

    // Import dry_run + commit
    const dryImp = await fetch(`${mock.url}/api/v1/imports`, {
      method: 'POST',
      headers: authOp,
      body: JSON.stringify({
        kind: 'accounts',
        format: 'csv',
        file_name: 'good.csv',
        content: 'uid,name,status\n8888812345,Imported Acc,AUTHORIZED\nbaduid,Bad Row,PENDING',
        on_duplicate: 'skip',
        dry_run: true,
      }),
    });
    expect(dryImp.status).toBe(200);
    const dryJson = (await dryImp.json()) as {
      run_id: string | null;
      created: number;
      failed: number;
    };
    expect(dryJson.run_id).toBeNull();
    expect(dryJson.created).toBe(1);
    expect(dryJson.failed).toBe(1);

    const realImp = await fetch(`${mock.url}/api/v1/imports`, {
      method: 'POST',
      headers: authOp,
      body: JSON.stringify({
        kind: 'accounts',
        format: 'csv',
        file_name: 'good.csv',
        content: 'uid,name,status\n8888812345,Imported Acc,AUTHORIZED\nbaduid,Bad Row,PENDING',
        on_duplicate: 'skip',
        dry_run: false,
      }),
    });
    expect(realImp.status).toBe(200);
    const realJson = (await realImp.json()) as { run_id: string };
    expect(realJson.run_id).toBeTruthy();

    // Sync status, runs, errors
    expect(
      (await fetch(`${mock.url}/api/v1/sync/status`, { headers: { Cookie: admin.cookie } })).status,
    ).toBe(200);
    const runErrs = await fetch(
      `${mock.url}/api/v1/sync/runs/${realJson.run_id}/errors`,
      { headers: { Cookie: admin.cookie } },
    );
    expect(runErrs.status).toBe(200);
    expect(((await runErrs.json()) as { total: number }).total).toBe(1);

    // Integrations unconfigured -> 409 NOT_CONFIGURED, then configured -> authorize
    const intUnconf = await fetch(`${mock.url}/api/v1/integrations/meta/authorize`, {
      method: 'POST',
      headers: authAdmin,
    });
    expect(intUnconf.status).toBe(409);

    mock.setIntegrationsConfigured(true);
    const intAuth = await fetch(`${mock.url}/api/v1/integrations/meta/authorize`, {
      method: 'POST',
      headers: authAdmin,
    });
    expect(intAuth.status).toBe(200);
    expect(((await intAuth.json()) as { url: string }).url).toContain('/integrations/meta/callback');
    mock.setIntegrationsConfigured(false);

    // Stats & Permissions & Activity categories
    const statsRes = await fetch(`${mock.url}/api/v1/stats?days=7`, {
      headers: { Cookie: admin.cookie },
    });
    expect(statsRes.status).toBe(200);
    expect(((await statsRes.json()) as { days: unknown[] }).days).toHaveLength(7);

    const permsRes = await fetch(`${mock.url}/api/v1/permissions`, {
      headers: { Cookie: admin.cookie },
    });
    expect(permsRes.status).toBe(200);
    expect(((await permsRes.json()) as { items: unknown[] }).items).toHaveLength(26);

    const auditRes = await fetch(`${mock.url}/api/v1/activity?category=audit`, {
      headers: { Cookie: admin.cookie },
    });
    expect(auditRes.status).toBe(200);
    const opsRes = await fetch(`${mock.url}/api/v1/activity?category=operations`, {
      headers: { Cookie: admin.cookie },
    });
    expect(opsRes.status).toBe(200);

    // Clean up created account
    const adminDel = await fetch(`${mock.url}/api/v1/accounts/${acc.id}`, {
      method: 'DELETE',
      headers: authAdmin,
    });
    expect(adminDel.status).toBe(204);
  });
});

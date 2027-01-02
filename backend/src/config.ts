const data = '/home/hoanguyen/QuanLyPort/FarmJob/.farmjob/data/'
export function env(e = process.env) {
  const environment = e.APP_ENV ?? "production"
  if (environment !== "production" && environment !== "staging") throw Error("Invalid APP_ENV")
  return {
    environment,
    metaAppId: e.META_APP_ID, metaAppSecret: e.META_APP_SECRET, integrationKey: e.INTEGRATION_KEY, publicUrl: e.PUBLIC_URL,
    metaGraphVersion: e.META_GRAPH_VERSION || "v27.0", metaGraphBase: e.META_GRAPH_BASE_URL,
    devicesEnabled: e.DEVICES_ENABLED !== 'false',
    backupDir: e.BACKUP_DIR || '/home/hoanguyen/QuanLyPort/FarmJob/.farmjob/backups',
    host: e.HOST || '127.0.0.1',
    port: Number(e.PORT ?? 8870),
    dbPath: e.DB_PATH || data + 'devices.db',
    coordinatorDbPath: e.COORDINATOR_DB_PATH || data + 'coordinator.db',
    staticDir: e.STATIC_DIR,
    cookieSecure: e.COOKIE_SECURE === 'true',
    trustProxy: e.TRUST_PROXY?.split(',').map(x => x.trim()).filter(Boolean) ?? [],
    diskPath: e.DISK_PATH || '/',
    metricsIntervalSeconds: Number(e.METRICS_INTERVAL_SECONDS ?? 15),
    logLevel: e.LOG_LEVEL || 'info'
  }
}

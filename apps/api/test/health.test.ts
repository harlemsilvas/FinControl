import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Environment } from '../src/config/environment.js';
import type { Database } from '../src/infrastructure/database/database.js';
import { buildApp } from '../src/presentation/http/build-app.js';

const environment: Environment = {
  NODE_ENV: 'test',
  TZ: 'America/Sao_Paulo', XML_EXPORT_MAX_NOTES: 500, XML_EXPORT_MAX_BYTES: 20971520, XML_EXPORT_RETENTION_HOURS: 48,
  API_HOST: '127.0.0.1',
  API_PORT: 3000,
  LOG_LEVEL: 'silent',
  DB_HOST: '127.0.0.1',
  DB_PORT: 5434,
  DB_NAME: 'fincontrol',
  DB_USER: 'fincontrol',
  DB_PASSWORD: 'test-password',
  DB_POOL_MAX: 10,
  DB_IDLE_TIMEOUT_MS: 30_000,
  DB_CONNECTION_TIMEOUT_MS: 5_000,
  AUTH_ACCESS_TOKEN_SECRET: 'test-secret-that-is-at-least-32-characters-long',
  AUTH_ACCESS_TOKEN_TTL_SECONDS: 900,
  AUTH_REFRESH_TOKEN_TTL_DAYS: 30,
  AUTH_ISSUER: 'fincontrol-api',
  AUTH_AUDIENCE: 'fincontrol',
  AUTH_PASSWORD_RESET_TTL_MINUTES: 60,
  PASSWORD_RESET_BASE_URL: 'http://localhost:5173/password-reset',
  SMTP_ENABLED: false,
  SMTP_PORT: 587,
  SMTP_SECURE: false,
  SMTP_FROM_NAME: 'FinControl',
  ATTACHMENT_STORAGE_ROOT: '/tmp/fincontrol-test-storage',
  ATTACHMENT_MAX_FILE_SIZE_BYTES: 10 * 1024 * 1024,
  BACKUP_DIRECTORY: '/tmp/fincontrol-test-backups',
  BACKUP_SCRIPT_PATH: '/tmp/fincontrol-test-backup-db',
  BACKUP_SCRIPT_USE_SUDO: false,
  CNPJ_LOOKUP_BASE_URL: 'https://brasilapi.com.br/api/cnpj/v1',
  DFE_SYNC_ENABLED: false,
  DFE_SYNC_INTERVAL_SECONDS: 300,
  DFE_SYNC_OFFPEAK_INTERVAL_SECONDS: 1800,
  DFE_SYNC_BUSINESS_START_HOUR: 7,
  DFE_SYNC_BUSINESS_END_HOUR: 18,
  DFE_SYNC_PAGE_SIZE: 100,
  DFE_API_TIMEOUT_MS: 15_000,
  NOTIFICATIONS_ENABLED: false,
  NOTIFICATIONS_DAILY_TIME: '07:30',
  NOTIFICATIONS_DAILY_WINDOW_HOURS: 4,
  NOTIFICATIONS_WHATSAPP_ENABLED: false,
  WHATSAPP_TEMPLATE_DAILY: 'fincontrol_vencimentos_dia',
  WHATSAPP_TEMPLATE_WEEKLY: 'fincontrol_resumo_semana',
  WHATSAPP_TEMPLATE_LANG: 'pt_BR',
  WHATSAPP_GATEWAY_TIMEOUT_MS: 15000,
};

const apps: ReturnType<typeof buildApp>[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

interface DatabaseMock {
  checkHealth: ReturnType<typeof vi.fn>;
  database: Database;
}

function createDatabase(): DatabaseMock {
  const checkHealth = vi.fn().mockResolvedValue({
    database: 'fincontrol',
    latencyMs: 1.25,
    serverTime: new Date().toISOString(),
  });

  return {
    checkHealth,
    database: {
      checkHealth,
      query: vi.fn(),
      transaction: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    },
  };
}

describe('health routes', () => {
  it('reports liveness without querying dependencies', async () => {
    const { checkHealth, database } = createDatabase();
    const app = buildApp({ database, environment, logger: false });
    apps.push(app);

    const response = await app.inject({ method: 'GET', url: '/health/live' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'ok', service: 'fincontrol-api' });
    expect(checkHealth).not.toHaveBeenCalled();
  }, 30_000);

  it('reports readiness when PostgreSQL is available', async () => {
    const { database } = createDatabase();
    const app = buildApp({ database, environment, logger: false });
    apps.push(app);

    const response = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'ok',
      dependencies: { database: { status: 'ok', database: 'fincontrol' } },
    });
  });

  it('reports unavailable when PostgreSQL cannot be reached', async () => {
    const { checkHealth, database } = createDatabase();
    checkHealth.mockRejectedValueOnce(new Error('connection failed'));
    const app = buildApp({ database, environment, logger: false });
    apps.push(app);

    const response = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      status: 'unavailable',
      dependencies: { database: { status: 'unavailable' } },
    });
  });

  it('returns a standardized not-found error', async () => {
    const { database } = createDatabase();
    const app = buildApp({ database, environment, logger: false });
    apps.push(app);

    const response = await app.inject({ method: 'GET', url: '/missing' });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      error: { code: 'ROUTE_NOT_FOUND', message: 'Route not found' },
    });
  });
});

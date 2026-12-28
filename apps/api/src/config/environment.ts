import { z } from 'zod';

const optionalText = z.preprocess((value) => value === '' ? undefined : value, z.string().min(1).optional());
const optionalEmail = z.preprocess((value) => value === '' ? undefined : value, z.email().optional());
const envBoolean = z.preprocess((value) => {
  if (value === undefined) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.toLowerCase() === 'true';
  return value;
}, z.boolean()).default(false);

const environmentSchema = z.object({
  // O calendario financeiro deve ser igual no Debian e na VPS.
  TZ: z.literal('America/Sao_Paulo').default('America/Sao_Paulo'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().min(1).max(65535),
  DB_NAME: z.string().min(1),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),
  DB_IDLE_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  DB_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(5_000),
  AUTH_ACCESS_TOKEN_SECRET: z.string().min(32),
  AUTH_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  AUTH_REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  AUTH_ISSUER: z.string().min(1).default('fincontrol-api'),
  AUTH_AUDIENCE: z.string().min(1).default('fincontrol'),
  AUTH_PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(15).max(1440).default(60),
  PASSWORD_RESET_BASE_URL: z.url().default('http://localhost:5173/password-reset'),
  SMTP_ENABLED: envBoolean,
  SMTP_HOST: optionalText,
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: envBoolean,
  SMTP_USER: optionalText,
  SMTP_PASSWORD: optionalText,
  SMTP_FROM_EMAIL: optionalEmail,
  SMTP_FROM_NAME: z.string().min(1).default('FinControl'),
  ATTACHMENT_STORAGE_ROOT: z.string().min(1).default('/opt/fincontrol/storage'),
  ATTACHMENT_MAX_FILE_SIZE_BYTES: z.coerce.number().int().positive().default(10 * 1024 * 1024),
  XML_EXPORT_MAX_NOTES: z.coerce.number().int().min(1).max(500).default(500),
  XML_EXPORT_MAX_BYTES: z.coerce.number().int().min(1024).max(20971520).default(20971520),
  XML_EXPORT_RETENTION_HOURS: z.coerce.number().int().min(1).max(168).default(48),
  BACKUP_DIRECTORY: z.string().min(1).default('/opt/fincontrol/shared/backups'),
  BACKUP_SCRIPT_PATH: z.string().min(1).default('/opt/fincontrol/bin/backup-db'),
  BACKUP_SCRIPT_USE_SUDO: envBoolean,
  CNPJ_LOOKUP_BASE_URL: z.url().default('https://brasilapi.com.br/api/cnpj/v1'),
  CERTIFICATE_ENCRYPTION_KEY: optionalText,
  // Conector de NF-e de entrada: consulta a API do DFe-SEFAZ Enhanced (pull, somente leitura).
  DFE_SYNC_ENABLED: envBoolean,
  DFE_API_BASE_URL: z.preprocess((value) => value === '' ? undefined : value, z.url().optional()),
  DFE_API_KEY: z.preprocess((value) => value === '' ? undefined : value, z.string().min(32).optional()),
  DFE_SYNC_USER_ID: z.preprocess((value) => value === '' ? undefined : value, z.uuid().optional()),
  DFE_SYNC_INTERVAL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(300),
  DFE_SYNC_OFFPEAK_INTERVAL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(1800),
  DFE_SYNC_BUSINESS_START_HOUR: z.coerce.number().int().min(0).max(23).default(7),
  DFE_SYNC_BUSINESS_END_HOUR: z.coerce.number().int().min(1).max(24).default(18),
  DFE_SYNC_PAGE_SIZE: z.coerce.number().int().min(1).max(500).default(100),
  NOTIFICATIONS_ENABLED: envBoolean,
  NOTIFICATIONS_DAILY_TIME: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('07:30'),
  NOTIFICATIONS_DAILY_WINDOW_HOURS: z.coerce.number().int().min(1).max(12).default(4),
  // Canal WhatsApp dos avisos, via gateway whatsapp-saas (template aprovado na Meta). Desligado por padrao.
  NOTIFICATIONS_WHATSAPP_ENABLED: envBoolean,
  WHATSAPP_GATEWAY_URL: z.preprocess((value) => value === '' ? undefined : value, z.url().optional()),
  WHATSAPP_GATEWAY_API_KEY: z.preprocess((value) => value === '' ? undefined : value, z.string().min(16).optional()),
  WHATSAPP_GATEWAY_COMPANY_ID: z.preprocess((value) => value === '' ? undefined : value, z.coerce.number().int().positive().optional()),
  WHATSAPP_TEMPLATE_DAILY: z.string().regex(/^[a-z0-9_]{1,200}$/).default('fincontrol_vencimentos_dia'),
  WHATSAPP_TEMPLATE_WEEKLY: z.string().regex(/^[a-z0-9_]{1,200}$/).default('fincontrol_resumo_semana'),
  WHATSAPP_TEMPLATE_LANG: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/).default('pt_BR'),
  WHATSAPP_GATEWAY_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),
  DFE_API_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(15_000),
}).superRefine((environment, context) => {
  if (environment.DFE_SYNC_ENABLED) {
    for (const key of ['DFE_API_BASE_URL', 'DFE_API_KEY', 'DFE_SYNC_USER_ID'] as const) {
      if (!environment[key]) context.addIssue({ code: 'custom', path: [key], message: 'Required when DFE_SYNC_ENABLED is true' });
    }
  }
  if (environment.NOTIFICATIONS_ENABLED && !environment.SMTP_ENABLED) {
    context.addIssue({ code: 'custom', path: ['SMTP_ENABLED'], message: 'Required when NOTIFICATIONS_ENABLED is true' });
  }
  if (environment.NOTIFICATIONS_WHATSAPP_ENABLED) {
    if (!environment.NOTIFICATIONS_ENABLED) {
      context.addIssue({ code: 'custom', path: ['NOTIFICATIONS_ENABLED'], message: 'Required when NOTIFICATIONS_WHATSAPP_ENABLED is true' });
    }
    for (const key of ['WHATSAPP_GATEWAY_URL', 'WHATSAPP_GATEWAY_API_KEY', 'WHATSAPP_GATEWAY_COMPANY_ID'] as const) {
      if (!environment[key]) context.addIssue({ code: 'custom', path: [key], message: 'Required when NOTIFICATIONS_WHATSAPP_ENABLED is true' });
    }
  }
  if (!environment.SMTP_ENABLED) return;
  if (!environment.SMTP_HOST) {
    context.addIssue({ code: 'custom', path: ['SMTP_HOST'], message: 'Required when SMTP_ENABLED is true' });
  }
  if (!environment.SMTP_FROM_EMAIL) {
    context.addIssue({ code: 'custom', path: ['SMTP_FROM_EMAIL'], message: 'Required when SMTP_ENABLED is true' });
  }
  if (environment.SMTP_PASSWORD && !environment.SMTP_USER) {
    context.addIssue({ code: 'custom', path: ['SMTP_USER'], message: 'Required when SMTP_PASSWORD is set' });
  }
});

export type Environment = z.infer<typeof environmentSchema>;

export function loadEnvironment(source: NodeJS.ProcessEnv = process.env): Environment {
  const result = environmentSchema.safeParse(source);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'environment'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return result.data;
}

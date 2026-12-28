import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import multipart from '@fastify/multipart';
import { registerErrorHandler } from '../../common/http/error-handler.js';
import type { Environment } from '../../config/environment.js';
import { healthRoutes } from '../../domains/health/health-routes.js';
import type { Database } from '../../infrastructure/database/database.js';
import { createEmailSender } from '../../infrastructure/email/email-sender.js';
import { createWhatsAppSender } from '../../infrastructure/whatsapp/whatsapp-gateway.js';
import { AuthRepository } from '../../domains/auth/auth-repository.js';
import { AuthService } from '../../domains/auth/auth-service.js';
import { TokenService } from '../../domains/auth/token-service.js';
import { authRoutes } from '../../domains/auth/auth-routes.js';
import { MasterDataRepository } from '../../domains/master-data/master-data-repository.js';
import { masterDataRoutes } from '../../domains/master-data/master-data-routes.js';
import { CnpjLookupService } from '../../domains/master-data/cnpj-lookup-service.js';
import { PayablesRepository } from '../../domains/payables/payables-repository.js';
import { payablesRoutes } from '../../domains/payables/payables-routes.js';
import { TreasuryRepository } from '../../domains/treasury/treasury-repository.js';
import { treasuryRoutes } from '../../domains/treasury/treasury-routes.js';
import { IntelligenceRepository } from '../../domains/intelligence/intelligence-repository.js';
import { intelligenceRoutes } from '../../domains/intelligence/intelligence-routes.js';
import { UsersRepository } from '../../domains/administration/users-repository.js';
import { usersRoutes } from '../../domains/administration/users-routes.js';
import { BackupsService } from '../../domains/administration/backups-service.js';
import { backupsRoutes } from '../../domains/administration/backups-routes.js';
import { DigitalCertificateService } from '../../domains/integrations/digital-certificate-service.js';
import { digitalCertificateRoutes } from '../../domains/integrations/digital-certificate-routes.js';
import { ImportedInvoicesService } from '../../domains/intelligence/imported-invoices-service.js';
import { importedInvoicesRoutes } from '../../domains/intelligence/imported-invoices-routes.js';
import { registerDfeSync } from '../../domains/integrations/dfe-sync-scheduler.js';
import { RecipientsRepository } from '../../domains/notifications/recipients-repository.js';
import { NotificationService } from '../../domains/notifications/notification-service.js';
import { notificationRoutes } from '../../domains/notifications/notification-routes.js';
import { registerNotifications } from '../../domains/notifications/notification-scheduler.js';
import { registerOpenApi } from './openapi.js';

export interface BuildAppOptions {
  database: Database;
  environment: Environment;
  logger?: FastifyServerOptions['logger'];
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: options.logger ?? {
      level: options.environment.LOG_LEVEL,
      ...(options.environment.NODE_ENV === 'development'
        ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
        : {}),
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'password',
          '*.password',
          'token',
          '*.token',
        ],
        censor: '[REDACTED]',
      },
    },
    requestIdHeader: 'x-request-id',
  });

  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (origin) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
      reply.header('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
      reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With, X-Request-Id');
    }
    if (request.method === 'OPTIONS') {
      return reply.code(204).send();
    }
  });

  registerErrorHandler(app);
  void app.register(multipart, {
    limits: {
      files: 1,
      fileSize: options.environment.ATTACHMENT_MAX_FILE_SIZE_BYTES,
    },
  });
  registerOpenApi(app);
  app.decorateRequest('authUser', null);
  app.decorateRequest('authSessionId', null);
  void app.register(healthRoutes, { prefix: '/health', database: options.database });
  const authRepository = new AuthRepository(options.database);
  const tokenService = new TokenService(options.environment);
  const authService = new AuthService(authRepository, tokenService, createEmailSender(options.environment));
  void app.register(authRoutes, {
    prefix: '/auth', repository: authRepository, service: authService, tokens: tokenService,
  });
  void app.register(masterDataRoutes, {
    prefix: '/api/v1', authRepository, tokenService,
    repository: new MasterDataRepository(options.database),
    cnpjLookupService: new CnpjLookupService(options.environment.CNPJ_LOOKUP_BASE_URL),
  });
  const payablesRepository = new PayablesRepository(options.database);
  registerDfeSync(app, options.database, payablesRepository, options.environment);
  const notificationService = new NotificationService(options.database, createEmailSender(options.environment), app.log, createWhatsAppSender(options.environment), {
    daily: options.environment.WHATSAPP_TEMPLATE_DAILY, weekly: options.environment.WHATSAPP_TEMPLATE_WEEKLY, language: options.environment.WHATSAPP_TEMPLATE_LANG,
  });
  registerNotifications(app, notificationService, options.environment);
  void app.register(notificationRoutes, {
    prefix: '/api/v1', authRepository, tokenService,
    recipients: new RecipientsRepository(options.database), service: notificationService,
  });
  void app.register(payablesRoutes, {
    prefix: '/api/v1', authRepository, tokenService,
    repository: payablesRepository,
    attachmentStorageRoot: options.environment.ATTACHMENT_STORAGE_ROOT,
  });
  void app.register(treasuryRoutes, {
    prefix: '/api/v1', authRepository, tokenService,
    repository: new TreasuryRepository(options.database),
  });
  void app.register(intelligenceRoutes, {
    prefix: '/api/v1', authRepository, tokenService,
    repository: new IntelligenceRepository(options.database),
  });
  void app.register(importedInvoicesRoutes, {
    prefix: '/api/v1', authRepository, tokenService,
    service: new ImportedInvoicesService(options.database, {
      maxNotes: options.environment.XML_EXPORT_MAX_NOTES,
      maxBytes: options.environment.XML_EXPORT_MAX_BYTES,
      retentionHours: options.environment.XML_EXPORT_RETENTION_HOURS,
    }),
  });
  void app.register(usersRoutes, {
    prefix: '/api/v1', authRepository, authService, tokenService,
    repository: new UsersRepository(options.database),
  });
  void app.register(backupsRoutes, {
    prefix: '/api/v1', authRepository, tokenService,
    service: new BackupsService(
      options.database,
      options.environment.BACKUP_DIRECTORY,
      options.environment.BACKUP_SCRIPT_PATH,
      options.environment.BACKUP_SCRIPT_USE_SUDO,
    ),
  });
  void app.register(digitalCertificateRoutes, {
    prefix: '/api/v1', authRepository, tokenService,
    service: new DigitalCertificateService(options.database, options.environment.CERTIFICATE_ENCRYPTION_KEY),
  });

  app.addHook('onClose', async () => {
    await options.database.close();
  });

  return app;
}

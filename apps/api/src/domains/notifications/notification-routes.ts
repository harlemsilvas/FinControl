import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApplicationError } from '../../common/errors/application-error.js';
import { todaySaoPaulo } from '../../common/date/today.js';
import { createAuthenticate, requirePermission } from '../auth/auth-context.js';
import type { AuthRepository } from '../auth/auth-repository.js';
import type { TokenService } from '../auth/token-service.js';
import { weekStart } from './notification-schedule.js';
import type { NotificationService } from './notification-service.js';
import type { RecipientInput, RecipientsRepository } from './recipients-repository.js';

interface Options { authRepository: AuthRepository; tokenService: TokenService; recipients: RecipientsRepository; service: NotificationService }

const emptyToNull = (value: unknown): unknown => (typeof value === 'string' && value.trim() === '' ? null : value);
const recipientCreate = z.object({
  companyId: z.preprocess(emptyToNull, z.uuid().nullable()).optional(),
  fullName: z.string().trim().min(2).max(160),
  email: z.preprocess(emptyToNull, z.email().max(255).transform((value) => value.toLowerCase()).nullable()).optional(),
  whatsappNumber: z.preprocess(emptyToNull, z.string().trim().max(25).nullable()).optional(),
  receiveDaily: z.boolean().optional(),
  receiveWeekly: z.boolean().optional(),
  isActive: z.boolean().optional(),
}) satisfies z.ZodType<RecipientInput>;
const recipientUpdate = recipientCreate.partial().refine((value) => Object.keys(value).length > 0, 'At least one field is required') satisfies z.ZodType<Partial<RecipientInput>>;
const id = z.object({ id: z.uuid() });
const preview = z.object({ recipientId: z.uuid(), date: z.iso.date().optional() });
const send = z.object({ recipientId: z.uuid(), date: z.iso.date().optional() });

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApplicationError({
    code: 'VALIDATION_ERROR', message: 'Invalid request data', statusCode: 400,
    details: result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
  });
  return result.data;
}

export function notificationRoutes(app: FastifyInstance, options: Options): Promise<void> {
  const authenticate = createAuthenticate(options.authRepository, options.tokenService);
  const manage = requirePermission('NOTIFICATION_MANAGE');
  const guard = { preHandler: [authenticate, manage] };
  const userId = (request: { authUser?: { id: string } | null }): string => request.authUser!.id;

  app.get('/notification-recipients', guard, async () => ({ data: await options.recipients.list() }));
  app.post('/notification-recipients', guard, async (request, reply) => reply.code(201).send(await options.recipients.create(parse(recipientCreate, request.body), userId(request))));
  app.patch('/notification-recipients/:id', guard, async (request) => options.recipients.update(parse(id, request.params).id, parse(recipientUpdate, request.body), userId(request)));
  app.delete('/notification-recipients/:id', guard, async (request, reply) => {
    await options.recipients.remove(parse(id, request.params).id, userId(request));
    return reply.code(204).send();
  });
  app.get('/notifications/daily/preview', guard, async (request) => {
    const query = parse(preview, request.query);
    const result = await options.service.preview(query.recipientId, query.date ?? todaySaoPaulo());
    return { recipient: result.recipientName, subject: result.message.subject, text: result.message.text, itemsCount: result.digest.items.length, overdueCount: result.digest.overdueCount, whatsapp: result.whatsapp };
  });
  app.post('/notifications/daily/send', guard, async (request) => {
    if (!options.service.enabled) throw new ApplicationError({ code: 'EMAIL_DISABLED', message: 'Nenhum canal de envio (e-mail/WhatsApp) está habilitado no servidor.', statusCode: 409 });
    const body = parse(send, request.body);
    return options.service.runDaily(body.date ?? todaySaoPaulo(), { recipientId: body.recipientId, force: true });
  });
  // Resumo semanal: a data (opcional) e normalizada para a segunda-feira da semana; sem data, a semana atual.
  app.get('/notifications/weekly/preview', guard, async (request) => {
    const query = parse(preview, request.query);
    const result = await options.service.previewWeekly(query.recipientId, weekStart(query.date ?? todaySaoPaulo()));
    return { recipient: result.recipientName, subject: result.message.subject, text: result.message.text, itemsCount: result.digest.items.length, overdueCount: result.digest.overdueCount, whatsapp: result.whatsapp };
  });
  app.post('/notifications/weekly/send', guard, async (request) => {
    if (!options.service.enabled) throw new ApplicationError({ code: 'EMAIL_DISABLED', message: 'Nenhum canal de envio (e-mail/WhatsApp) está habilitado no servidor.', statusCode: 409 });
    const body = parse(send, request.body);
    return options.service.runWeekly(weekStart(body.date ?? todaySaoPaulo()), { recipientId: body.recipientId, force: true });
  });
  return Promise.resolve();
}

import { randomUUID } from 'node:crypto';
import type { Database } from '../../infrastructure/database/database.js';
import type { EmailSender } from '../../infrastructure/email/email-sender.js';
import { DisabledWhatsAppSender, type WhatsAppSender } from '../../infrastructure/whatsapp/whatsapp-gateway.js';
import { renderDailyDigest, renderWeeklySummary, whatsappDailyVariables, whatsappWeeklyVariables, type RenderedMessage } from './digest-renderer.js';
import { isEmptyDigest, loadDueDigest, type DueDigest } from './due-digest.js';
import { dailyRangeEnd, weeklyRangeEnd } from './notification-schedule.js';

export interface DailyRunSummary { sent: number; skipped: number; failed: number; alreadySent: number }
// whatsapp: so aparece quando o canal esta ligado. "sent" = aceito pelo gateway (a entrega pela Meta e assincrona).
export interface RunSummary extends DailyRunSummary { whatsapp?: DailyRunSummary }
interface LoggerLike { info(object: object, message: string): void; error(object: object, message: string): void }
interface Recipient { id: string; companyId: string | null; fullName: string; email: string | null; whatsappNumber: string | null }
export interface WhatsAppPreview { template: string; variables: string[] }
export interface DailyPreview { digest: DueDigest; message: RenderedMessage; whatsapp: WhatsAppPreview | null }
export interface WhatsAppTemplates { daily: string; weekly: string; language: string }

type Channel = 'EMAIL' | 'WHATSAPP';
const DEFAULT_TEMPLATES: WhatsAppTemplates = { daily: 'fincontrol_vencimentos_dia', weekly: 'fincontrol_resumo_semana', language: 'pt_BR' };

// Cada tipo de aviso: como registrar o envio, qual flag do destinatario o liga, qual o periodo e como montar a mensagem.
// As colunas vem destas tabelas fixas (nunca de entrada externa).
interface NoticeKind {
  type: 'DAILY_DUE' | 'WEEKLY_SUMMARY';
  flagColumn: 'receive_daily' | 'receive_weekly';
  rangeEnd: (referenceDate: string) => string;
  render: (digest: DueDigest, recipientName: string) => RenderedMessage;
  whatsappVariables: (digest: DueDigest, recipientName: string) => string[];
  whatsappTemplate: (templates: WhatsAppTemplates) => string;
  logMessage: string;
}
const DAILY: NoticeKind = {
  type: 'DAILY_DUE', flagColumn: 'receive_daily', rangeEnd: dailyRangeEnd, render: renderDailyDigest,
  whatsappVariables: whatsappDailyVariables, whatsappTemplate: (templates) => templates.daily, logMessage: 'Avisos de vencimento processados',
};
const WEEKLY: NoticeKind = {
  type: 'WEEKLY_SUMMARY', flagColumn: 'receive_weekly', rangeEnd: weeklyRangeEnd, render: renderWeeklySummary,
  whatsappVariables: whatsappWeeklyVariables, whatsappTemplate: (templates) => templates.weekly, logMessage: 'Resumos semanais processados',
};

interface DeliverContext { kind: NoticeKind; referenceDate: string; force: boolean }
// Um canal de envio. contactColumn decide quem e destinatario do canal; deliver devolve o id do provedor (ou null).
interface ChannelDriver {
  channel: Channel;
  contactColumn: 'email' | 'whatsapp_number';
  enabled: boolean;
  deliver(recipient: Recipient, digest: DueDigest, context: DeliverContext): Promise<string | null>;
}

const emptySummary = (): DailyRunSummary => ({ sent: 0, skipped: 0, failed: 0, alreadySent: 0 });

export class NotificationService {
  constructor(
    private readonly database: Database,
    private readonly email: EmailSender,
    private readonly logger: LoggerLike,
    private readonly whatsapp: WhatsAppSender = new DisabledWhatsAppSender(),
    private readonly templates: WhatsAppTemplates = DEFAULT_TEMPLATES,
  ) {}

  // Algum canal de envio esta ligado (e-mail e/ou WhatsApp).
  get enabled(): boolean { return this.email.enabled || this.whatsapp.enabled; }

  preview(recipientId: string, referenceDate: string): Promise<DailyPreview & { recipientName: string }> {
    return this.previewOf(DAILY, recipientId, referenceDate);
  }

  // referenceDate = segunda-feira da semana.
  previewWeekly(recipientId: string, monday: string): Promise<DailyPreview & { recipientName: string }> {
    return this.previewOf(WEEKLY, recipientId, monday);
  }

  private async previewOf(kind: NoticeKind, recipientId: string, referenceDate: string): Promise<DailyPreview & { recipientName: string }> {
    const recipient = (await this.recipients(undefined, recipientId))[0];
    if (!recipient) throw new Error('Destinatário sem contato (e-mail ou WhatsApp) ou inativo.');
    const digest = await loadDueDigest(this.database, recipient.companyId, referenceDate, kind.rangeEnd(referenceDate));
    const whatsapp = this.whatsapp.enabled && recipient.whatsappNumber
      ? { template: kind.whatsappTemplate(this.templates), variables: kind.whatsappVariables(digest, recipient.fullName) }
      : null;
    return { digest, message: kind.render(digest, recipient.fullName), whatsapp, recipientName: recipient.fullName };
  }

  // force=true (envio manual) reenvia mesmo se o aviso do dia ja saiu; o agendador nunca forca.
  runDaily(referenceDate: string, options: { recipientId?: string; force?: boolean } = {}): Promise<RunSummary> {
    return this.run(DAILY, referenceDate, options);
  }

  // Resumo da semana; referenceDate = segunda-feira. Mesmas regras de idempotencia do aviso diario.
  runWeekly(monday: string, options: { recipientId?: string; force?: boolean } = {}): Promise<RunSummary> {
    return this.run(WEEKLY, monday, options);
  }

  private async run(kind: NoticeKind, referenceDate: string, options: { recipientId?: string; force?: boolean }): Promise<RunSummary> {
    const emailSummary = await this.runChannel(this.emailDriver(), kind, referenceDate, options);
    if (!this.whatsapp.enabled) return emailSummary;
    // Canais independentes: falha de um nao impede o outro (cada destinatario/canal tem o proprio registro de envio).
    return { ...emailSummary, whatsapp: await this.runChannel(this.whatsappDriver(), kind, referenceDate, options) };
  }

  private emailDriver(): ChannelDriver {
    return {
      channel: 'EMAIL', contactColumn: 'email', enabled: this.email.enabled,
      deliver: async (recipient, digest, { kind }): Promise<string | null> => {
        const message = kind.render(digest, recipient.fullName);
        const result = await this.email.send({ to: recipient.email as string, recipientName: recipient.fullName, subject: message.subject, text: message.text, html: message.html });
        return result.providerMessageId;
      },
    };
  }

  private whatsappDriver(): ChannelDriver {
    return {
      channel: 'WHATSAPP', contactColumn: 'whatsapp_number', enabled: this.whatsapp.enabled,
      deliver: async (recipient, digest, { kind, referenceDate, force }): Promise<string | null> => {
        // Chave estavel por envio logico: o reenvio automatico (FAILED) repete a chave e o gateway nao duplica.
        // No envio manual a chave e nova, senao o gateway trataria como duplicata e nao enviaria.
        const idempotencyKey = `fincontrol:${kind.type}:${recipient.id}:${referenceDate}${force ? `:manual:${randomUUID()}` : ''}`;
        const result = await this.whatsapp.sendTemplate({
          to: recipient.whatsappNumber as string,
          template: kind.whatsappTemplate(this.templates),
          language: this.templates.language,
          variables: kind.whatsappVariables(digest, recipient.fullName),
          idempotencyKey,
        });
        return result.outboxId === null ? null : `gateway-outbox:${result.outboxId}`;
      },
    };
  }

  private async runChannel(driver: ChannelDriver, kind: NoticeKind, referenceDate: string, options: { recipientId?: string; force?: boolean }): Promise<DailyRunSummary> {
    const summary = emptySummary();
    if (!driver.enabled) return summary;
    const retryable = options.force ? ['FAILED', 'SENT', 'SKIPPED'] : ['FAILED'];
    for (const recipient of await this.recipients(driver, options.recipientId, kind, Boolean(options.recipientId))) {
      const claimed = await this.database.query(`INSERT INTO integracoes.notification_dispatches (recipient_id, notification_type, channel, reference_date, status)
        VALUES ($1, $2, $3, $4, 'PENDING')
        ON CONFLICT (recipient_id, notification_type, channel, reference_date)
        DO UPDATE SET status = 'PENDING', error_message = NULL WHERE integracoes.notification_dispatches.status = ANY($5::text[])
        RETURNING id`, [recipient.id, kind.type, driver.channel, referenceDate, retryable]);
      const dispatchId = claimed.rows[0]?.id;
      if (!dispatchId) { summary.alreadySent += 1; continue; }
      try {
        const digest = await loadDueDigest(this.database, recipient.companyId, referenceDate, kind.rangeEnd(referenceDate));
        if (isEmptyDigest(digest)) {
          await this.finish(dispatchId as string, 'SKIPPED', digest, null, null);
          summary.skipped += 1;
          continue;
        }
        const providerId = await driver.deliver(recipient, digest, { kind, referenceDate, force: Boolean(options.force) });
        summary.sent += 1;
        // A mensagem ja saiu: falha ao registrar nao pode virar FAILED (o agendador reenviaria e duplicaria o aviso).
        // O registro fica PENDING, que nenhuma rodada automatica retenta.
        await this.finish(dispatchId as string, 'SENT', digest, providerId, null)
          .catch((error: unknown) => this.logger.error({ recipientId: recipient.id, channel: driver.channel, err: error instanceof Error ? error.name : 'erro' }, 'Aviso enviado, mas o registro do envio falhou'));
      } catch (error) {
        const reason = (error instanceof Error ? error.message : 'erro').slice(0, 300);
        this.logger.error({ recipientId: recipient.id, channel: driver.channel, err: error instanceof Error ? error.name : 'erro' }, 'Aviso de vencimento falhou');
        await this.finish(dispatchId as string, 'FAILED', null, null, reason).catch(() => undefined);
        summary.failed += 1;
      }
    }
    if (summary.sent + summary.failed > 0) this.logger.info({ referenceDate, channel: driver.channel, summary }, kind.logMessage);
    return summary;
  }

  private async finish(id: string, status: 'SENT' | 'SKIPPED' | 'FAILED', digest: DueDigest | null, providerId: string | null, error: string | null): Promise<void> {
    const total = digest ? digest.items.reduce((sum, item) => sum + item.openBalance, 0) : 0;
    await this.database.query(`UPDATE integracoes.notification_dispatches SET status = $2::varchar, items_count = $3, total_amount = $4,
      provider_message_id = $5, error_message = $6, sent_at = CASE WHEN $2::varchar = 'SENT' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id = $1`,
    [id, status, digest?.items.length ?? 0, total.toFixed(2), providerId, error]);
  }

  // Sem driver (previa): qualquer destinatario ativo com e-mail OU WhatsApp. Com driver: so quem tem o contato do canal
  // e marcou o aviso (a menos que seja um envio dirigido a um destinatario, que ignora a marcacao).
  private async recipients(driver: ChannelDriver | undefined, recipientId: string | undefined, kind?: NoticeKind, ignoreFlag = true): Promise<Recipient[]> {
    const contact = driver ? `${driver.contactColumn} IS NOT NULL` : '(email IS NOT NULL OR whatsapp_number IS NOT NULL)';
    const flag = kind ? `($1::boolean OR ${kind.flagColumn})` : '$1::boolean';
    const result = await this.database.query(`SELECT id, company_id, full_name, email, whatsapp_number FROM integracoes.notification_recipients
      WHERE deleted_at IS NULL AND is_active AND ${contact} AND ${flag} AND ($2::uuid IS NULL OR id = $2::uuid)
      ORDER BY full_name`, [ignoreFlag, recipientId ?? null]);
    return result.rows.map((row) => ({
      id: String(row.id), companyId: (row.company_id as string | null) ?? null, fullName: String(row.full_name),
      email: (row.email as string | null) ?? null, whatsappNumber: (row.whatsapp_number as string | null) ?? null,
    }));
  }
}

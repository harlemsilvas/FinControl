import type { Database } from '../../infrastructure/database/database.js';
import type { EmailSender } from '../../infrastructure/email/email-sender.js';
import { renderDailyDigest, type RenderedMessage } from './digest-renderer.js';
import { isEmptyDigest, loadDueDigest, type DueDigest } from './due-digest.js';
import { dailyRangeEnd } from './notification-schedule.js';

export interface DailyRunSummary { sent: number; skipped: number; failed: number; alreadySent: number }
interface LoggerLike { info(object: object, message: string): void; error(object: object, message: string): void }
interface DailyRecipient { id: string; companyId: string | null; fullName: string; email: string }
export interface DailyPreview { digest: DueDigest; message: RenderedMessage }

const TYPE = 'DAILY_DUE';
const CHANNEL = 'EMAIL';

export class NotificationService {
  constructor(private readonly database: Database, private readonly email: EmailSender, private readonly logger: LoggerLike) {}

  get enabled(): boolean { return this.email.enabled; }

  async preview(recipientId: string, referenceDate: string): Promise<DailyPreview & { recipientName: string }> {
    const recipient = (await this.recipients(recipientId, true))[0];
    if (!recipient) throw new Error('Destinatário sem e-mail ou inativo.');
    const digest = await loadDueDigest(this.database, recipient.companyId, referenceDate, dailyRangeEnd(referenceDate));
    return { digest, message: renderDailyDigest(digest, recipient.fullName), recipientName: recipient.fullName };
  }

  // force=true (envio manual) reenvia mesmo se o aviso do dia ja saiu; o agendador nunca forca.
  async runDaily(referenceDate: string, options: { recipientId?: string; force?: boolean } = {}): Promise<DailyRunSummary> {
    const summary: DailyRunSummary = { sent: 0, skipped: 0, failed: 0, alreadySent: 0 };
    if (!this.email.enabled) return summary;
    const retryable = options.force ? ['FAILED', 'SENT', 'SKIPPED'] : ['FAILED'];
    for (const recipient of await this.recipients(options.recipientId, Boolean(options.recipientId))) {
      const claimed = await this.database.query(`INSERT INTO integracoes.notification_dispatches (recipient_id, notification_type, channel, reference_date, status)
        VALUES ($1, $2, $3, $4, 'PENDING')
        ON CONFLICT (recipient_id, notification_type, channel, reference_date)
        DO UPDATE SET status = 'PENDING', error_message = NULL WHERE integracoes.notification_dispatches.status = ANY($5::text[])
        RETURNING id`, [recipient.id, TYPE, CHANNEL, referenceDate, retryable]);
      const dispatchId = claimed.rows[0]?.id;
      if (!dispatchId) { summary.alreadySent += 1; continue; }
      try {
        const digest = await loadDueDigest(this.database, recipient.companyId, referenceDate, dailyRangeEnd(referenceDate));
        if (isEmptyDigest(digest)) {
          await this.finish(dispatchId as string, 'SKIPPED', digest, null, null);
          summary.skipped += 1;
          continue;
        }
        const message = renderDailyDigest(digest, recipient.fullName);
        const result = await this.email.send({ to: recipient.email, recipientName: recipient.fullName, subject: message.subject, text: message.text, html: message.html });
        summary.sent += 1;
        // O e-mail ja saiu: falha ao registrar nao pode virar FAILED (o agendador reenviaria e duplicaria o aviso).
        // O registro fica PENDING, que nenhuma rodada automatica retenta.
        await this.finish(dispatchId as string, 'SENT', digest, result.providerMessageId, null)
          .catch((error: unknown) => this.logger.error({ recipientId: recipient.id, err: error instanceof Error ? error.name : 'erro' }, 'Aviso enviado, mas o registro do envio falhou'));
      } catch (error) {
        const reason = (error instanceof Error ? error.message : 'erro').slice(0, 300);
        this.logger.error({ recipientId: recipient.id, err: error instanceof Error ? error.name : 'erro' }, 'Aviso de vencimento falhou');
        await this.finish(dispatchId as string, 'FAILED', null, null, reason).catch(() => undefined);
        summary.failed += 1;
      }
    }
    if (summary.sent + summary.failed > 0) this.logger.info({ referenceDate, summary }, 'Avisos de vencimento processados');
    return summary;
  }

  private async finish(id: string, status: 'SENT' | 'SKIPPED' | 'FAILED', digest: DueDigest | null, providerId: string | null, error: string | null): Promise<void> {
    const total = digest ? digest.items.reduce((sum, item) => sum + item.openBalance, 0) : 0;
    await this.database.query(`UPDATE integracoes.notification_dispatches SET status = $2::varchar, items_count = $3, total_amount = $4,
      provider_message_id = $5, error_message = $6, sent_at = CASE WHEN $2::varchar = 'SENT' THEN CURRENT_TIMESTAMP ELSE NULL END WHERE id = $1`,
    [id, status, digest?.items.length ?? 0, total.toFixed(2), providerId, error]);
  }

  private async recipients(recipientId: string | undefined, ignoreDailyFlag: boolean): Promise<DailyRecipient[]> {
    const result = await this.database.query(`SELECT id, company_id, full_name, email FROM integracoes.notification_recipients
      WHERE deleted_at IS NULL AND is_active AND email IS NOT NULL AND ($1::boolean OR receive_daily) AND ($2::uuid IS NULL OR id = $2::uuid)
      ORDER BY full_name`, [ignoreDailyFlag, recipientId ?? null]);
    return result.rows.map((row) => ({ id: String(row.id), companyId: (row.company_id as string | null) ?? null, fullName: String(row.full_name), email: String(row.email) }));
  }
}

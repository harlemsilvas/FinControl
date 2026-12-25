import { ApplicationError } from '../../common/errors/application-error.js';
import type { Database } from '../../infrastructure/database/database.js';

export interface RecipientInput {
  companyId?: string | null;
  fullName: string;
  email?: string | null;
  whatsappNumber?: string | null;
  receiveDaily?: boolean;
  receiveWeekly?: boolean;
  isActive?: boolean;
}

export interface Recipient {
  id: string;
  companyId: string | null;
  companyName: string | null;
  fullName: string;
  email: string | null;
  whatsappNumber: string | null;
  receiveDaily: boolean;
  receiveWeekly: boolean;
  isActive: boolean;
}

// Guarda so digitos com DDI; 10 ou 11 digitos sao tratados como numero brasileiro (DDD + telefone).
export function normalizeWhatsapp(value: string | null | undefined): string | null {
  const digits = (value ?? '').replace(/\D/g, '');
  if (!digits) return null;
  return digits.length <= 11 ? `55${digits}` : digits;
}

const SELECT = `SELECT r.id, r.company_id, COALESCE(NULLIF(c.trade_name, ''), c.legal_name) company_name, r.full_name, r.email,
  r.whatsapp_number, r.receive_daily, r.receive_weekly, r.is_active
  FROM integracoes.notification_recipients r LEFT JOIN cadastros.companies c ON c.id = r.company_id`;

const toRecipient = (row: Record<string, unknown>): Recipient => ({
  id: String(row.id), companyId: (row.company_id as string | null) ?? null, companyName: (row.company_name as string | null) ?? null,
  fullName: String(row.full_name), email: (row.email as string | null) ?? null, whatsappNumber: (row.whatsapp_number as string | null) ?? null,
  receiveDaily: Boolean(row.receive_daily), receiveWeekly: Boolean(row.receive_weekly), isActive: Boolean(row.is_active),
});

const notFound = (): ApplicationError => new ApplicationError({ code: 'NOTIFICATION_RECIPIENT_NOT_FOUND', message: 'Destinatário não encontrado.', statusCode: 404 });
const needContact = (): ApplicationError => new ApplicationError({ code: 'VALIDATION_ERROR', message: 'Informe e-mail ou WhatsApp.', statusCode: 400 });

export class RecipientsRepository {
  constructor(private readonly database: Database) {}

  async list(): Promise<Recipient[]> {
    const result = await this.database.query(`${SELECT} WHERE r.deleted_at IS NULL ORDER BY r.full_name`);
    return result.rows.map(toRecipient);
  }

  async get(id: string): Promise<Recipient> {
    const result = await this.database.query(`${SELECT} WHERE r.id = $1 AND r.deleted_at IS NULL`, [id]);
    if (!result.rows[0]) throw notFound();
    return toRecipient(result.rows[0]);
  }

  async create(input: RecipientInput, userId: string): Promise<Recipient> {
    const email = input.email ?? null;
    const whatsapp = normalizeWhatsapp(input.whatsappNumber);
    if (!email && !whatsapp) throw needContact();
    const result = await this.database.query(`INSERT INTO integracoes.notification_recipients
      (company_id, full_name, email, whatsapp_number, receive_daily, receive_weekly, is_active, created_by, updated_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8) RETURNING id`,
      [input.companyId ?? null, input.fullName, email, whatsapp, input.receiveDaily ?? true, input.receiveWeekly ?? false, input.isActive ?? true, userId]);
    return this.get(String(result.rows[0]?.id));
  }

  async update(id: string, input: Partial<RecipientInput>, userId: string): Promise<Recipient> {
    const current = await this.get(id);
    const email = input.email === undefined ? current.email : input.email;
    const whatsapp = input.whatsappNumber === undefined ? current.whatsappNumber : normalizeWhatsapp(input.whatsappNumber);
    if (!email && !whatsapp) throw needContact();
    await this.database.query(`UPDATE integracoes.notification_recipients SET company_id = $2, full_name = $3, email = $4, whatsapp_number = $5,
      receive_daily = $6, receive_weekly = $7, is_active = $8, updated_by = $9, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [id, input.companyId === undefined ? current.companyId : input.companyId, input.fullName ?? current.fullName, email, whatsapp,
        input.receiveDaily ?? current.receiveDaily, input.receiveWeekly ?? current.receiveWeekly, input.isActive ?? current.isActive, userId]);
    return this.get(id);
  }

  async remove(id: string, userId: string): Promise<void> {
    const result = await this.database.query(`UPDATE integracoes.notification_recipients SET deleted_at = CURRENT_TIMESTAMP, deleted_by = $2, is_active = false
      WHERE id = $1 AND deleted_at IS NULL`, [id, userId]);
    if (result.rowCount === 0) throw notFound();
  }
}

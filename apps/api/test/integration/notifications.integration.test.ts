import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Database, QueryExecutor } from '../../src/infrastructure/database/database.js';
import type { EmailMessage, EmailSender } from '../../src/infrastructure/email/email-sender.js';
import type { WhatsAppSender, WhatsAppTemplateMessage } from '../../src/infrastructure/whatsapp/whatsapp-gateway.js';
import { NotificationService } from '../../src/domains/notifications/notification-service.js';
import { RecipientsRepository } from '../../src/domains/notifications/recipients-repository.js';

const suite = process.env.RUN_DATABASE_INTEGRATION === 'true' ? describe : describe.skip;
suite('Daily due notifications with real PostgreSQL', () => {
  let pool: Pool;
  let client: PoolClient;
  let database: Database;
  let userId: string;
  let companyA: string;
  let companyB: string;
  const today = '2026-12-23'; // quarta-feira
  const friday = '2026-12-25';
  const sent: EmailMessage[] = [];
  const email: EmailSender = { enabled: true, send: (message) => { sent.push(message); return Promise.resolve({ providerMessageId: `id-${sent.length}` }); } };
  const logger = { info: vi.fn(), error: vi.fn() };

  const installment = async (companyId: string, supplierId: string, categoryId: string, doc: string, dueDate: string, amount: number, status = 'OPEN'): Promise<void> => {
    const titleId = randomUUID();
    await client.query(`INSERT INTO financeiro.payable_titles(id,supplier_id,category_id,document_type_id,document_number,description,issue_date,original_amount,status_id,created_by,updated_by,company_id)
      VALUES($1,$2,$3,(SELECT id FROM cadastros.document_types WHERE code='INVOICE'),$4,'Notification test',CURRENT_DATE,$5,(SELECT id FROM financeiro.payable_title_statuses WHERE code=$6),$7,$7,$8)`,
    [titleId, supplierId, categoryId, doc, amount, status, userId, companyId]);
    await client.query(`INSERT INTO financeiro.payable_installments(payable_title_id,installment_number,installment_count,amount,due_date,payment_method_id,open_balance,status_id,created_by,updated_by)
      VALUES($1,1,1,$2,$3::date,(SELECT id FROM cadastros.payment_methods WHERE code='PIX'),$2,(SELECT id FROM financeiro.payable_installment_statuses WHERE code='OPEN'),$4,$4)`, [titleId, amount, dueDate, userId]);
  };

  beforeAll(async () => {
    pool = new Pool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), database: process.env.DB_NAME, user: process.env.DB_USER, password: process.env.DB_PASSWORD });
    client = await pool.connect();
    await client.query('BEGIN');
    const query = async <Row extends Record<string, unknown>>(sql: string, values: readonly unknown[] = []): Promise<{ rows: Row[]; rowCount: number }> => {
      const result = await client.query<Row>(sql, [...values]);
      return { rows: result.rows, rowCount: result.rowCount ?? 0 };
    };
    database = { query, transaction: async <T>(work: (tx: QueryExecutor) => Promise<T>): Promise<T> => work({ query }) } as Database;
    userId = randomUUID(); companyA = randomUUID(); companyB = randomUUID();
    const supplierId = randomUUID(), categoryId = randomUUID(), tag = randomUUID().slice(0, 8);
    await client.query(`INSERT INTO administracao.users(id,full_name,email,password_hash,is_master) VALUES($1,'Notif test',$2,'test-only',true)`, [userId, `${userId}@test.local`]);
    await client.query(`INSERT INTO cadastros.companies(id,company_type,legal_name,document_number,created_by,updated_by) VALUES($1,'MAIN','Empresa A','99999999999021',$3,$3),($2,'MAIN','Empresa B','99999999999022',$3,$3)`, [companyA, companyB, userId]);
    await client.query(`INSERT INTO cadastros.suppliers(id,supplier_type,legal_name,document_number,status_id,supplier_category_id,created_by,updated_by)
      VALUES($1,'COMPANY','Fornecedor Notif','99999999999023',(SELECT id FROM cadastros.supplier_statuses WHERE code='ACTIVE'),(SELECT id FROM cadastros.supplier_categories WHERE code='SUPPLIER'),$2,$2)`, [supplierId, userId]);
    await client.query(`INSERT INTO cadastros.financial_categories(id,code,name,nature_code,created_by,updated_by) VALUES($1,$2,'Notif test','EXPENSE',$3,$3)`, [categoryId, `n${tag}`, userId]);
    await installment(companyA, supplierId, categoryId, `A-hoje-${tag}`, today, 100);
    await installment(companyA, supplierId, categoryId, `A-vencida-${tag}`, '2026-12-13', 50);
    await installment(companyA, supplierId, categoryId, `A-quinta-${tag}`, '2026-12-24', 999);
    await installment(companyA, supplierId, categoryId, `A-cancelada-${tag}`, today, 777, 'CANCELLED');
    await installment(companyB, supplierId, categoryId, `B-hoje-${tag}`, today, 25);
    await installment(companyA, supplierId, categoryId, `A-sabado-${tag}`, '2026-12-26', 11);
    await installment(companyA, supplierId, categoryId, `A-domingo-${tag}`, '2026-12-27', 12);
    await installment(companyA, supplierId, categoryId, `A-segunda-${tag}`, '2026-12-28', 13);
  });
  afterAll(async () => {
    if (client) { await client.query('ROLLBACK'); client.release(); }
    await pool?.end();
  });

  it('migration: contato obrigatorio e WhatsApp normalizado com DDI', async () => {
    const repository = new RecipientsRepository(database);
    await expect(repository.create({ fullName: 'Sem contato' }, userId)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const created = await repository.create({ fullName: 'Zap', whatsappNumber: '(11) 98888-7777' }, userId);
    expect(created.whatsappNumber).toBe('5511988887777');
    await repository.remove(created.id, userId);
    await expect(repository.get(created.id)).rejects.toMatchObject({ code: 'NOTIFICATION_RECIPIENT_NOT_FOUND' });
  });

  it('envia por empresa/todas, ignora cancelada e futuro, e nao duplica no mesmo dia', async () => {
    const repository = new RecipientsRepository(database);
    const dirA = await repository.create({ fullName: 'Dir A', email: 'a@example.com', companyId: companyA }, userId);
    const diretoria = await repository.create({ fullName: 'Diretoria', email: 'todos@example.com' }, userId);
    await repository.create({ fullName: 'Desativado', email: 'off@example.com', isActive: false }, userId);
    const service = new NotificationService(database, email, logger);

    const first = await service.runDaily(today);
    expect(first.sent).toBe(2);
    const toA = sent.find((message) => message.to === 'a@example.com')!;
    const toAll = sent.find((message) => message.to === 'todos@example.com')!;
    expect(toA.text).toContain('A-hoje-');
    expect(toA.text).not.toContain('B-hoje-');
    expect(toA.text).not.toContain('A-quinta-');
    expect(toA.text).not.toContain('A-sabado-');
    expect(toA.text).not.toContain('A-cancelada-');
    expect(toA.subject).toMatch(/1 conta vence/);
    expect(toA.text).toContain('Em aberto e vencidas: 1 conta');
    expect(toAll.text).toContain('A-hoje-');
    expect(toAll.text).toContain('B-hoje-');
    expect(sent.some((message) => message.to === 'off@example.com')).toBe(false);

    const second = await service.runDaily(today);
    expect(second).toMatchObject({ sent: 0, alreadySent: 2 });
    expect(sent).toHaveLength(2);

    const forced = await service.runDaily(today, { recipientId: dirA.id, force: true });
    expect(forced.sent).toBe(1);
    expect(sent).toHaveLength(3);

    // Sexta: o aviso inclui sabado e domingo, mas nao a segunda.
    const onFriday = await service.runDaily(friday, { recipientId: dirA.id });
    expect(onFriday.sent).toBe(1);
    const fridayText = sent[sent.length - 1]!.text;
    expect(fridayText).toContain('A-sabado-');
    expect(fridayText).toContain('A-domingo-');
    expect(fridayText).not.toContain('A-segunda-');

    const rows = (await client.query<{ status: string; items_count: number }>(`SELECT status, items_count FROM integracoes.notification_dispatches WHERE recipient_id = ANY($1) AND reference_date = '2026-12-23' ORDER BY recipient_id`, [[dirA.id, diretoria.id]])).rows;
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.status === 'SENT')).toBe(true);
  });

  it('resumo semanal: so para quem marcou receive_weekly, cobre segunda a domingo e nao duplica', async () => {
    const repository = new RecipientsRepository(database);
    const semanal = await repository.create({ fullName: 'Semanal', email: 'semanal@example.com', companyId: companyA, receiveDaily: false, receiveWeekly: true }, userId);
    const service = new NotificationService(database, email, logger);
    const before = sent.length;

    const monday = '2026-12-21'; // semana 21/12 a 27/12
    expect(await service.runWeekly(monday)).toMatchObject({ sent: 1, alreadySent: 0 });
    expect(sent).toHaveLength(before + 1);
    const message = sent[sent.length - 1]!;
    expect(message.to).toBe('semanal@example.com');
    expect(message.subject).toContain('Resumo da semana 21/12/2026 a 27/12/2026');
    expect(message.text).toContain('Por dia');
    expect(message.text).toContain('Por fornecedor');
    expect(message.text).toContain('Fornecedor Notif');
    expect(message.text).not.toContain('B-hoje-'); // outra empresa
    expect(message.text).toContain('Em aberto e vencidas: 1 conta'); // a de 13/12, anterior a segunda

    expect(await service.runWeekly(monday)).toMatchObject({ sent: 0, alreadySent: 1 });
    expect(sent).toHaveLength(before + 1);

    const rows = (await client.query<{ notification_type: string; status: string }>(`SELECT notification_type, status FROM integracoes.notification_dispatches WHERE recipient_id = $1`, [semanal.id])).rows;
    expect(rows).toEqual([{ notification_type: 'WEEKLY_SUMMARY', status: 'SENT' }]);
    // quem so tem receive_daily nao entra no resumo semanal
    expect(sent.some((m) => m.to === 'a@example.com' && m.subject.includes('Resumo da semana'))).toBe(false);
  });

  it('canal WhatsApp: registra por canal, envia so a quem tem numero e nao duplica', async () => {
    const repository = new RecipientsRepository(database);
    const zap = await repository.create({ fullName: 'Zap Diario', whatsappNumber: '(11) 98888-0001', companyId: companyA }, userId);
    const soEmail = await repository.create({ fullName: 'So Email WA', email: 'so-email-wa@example.com', companyId: companyA }, userId);
    const calls: WhatsAppTemplateMessage[] = [];
    const whatsapp: WhatsAppSender = {
      enabled: true,
      sendTemplate: (message) => { calls.push(message); return Promise.resolve({ outboxId: String(900 + calls.length), status: 'pending', alreadyAccepted: false }); },
    };
    const service = new NotificationService(database, { enabled: false, send: (): Promise<{ providerMessageId: string | null }> => Promise.resolve({ providerMessageId: null }) }, logger, whatsapp,
      { daily: 'fincontrol_vencimentos_dia', weekly: 'fincontrol_resumo_semana', language: 'pt_BR' });

    const first = await service.runDaily(today, { recipientId: zap.id });
    expect(first.whatsapp).toMatchObject({ sent: 1, failed: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ to: '5511988880001', template: 'fincontrol_vencimentos_dia', language: 'pt_BR' });
    expect(calls[0]!.variables).toHaveLength(5);
    expect(calls[0]!.idempotencyKey).toBe(`fincontrol:DAILY_DUE:${zap.id}:${today}`);

    // Rodada automatica seguinte: ja enviado, nao repete; quem so tem e-mail nunca entra no canal.
    const again = await service.runDaily(today);
    expect(again.whatsapp).toMatchObject({ sent: 0, alreadySent: 1 });
    expect(calls).toHaveLength(1);

    const rows = (await client.query<{ channel: string; status: string; provider_message_id: string }>(
      `SELECT channel, status, provider_message_id FROM integracoes.notification_dispatches WHERE recipient_id = ANY($1) ORDER BY channel`, [[zap.id, soEmail.id]])).rows;
    expect(rows).toEqual([{ channel: 'WHATSAPP', status: 'SENT', provider_message_id: 'gateway-outbox:901' }]);
  });
});

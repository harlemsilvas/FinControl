import { describe, expect, it, vi, type Mock } from 'vitest';
import type { Database } from '../src/infrastructure/database/database.js';
import type { EmailSender } from '../src/infrastructure/email/email-sender.js';
import { NotificationService } from '../src/domains/notifications/notification-service.js';

type QueryFn = (sql: string, values?: readonly unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>;
const logger = { info: vi.fn(), error: vi.fn() };
const recipient = { id: 'r1', company_id: null, full_name: 'Diretoria', email: 'dir@example.com' };
const dueRow = { due_date: '2026-12-22', company_name: 'ABC', supplier_name: 'Forn', document_number: 'NF-1', installment_number: 1, installment_count: 1, open_balance: '100.00' };

// Responde pelas consultas na ordem em que o servico as faz.
function setup(options: { claimed?: boolean; due?: unknown[]; overdueCount?: number; sendError?: Error; enabled?: boolean } = {}): {
  service: NotificationService; send: ReturnType<typeof vi.fn>; query: Mock<QueryFn>; updates: () => unknown[][];
} {
  const query = vi.fn<QueryFn>((sql) => {
    if (sql.includes('FROM integracoes.notification_recipients')) return Promise.resolve({ rows: [recipient], rowCount: 1 });
    if (sql.includes('INSERT INTO integracoes.notification_dispatches')) return Promise.resolve(options.claimed === false ? { rows: [], rowCount: 0 } : { rows: [{ id: 'd1' }], rowCount: 1 });
    if (sql.includes('count(*)')) return Promise.resolve({ rows: [{ count: options.overdueCount ?? 0, total: '0' }], rowCount: 1 });
    if (sql.includes('LIMIT 10')) return Promise.resolve({ rows: [], rowCount: 0 });
    if (sql.includes('BETWEEN')) { const rows = options.due ?? [dueRow]; return Promise.resolve({ rows, rowCount: rows.length }); }
    return Promise.resolve({ rows: [], rowCount: 1 });
  });
  const send = vi.fn(() => options.sendError ? Promise.reject(options.sendError) : Promise.resolve({ providerMessageId: 'msg-1' }));
  const email = { enabled: options.enabled ?? true, send } as unknown as EmailSender;
  const service = new NotificationService({ query } as unknown as Database, email, logger);
  const updates = (): unknown[][] => query.mock.calls.filter(([sql]) => String(sql).startsWith('UPDATE integracoes.notification_dispatches')).map(([, values]) => values as unknown[]);
  return { service, send, query, updates };
}

describe('NotificationService.runDaily', () => {
  it('envia o aviso e marca o envio como SENT com o id do provedor', async () => {
    const { service, send, updates } = setup();
    const summary = await service.runDaily('2026-12-22');
    expect(summary).toEqual({ sent: 1, skipped: 0, failed: 0, alreadySent: 0 });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'dir@example.com', recipientName: 'Diretoria' }));
    expect(updates()[0]).toEqual(['d1', 'SENT', 1, '100.00', 'msg-1', null]);
  });

  it('nao reenvia se o aviso do dia ja foi registrado (idempotencia)', async () => {
    const { service, send } = setup({ claimed: false });
    expect(await service.runDaily('2026-12-22')).toEqual({ sent: 0, skipped: 0, failed: 0, alreadySent: 1 });
    expect(send).not.toHaveBeenCalled();
  });

  it('o agendador so retenta FAILED; o envio manual (force) reenvia tambem os ja enviados', async () => {
    const normal = setup();
    await normal.service.runDaily('2026-12-22');
    expect((normal.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO'))?.[1] as unknown[])[4]).toEqual(['FAILED']);
    const forced = setup();
    await forced.service.runDaily('2026-12-22', { recipientId: 'r1', force: true });
    expect((forced.query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO'))?.[1] as unknown[])[4]).toEqual(['FAILED', 'SENT', 'SKIPPED']);
  });

  it('sem vencimentos e sem vencidas nao envia e marca SKIPPED', async () => {
    const { service, send, updates } = setup({ due: [], overdueCount: 0 });
    expect(await service.runDaily('2026-12-22')).toEqual({ sent: 0, skipped: 1, failed: 0, alreadySent: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(updates()[0]?.[1]).toBe('SKIPPED');
  });

  it('com vencidas mas sem vencimentos no dia, ainda envia', async () => {
    const { service, send } = setup({ due: [], overdueCount: 3 });
    expect((await service.runDaily('2026-12-22')).sent).toBe(1);
    expect(send).toHaveBeenCalled();
  });

  it('falha do SMTP vira FAILED com motivo curto, sem derrubar a rodada', async () => {
    const { service, updates } = setup({ sendError: new Error('connect ECONNREFUSED') });
    expect(await service.runDaily('2026-12-22')).toEqual({ sent: 0, skipped: 0, failed: 1, alreadySent: 0 });
    expect(updates()[0]).toEqual(['d1', 'FAILED', 0, '0.00', null, 'connect ECONNREFUSED']);
  });

  it('e-mail enviado mas registro falhou: conta como enviado e nao vira FAILED (evita reenvio duplicado)', async () => {
    const { service, query, send } = setup();
    const original = query.getMockImplementation()!;
    query.mockImplementation((sql, values) => String(sql).startsWith('UPDATE integracoes.notification_dispatches') ? Promise.reject(new Error('db caiu')) : original(sql, values));
    expect(await service.runDaily('2026-12-22')).toEqual({ sent: 1, skipped: 0, failed: 0, alreadySent: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    const updates = query.mock.calls.filter(([sql]) => String(sql).startsWith('UPDATE integracoes.notification_dispatches'));
    expect(updates).toHaveLength(1);
    expect((updates[0]?.[1] as unknown[])[1]).toBe('SENT');
  });

  it('com SMTP desligado nao consulta nem registra nada', async () => {
    const { service, query } = setup({ enabled: false });
    expect(await service.runDaily('2026-12-22')).toEqual({ sent: 0, skipped: 0, failed: 0, alreadySent: 0 });
    expect(query).not.toHaveBeenCalled();
  });
});

describe('NotificationService.runWeekly', () => {
  const insert = (query: Mock<QueryFn>): unknown[] => query.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO'))?.[1] as unknown[];

  it('envia o resumo, registra como WEEKLY_SUMMARY e filtra por receive_weekly', async () => {
    const { service, send, query, updates } = setup();
    expect(await service.runWeekly('2026-12-28')).toEqual({ sent: 1, skipped: 0, failed: 0, alreadySent: 0 });
    expect(insert(query)[1]).toBe('WEEKLY_SUMMARY');
    expect(String(query.mock.calls.find(([sql]) => String(sql).includes('FROM integracoes.notification_recipients'))?.[0])).toContain('receive_weekly');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'dir@example.com', subject: expect.stringContaining('Resumo da semana 28/12/2026 a 03/01/2027') as string }));
    expect(updates()[0]).toEqual(['d1', 'SENT', 1, '100.00', 'msg-1', null]);
  });

  it('o aviso diario continua usando DAILY_DUE e receive_daily', async () => {
    const { service, query } = setup();
    await service.runDaily('2026-12-28');
    expect(insert(query)[1]).toBe('DAILY_DUE');
    expect(String(query.mock.calls.find(([sql]) => String(sql).includes('FROM integracoes.notification_recipients'))?.[0])).toContain('receive_daily');
  });

  it('nao reenvia o resumo ja registrado da semana (idempotencia)', async () => {
    const { service, send } = setup({ claimed: false });
    expect((await service.runWeekly('2026-12-28')).alreadySent).toBe(1);
    expect(send).not.toHaveBeenCalled();
  });

  it('semana sem vencimentos e sem vencidas: SKIPPED, sem e-mail', async () => {
    const { service, send, updates } = setup({ due: [], overdueCount: 0 });
    expect((await service.runWeekly('2026-12-28')).skipped).toBe(1);
    expect(send).not.toHaveBeenCalled();
    expect(updates()[0]?.[1]).toBe('SKIPPED');
  });

  it('a consulta cobre segunda a domingo', async () => {
    const { service, query } = setup();
    await service.runWeekly('2026-12-28');
    const due = query.mock.calls.find(([sql]) => String(sql).includes('BETWEEN'));
    expect(due?.[1]).toEqual([null, '2026-12-28', '2027-01-03']);
  });
});

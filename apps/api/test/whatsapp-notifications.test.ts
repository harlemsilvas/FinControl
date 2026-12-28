// Canal WhatsApp dos avisos (via gateway whatsapp-saas). Numeros, chaves e nomes abaixo sao ficticios.
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { loadEnvironment } from '../src/config/environment.js';
import type { Database } from '../src/infrastructure/database/database.js';
import { GatewayWhatsAppSender, type WhatsAppSender } from '../src/infrastructure/whatsapp/whatsapp-gateway.js';
import { whatsappDailyVariables, whatsappWeeklyVariables } from '../src/domains/notifications/digest-renderer.js';
import type { DigestItem, DueDigest } from '../src/domains/notifications/due-digest.js';
import { NotificationService } from '../src/domains/notifications/notification-service.js';

// Chave FALSA, montada em tempo de execucao (nenhum literal parecido com credencial no repositorio).
const FAKE_GATEWAY_KEY = ['fake', 'gateway', 'key', 'for', 'tests', 'only'].join('-');
const baseEnv = {
  DB_HOST: '127.0.0.1', DB_PORT: '5434', DB_NAME: 'fincontrol', DB_USER: 'fincontrol', DB_PASSWORD: 'test-password',
  AUTH_ACCESS_TOKEN_SECRET: 'test-secret-that-is-at-least-32-characters-long',
};
const whatsappEnv = {
  ...baseEnv, SMTP_ENABLED: 'true', SMTP_HOST: 'smtp.example.com', SMTP_FROM_EMAIL: 'avisos@example.com',
  NOTIFICATIONS_ENABLED: 'true', NOTIFICATIONS_WHATSAPP_ENABLED: 'true',
  WHATSAPP_GATEWAY_URL: 'http://127.0.0.1:31827/', WHATSAPP_GATEWAY_API_KEY: FAKE_GATEWAY_KEY, WHATSAPP_GATEWAY_COMPANY_ID: '7',
};

// Espera a promessa falhar e devolve o Error (sem depender de asserções de tipo).
async function failure(promise: Promise<unknown>): Promise<Error> {
  try { await promise; } catch (error) { if (error instanceof Error) return error; }
  throw new Error('esperava que a promessa falhasse com um Error');
}

describe('ambiente do canal WhatsApp', () => {
  it('vem desligado por padrao, com os nomes de template esperados', () => {
    expect(loadEnvironment(baseEnv)).toMatchObject({
      NOTIFICATIONS_WHATSAPP_ENABLED: false, WHATSAPP_TEMPLATE_DAILY: 'fincontrol_vencimentos_dia',
      WHATSAPP_TEMPLATE_WEEKLY: 'fincontrol_resumo_semana', WHATSAPP_TEMPLATE_LANG: 'pt_BR',
    });
  });

  it('ligado, exige gateway, chave e empresa', () => {
    expect(loadEnvironment(whatsappEnv)).toMatchObject({ NOTIFICATIONS_WHATSAPP_ENABLED: true, WHATSAPP_GATEWAY_COMPANY_ID: 7 });
    for (const key of ['WHATSAPP_GATEWAY_URL', 'WHATSAPP_GATEWAY_API_KEY', 'WHATSAPP_GATEWAY_COMPANY_ID']) {
      const { [key]: _removed, ...without } = whatsappEnv as Record<string, string>;
      void _removed;
      expect(() => loadEnvironment(without)).toThrow(key);
    }
  });

  it('exige NOTIFICATIONS_ENABLED e recusa chave curta ou template invalido', () => {
    expect(() => loadEnvironment({ ...whatsappEnv, NOTIFICATIONS_ENABLED: 'false' })).toThrow('NOTIFICATIONS_ENABLED');
    expect(() => loadEnvironment({ ...whatsappEnv, WHATSAPP_GATEWAY_API_KEY: 'curta' })).toThrow('WHATSAPP_GATEWAY_API_KEY');
    expect(() => loadEnvironment({ ...whatsappEnv, WHATSAPP_TEMPLATE_DAILY: 'Nome Invalido!' })).toThrow('WHATSAPP_TEMPLATE_DAILY');
  });
});

describe('GatewayWhatsAppSender', () => {
  const environment = loadEnvironment(whatsappEnv);
  const message = { to: '5511999990000', template: 'fincontrol_vencimentos_dia', language: 'pt_BR', variables: ['Ana', '28/12/2026'], idempotencyKey: 'fincontrol:DAILY_DUE:r1:2026-12-28' };
  const reply = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  afterEach(() => vi.unstubAllGlobals());

  it('envia para a rota da empresa com chave, Idempotency-Key e corpo esperados', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(reply(202, { outbox_id: '9', status: 'pending', duplicate: false })));
    vi.stubGlobal('fetch', fetchMock);
    const result = await new GatewayWhatsAppSender(environment).sendTemplate(message);

    expect(result).toEqual({ outboxId: '9', status: 'pending', alreadyAccepted: false });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:31827/api/admin/empresas/7/templates/send');
    expect(init.headers).toMatchObject({ 'x-api-key': FAKE_GATEWAY_KEY, 'idempotency-key': message.idempotencyKey });
    expect(JSON.parse(init.body as string)).toEqual({ to: message.to, template: message.template, language: 'pt_BR', variables: message.variables });
  });

  it('duplicata (202 duplicate ou 409 com outbox_id) conta como ja aceito', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(reply(202, { outbox_id: '9', status: 'sent', duplicate: true }))));
    expect(await new GatewayWhatsAppSender(environment).sendTemplate(message)).toMatchObject({ alreadyAccepted: true, status: 'sent' });
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(reply(409, { error: 'conflito', outbox_id: '9', status: 'failed' }))));
    expect(await new GatewayWhatsAppSender(environment).sendTemplate(message)).toEqual({ outboxId: '9', status: 'failed', alreadyAccepted: true });
  });

  it('outbox_id vem como texto (BIGINT do pg) ou numero: sempre vira texto; valores estranhos viram null', async () => {
    for (const [raw, expected] of [['9', '9'], [9, '9'], ['123456789012345678', '123456789012345678'], ['abc', null], [-1, null], [1.5, null], [null, null], [{}, null]] as const) {
      vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(reply(202, { outbox_id: raw, status: 'pending', duplicate: false }))));
      expect((await new GatewayWhatsAppSender(environment).sendTemplate(message)).outboxId).toBe(expected);
    }
  });

  it('409 com outbox_id TEXTO conta como ja aceito (nao vira erro)', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(reply(409, { error: 'conflito', outbox_id: '42', status: 'sent' }))));
    expect(await new GatewayWhatsAppSender(environment).sendTemplate(message)).toMatchObject({ outboxId: '42', alreadyAccepted: true });
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(reply(409, { error: 'conflito', outbox_id: 'x', status: 'sent' }))));
    await expect(new GatewayWhatsAppSender(environment).sendTemplate(message)).rejects.toThrow('respondeu 409');
  });

  it('envio anterior dead no gateway nao conta como enviado', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(reply(202, { outbox_id: '9', status: 'dead', duplicate: true }))));
    await expect(new GatewayWhatsAppSender(environment).sendTemplate(message)).rejects.toThrow('dead');
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(reply(409, { error: 'x', outbox_id: '9', status: 'dead' }))));
    await expect(new GatewayWhatsAppSender(environment).sendTemplate(message)).rejects.toThrow('dead');
  });

  it('erros do gateway (400, 403, 409 sem outbox_id, 500) falham sem vazar chave, telefone ou variaveis', async () => {
    for (const [status, body] of [[400, { error: 'variables[0] nao pode ser vazia' }], [403, { error: 'Acesso nao permitido' }], [409, { error: 'conflito' }], [500, {}]] as const) {
      vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(reply(status, body))));
      const error = await failure(new GatewayWhatsAppSender(environment).sendTemplate(message));
      expect(error.message).toContain(`respondeu ${String(status)}`);
      for (const secret of [FAKE_GATEWAY_KEY, '5511999990000', 'Ana']) expect(error.message).not.toContain(secret);
    }
  });

  it('rede fora do ar: erro sem URL nem chave', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:31827'), { name: 'TypeError' }))));
    const error = await failure(new GatewayWhatsAppSender(environment).sendTemplate(message));
    expect(error.message).toBe('Gateway WhatsApp indisponivel (TypeError)');
  });
});

describe('variaveis do template de WhatsApp', () => {
  const item = (dueDate: string, openBalance: number): DigestItem => ({ dueDate, companyName: 'ABC', supplierName: 'Forn', documentNumber: 'NF-1', installmentNumber: 1, installmentCount: 1, openBalance });
  const digest = (items: DigestItem[], extra: Partial<DueDigest> = {}): DueDigest =>
    ({ referenceDate: '2026-12-28', rangeEnd: '2026-12-28', items, overdueCount: 0, overdueTotal: 0, overdueOldest: [], ...extra });

  it('diario: nome, periodo, quantidade, total e vencidas, nesta ordem', () => {
    const variables = whatsappDailyVariables(digest([item('2026-12-28', 100), item('2026-12-28', 50.5)], { overdueCount: 2, overdueTotal: 300 }), 'Ana');
    expect(variables).toEqual(['Ana', '28/12/2026', '2 contas', 'R$ 150,50', '2 contas (R$ 300,00)']);
  });

  it('sexta (periodo de varios dias) e semana mostram o intervalo', () => {
    const range = digest([item('2026-12-25', 10)], { referenceDate: '2026-12-25', rangeEnd: '2026-12-27' });
    expect(whatsappDailyVariables(range, 'Ana')[1]).toBe('25/12/2026 a 27/12/2026');
    expect(whatsappWeeklyVariables(digest([item('2026-12-29', 10)], { rangeEnd: '2027-01-03' }), 'Ana')[1]).toBe('28/12/2026 a 03/01/2027');
  });

  it('sem vencimentos: "nenhuma conta" e total zerado; 1 conta no singular', () => {
    expect(whatsappDailyVariables(digest([], { overdueCount: 1, overdueTotal: 5 }), 'Ana')).toEqual(['Ana', '28/12/2026', 'nenhuma conta', 'R$ 0,00', '1 conta (R$ 5,00)']);
    expect(whatsappDailyVariables(digest([item('2026-12-28', 1)]), 'Ana')[2]).toBe('1 conta');
    expect(whatsappDailyVariables(digest([item('2026-12-28', 1)]), 'Ana')[4]).toBe('nenhuma');
  });

  it('nunca tem quebra de linha, tab, 4 espacos nem NBSP; nome comprido e cortado', () => {
    const variables = whatsappDailyVariables(digest([item('2026-12-28', 1234.5)]), `  Ana\n\tMaria     da   Silva ${'x'.repeat(100)}`);
    for (const value of variables) {
      expect(value).not.toMatch(/[\n\r\t\u00a0]/);
      expect(value).not.toMatch(/ {2,}/);
      expect(value.length).toBeGreaterThan(0);
      expect(value.length).toBeLessThanOrEqual(200);
    }
    expect(variables[0]!.length).toBeLessThanOrEqual(60);
    expect(variables[3]).toBe('R$ 1.234,50');
  });
});

describe('NotificationService com o canal WhatsApp', () => {
  type QueryFn = (sql: string, values?: readonly unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>;
  const logger = { info: vi.fn(), error: vi.fn() };
  const person = { id: 'r1', company_id: null, full_name: 'Diretoria', email: 'dir@example.com', whatsapp_number: '5511999990000' };
  const dueRow = { due_date: '2026-12-28', company_name: 'ABC', supplier_name: 'Forn', document_number: 'NF-1', installment_number: 1, installment_count: 1, open_balance: '100.00' };

  function setup(options: { whatsapp?: WhatsAppSender | null; sendError?: Error; emailError?: Error; recipients?: unknown[]; due?: unknown[] } = {}): {
    service: NotificationService; query: Mock<QueryFn>; emailSend: Mock; sendTemplate: Mock; dispatches: () => unknown[][]; updates: () => unknown[][];
  } {
    const query = vi.fn<QueryFn>((sql, values) => {
      if (sql.includes('FROM integracoes.notification_recipients')) {
        const wantsWhatsApp = sql.includes('whatsapp_number IS NOT NULL') && !sql.includes('email IS NOT NULL');
        const wantsEmail = sql.includes('email IS NOT NULL') && !sql.includes('whatsapp_number IS NOT NULL');
        const rows = (options.recipients ?? [person]).filter((row) => {
          const r = row as typeof person;
          return wantsWhatsApp ? Boolean(r.whatsapp_number) : wantsEmail ? Boolean(r.email) : true;
        });
        void values;
        return Promise.resolve({ rows, rowCount: rows.length });
      }
      if (sql.includes('INSERT INTO integracoes.notification_dispatches')) return Promise.resolve({ rows: [{ id: `d-${String(values?.[2])}` }], rowCount: 1 });
      if (sql.includes('count(*)')) return Promise.resolve({ rows: [{ count: 0, total: '0' }], rowCount: 1 });
      if (sql.includes('LIMIT 10')) return Promise.resolve({ rows: [], rowCount: 0 });
      if (sql.includes('BETWEEN')) { const rows = options.due ?? [dueRow]; return Promise.resolve({ rows, rowCount: rows.length }); }
      return Promise.resolve({ rows: [], rowCount: 1 });
    });
    const emailSend = vi.fn(() => options.emailError ? Promise.reject(options.emailError) : Promise.resolve({ providerMessageId: 'msg-1' }));
    const sendTemplate = vi.fn(() => options.sendError ? Promise.reject(options.sendError) : Promise.resolve({ outboxId: '77', status: 'pending', alreadyAccepted: false }));
    const whatsapp = options.whatsapp === null ? undefined : (options.whatsapp ?? ({ enabled: true, sendTemplate }));
    const service = new NotificationService({ query } as unknown as Database, { enabled: true, send: emailSend }, logger, whatsapp,
      { daily: 'fincontrol_vencimentos_dia', weekly: 'fincontrol_resumo_semana', language: 'pt_BR' });
    const dispatches = (): unknown[][] => query.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO integracoes.notification_dispatches')).map(([, values]) => values as unknown[]);
    const updates = (): unknown[][] => query.mock.calls.filter(([sql]) => String(sql).startsWith('UPDATE integracoes.notification_dispatches')).map(([, values]) => values as unknown[]);
    return { service, query, emailSend, sendTemplate, dispatches, updates };
  }

  it('envia e-mail e WhatsApp, cada um com o proprio registro de envio (canal)', async () => {
    const { service, emailSend, sendTemplate, dispatches, updates } = setup();
    const summary = await service.runDaily('2026-12-28');

    expect(summary).toEqual({ sent: 1, skipped: 0, failed: 0, alreadySent: 0, whatsapp: { sent: 1, skipped: 0, failed: 0, alreadySent: 0 } });
    expect(emailSend).toHaveBeenCalledTimes(1);
    expect(dispatches().map((values) => values[2]).sort()).toEqual(['EMAIL', 'WHATSAPP']);
    expect(sendTemplate).toHaveBeenCalledWith(expect.objectContaining({
      to: '5511999990000', template: 'fincontrol_vencimentos_dia', language: 'pt_BR',
      variables: ['Diretoria', '28/12/2026', '1 conta', 'R$ 100,00', 'nenhuma'],
    }));
    expect(updates().find((values) => values[0] === 'd-WHATSAPP')).toEqual(['d-WHATSAPP', 'SENT', 1, '100.00', 'gateway-outbox:77', null]);
  });

  it('o resumo semanal usa o template semanal e o tipo WEEKLY_SUMMARY', async () => {
    const { service, sendTemplate, dispatches } = setup();
    await service.runWeekly('2026-12-28');
    expect(sendTemplate).toHaveBeenCalledWith(expect.objectContaining({ template: 'fincontrol_resumo_semana' }));
    expect(dispatches().every((values) => values[1] === 'WEEKLY_SUMMARY')).toBe(true);
  });

  it('Idempotency-Key e estavel no agendador e nova no envio manual (force)', async () => {
    const auto1 = setup(); await auto1.service.runDaily('2026-12-28');
    const auto2 = setup(); await auto2.service.runDaily('2026-12-28');
    const key = (m: { sendTemplate: Mock }): string => (m.sendTemplate.mock.calls[0]?.[0] as { idempotencyKey: string }).idempotencyKey;
    expect(key(auto1)).toBe('fincontrol:DAILY_DUE:r1:2026-12-28');
    expect(key(auto2)).toBe(key(auto1));

    const manual1 = setup(); await manual1.service.runDaily('2026-12-28', { recipientId: 'r1', force: true });
    const manual2 = setup(); await manual2.service.runDaily('2026-12-28', { recipientId: 'r1', force: true });
    expect(key(manual1)).toMatch(/^fincontrol:DAILY_DUE:r1:2026-12-28:manual:[0-9a-f-]{36}$/);
    expect(key(manual2)).not.toBe(key(manual1));
  });

  it('falha do gateway vira FAILED so no WhatsApp, com motivo curto; o e-mail segue enviado', async () => {
    const { service, updates, emailSend } = setup({ sendError: new Error('Gateway WhatsApp respondeu 503: indisponivel') });
    const summary = await service.runDaily('2026-12-28');
    expect(summary.sent).toBe(1);
    expect(summary.whatsapp).toEqual({ sent: 0, skipped: 0, failed: 1, alreadySent: 0 });
    expect(emailSend).toHaveBeenCalledTimes(1);
    expect(updates().find((values) => values[0] === 'd-WHATSAPP')).toEqual(['d-WHATSAPP', 'FAILED', 0, '0.00', null, 'Gateway WhatsApp respondeu 503: indisponivel']);
  });

  it('falha do e-mail nao impede o WhatsApp', async () => {
    const { service, sendTemplate } = setup({ emailError: new Error('connect ECONNREFUSED') });
    const summary = await service.runDaily('2026-12-28');
    expect(summary.failed).toBe(1);
    expect(summary.whatsapp?.sent).toBe(1);
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });

  it('so envia por WhatsApp a quem tem numero; quem so tem e-mail nao entra', async () => {
    const onlyEmail = { id: 'r2', company_id: null, full_name: 'So e-mail', email: 'a@example.com', whatsapp_number: null };
    const { service, sendTemplate, emailSend } = setup({ recipients: [onlyEmail] });
    const summary = await service.runDaily('2026-12-28');
    expect(summary.sent).toBe(1);
    expect(emailSend).toHaveBeenCalledTimes(1);
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(summary.whatsapp).toEqual({ sent: 0, skipped: 0, failed: 0, alreadySent: 0 });
  });

  it('destinatario so com WhatsApp (sem e-mail) recebe pelo WhatsApp', async () => {
    const onlyZap = { id: 'r3', company_id: null, full_name: 'So zap', email: null, whatsapp_number: '5511988887777' };
    const { service, sendTemplate, emailSend } = setup({ recipients: [onlyZap] });
    const summary = await service.runDaily('2026-12-28');
    expect(emailSend).not.toHaveBeenCalled();
    expect(sendTemplate).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({ sent: 0, whatsapp: { sent: 1 } });
  });

  it('semana sem vencimentos e sem vencidas: SKIPPED tambem no WhatsApp', async () => {
    const { service, sendTemplate } = setup({ due: [] });
    const summary = await service.runDaily('2026-12-28');
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(summary.whatsapp?.skipped).toBe(1);
  });

  it('com o canal desligado nada muda: sem chamada ao gateway e sem a chave whatsapp no resumo', async () => {
    const { service, sendTemplate, dispatches } = setup({ whatsapp: null });
    const summary = await service.runDaily('2026-12-28');
    expect(summary).toEqual({ sent: 1, skipped: 0, failed: 0, alreadySent: 0 });
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(dispatches().map((values) => values[2])).toEqual(['EMAIL']);
  });

  it('a previa mostra template e variaveis do WhatsApp quando o canal esta ligado e ha numero', async () => {
    const on = setup();
    const preview = await on.service.preview('r1', '2026-12-28');
    expect(preview.whatsapp).toEqual({ template: 'fincontrol_vencimentos_dia', variables: ['Diretoria', '28/12/2026', '1 conta', 'R$ 100,00', 'nenhuma'] });
    const off = setup({ whatsapp: null });
    expect((await off.service.preview('r1', '2026-12-28')).whatsapp).toBeNull();
  });
});

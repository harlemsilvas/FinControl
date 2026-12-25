import { describe, expect, it } from 'vitest';
import { renderDailyDigest } from '../src/domains/notifications/digest-renderer.js';
import type { DigestItem, DueDigest } from '../src/domains/notifications/due-digest.js';

const item = (overrides: Partial<DigestItem> = {}): DigestItem => ({
  dueDate: '2026-12-22', companyName: 'ABC Center', supplierName: 'Fornecedor Um', documentNumber: 'NF-10', installmentNumber: 1, installmentCount: 3, openBalance: 1500.5, ...overrides,
});
const digest = (overrides: Partial<DueDigest> = {}): DueDigest => ({
  referenceDate: '2026-12-22', rangeEnd: '2026-12-22', items: [item(), item({ supplierName: 'Fornecedor Dois', documentNumber: 'NF-11', openBalance: 100 })],
  overdueCount: 0, overdueTotal: 0, overdueOldest: [], ...overrides,
});

describe('renderDailyDigest', () => {
  it('resume o dia no assunto e lista cada conta com valor, fornecedor e parcela', () => {
    const message = renderDailyDigest(digest(), 'Diretoria');
    expect(message.subject).toContain('22/12/2026');
    expect(message.subject).toContain('2 contas vencem');
    expect(message.subject).toMatch(/R\$\s?1\.600,50/);
    expect(message.text).toContain('Fornecedor Um · NF-10 · parcela 1/3');
    expect(message.text).toContain('Fornecedor Dois');
    expect(message.text).toContain('Olá, Diretoria.');
    expect(message.subject).not.toContain('vencida');
  });

  it('inclui o resumo das vencidas em aberto, mostrando que a lista e parcial', () => {
    const overdue = [item({ dueDate: '2026-12-01', supplierName: 'Atrasado SA', openBalance: 300 })];
    const message = renderDailyDigest(digest({ overdueCount: 14, overdueTotal: 9000, overdueOldest: overdue }), 'Ana');
    expect(message.subject).toContain('14 vencidas em aberto');
    expect(message.text).toContain('Em aberto e vencidas: 14 contas');
    expect(message.text).toContain('(as 1 mais antigas)');
    expect(message.text).toContain('01/12/2026');
    expect(message.text).toContain('Atrasado SA');
  });

  it('na sexta mostra o periodo e agrupa por data', () => {
    const message = renderDailyDigest(digest({ referenceDate: '2026-12-25', rangeEnd: '2026-12-27', items: [item({ dueDate: '2026-12-25' }), item({ dueDate: '2026-12-26' })] }), 'Ana');
    expect(message.subject).toContain('25/12/2026 a 27/12/2026');
    expect(message.text).toContain('25/12/2026 —');
    expect(message.text).toContain('26/12/2026 —');
  });

  it('sem vencimentos no dia, mas com vencidas, ainda gera aviso coerente', () => {
    const message = renderDailyDigest(digest({ items: [], overdueCount: 2, overdueTotal: 50, overdueOldest: [item()] }), 'Ana');
    expect(message.subject).toContain('Nenhuma conta vence');
    expect(message.subject).toContain('2 vencidas em aberto');
  });

  it('escapa HTML vindo de nomes de fornecedor', () => {
    const message = renderDailyDigest(digest({ items: [item({ supplierName: '<script>alert(1)</script> & Cia' })] }), 'A<b>na');
    expect(message.html).not.toContain('<script>');
    expect(message.html).toContain('&lt;script&gt;');
    expect(message.html).toContain('&amp; Cia');
    expect(message.html).toContain('A&lt;b&gt;na');
  });
});

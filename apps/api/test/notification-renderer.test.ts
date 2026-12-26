import { describe, expect, it } from 'vitest';
import { renderDailyDigest, renderWeeklySummary } from '../src/domains/notifications/digest-renderer.js';
import type { DigestItem, DueDigest } from '../src/domains/notifications/due-digest.js';

const item = (dueDate: string, supplierName: string, openBalance: number, documentNumber = 'NF-1'): DigestItem =>
  ({ dueDate, companyName: 'ABC', supplierName, documentNumber, installmentNumber: 1, installmentCount: 2, openBalance });
const digest = (items: DigestItem[], extra: Partial<DueDigest> = {}): DueDigest =>
  ({ referenceDate: '2026-12-28', rangeEnd: '2027-01-03', items, overdueCount: 0, overdueTotal: 0, overdueOldest: [], ...extra });

describe('renderWeeklySummary', () => {
  const items = [
    item('2026-12-28', 'Fornecedor B', 100), item('2026-12-28', 'Fornecedor A', 50),
    item('2026-12-30', 'Fornecedor B', 400), item('2027-01-02', 'Fornecedor C', 1000.5),
  ];

  it('mostra total por dia e por fornecedor (maior primeiro) e o assunto com o periodo', () => {
    const message = renderWeeklySummary(digest(items), 'Diretoria');
    expect(message.subject).toContain('Resumo da semana 28/12/2026 a 03/01/2027');
    expect(message.subject).toContain('4 contas vencem');
    const text = message.text;
    expect(text).toContain('Por dia');
    expect(text).toMatch(/seg 28\/12\s+R\$\s150,00\s+\(2 contas\)/);
    expect(text).toMatch(/qua 30\/12\s+R\$\s400,00\s+\(1 conta\)/);
    expect(text.indexOf('Fornecedor C')).toBeLessThan(text.indexOf('Fornecedor B'));
    expect(text.indexOf('Fornecedor B')).toBeLessThan(text.indexOf('Fornecedor A'));
    expect(text).toMatch(/Fornecedor B\s+\(2 contas\)/);
  });

  it('inclui vencidas em aberto e funciona sem vencimentos na semana', () => {
    const message = renderWeeklySummary(digest([], { overdueCount: 2, overdueTotal: 300, overdueOldest: [item('2026-12-01', 'Atrasado', 300)] }), 'Diretoria');
    expect(message.subject).toContain('Nenhuma conta vence na semana');
    expect(message.subject).toContain('2 vencidas em aberto');
    expect(message.text).not.toContain('Por dia');
    expect(message.text).toContain('Em aberto e vencidas');
    expect(message.text).toContain('Atrasado');
  });

  it('limita a lista de fornecedores e avisa quantos ficaram de fora', () => {
    const many = Array.from({ length: 45 }, (_, index) => item('2026-12-29', `Forn ${String(index).padStart(2, '0')}`, 10 + index));
    const message = renderWeeklySummary(digest(many), 'Diretoria');
    expect(message.text).toContain('... e mais 5 fornecedores');
    expect(message.text).not.toContain('Forn 00'); // os menores ficam de fora
  });

  it('escapa HTML em nomes de fornecedor', () => {
    const message = renderWeeklySummary(digest([item('2026-12-29', '<img src=x onerror=1>', 10)]), 'A & B');
    expect(message.html).not.toContain('<img');
    expect(message.html).toContain('&lt;img');
    expect(message.html).toContain('A &amp; B');
  });
});

describe('renderDailyDigest (bloco de vencidas compartilhado)', () => {
  it('continua mostrando as vencidas em aberto', () => {
    const message = renderDailyDigest(digest([item('2026-12-28', 'Forn', 10)], { rangeEnd: '2026-12-28', overdueCount: 1, overdueTotal: 5, overdueOldest: [item('2026-12-01', 'Velho', 5)] }), 'Diretoria');
    expect(message.text).toContain('Em aberto e vencidas: 1 conta');
    expect(message.text).toContain('Velho');
  });
});

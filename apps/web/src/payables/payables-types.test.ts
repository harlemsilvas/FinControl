import { describe, expect, it } from 'vitest';
import { installmentsSummary, today } from './payables-types';

describe('today', () => {
  it('usa a data de Sao Paulo, nao a de UTC', () => {
    expect(today(new Date('2026-12-22T23:30:00-03:00'))).toBe('2026-12-22');
    expect(today(new Date('2026-12-23T00:30:00Z'))).toBe('2026-12-22');
    expect(today(new Date('2026-12-23T03:00:00Z'))).toBe('2026-12-23');
  });
});

describe('installmentsSummary', () => {
  const nbsp = (text: string): string => text.replace(/\u00a0/g, ' ');

  it('mostra Unica para uma parcela', () => {
    expect(installmentsSummary([60])).toBe('Única');
  });

  it('mostra quantidade x valor quando as parcelas sao iguais', () => {
    expect(nbsp(installmentsSummary(Array<number>(12).fill(5)))).toBe('12 × R$ 5,00');
  });

  it('mostra a faixa quando os valores diferem', () => {
    expect(nbsp(installmentsSummary([5.01, 5.01, 4.98]))).toBe('3 parcelas (de R$ 4,98 a R$ 5,01)');
  });
});

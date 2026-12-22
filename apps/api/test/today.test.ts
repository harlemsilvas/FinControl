import { describe, expect, it } from 'vitest';
import { todaySaoPaulo } from '../src/common/date/today.js';

describe('todaySaoPaulo', () => {
  it('usa a data de Sao Paulo, nao a de UTC', () => {
    expect(todaySaoPaulo(new Date('2026-12-22T23:30:00-03:00'))).toBe('2026-12-22');
    expect(todaySaoPaulo(new Date('2026-12-23T00:30:00Z'))).toBe('2026-12-22');
    expect(todaySaoPaulo(new Date('2026-12-23T03:00:00Z'))).toBe('2026-12-23');
  });
});

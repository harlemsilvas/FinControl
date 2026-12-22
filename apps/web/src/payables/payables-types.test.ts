import { describe, expect, it } from 'vitest';
import { today } from './payables-types';

describe('today', () => {
  it('usa a data de Sao Paulo, nao a de UTC', () => {
    expect(today(new Date('2026-12-22T23:30:00-03:00'))).toBe('2026-12-22');
    expect(today(new Date('2026-12-23T00:30:00Z'))).toBe('2026-12-22');
    expect(today(new Date('2026-12-23T03:00:00Z'))).toBe('2026-12-23');
  });
});

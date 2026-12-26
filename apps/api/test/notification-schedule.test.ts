import { describe, expect, it } from 'vitest';
import { dailyRangeEnd, dailyRunDate, weeklyRangeEnd, weeklyRunDate, weekStart } from '../src/domains/notifications/notification-schedule.js';

const config = { timeZone: 'America/Sao_Paulo', time: '07:30', windowHours: 4 };
// Sao Paulo e UTC-3: 10:30Z = 07:30 BRT.
describe('notification schedule', () => {
  it('abre a janela as 07:30 de dia util, no fuso de Sao Paulo', () => {
    expect(dailyRunDate(new Date('2026-12-22T10:29:00Z'), config)).toBeNull(); // terca 07:29
    expect(dailyRunDate(new Date('2026-12-22T10:30:00Z'), config)).toBe('2026-12-22');
    expect(dailyRunDate(new Date('2026-12-22T13:29:00Z'), config)).toBe('2026-12-22'); // 10:29
    expect(dailyRunDate(new Date('2026-12-22T14:30:00Z'), config)).toBeNull(); // 11:30, fora da janela
  });

  it('usa a data local, nao a UTC (22h em Sao Paulo ja e o dia seguinte em UTC)', () => {
    expect(dailyRunDate(new Date('2026-12-23T01:00:00Z'), config)).toBeNull(); // terca 22:00 BRT
    expect(dailyRunDate(new Date('2026-12-22T10:30:00Z'), { ...config, windowHours: 1 })).toBe('2026-12-22');
  });

  it('nao envia no sabado nem no domingo', () => {
    expect(dailyRunDate(new Date('2026-12-26T11:00:00Z'), config)).toBeNull(); // sabado
    expect(dailyRunDate(new Date('2026-12-27T11:00:00Z'), config)).toBeNull(); // domingo
    expect(dailyRunDate(new Date('2026-12-28T11:00:00Z'), config)).toBe('2026-12-28'); // segunda
  });

  it('na sexta o aviso cobre sabado e domingo; nos outros dias, so o proprio dia', () => {
    expect(dailyRangeEnd('2026-12-25')).toBe('2026-12-27'); // sexta
    expect(dailyRangeEnd('2026-12-28')).toBe('2026-12-28'); // segunda
    expect(dailyRangeEnd('2026-12-30')).toBe('2026-12-30'); // quarta
    expect(dailyRangeEnd('2027-01-01')).toBe('2027-01-03'); // sexta, virada de ano
  });
});

describe('resumo semanal', () => {
  it('so abre na segunda-feira, na janela das 07:30, no fuso de Sao Paulo', () => {
    expect(weeklyRunDate(new Date('2026-12-28T10:29:00Z'), config)).toBeNull(); // segunda 07:29
    expect(weeklyRunDate(new Date('2026-12-28T10:30:00Z'), config)).toBe('2026-12-28');
    expect(weeklyRunDate(new Date('2026-12-28T14:30:00Z'), config)).toBeNull(); // 11:30, fora da janela
    expect(weeklyRunDate(new Date('2026-12-29T10:30:00Z'), config)).toBeNull(); // terca
    expect(weeklyRunDate(new Date('2026-12-27T11:00:00Z'), config)).toBeNull(); // domingo
  });

  it('usa a data local: segunda 22:00 em Sao Paulo (01:00Z de terca) esta fora da janela', () => {
    expect(weeklyRunDate(new Date('2026-12-29T01:00:00Z'), { ...config, windowHours: 12 })).toBeNull();
    expect(weeklyRunDate(new Date('2026-12-28T10:30:00Z'), { ...config, windowHours: 12 })).toBe('2026-12-28');
  });

  it('a semana vai de segunda a domingo (7 dias)', () => {
    expect(weeklyRangeEnd('2026-12-28')).toBe('2027-01-03'); // virada de ano
    expect(weeklyRangeEnd('2026-12-21')).toBe('2026-12-27');
  });

  it('weekStart devolve a segunda-feira da semana', () => {
    expect(weekStart('2026-12-28')).toBe('2026-12-28'); // segunda
    expect(weekStart('2026-12-30')).toBe('2026-12-28'); // quarta
    expect(weekStart('2027-01-03')).toBe('2026-12-28'); // domingo
    expect(weekStart('2026-12-25')).toBe('2026-12-21'); // sexta
  });
});

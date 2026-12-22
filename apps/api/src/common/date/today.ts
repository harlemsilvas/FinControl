const saoPauloDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Data corrente (YYYY-MM-DD) no fuso America/Sao_Paulo; toISOString() usaria UTC e viraria o dia as 21h. */
export function todaySaoPaulo(now: Date = new Date()): string {
  return saoPauloDate.format(now);
}

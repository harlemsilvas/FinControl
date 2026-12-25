import type { DigestItem, DueDigest } from './due-digest.js';

export interface RenderedMessage { subject: string; text: string; html: string }

const money = (value: number): string => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const day = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] as string);
const total = (items: DigestItem[]): number => items.reduce((sum, item) => sum + item.openBalance, 0);
const label = (item: DigestItem): string => `${item.supplierName} · ${item.documentNumber} · parcela ${item.installmentNumber}/${item.installmentCount}`;

function groupByDate(items: DigestItem[]): Map<string, DigestItem[]> {
  const groups = new Map<string, DigestItem[]>();
  for (const item of items) groups.set(item.dueDate, [...(groups.get(item.dueDate) ?? []), item]);
  return groups;
}

export function renderDailyDigest(digest: DueDigest, recipientName: string): RenderedMessage {
  const multiDay = digest.rangeEnd !== digest.referenceDate;
  const dueTotal = total(digest.items);
  const period = multiDay ? `${day(digest.referenceDate)} a ${day(digest.rangeEnd)}` : day(digest.referenceDate);
  const headline = digest.items.length === 0
    ? 'Nenhuma conta vence'
    : `${plural(digest.items.length, 'conta vence', 'contas vencem')} · ${money(dueTotal)}`;
  const overdueNote = digest.overdueCount > 0 ? ` · ${plural(digest.overdueCount, 'vencida', 'vencidas')} em aberto` : '';
  const subject = `FinControl · Vencimentos de ${period} — ${headline}${overdueNote}`;

  const lines: string[] = [`Olá, ${recipientName}.`, '', `Vencimentos de ${period}: ${headline}.`];
  const rows: string[] = [];
  for (const [date, items] of groupByDate(digest.items)) {
    lines.push('', `${day(date)} — ${money(total(items))}`);
    rows.push(`<h3 style="margin:16px 0 4px">${day(date)} — ${money(total(items))}</h3><ul style="margin:0;padding-left:18px">`);
    for (const item of items) {
      lines.push(`  - ${money(item.openBalance)}  ${label(item)}${item.companyName ? ` (${item.companyName})` : ''}`);
      rows.push(`<li><strong>${money(item.openBalance)}</strong> ${escapeHtml(label(item))}${item.companyName ? ` <span style="color:#64748b">(${escapeHtml(item.companyName)})</span>` : ''}</li>`);
    }
    rows.push('</ul>');
  }
  if (digest.overdueCount > 0) {
    const shown = digest.overdueOldest.length < digest.overdueCount ? ` (as ${digest.overdueOldest.length} mais antigas)` : '';
    lines.push('', `Em aberto e vencidas: ${plural(digest.overdueCount, 'conta', 'contas')} · ${money(digest.overdueTotal)}${shown}`);
    rows.push(`<h3 style="margin:20px 0 4px;color:#b91c1c">Em aberto e vencidas: ${plural(digest.overdueCount, 'conta', 'contas')} · ${money(digest.overdueTotal)}${shown}</h3><ul style="margin:0;padding-left:18px">`);
    for (const item of digest.overdueOldest) {
      lines.push(`  - ${day(item.dueDate)}  ${money(item.openBalance)}  ${label(item)}`);
      rows.push(`<li>${day(item.dueDate)} — <strong>${money(item.openBalance)}</strong> ${escapeHtml(label(item))}</li>`);
    }
    rows.push('</ul>');
  }
  lines.push('', 'Aviso automático do FinControl.');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a"><p>Olá, ${escapeHtml(recipientName)}.</p><p>Vencimentos de ${period}: <strong>${headline}</strong>.</p>${rows.join('')}<p style="margin-top:24px;color:#64748b;font-size:12px">Aviso automático do FinControl.</p></div>`;
  return { subject, text: lines.join('\n'), html };
}

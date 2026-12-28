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

// Bloco "Em aberto e vencidas", comum ao aviso diario e ao resumo semanal.
function overdueBlock(digest: DueDigest): { lines: string[]; rows: string[] } {
  const lines: string[] = [];
  const rows: string[] = [];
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
  return { lines, rows };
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
  const overdue = overdueBlock(digest);
  lines.push(...overdue.lines);
  rows.push(...overdue.rows);
  lines.push('', 'Aviso automático do FinControl.');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a"><p>Olá, ${escapeHtml(recipientName)}.</p><p>Vencimentos de ${period}: <strong>${headline}</strong>.</p>${rows.join('')}<p style="margin-top:24px;color:#64748b;font-size:12px">Aviso automático do FinControl.</p></div>`;
  return { subject, text: lines.join('\n'), html };
}

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const dayWithWeekday = (iso: string): string => `${WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${day(iso).slice(0, 5)}`;
const SUPPLIER_LIST_SIZE = 40;

// Resumo da semana: total por dia e total por fornecedor, mais o que ja venceu e segue em aberto.
export function renderWeeklySummary(digest: DueDigest, recipientName: string): RenderedMessage {
  const period = `${day(digest.referenceDate)} a ${day(digest.rangeEnd)}`;
  const weekTotal = total(digest.items);
  const headline = digest.items.length === 0
    ? 'Nenhuma conta vence na semana'
    : `${plural(digest.items.length, 'conta vence', 'contas vencem')} · ${money(weekTotal)}`;
  const overdueNote = digest.overdueCount > 0 ? ` · ${plural(digest.overdueCount, 'vencida', 'vencidas')} em aberto` : '';
  const subject = `FinControl · Resumo da semana ${period} — ${headline}${overdueNote}`;

  const bySupplier = new Map<string, DigestItem[]>();
  for (const item of digest.items) bySupplier.set(item.supplierName, [...(bySupplier.get(item.supplierName) ?? []), item]);
  const suppliers = [...bySupplier.entries()].map(([name, items]) => ({ name, count: items.length, sum: total(items) }))
    .sort((a, b) => b.sum - a.sum || a.name.localeCompare(b.name, 'pt-BR'));
  const shownSuppliers = suppliers.slice(0, SUPPLIER_LIST_SIZE);
  const hiddenSuppliers = suppliers.length - shownSuppliers.length;

  const lines: string[] = [`Olá, ${recipientName}.`, '', `Resumo da semana ${period}: ${headline}.`];
  const rows: string[] = [];
  if (digest.items.length > 0) {
    lines.push('', 'Por dia');
    rows.push('<h3 style="margin:16px 0 4px">Por dia</h3><ul style="margin:0;padding-left:18px">');
    for (const [date, items] of groupByDate(digest.items)) {
      lines.push(`  - ${dayWithWeekday(date)}  ${money(total(items))}  (${plural(items.length, 'conta', 'contas')})`);
      rows.push(`<li>${dayWithWeekday(date)} — <strong>${money(total(items))}</strong> <span style="color:#64748b">(${plural(items.length, 'conta', 'contas')})</span></li>`);
    }
    rows.push('</ul>');
    lines.push('', 'Por fornecedor');
    rows.push('<h3 style="margin:16px 0 4px">Por fornecedor</h3><ul style="margin:0;padding-left:18px">');
    for (const supplier of shownSuppliers) {
      lines.push(`  - ${money(supplier.sum)}  ${supplier.name}  (${plural(supplier.count, 'conta', 'contas')})`);
      rows.push(`<li><strong>${money(supplier.sum)}</strong> ${escapeHtml(supplier.name)} <span style="color:#64748b">(${plural(supplier.count, 'conta', 'contas')})</span></li>`);
    }
    if (hiddenSuppliers > 0) {
      lines.push(`  ... e mais ${plural(hiddenSuppliers, 'fornecedor', 'fornecedores')}`);
      rows.push(`<li style="color:#64748b">... e mais ${plural(hiddenSuppliers, 'fornecedor', 'fornecedores')}</li>`);
    }
    rows.push('</ul>');
  }
  const overdue = overdueBlock(digest);
  lines.push(...overdue.lines);
  rows.push(...overdue.rows);
  lines.push('', 'Aviso automático do FinControl.');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a"><p>Olá, ${escapeHtml(recipientName)}.</p><p>Resumo da semana ${period}: <strong>${headline}</strong>.</p>${rows.join('')}<p style="margin-top:24px;color:#64748b;font-size:12px">Aviso automático do FinControl.</p></div>`;
  return { subject, text: lines.join('\n'), html };
}

// WhatsApp: o template aprovado na Meta tem corpo curto e variaveis sem quebra de linha, entao so o RESUMO vai por
// aqui (o detalhe fica no e-mail). A ordem das variaveis e o contrato com o texto do template ({{1}}, {{2}}...):
//   1 nome | 2 periodo | 3 quantidade | 4 total | 5 vencidas em aberto
const oneLine = (value: string, max: number): string => value.replace(/\s+/g, ' ').trim().slice(0, max);
const countText = (count: number): string => (count === 0 ? 'nenhuma conta' : plural(count, 'conta', 'contas'));

function whatsappVariables(digest: DueDigest, recipientName: string, period: string): string[] {
  const overdue = digest.overdueCount > 0 ? `${plural(digest.overdueCount, 'conta', 'contas')} (${money(digest.overdueTotal)})` : 'nenhuma';
  return [
    oneLine(recipientName, 60) || 'tudo bem',
    period,
    countText(digest.items.length),
    money(total(digest.items)),
    overdue,
  ].map((value) => oneLine(value, 200));
}

export function whatsappDailyVariables(digest: DueDigest, recipientName: string): string[] {
  const period = digest.rangeEnd !== digest.referenceDate ? `${day(digest.referenceDate)} a ${day(digest.rangeEnd)}` : day(digest.referenceDate);
  return whatsappVariables(digest, recipientName, period);
}

export function whatsappWeeklyVariables(digest: DueDigest, recipientName: string): string[] {
  return whatsappVariables(digest, recipientName, `${day(digest.referenceDate)} a ${day(digest.rangeEnd)}`);
}

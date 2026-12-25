import type { QueryExecutor } from '../../infrastructure/database/database.js';

export interface DigestItem {
  dueDate: string;
  companyName: string;
  supplierName: string;
  documentNumber: string;
  installmentNumber: number;
  installmentCount: number;
  openBalance: number;
}

export interface DueDigest {
  referenceDate: string;
  rangeEnd: string;
  items: DigestItem[];
  overdueCount: number;
  overdueTotal: number;
  overdueOldest: DigestItem[];
}

const OVERDUE_LIST_SIZE = 10;
const itemFrom = (row: Record<string, unknown>): DigestItem => ({
  dueDate: String(row.due_date),
  companyName: (row.company_name as string | null) ?? '',
  supplierName: String(row.supplier_name),
  documentNumber: String(row.document_number),
  installmentNumber: Number(row.installment_number),
  installmentCount: Number(row.installment_count),
  openBalance: Number(row.open_balance),
});

const BASE = `FROM financeiro.payable_installments i
  JOIN financeiro.payable_titles t ON t.id = i.payable_title_id
  JOIN financeiro.payable_title_statuses ts ON ts.id = t.status_id
  JOIN cadastros.suppliers s ON s.id = t.supplier_id
  LEFT JOIN cadastros.companies company ON company.id = t.company_id
  WHERE i.deleted_at IS NULL AND t.deleted_at IS NULL AND t.is_active AND ts.code <> 'CANCELLED'
    AND i.open_balance > 0 AND ($1::uuid IS NULL OR t.company_id = $1::uuid)`;
const COLUMNS = `i.due_date::text due_date, COALESCE(NULLIF(company.trade_name, ''), company.legal_name) company_name,
  s.legal_name supplier_name, t.document_number, i.installment_number, i.installment_count, i.open_balance::text open_balance`;

// companyId nulo = todas as empresas. Vencimentos de referenceDate ate rangeEnd + resumo do que ja venceu e segue em aberto.
export async function loadDueDigest(db: QueryExecutor, companyId: string | null, referenceDate: string, rangeEnd: string): Promise<DueDigest> {
  const due = await db.query(`SELECT ${COLUMNS} ${BASE} AND i.due_date BETWEEN $2::date AND $3::date
    ORDER BY i.due_date, company.trade_name, s.legal_name, t.document_number, i.installment_number`, [companyId, referenceDate, rangeEnd]);
  const overdue = await db.query(`SELECT count(*)::int count, COALESCE(sum(i.open_balance), 0)::text total ${BASE} AND i.due_date < $2::date`, [companyId, referenceDate]);
  const oldest = await db.query(`SELECT ${COLUMNS} ${BASE} AND i.due_date < $2::date
    ORDER BY i.due_date, s.legal_name, t.document_number LIMIT ${OVERDUE_LIST_SIZE}`, [companyId, referenceDate]);
  const summary = overdue.rows[0] ?? {};
  return {
    referenceDate, rangeEnd,
    items: due.rows.map(itemFrom),
    overdueCount: Number(summary.count ?? 0),
    overdueTotal: Number(summary.total ?? 0),
    overdueOldest: oldest.rows.map(itemFrom),
  };
}

export const isEmptyDigest = (digest: DueDigest): boolean => digest.items.length === 0 && digest.overdueCount === 0;

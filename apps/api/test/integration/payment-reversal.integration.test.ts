import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PayablesRepository } from '../../src/domains/payables/payables-repository.js';
import type { Database, QueryExecutor } from '../../src/infrastructure/database/database.js';

const suite = process.env.RUN_DATABASE_INTEGRATION === 'true' ? describe : describe.skip;
suite('Payment reversal with real PostgreSQL', () => {
  let pool: Pool;
  let client: PoolClient;
  let repository: PayablesRepository;
  let userId: string;
  let bankAccountId: string;
  let installmentId: string;
  let paymentMethodId: string;
  let paymentDate: string;
  const titleId = randomUUID();

  const balanceAsOf = async (date: string): Promise<number> => Number((await client.query<{ value: string }>(
    `SELECT COALESCE(SUM(CASE direction WHEN 'IN' THEN amount WHEN 'OUT' THEN -amount END),0)::text value
     FROM tesouraria.bank_account_movements WHERE bank_account_id=$1 AND movement_date <= $2::date`, [bankAccountId, date])).rows[0]!.value);

  beforeAll(async () => {
    pool = new Pool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), database: process.env.DB_NAME, user: process.env.DB_USER, password: process.env.DB_PASSWORD });
    client = await pool.connect();
    await client.query('BEGIN');
    const query = async <Row extends Record<string, unknown>>(sql: string, values: readonly unknown[] = []): Promise<{ rows: Row[]; rowCount: number }> => {
      const result = await client.query<Row>(sql, [...values]);
      return { rows: result.rows, rowCount: result.rowCount ?? 0 };
    };
    repository = new PayablesRepository({ query, transaction: async <T>(work: (tx: QueryExecutor) => Promise<T>): Promise<T> => work({ query }) } as Database);
    userId = randomUUID();
    const supplierId = randomUUID(), companyId = randomUUID(), categoryId = randomUUID(), bankId = randomUUID();
    bankAccountId = randomUUID();
    paymentDate = (await client.query<{ value: string }>(`SELECT (CURRENT_DATE - 5)::text value`)).rows[0]!.value;
    await client.query(`INSERT INTO administracao.users(id,full_name,email,password_hash,is_master) VALUES($1,'Reversal test',$2,'test-only',true)`, [userId, `${userId}@test.local`]);
    await client.query(`INSERT INTO cadastros.companies(id,company_type,legal_name,document_number,created_by,updated_by) VALUES($1,'MAIN','Reversal test','99999999999011',$2,$2)`, [companyId, userId]);
    await client.query(`INSERT INTO cadastros.suppliers(id,supplier_type,legal_name,document_number,status_id,supplier_category_id,created_by,updated_by)
      VALUES($1,'COMPANY','Reversal test','99999999999012',(SELECT id FROM cadastros.supplier_statuses WHERE code='ACTIVE'),(SELECT id FROM cadastros.supplier_categories WHERE code='SUPPLIER'),$2,$2)`, [supplierId, userId]);
    await client.query(`INSERT INTO cadastros.financial_categories(id,code,name,nature_code,created_by,updated_by) VALUES($1,$2,'Reversal test','EXPENSE',$3,$3)`, [categoryId, titleId.slice(0, 20), userId]);
    await client.query(`INSERT INTO financeiro.payable_titles(id,supplier_id,category_id,document_type_id,document_number,description,issue_date,original_amount,status_id,created_by,updated_by,company_id)
      VALUES($1,$2,$3,(SELECT id FROM cadastros.document_types WHERE code='INVOICE'),$4,'Reversal regression',CURRENT_DATE,100,
      (SELECT id FROM financeiro.payable_title_statuses WHERE code='OPEN'),$5,$5,$6)`, [titleId, supplierId, categoryId, `reversal-test-${titleId}`, userId, companyId]);
    paymentMethodId = (await client.query<{ id: string }>(`SELECT id FROM cadastros.payment_methods WHERE code='PIX'`)).rows[0]!.id;
    installmentId = (await client.query<{ id: string }>(`INSERT INTO financeiro.payable_installments(payable_title_id,installment_number,installment_count,amount,due_date,payment_method_id,open_balance,status_id,created_by,updated_by)
      VALUES($1,1,1,100,CURRENT_DATE,$2,100,(SELECT id FROM financeiro.payable_installment_statuses WHERE code='OPEN'),$3,$3) RETURNING id`, [titleId, paymentMethodId, userId])).rows[0]!.id;
    await client.query(`INSERT INTO tesouraria.banks(id,code,name) VALUES($1,$2,'Reversal test bank')`, [bankId, titleId.slice(0, 20)]);
    await client.query(`INSERT INTO tesouraria.bank_accounts(id,company_id,bank_id,account_name,account_number,created_by,updated_by) VALUES($1,$2,$3,'Reversal test account','1234',$4,$4)`, [bankAccountId, companyId, bankId, userId]);
    await client.query(`INSERT INTO tesouraria.bank_account_movements(bank_account_id,company_id,movement_type,direction,movement_date,amount,description,is_system_generated,created_by)
      VALUES($1,$2,'CASH_BALANCE','IN',CURRENT_DATE - 30,500,'Saldo inicial',false,$3)`, [bankAccountId, companyId, userId]);
  });
  afterAll(async () => {
    if (client) { await client.query('ROLLBACK'); client.release(); }
    await pool?.end();
  });

  it('estorno herda a data da baixa, devolve o saldo e permite refazer a baixa na data original', async () => {
    const payment = await repository.addPayment({ installmentId, bankAccountId, paymentMethodId, paymentDate, principalAmount: 100 }, userId) as { id: string };
    expect(await balanceAsOf(paymentDate)).toBe(400);

    await repository.reversePayment(payment.id, 'Pagamento lançado por engano', userId);

    const movements = (await client.query<{ movement_type: string; direction: string; movement_date: string }>(
      `SELECT movement_type, direction, movement_date::text FROM tesouraria.bank_account_movements WHERE related_payment_id=$1 ORDER BY created_at, movement_type DESC`, [payment.id])).rows;
    expect(movements).toHaveLength(2);
    const reversal = movements.find((row) => row.movement_type === 'REVERSAL');
    expect(reversal).toMatchObject({ direction: 'IN', movement_date: paymentDate });
    expect(await balanceAsOf(paymentDate)).toBe(500);

    // Cenario do bug: refazer a baixa com a data original depois do estorno.
    await expect(repository.addPayment({ installmentId, bankAccountId, paymentMethodId, paymentDate, principalAmount: 100 }, userId)).resolves.toBeTruthy();
    expect(await balanceAsOf(paymentDate)).toBe(400);
  });
});

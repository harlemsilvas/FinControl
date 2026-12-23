import { describe, expect, it, vi } from 'vitest';
import type { Database, QueryExecutor } from '../src/infrastructure/database/database.js';
import { PayablesRepository, type RecurrenceInput, type TitleInput, type XmlImportInput } from '../src/domains/payables/payables-repository.js';

const validTitle: TitleInput = { companyId:'00000000-0000-0000-0000-000000000011',supplierId:'00000000-0000-0000-0000-000000000001',categoryId:'00000000-0000-0000-0000-000000000002',
  documentTypeId:'00000000-0000-0000-0000-000000000003',documentNumber:'NF-1',description:'Serviço',issueDate:'2026-07-16',
  originalAmount:100,installments:[{installmentNumber:1,installmentCount:1,amount:100,dueDate:'2026-07-30',paymentMethodId:'00000000-0000-0000-0000-000000000004'}] };
const validRecurrence: RecurrenceInput = {
  companyId: '00000000-0000-0000-0000-000000000011',
  supplierId: '00000000-0000-0000-0000-000000000001',
  categoryId: '00000000-0000-0000-0000-000000000002',
  documentTypeId: '00000000-0000-0000-0000-000000000003',
  paymentMethodId: '00000000-0000-0000-0000-000000000004',
  description: 'Aluguel da matriz',
  baseDocumentNumber: 'ALUGUEL-HRM',
  baseAmount: 2500,
  frequencyCode: 'MONTHLY',
  startDate: '2026-07-05',
  endDate: '2026-12-05',
  dueDay: 5,
  isOpenEnded: false,
  notes: 'Contrato administrativo',
};

function database(executor:QueryExecutor):Database{return {query:async(text,values)=>executor.query(text,values),checkHealth:vi.fn(),close:vi.fn(),
  transaction:async<T>(work:(tx:QueryExecutor)=>Promise<T>)=>work(executor)};}

describe('PayablesRepository business safeguards',()=>{
  it('rejects installment totals different from the calculated title total',async()=>{
    const repo=new PayablesRepository(database({query:vi.fn()}));
    await expect(repo.create({...validTitle,installments:[{...validTitle.installments[0]!,amount:99.99}]},'user-id'))
      .rejects.toMatchObject({code:'INSTALLMENT_TOTAL_MISMATCH',statusCode:400});
  });

  it('returns a duplicate warning before persisting without confirmation',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    await expect(repo.create(validTitle,'user-id')).rejects.toMatchObject({code:'POSSIBLE_DUPLICATE',statusCode:409});
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1]?.[0]).toContain('company_id=$1');
    expect(query.mock.calls[1]?.[0]).toContain('incoming.due_date=i.due_date');
  });

  it('does not warn duplicate when the same supplier and document have a different due date', async () => {
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[{id:'payable-id',document_number:'NF-1'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    await expect(repo.create(validTitle,'user-id')).resolves.toMatchObject({id:'payable-id'});
    expect(query.mock.calls[1]?.[1]).toEqual([
      validTitle.companyId,
      validTitle.supplierId,
      validTitle.documentNumber,
      null,
      [1],
      ['2026-07-30'],
    ]);
  });

  it('rejects manual payable titles when the selected company is inactive or missing', async () => {
    const query=vi.fn().mockResolvedValueOnce({rows:[],rowCount:0});
    const repo=new PayablesRepository(database({query}));
    await expect(repo.create(validTitle,'user-id')).rejects.toMatchObject({code:'INVALID_REFERENCE',statusCode:400});
    expect(query.mock.calls[0]?.[0]).toContain('FROM cadastros.companies');
  });

  it('requires explicit confirmation when a payment exceeds the open balance',async()=>{
    const query=vi.fn().mockResolvedValueOnce({rows:[{open_balance:'50.00',title_status:'OPEN',company_id:'company-id'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    await expect(repo.addPayment({installmentId:'installment',bankAccountId:'bank',paymentMethodId:'method',paymentDate:'2026-07-16',principalAmount:60},'user-id'))
      .rejects.toMatchObject({code:'OVERPAYMENT_CONFIRMATION_REQUIRED',statusCode:409});
  });

  it('lists installments eligible for individual payment settlement',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{total:'1'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{installment_id:'installment-id',payable_title_id:'title-id',company_id:'company-id',company_name:'ABC Center',supplier_name:'Fornecedor',document_number:'123',installment_number:1,installment_count:1,open_balance:'150.00',installment_status_code:'OPEN'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.listPaymentEligibleInstallments(1,20,{companyId:'company-id',status:'OPEN'}) as {data:{installmentId:string;companyName:string;openBalance:string}[];total:number};
    expect(result.total).toBe(1);
    expect(result.data[0]?.installmentId).toBe('installment-id');
    expect(result.data[0]?.companyName).toBe('ABC Center');
    expect(result.data[0]?.openBalance).toBe('150.00');
    expect(query.mock.calls[0]?.[0]).toContain('i.open_balance > 0');
    expect(query.mock.calls[0]?.[0]).toContain("WHEN i.due_date < CURRENT_DATE THEN 'OVERDUE'");
    expect(query.mock.calls[1]?.[0]).toContain('ORDER BY i.due_date ASC');
    expect(query.mock.calls[1]?.[0]).toContain("WHEN i.due_date < CURRENT_DATE THEN 'OVERDUE'");
  });

  it('filters eligible installments by payable title and installment id', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ total: '1' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ installment_id: 'installment-id', payable_title_id: 'title-id', company_id: 'company-id', supplier_name: 'Fornecedor', document_number: '123', installment_number: 1, installment_count: 1, open_balance: '150.00', installment_status_code: 'OPEN' }], rowCount: 1 });
    const repo = new PayablesRepository(database({ query }));
    await repo.listPaymentEligibleInstallments(1, 20, { payableTitleId: 'title-id', installmentId: 'installment-id' });
    expect(query.mock.calls[0]?.[0]).toContain('t.id=$1');
    expect(query.mock.calls[0]?.[0]).toContain('i.id=$2');
    expect(query.mock.calls[0]?.[1]).toEqual(['title-id', 'installment-id', 20, 0]);
  });

  it('creates a payment and an outgoing bank movement in one transaction',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{open_balance:'200.00',title_status:'OPEN',company_id:'company-id',cost_center_id:'cost-center-id',document_number:'123',document_series:'1',supplier_name:'Fornecedor',installment_number:1,installment_count:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{company_id:'company-id',account_name:'Conta Matriz'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{official_balance:'500.00'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'payment-id',payable_installment_id:'installment',bank_account_id:'bank',movement_amount:'150.00'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'movement-id',related_payment_id:'payment-id',movement_type:'PAYABLE_PAYMENT',direction:'OUT',amount:'150.00'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.addPayment({installmentId:'installment',bankAccountId:'bank',paymentMethodId:'method',paymentDate:'2026-07-22',principalAmount:150},'user-id') as {id:string;bankMovement:{id:string}};
    const movementValues=query.mock.calls[4]?.[1] as unknown[] | undefined;
    const balanceValues=query.mock.calls[2]?.[1] as unknown[] | undefined;
    expect(result.id).toBe('payment-id');
    expect(result.bankMovement.id).toBe('movement-id');
    expect(balanceValues).toEqual(['bank', '2026-07-22']);
    expect(movementValues?.[1]).toBe('company-id');
    expect(movementValues?.[2]).toBe('cost-center-id');
    expect(movementValues?.[3]).toBe('payment-id');
    expect(query.mock.calls[4]?.[0]).toContain("'PAYABLE_PAYMENT','OUT'");
  });

  it('blocks payment using a bank account from another company',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{open_balance:'200.00',title_status:'OPEN',company_id:'company-a',cost_center_id:null,document_number:'123',document_series:null,supplier_name:'Fornecedor',installment_number:1,installment_count:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{company_id:'company-b',account_name:'Conta Filial'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    await expect(repo.addPayment({installmentId:'installment',bankAccountId:'bank',paymentMethodId:'method',paymentDate:'2026-07-22',principalAmount:100},'user-id'))
      .rejects.toMatchObject({code:'PAYMENT_BANK_ACCOUNT_COMPANY_MISMATCH',statusCode:409});
  });

  it('blocks payment when official bank balance is insufficient',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{open_balance:'200.00',title_status:'OPEN',company_id:'company-id',cost_center_id:null,document_number:'123',document_series:null,supplier_name:'Fornecedor',installment_number:1,installment_count:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{company_id:'company-id',account_name:'Conta Matriz'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{official_balance:'50.00'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    await expect(repo.addPayment({installmentId:'installment',bankAccountId:'bank',paymentMethodId:'method',paymentDate:'2026-07-22',principalAmount:100},'user-id'))
      .rejects.toMatchObject({
        code:'INSUFFICIENT_BANK_BALANCE',
        statusCode:409,
        message:'Saldo insuficiente na conta bancária em 2026-07-22. Lance uma entrada com data igual ou anterior ao pagamento, ou ajuste a data real da baixa.',
      });
  });

  it('blocks paid title identity changes when protected values actually change', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'title-id',company_id:'company-id',supplier_id:'supplier-id',document_number:'NF-1',document_series:null,original_amount:'2249.56',discount_amount:'0.00',additional_amount:'0.00'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1});
    const repo=new PayablesRepository(database({query}));

    await expect(repo.updateTitle('title-id',{documentNumber:'NF-2',notes:'Ajuste solicitado'},'user-id'))
      .rejects.toMatchObject({code:'PAID_TITLE_IMMUTABLE',statusCode:409});
  });

  it('allows paid title monetary sync so open installments can be renegotiated', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'title-id',company_id:'company-id',supplier_id:'supplier-id',category_id:'old-category',document_number:'NF-1',document_series:null,description:'Conta',issue_date:'2026-08-01',original_amount:'2249.56',discount_amount:'0.00',additional_amount:'0.00',notes:null}],rowCount:1})
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'title-id',original_amount:'2252.56',notes:'Prorrogação aceita pelo fornecedor'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'audit-id'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));

    await expect(repo.updateTitle('title-id',{originalAmount:2252.56,notes:'Prorrogação aceita pelo fornecedor'},'user-id'))
      .resolves.toMatchObject({id:'title-id',originalAmount:'2252.56'});
  });

  it('allows paid title update when protected financial values are resent unchanged', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'title-id',company_id:'company-id',supplier_id:'supplier-id',category_id:'old-category',document_number:'NF-1',document_series:null,description:'Conta',issue_date:'2026-08-01',original_amount:'2249.56',discount_amount:'0.00',additional_amount:'0.00',notes:null}],rowCount:1})
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'title-id',original_amount:'2249.56',notes:'Ajuste operacional'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'audit-id'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));

    await expect(repo.updateTitle('title-id',{originalAmount:2249.56,notes:'Ajuste operacional'},'user-id'))
      .resolves.toMatchObject({id:'title-id',originalAmount:'2249.56'});
  });

  it('cancels a recurrence without touching already generated titles when the option is disabled', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: 'rec-1', status_code: 'ACTIVE' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 'rec-1', status_id: 'cancelled', is_active: false }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });
    const repo = new PayablesRepository(database({ query }));
    const result = await repo.cancelRecurrence('rec-1', { reason: 'Encerramento do contrato', cancelFutureTitles: false }, 'user-id') as { cancelledFutureTitles: number; cancelledFutureTitlesRequested: boolean };
    expect(result.cancelledFutureTitles).toBe(0);
    expect(result.cancelledFutureTitlesRequested).toBe(false);
    expect(query).toHaveBeenCalledTimes(3);
    expect(query.mock.calls[1]?.[0]).toContain("code='CANCELLED'");
  });

  it('previews future generated titles eligible for cancellation', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: 'rec-1' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ payable_title_id: 'title-1', occurrence_date: '2026-08-05', sequence_number: 2, document_number: 'ALUGUEL-HRM-20260805', document_series: null, description: 'Aluguel loja principal', status_code: 'OPEN', due_date: '2026-08-05', open_balance: '2500.00', installment_count: 1 }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });
    const repo = new PayablesRepository(database({ query }));
    const result = await repo.previewRecurrenceCancellation('rec-1', 'user-id') as { recurrenceId: string; total: number; titles: { payableTitleId: string; documentNumber: string }[] };
    expect(result.recurrenceId).toBe('rec-1');
    expect(result.total).toBe(1);
    expect(result.titles[0]?.payableTitleId).toBe('title-1');
    expect(result.titles[0]?.documentNumber).toBe('ALUGUEL-HRM-20260805');
    expect(query.mock.calls[2]?.[0]).toContain('FROM financeiro.payable_recurrence_titles');
  });

  it('revises a recurrence from a future date and creates a successor series', async () => {
    const queryMock = vi.fn(async (sql: string) => {
      if (sql.includes('FROM financeiro.payable_recurrences r')) return Promise.resolve({ rows: [{ ...validRecurrence, id: 'rec-1', company_id: validRecurrence.companyId, supplier_id: validRecurrence.supplierId, category_id: validRecurrence.categoryId, cost_center_id: null, document_type_id: validRecurrence.documentTypeId, payment_method_id: validRecurrence.paymentMethodId, payment_term_id: null, description: validRecurrence.description, base_document_number: validRecurrence.baseDocumentNumber, base_amount: '2500.00', frequency_code: validRecurrence.frequencyCode, start_date: validRecurrence.startDate, end_date: validRecurrence.endDate, max_occurrences: null, due_day: 5, generation_window_months: 6, status_code: 'ACTIVE', generated_count: '1', is_open_ended: false, next_occurrence_date: '2026-08-01', notes: validRecurrence.notes }], rowCount: 1 });
      if (sql.includes('FROM financeiro.payable_recurrence_titles rt')) return Promise.resolve({ rows: [{ payable_title_id: 'title-1' }], rowCount: 1 });
      if (sql.includes('JOIN financeiro.payable_installments i ON i.id=p.payable_installment_id')) return Promise.resolve({ rows: [], rowCount: 0 });
      if (sql.includes('UPDATE financeiro.payable_titles SET status_id')) return Promise.resolve({ rows: [{ id: 'title-1' }], rowCount: 1 });
      if (sql.includes('UPDATE financeiro.payable_installments SET status_id')) return Promise.resolve({ rows: [], rowCount: 1 });
      if (sql.includes('INSERT INTO financeiro.payable_recurrences')) return Promise.resolve({ rows: [{ id: 'rec-2', description: 'Aluguel reajustado' }], rowCount: 1 });
      return Promise.resolve({ rows: [{ ok: 1 }], rowCount: 1 });
    });
    const query = queryMock as QueryExecutor['query'];
    const repo = new PayablesRepository(database({ query }));
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-20T12:00:00.000Z'));
    let result: { previousRecurrenceId: string; recurrenceId: string; effectiveDate: string; cancelledFutureTitles: number };
    try {
      result = await repo.reviseRecurrenceFromDate('rec-1', {
        effectiveDate: '2026-08-05',
        description: 'Aluguel reajustado',
        baseAmount: 2750,
        companyId: validRecurrence.companyId,
        supplierId: validRecurrence.supplierId,
        categoryId: validRecurrence.categoryId,
        documentTypeId: validRecurrence.documentTypeId,
        paymentMethodId: validRecurrence.paymentMethodId,
        frequencyCode: validRecurrence.frequencyCode,
        dueDay: 5,
        reason: 'Reajuste anual',
        cancelFutureTitles: true,
      }, 'user-id') as { previousRecurrenceId: string; recurrenceId: string; effectiveDate: string; cancelledFutureTitles: number };
    } finally {
      vi.useRealTimers();
    }
    expect(result.previousRecurrenceId).toBe('rec-1');
    expect(result.recurrenceId).toBe('rec-2');
    expect(result.effectiveDate).toBe('2026-08-05');
    expect(result.cancelledFutureTitles).toBe(1);
    expect(queryMock.mock.calls.some(([sql]) => typeof sql === 'string' && sql.includes('UPDATE financeiro.payable_recurrences SET'))).toBe(true);
    expect(queryMock.mock.calls.some(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO financeiro.payable_recurrences'))).toBe(true);
  });

  it('keeps predecessor end date valid when revision starts on the original recurrence start date', async () => {
    const queryMock = vi.fn(async (sql: string, values?: readonly unknown[]) => {
      void values;
      if (sql.includes('FROM financeiro.payable_recurrences r')) return Promise.resolve({ rows: [{ ...validRecurrence, id: 'rec-1', company_id: validRecurrence.companyId, supplier_id: validRecurrence.supplierId, category_id: validRecurrence.categoryId, cost_center_id: null, document_type_id: validRecurrence.documentTypeId, payment_method_id: validRecurrence.paymentMethodId, payment_term_id: null, description: validRecurrence.description, base_document_number: validRecurrence.baseDocumentNumber, base_amount: '2500.00', frequency_code: validRecurrence.frequencyCode, start_date: '2026-08-01', end_date: '2026-12-25', max_occurrences: null, due_day: 1, generation_window_months: 6, status_code: 'ACTIVE', generated_count: '1', is_open_ended: false, next_occurrence_date: '2026-08-01', notes: validRecurrence.notes }], rowCount: 1 });
      if (sql.includes('FROM financeiro.payable_recurrence_titles rt')) return Promise.resolve({ rows: [], rowCount: 0 });
      if (sql.includes('INSERT INTO financeiro.payable_recurrences')) return Promise.resolve({ rows: [{ id: 'rec-2', description: 'Conta revisada' }], rowCount: 1 });
      return Promise.resolve({ rows: [{ ok: 1 }], rowCount: 1 });
    });
    const repo = new PayablesRepository(database({ query: queryMock as QueryExecutor['query'] }));
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-20T12:00:00.000Z'));
    try {
      await repo.reviseRecurrenceFromDate('rec-1', {
        effectiveDate: '2026-08-01',
        description: 'Conta revisada',
        baseAmount: 4590,
        companyId: validRecurrence.companyId,
        supplierId: validRecurrence.supplierId,
        categoryId: validRecurrence.categoryId,
        documentTypeId: validRecurrence.documentTypeId,
        paymentMethodId: validRecurrence.paymentMethodId,
        frequencyCode: validRecurrence.frequencyCode,
        dueDay: 1,
        endDate: '2028-07-27',
        maxOccurrences: 2,
        reason: 'Revisão operacional',
        cancelFutureTitles: false,
      }, 'user-id');
    } finally {
      vi.useRealTimers();
    }
    const predecessorUpdate = queryMock.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('UPDATE financeiro.payable_recurrences SET'));
    expect(predecessorUpdate?.[1]?.[1]).toBe('2026-08-01');
  });

  it('cancels future generated titles together with the recurrence when requested', async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: 'rec-1', status_code: 'ACTIVE' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ payable_title_id: 'title-1' }, { payable_title_id: 'title-2' }], rowCount: 2 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ id: 'title-1' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ id: 'title-2' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 'rec-1', status_id: 'cancelled', is_active: false }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });
    const repo = new PayablesRepository(database({ query }));
    const result = await repo.cancelRecurrence('rec-1', { reason: 'Fornecedor substituído', cancelFutureTitles: true }, 'user-id') as { cancelledFutureTitles: number; cancelledFutureTitlesRequested: boolean };
    expect(result.cancelledFutureTitles).toBe(2);
    expect(result.cancelledFutureTitlesRequested).toBe(true);
    expect(query.mock.calls[1]?.[0]).toContain('FROM financeiro.payable_recurrence_titles');
    expect(query.mock.calls[3]?.[0]).toContain('UPDATE financeiro.payable_titles SET status_id');
    expect(query.mock.calls[7]?.[0]).toContain('UPDATE financeiro.payable_titles SET status_id');
    expect(query.mock.calls.some(([sql]) => typeof sql === 'string' && sql.includes("UPDATE financeiro.payable_recurrences SET status_id=(SELECT id FROM financeiro.payable_recurrence_statuses WHERE code='CANCELLED')"))).toBe(true);
  });

  it('reverses payment, recalculates the payable and creates a compensating bank movement',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'payment-id',payable_installment_id:'installment-id',payable_title_id:'title-id',status_code:'EFFECTIVE'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[{id:'reversal-id',payment_id:'payment-id'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'movement-id',bank_account_id:'bank',company_id:'company-id',cost_center_id:null,direction:'OUT',amount:'150.00',movement_date:'2026-07-22',description:'Pagamento',reference_number:null}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[{id:'movement-reversal-id',reversal_of_movement_id:'movement-id',direction:'IN',amount:'150.00'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.reversePayment('payment-id','Pagamento duplicado','user-id') as {id:string;reversedMovements:{id:string}[]};
    const reversalValues=query.mock.calls[8]?.[1] as unknown[] | undefined;
    expect(result.id).toBe('reversal-id');
    expect(result.reversedMovements[0]?.id).toBe('movement-reversal-id');
    expect(query.mock.calls[4]?.[0]).toContain('financeiro.recalculate_installment_balance');
    expect(query.mock.calls[4]?.[1]).toEqual(['installment-id']);
    expect(query.mock.calls[5]?.[0]).toContain('financeiro.recalculate_title_status');
    expect(query.mock.calls[5]?.[1]).toEqual(['title-id']);
    expect(query.mock.calls[8]?.[0]).toContain('SELECT movement_date FROM tesouraria.bank_account_movements WHERE id=$5');
    expect(query.mock.calls[8]?.[0]).not.toContain('CURRENT_DATE');
    expect(reversalValues?.[5]).toBe('IN');
    expect(reversalValues?.[6]).toBe(150);
  });

  it('lists payments with reversal marker and operational context',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{total:'1',total_movement_amount:'403.06'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'payment-id',payment_date:'2026-07-22',movement_amount:'403.06',status_code:'REVERSED',reversal_id:'reversal-id',supplier_name:'Fornecedor',company_name:'ABC Center',document_number:'17026',installment_number:1,installment_count:1,bank_name:'Banco Teste',account_name:'Conta Matriz'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.listPayments(1,20,{companyId:'company-id',status:'REVERSED'}) as {data:{id:string;isReversed:boolean;companyName:string;movementAmount:string}[];total:number;totalMovementAmount:string};
    expect(result.total).toBe(1);
    expect(result.totalMovementAmount).toBe('403.06');
    expect(result.data[0]?.id).toBe('payment-id');
    expect(result.data[0]?.isReversed).toBe(true);
    expect(result.data[0]?.companyName).toBe('ABC Center');
    expect(result.data[0]?.movementAmount).toBe('403.06');
    expect(query.mock.calls[0]?.[0]).toContain('COALESCE(SUM(p.movement_amount),0)::text total_movement_amount');
    expect(query.mock.calls[1]?.[0]).toContain('LEFT JOIN financeiro.payment_reversals');
  });

  it('syncs open installments atomically so a saved title can be split into more parcels', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'title-id'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'inst-1',installment_number:1,amount:'213.20',due_date:'2026-08-18',payment_method_id:'payment-method-id',has_effective_payment:false}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'inst-1',installment_number:1,installment_count:2,amount:'106.60'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'inst-2',installment_number:2,installment_count:2,amount:'106.60'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{is_valid:true}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.syncInstallments('title-id',[
      {id:'inst-1',installmentNumber:1,installmentCount:2,amount:106.60,dueDate:'2026-08-18',paymentMethodId:'payment-method-id'},
      {installmentNumber:2,installmentCount:2,amount:106.60,dueDate:'2026-09-18',paymentMethodId:'payment-method-id'},
    ],'user-id') as {installments:{id:string}[]};
    expect(result.installments.map(item=>item.id)).toEqual(['inst-1','inst-2']);
    expect(query.mock.calls[2]?.[0]).toContain('UPDATE financeiro.payable_installments');
    expect(query.mock.calls[3]?.[0]).toContain('INSERT INTO financeiro.payable_installments');
    expect(query.mock.calls[4]?.[0]).toContain('validate_title_installments');
  });

  it('lists only effective payments by default and requires ALL for full audit history', async()=>{
    const defaultQuery=vi.fn()
      .mockResolvedValueOnce({rows:[{total:'0',total_movement_amount:'0'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0});
    const repo=new PayablesRepository(database({query:defaultQuery}));
    await repo.listPayments(1,20,{});
    expect(defaultQuery.mock.calls[0]?.[0]).toContain('ps.code=$1');
    const defaultParams = defaultQuery.mock.calls[0]?.[1] as unknown[] | undefined;
    expect(defaultParams?.[0]).toBe('EFFECTIVE');

    const allQuery=vi.fn()
      .mockResolvedValueOnce({rows:[{total:'0',total_movement_amount:'0'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0});
    const allRepo=new PayablesRepository(database({query:allQuery}));
    await allRepo.listPayments(1,20,{status:'ALL'});
    expect(allQuery.mock.calls[0]?.[0]).not.toContain('ps.code=$1');
    const allParams = allQuery.mock.calls[0]?.[1] as unknown[] | undefined;
    expect(allParams?.[0]).toBe(20);
  });

  it('excludes cancelled titles from broad searches unless explicitly requested', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
    const repo = new PayablesRepository(database({ query }));
    await repo.list(1, 20, { search: 'REC-20261022', recurrenceStatus: 'ALL' });
    expect(query.mock.calls[0]?.[0]).toContain("ts.code <> 'CANCELLED'");
    query.mockClear();
    await repo.list(1, 20, { status: 'CANCELLED', recurrenceStatus: 'ALL' });
    expect(query.mock.calls[0]?.[0]).not.toContain("ts.code <> 'CANCELLED'");
    expect(query.mock.calls[0]?.[1]).toEqual(['CANCELLED', 20, 0]);
  });

  it('hides terminal recurrence titles by default and exposes them through an explicit filter', async()=>{
    const defaultQuery=vi.fn()
      .mockResolvedValueOnce({rows:[{total:'0'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0});
    const repo=new PayablesRepository(database({query:defaultQuery}));
    await repo.list(1,20,{status:'OPEN'});
    expect(defaultQuery.mock.calls[0]?.[0]).toContain("recurrence.recurrence_status_code NOT IN ('CANCELLED','FINISHED')");

    const terminalQuery=vi.fn()
      .mockResolvedValueOnce({rows:[{total:'0'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0});
    const terminalRepo=new PayablesRepository(database({query:terminalQuery}));
    await terminalRepo.list(1,20,{status:'OPEN',recurrenceStatus:'TERMINAL'});
    expect(terminalQuery.mock.calls[0]?.[0]).toContain("recurrence.recurrence_status_code IN ('CANCELLED','FINISHED')");
  });

  it('returns payment detail with treasury movements and attachments',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'payment-id',payment_date:'2026-07-22',movement_amount:'403.06',principal_amount:'403.06',status_code:'EFFECTIVE',reversal_id:null,supplier_name:'Fornecedor',company_name:'ABC Center',document_number:'17026',installment_number:1,installment_count:1,bank_name:'Banco Teste',account_name:'Conta Matriz',category_name:'Mercadorias'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'movement-id',related_payment_id:'payment-id',movement_type:'PAYABLE_PAYMENT',direction:'OUT',amount:'403.06',description:'Pagamento 17026'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'attachment-id',payment_id:'payment-id',original_name:'comprovante.pdf'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.getPayment('payment-id') as {id:string;isReversed:boolean;bankMovements:{id:string}[];attachments:{originalName:string}[]};
    expect(result.id).toBe('payment-id');
    expect(result.isReversed).toBe(false);
    expect(result.bankMovements[0]?.id).toBe('movement-id');
    expect(result.attachments[0]?.originalName).toBe('comprovante.pdf');
    expect(query.mock.calls[0]?.[0]).toContain('WHERE p.id=$1');
    expect(query.mock.calls[1]?.[0]).toContain('tesouraria.bank_account_movements');
    expect(query.mock.calls[2]?.[0]).toContain('financeiro.attachments');
  });

  it('returns null when payment detail is not found',async()=>{
    const query=vi.fn().mockResolvedValueOnce({rows:[],rowCount:0});
    const repo=new PayablesRepository(database({query}));
    await expect(repo.getPayment('missing-payment')).resolves.toBeNull();
  });

  it('creates payment receipt attachment metadata with audit trail',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'payment-id'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'attachment-id',payment_id:'payment-id',original_name:'comprovante.pdf',relative_path:'attachments/payments/2026/07/payment-id/file.pdf'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.addPaymentAttachment('payment-id',{
      originalName:'comprovante.pdf',
      storedName:'file.pdf',
      relativePath:'attachments/payments/2026/07/payment-id/file.pdf',
      absolutePath:'/tmp/file.pdf',
      mimeType:'application/pdf',
      sizeBytes:123,
      fileHash:'hash',
    },'user-id') as {id:string;paymentId:string};
    const values=query.mock.calls[1]?.[1] as unknown[] | undefined;
    expect(result.id).toBe('attachment-id');
    expect(result.paymentId).toBe('payment-id');
    expect(values?.[0]).toBe('payment-id');
    expect(values?.[4]).toBe('application/pdf');
    expect(query.mock.calls[2]?.[1]).toContain('CREATED_PAYMENT_RECEIPT');
  });

  it('blocks attachment creation for missing payment',async()=>{
    const query=vi.fn().mockResolvedValueOnce({rows:[],rowCount:0});
    const repo=new PayablesRepository(database({query}));
    await expect(repo.addPaymentAttachment('missing-payment',{
      originalName:'comprovante.pdf',
      storedName:'file.pdf',
      relativePath:'attachments/payments/2026/07/missing-payment/file.pdf',
      absolutePath:'/tmp/file.pdf',
      mimeType:'application/pdf',
      sizeBytes:123,
      fileHash:'hash',
    },'user-id')).rejects.toMatchObject({code:'RESOURCE_NOT_FOUND',statusCode:404});
  });

  it('creates and links a supplier when importing XML from a new issuer document',async()=>{
    const input:XmlImportInput={accessKey:'12345678901234567890123456789012345678901234',rawXml:'<xml />',supplierLegalName:'Fornecedor XML Ltda',supplierDocumentNumber:'12345678000190',supplierStateCode:'SP',recipientDocumentNumber:'51309435000153'};
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[{id:'company-id',company_type:'MAIN',legal_name:'ABC Center Distribuidora Ltda',trade_name:'ABC Center'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[{id:'supplier-id',legal_name:'Fornecedor XML Ltda',document_number:'12345678000190'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'xml-id',access_key:input.accessKey,supplier_id:'supplier-id',company_id:'company-id'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.createXmlImport(input,'user-id') as {supplierWasCreated:boolean;supplier:{id:string};supplierId:string};
    expect(result.supplierWasCreated).toBe(true);
    expect(result.supplier.id).toBe('supplier-id');
    expect(result.supplierId).toBe('supplier-id');
    const xmlInsertValues = query.mock.calls[6]?.[1] as unknown[] | undefined;
    expect(query.mock.calls[4]?.[0]).toContain('INSERT INTO cadastros.suppliers');
    expect(xmlInsertValues?.[1]).toBe('supplier-id');
    expect(xmlInsertValues?.[2]).toBe('company-id');
  });


  it('generates a payable title from a received XML import',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'xml-id',access_key:'12345678901234567890123456789012345678901234',supplier_id:'supplier-id',company_id:'company-id',generated_title_id:null,supplier_legal_name:'Fornecedor XML Ltda',document_number:'123',document_series:'1',issue_date:'2026-07-01',due_date:'2026-07-30',invoice_total_amount:'150.00',payment_amount:null}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'company-id',company_type:'MAIN',legal_name:'ABC Center Distribuidora Ltda',trade_name:'ABC Center'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[{id:'title-id',document_number:'123',supplier_id:'supplier-id'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{installment_number:1,due_date:'2026-07-30',amount:'150.00'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.generatePayableFromXml('xml-id',{categoryId:'category-id',documentTypeId:'document-type-id',paymentMethodId:'payment-method-id'},'user-id') as {id:string;installments:{amount:number}[];xmlImportId:string};
    const titleValues = query.mock.calls[4]?.[1] as unknown[] | undefined;
    const installmentValues = query.mock.calls[6]?.[1] as unknown[] | undefined;
    expect(result.id).toBe('title-id');
    expect(result.xmlImportId).toBe('xml-id');
    expect(result.installments[0]?.amount).toBe(150);
    expect(query.mock.calls[4]?.[0]).toContain('INSERT INTO financeiro.payable_titles');
    expect(titleValues?.[0]).toBe('supplier-id');
    expect(titleValues?.[1]).toBe('company-id');
    expect(titleValues?.[9]).toBe('2026-07-01');
    expect(titleValues?.[10]).toBe(150);
    expect(query.mock.calls[6]?.[0]).toContain('INSERT INTO financeiro.payable_installments');
    expect(installmentValues?.[5]).toBe('payment-method-id');
  });

  it('uses company parameters when generating a payable from XML',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'xml-id',access_key:'12345678901234567890123456789012345678901234',supplier_id:'supplier-id',company_id:'company-id',generated_title_id:null,supplier_legal_name:'Fornecedor XML Ltda',document_number:'123',document_series:'1',issue_date:'2026-07-01',due_date:'2026-07-30',invoice_total_amount:'150.00',payment_amount:null}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'company-id',company_type:'MAIN',legal_name:'ABC Center Distribuidora Ltda',trade_name:'ABC Center'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{default_financial_category_id:'category-id',default_document_type_id:'document-type-id',default_payment_method_id:'payment-method-id',default_payment_term_id:'term-id',default_cost_center_id:'cost-center-id',default_bank_account_id:null,xml_auto_create_supplier:true,xml_require_known_recipient:false}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[{id:'title-id',document_number:'123',supplier_id:'supplier-id',company_id:'company-id'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{installment_number:1,due_date:'2026-07-30',amount:'150.00'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.generatePayableFromXml('xml-id',{},'user-id') as {id:string};
    const titleValues = query.mock.calls[4]?.[1] as unknown[] | undefined;
    const installmentValues = query.mock.calls[6]?.[1] as unknown[] | undefined;
    expect(result.id).toBe('title-id');
    expect(titleValues?.[1]).toBe('company-id');
    expect(titleValues?.[2]).toBe('category-id');
    expect(titleValues?.[3]).toBe('document-type-id');
    expect(titleValues?.[4]).toBe('term-id');
    expect(titleValues?.[5]).toBe('cost-center-id');
    expect(installmentValues?.[5]).toBe('payment-method-id');
  });

  it('uses recipient company parameters for XML imported before company link backfill',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'xml-id',access_key:'12345678901234567890123456789012345678901234',supplier_id:'supplier-id',company_id:null,recipient_document_number:'51309435000153',generated_title_id:null,supplier_legal_name:'Fornecedor XML Ltda',document_number:'123',document_series:'1',issue_date:'2026-07-01',due_date:'2026-07-30',invoice_total_amount:'150.00',payment_amount:null}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'company-id',company_type:'MAIN',legal_name:'ABC Center Distribuidora Ltda',trade_name:'ABC Center'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{default_financial_category_id:'category-id',default_document_type_id:'document-type-id',default_payment_method_id:'payment-method-id',default_payment_term_id:'term-id',default_cost_center_id:'cost-center-id',default_bank_account_id:null,xml_auto_create_supplier:true,xml_require_known_recipient:false}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[{id:'title-id',document_number:'123',supplier_id:'supplier-id',company_id:'company-id'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{installment_number:1,due_date:'2026-07-30',amount:'150.00'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.generatePayableFromXml('xml-id',{},'user-id') as {id:string};
    const titleValues = query.mock.calls[4]?.[1] as unknown[] | undefined;
    const updateValues = query.mock.calls[7]?.[1] as unknown[] | undefined;
    expect(result.id).toBe('title-id');
    expect(titleValues?.[1]).toBe('company-id');
    expect(titleValues?.[2]).toBe('category-id');
    expect(titleValues?.[3]).toBe('document-type-id');
    expect(titleValues?.[4]).toBe('term-id');
    expect(titleValues?.[5]).toBe('cost-center-id');
    expect(updateValues?.[2]).toBe('company-id');
  });

  it('lists xml imports with pagination and active-record filter',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{total:'1'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'xml-id',status_code:'RECEIVED',generated_title_id:null,recipient_kind:'MAIN'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.listXmlImports(2,10,{status:'RECEIVED',recipientKind:'MAIN'}) as {data:{id:string;hasGeneratedTitle:boolean}[];page:number;pageSize:number;total:number};
    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(10);
    expect(result.total).toBe(1);
    expect(result.data[0]?.id).toBe('xml-id');
    expect(result.data[0]?.hasGeneratedTitle).toBe(false);
    expect(query.mock.calls[0]?.[0]).toContain('x.deleted_at IS NULL');
    expect(query.mock.calls[1]?.[0]).toContain('ORDER BY x.imported_at DESC');
  });

  it('filters XMLs by inclusive issue dates independently of import time and due date', async () => {
    const query=vi.fn().mockResolvedValue({rows:[],rowCount:0});
    const repo=new PayablesRepository(database({query}));
    await repo.listXmlImports(1,20,{issueFrom:'2026-09-01',issueTo:'2026-09-30'});
    for (const [sql] of query.mock.calls) {
      expect(sql).toContain('x.issue_date >= $1::date');
      expect(sql).toContain('x.issue_date <= $2::date');
      expect(sql).not.toContain('x.due_date');
      expect(sql).not.toContain('x.imported_at::date');
    }
    expect(query.mock.calls[1]?.[1]).toEqual(['2026-09-01','2026-09-30',20,0]);
  });

  it('keeps legacy import date filters in the Brazilian calendar regardless of session timezone', async () => {
    const query=vi.fn().mockResolvedValue({rows:[],rowCount:0});
    const repo=new PayablesRepository(database({query}));
    await repo.listXmlImports(1,20,{importedFrom:'2026-09-01',importedTo:'2026-09-30'});
    expect(query.mock.calls[0]?.[0]).toContain("(x.imported_at AT TIME ZONE 'America/Sao_Paulo')::date >= $1::date");
    expect(query.mock.calls[0]?.[0]).toContain("(x.imported_at AT TIME ZONE 'America/Sao_Paulo')::date <= $2::date");
  });

  it('returns company parameters in xml import list resolved by recipient document',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{total:'1'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'xml-id',status_code:'RECEIVED',generated_title_id:null,recipient_kind:'MAIN',company_id:null,recipient_document_number:'51309435000153'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'company-id',company_type:'MAIN',legal_name:'ABC Center Distribuidora Ltda',trade_name:'ABC Center'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{default_financial_category_id:'category-id',default_document_type_id:'document-type-id',default_payment_method_id:'payment-method-id',default_payment_term_id:'term-id',default_cost_center_id:'cost-center-id',default_bank_account_id:null,xml_auto_create_supplier:true,xml_require_known_recipient:false}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.listXmlImports(1,20) as {data:{companyParameters:{defaultFinancialCategoryId:string};company:{id:string}}[]};
    expect(result.data[0]?.company.id).toBe('company-id');
    expect(result.data[0]?.companyParameters.defaultFinancialCategoryId).toBe('category-id');
  });

  it('reprocesses an xml import that has not generated a payable title',async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'xml-id',generated_title_id:null,status_id:'old-status'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'xml-id',generated_title_id:null,error_message:null}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.reprocessXmlImport('xml-id','user-id') as {id:string};
    expect(result.id).toBe('xml-id');
    expect(query.mock.calls[1]?.[0]).toContain("code='RECEIVED'");
    expect(query.mock.calls[2]?.[0]).toContain('INSERT INTO administracao.audit_events');
  });

  it('blocks xml import deletion when a payable title was already generated',async()=>{
    const query=vi.fn().mockResolvedValueOnce({rows:[{id:'xml-id',generated_title_id:'title-id'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    await expect(repo.deleteXmlImport('xml-id','user-id')).rejects.toMatchObject({code:'XML_IMPORT_ALREADY_GENERATED',statusCode:409});
  });

  it('lists recurrences with pagination and active-record filter', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{total:'1'}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'recurrence-id',description:'Aluguel da matriz',status_code:'ACTIVE',company_name:'HRM Motos Matriz',supplier_name:'Imobiliaria Centro Ltda',category_name:'Despesas Fixas',payment_method_name:'Boleto',generated_count:1,last_occurrence_date:'2026-07-05'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.listRecurrences(2,10,{status:'ACTIVE',companyId:'company-id'}) as {data:{id:string;statusCode:string;companyName:string}[];page:number;pageSize:number;total:number};
    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(10);
    expect(result.total).toBe(1);
    expect(result.data[0]?.id).toBe('recurrence-id');
    expect(result.data[0]?.statusCode).toBe('ACTIVE');
    expect(result.data[0]?.companyName).toBe('HRM Motos Matriz');
    expect(query.mock.calls[0]?.[0]).toContain('r.deleted_at IS NULL');
    expect(query.mock.calls[1]?.[0]).toContain('ORDER BY r.next_occurrence_date NULLS LAST');
  });

  it('rejects recurrence creation without termination criteria', async()=>{
    const repo=new PayablesRepository(database({query:vi.fn()}));
    await expect(repo.createRecurrence({...validRecurrence,endDate:null,maxOccurrences:null,isOpenEnded:false},'user-id'))
      .rejects.toMatchObject({code:'RECURRENCE_TERMINATION_REQUIRED',statusCode:400});
  });

  it('rejects open-ended recurrence when end date or max occurrences are also informed', async()=>{
    const repo=new PayablesRepository(database({query:vi.fn()}));
    await expect(repo.createRecurrence({...validRecurrence,isOpenEnded:true,endDate:'2026-12-05'},'user-id'))
      .rejects.toMatchObject({code:'RECURRENCE_OPEN_ENDED_CONFLICT',statusCode:400});
  });

  it('creates a recurrence with audit trail after validating references', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'recurrence-id',description:'Aluguel da matriz',frequency_code:'MONTHLY',due_day:5}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.createRecurrence(validRecurrence,'user-id') as {id:string;description:string;frequencyCode:string;dueDay:number};
    expect(result.id).toBe('recurrence-id');
    expect(result.description).toBe('Aluguel da matriz');
    expect(result.frequencyCode).toBe('MONTHLY');
    expect(result.dueDay).toBe(5);
    expect(query.mock.calls[5]?.[0]).toContain('INSERT INTO financeiro.payable_recurrences');
    expect(query.mock.calls[6]?.[0]).toContain('INSERT INTO administracao.audit_events');
  });

  it('allows a recurrence end date beyond the six-month generation window', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{exists:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'recurrence-id',description:'Contrato anual',end_date:'2027-07-31',generation_window_months:6}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.createRecurrence({...validRecurrence,startDate:'2026-08-01',endDate:'2027-07-31'},'user-id') as {id:string;endDate:string;generationWindowMonths:number};
    const insertValues=query.mock.calls[5]?.[1] as unknown[] | undefined;
    expect(result.id).toBe('recurrence-id');
    expect(result.endDate).toBe('2027-07-31');
    expect(result.generationWindowMonths).toBe(6);
    expect(insertValues?.[12]).toBe('2027-07-31');
  });

  it('blocks recurrence reactivation when current status is not suspended', async()=>{
    const query=vi.fn().mockResolvedValueOnce({rows:[{id:'recurrence-id',status_code:'ACTIVE'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    await expect(repo.changeRecurrenceStatus('recurrence-id','ACTIVE','user-id'))
      .rejects.toMatchObject({code:'RECURRENCE_REACTIVATE_INVALID',statusCode:409});
  });

  it('blocks recurrence suspension when current status is not active', async()=>{
    const query=vi.fn().mockResolvedValueOnce({rows:[{id:'recurrence-id',status_code:'SUSPENDED'}],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    await expect(repo.changeRecurrenceStatus('recurrence-id','SUSPENDED','user-id'))
      .rejects.toMatchObject({code:'RECURRENCE_SUSPEND_INVALID',statusCode:409});
  });

  it('previews pending recurrence occurrences respecting existing generated dates', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'recurrence-id',start_date:'2026-07-05',end_date:'2026-12-05',base_amount:'2500.00',base_document_number:'ALUGUEL-HRM',frequency_code:'MONTHLY',due_day:5,status_code:'ACTIVE',generated_count:'1',max_occurrences:null,generation_window_months:6}],rowCount:1})
      .mockResolvedValueOnce({rows:[{occurrence_date:'2026-07-05',sequence_number:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.previewRecurrenceGeneration('recurrence-id',{occurrenceCount:2},'user-id') as {total:number;occurrences:{occurrenceDate:string;documentNumber:string;sequenceNumber:number}[]};
    expect(result.total).toBe(2);
    expect(result.occurrences[0]?.occurrenceDate).toBe('2026-08-05');
    expect(result.occurrences[0]?.documentNumber).toBe('ALUGUEL-HRM-20260805');
    expect(result.occurrences[0]?.sequenceNumber).toBe(2);
    expect(query.mock.calls[2]?.[0]).toContain('INSERT INTO administracao.audit_events');
  });

  it('limits recurrence preview to the generation window instead of rejecting a longer requested date', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'recurrence-id',start_date:'2026-08-05',end_date:'2027-07-31',base_amount:'2500.00',base_document_number:'EMPRESTIMO-ABC2',frequency_code:'MONTHLY',due_day:5,status_code:'ACTIVE',generated_count:'0',max_occurrences:null,generation_window_months:6}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-20T12:00:00.000Z'));
    try {
      const result=await repo.previewRecurrenceGeneration('recurrence-id',{untilDate:'2027-07-31'},'user-id') as {total:number;limitedByGenerationWindow:boolean;maxGenerationDate:string;occurrences:{occurrenceDate:string}[]};
      expect(result.total).toBe(6);
      expect(result.limitedByGenerationWindow).toBe(true);
      expect(result.maxGenerationDate).toBe('2027-02-04');
      expect(result.occurrences.at(-1)?.occurrenceDate).toBe('2027-01-05');
    } finally {
      vi.useRealTimers();
    }
  });

  it('flags recurrence preview limited by generation window when requested count is higher than the window', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'recurrence-id',start_date:'2026-08-17',end_date:'2027-08-17',base_amount:'2582.70',base_document_number:'REC',frequency_code:'MONTHLY',due_day:17,status_code:'ACTIVE',generated_count:'0',max_occurrences:null,generation_window_months:6}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));

    const result=await repo.previewRecurrenceGeneration('recurrence-id',{occurrenceCount:10},'user-id') as {total:number;limitedByGenerationWindow:boolean;maxGenerationDate:string;occurrences:{occurrenceDate:string}[]};

    expect(result.total).toBe(6);
    expect(result.limitedByGenerationWindow).toBe(true);
    expect(result.maxGenerationDate).toBe('2027-02-16');
    expect(result.occurrences.at(-1)?.occurrenceDate).toBe('2027-01-17');
  });

  it('uses the first pending recurrence date as the six-month generation window base', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'recurrence-id',start_date:'2026-11-21',end_date:'2027-04-21',base_amount:'1424.00',base_document_number:'emprest-mp',frequency_code:'MONTHLY',due_day:21,status_code:'ACTIVE',generated_count:'0',max_occurrences:null,generation_window_months:6}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-10T12:00:00.000Z'));
    try {
      const result=await repo.previewRecurrenceGeneration('recurrence-id',{untilDate:'2027-04-21'},'user-id') as {total:number;limitedByGenerationWindow:boolean;maxGenerationDate:string;occurrences:{occurrenceDate:string}[]};
      expect(result.total).toBe(6);
      expect(result.limitedByGenerationWindow).toBe(false);
      expect(result.maxGenerationDate).toBe('2027-05-20');
      expect(result.occurrences.map((item)=>item.occurrenceDate)).toEqual([
        '2026-11-21',
        '2026-12-21',
        '2027-01-21',
        '2027-02-21',
        '2027-03-21',
        '2027-04-21',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('generates recurrence titles and updates the next occurrence', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'recurrence-id',supplier_id:'supplier-id',company_id:'company-id',category_id:'category-id',document_type_id:'document-type-id',payment_term_id:'term-id',cost_center_id:'cost-center-id',payment_method_id:'payment-method-id',description:'Aluguel da matriz',base_amount:'2500.00',base_document_number:'ALUGUEL-HRM',start_date:'2026-07-05',end_date:'2026-12-05',frequency_code:'MONTHLY',due_day:5,status_code:'ACTIVE',generated_count:'1',max_occurrences:null,generation_window_months:6}],rowCount:1})
      .mockResolvedValueOnce({rows:[{occurrence_date:'2026-07-05',sequence_number:1}],rowCount:1})
      .mockResolvedValueOnce({rows:[{id:'title-id',document_number:'ALUGUEL-HRM-20260805'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.generateRecurrenceTitles('recurrence-id',{occurrenceCount:1},'user-id') as {total:number;generated:{id:string;occurrenceDate:string;sequenceNumber:number}[]};
    const titleValues=query.mock.calls[2]?.[1] as unknown[] | undefined;
    const installmentValues=query.mock.calls[3]?.[1] as unknown[] | undefined;
    const linkValues=query.mock.calls[4]?.[1] as unknown[] | undefined;
    const updateValues=query.mock.calls[6]?.[1] as unknown[] | undefined;
    expect(result.total).toBe(1);
    expect(result.generated[0]?.id).toBe('title-id');
    expect(result.generated[0]?.occurrenceDate).toBe('2026-08-05');
    expect(result.generated[0]?.sequenceNumber).toBe(2);
    expect(titleValues?.[1]).toBe('company-id');
    expect(installmentValues?.[3]).toBe('payment-method-id');
    expect(linkValues?.[2]).toBe('2026-08-05');
    expect(updateValues?.[1]).toBe('2026-08-05');
    expect(updateValues?.[2]).toBe('2026-09-05');
  });

  it('marks recurrence as finished when generation reaches the configured max occurrences', async()=>{
    const query=vi.fn()
      .mockResolvedValueOnce({rows:[{id:'recurrence-id',supplier_id:'supplier-id',company_id:'company-id',category_id:'category-id',document_type_id:'document-type-id',payment_term_id:'term-id',cost_center_id:'cost-center-id',payment_method_id:'payment-method-id',description:'Aluguel da matriz',base_amount:'2500.00',base_document_number:'ALUGUEL-HRM',start_date:'2026-08-05',end_date:null,frequency_code:'MONTHLY',due_day:5,status_code:'ACTIVE',generated_count:'0',max_occurrences:1,generation_window_months:6}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:0})
      .mockResolvedValueOnce({rows:[{id:'title-id',document_number:'ALUGUEL-HRM-20260805'}],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1})
      .mockResolvedValueOnce({rows:[],rowCount:1});
    const repo=new PayablesRepository(database({query}));
    const result=await repo.generateRecurrenceTitles('recurrence-id',{occurrenceCount:1},'user-id') as {total:number};
    const updateValues=query.mock.calls[6]?.[1] as unknown[] | undefined;
    expect(result.total).toBe(1);
    expect(updateValues?.[2]).toBeNull();
    expect(updateValues?.[4]).toBe(true);
  });

});

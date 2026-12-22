export interface PayableListItem {id:string;companyId?:string|null;companyName?:string|null;documentNumber:string;documentSeries?:string|null;description:string;supplierName:string;categoryName:string;statusCode:string;totalAmount:string|number;openBalance:string|number;issueDate:string;firstDueDate?:string|null;paymentMethodName?:string|null;originCode?:string|null;recurrenceId?:string|null;recurrenceOccurrenceDate?:string|null;recurrenceSequenceNumber?:number|null;recurrenceStatusCode?:string|null}
export interface Installment {id?:string;installmentNumber:number;installmentCount:number;amount:number;dueDate:string;paymentMethodId:string;statusCode?:string;openBalance?:string|number|null;notes?:string|null}
export interface PayableDetail extends PayableListItem {supplierId:string;categoryId:string;documentTypeId:string;paymentTermId?:string|null;costCenterId?:string|null;originalAmount:string|number;discountAmount:string|number;additionalAmount:string|number;notes?:string|null;installments:Installment[];approvals:Record<string,unknown>[];attachments:Record<string,unknown>[];tags:Record<string,unknown>[];payments:Record<string,unknown>[]}
export interface ListResponse<T>{data:T[];page:number;pageSize:number;total:number}
export function currency(value:string|number):string{return new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(value));}
export function statusLabel(code:string):string{return {DRAFT:'Rascunho',OPEN:'Em aberto',IN_APPROVAL:'Em aprovação',APPROVED:'Aprovado',SCHEDULED:'Programado',PARTIALLY_PAID:'Parcialmente pago',PAID:'Pago',OVERDUE:'Atrasado',REJECTED:'Reprovado',CANCELLED:'Cancelado',EFFECTIVE:'Pago',REVERSED:'Estornado'}[code]??code;}
/** Resumo das parcelas: 'Unica', '12 x R$ 5,00' ou '12 parcelas (de R$ 4,50 a R$ 5,50)' quando os valores diferem. */
export function installmentsSummary(amounts: number[]): string {
  if (amounts.length <= 1) return 'Única';
  const cents = amounts.map((value) => Math.round(Number(value || 0) * 100));
  const min = Math.min(...cents);
  const max = Math.max(...cents);
  return min === max
    ? `${amounts.length} × ${currency(min / 100)}`
    : `${amounts.length} parcelas (de ${currency(min / 100)} a ${currency(max / 100)})`;
}
export function isTerminalRecurrence(status?:string|null):boolean{return status==='CANCELLED'||status==='FINISHED';}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function datePtBr(value?: string | null): string {
  if (!value) return '-';
  const [year, month, day] = value.slice(0, 10).split('-');
  return year && month && day ? `${day}/${month}/${year}` : '-';
}

export function recurrenceStatusLabel(status?: string | null): string {
  return status === 'FINISHED' ? 'Geração da série concluída' : status === 'CANCELLED' ? 'Série cancelada' : 'Recorrente';
}

const saoPauloDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });

export function today(now: Date = new Date()): string {
  return saoPauloDate.format(now);
}

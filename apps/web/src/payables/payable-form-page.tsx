import { invalidatePayableQueries } from './invalidate-payable-queries';
/* eslint-disable @typescript-eslint/no-base-to-string */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ChangeEvent, type ReactElement } from 'react';
import { Controller, useFieldArray, useForm, type UseFormRegisterReturn } from 'react-hook-form';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ApiError, httpClient } from '../api/http-client';
import { sessionStore } from '../auth/session-store';
import { Button } from '../components/ui/button';
import { Breadcrumb } from '../components/ui/breadcrumb';
import { Card } from '../components/ui/card';
import { CurrencyInput } from '../components/ui/currency-input';
import { currency, installmentsSummary, isTerminalRecurrence, statusLabel, today, type Installment, type ListResponse, type PayableDetail } from './payables-types';
import { payableTabs } from './payable-form-contract';
import { SupplierCombobox } from './supplier-combobox';
import { RecurrenceActionsLauncher } from './recurrence-actions';

interface Lookup {
  id: string;
  name?: string;
  legalName?: string;
  code?: string;
}

type OccurrenceType = 'SINGLE' | 'INSTALLMENT';
type SaveMode = 'close' | 'new';

interface Values {
  companyId: string;
  supplierId: string;
  categoryId: string;
  documentTypeId: string;
  paymentTermId?: string;
  costCenterId?: string;
  documentNumber: string;
  documentSeries?: string;
  description: string;
  issueDate: string;
  baseDueDate: string;
  originalAmount: number;
  discountAmount: number;
  additionalAmount: number;
  defaultPaymentMethodId: string;
  occurrenceType: OccurrenceType;
  dueDay: number;
  installmentCount: number;
  notes?: string;
  draft: boolean;
  installments: Installment[];
}

type Tab = (typeof payableTabs)[number];

const tabs = payableTabs;
const inputClass =
  'min-h-10 rounded-lg border border-slate-300 bg-white px-3 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100';
const textareaClass =
  'rounded-lg border border-slate-300 bg-white p-3 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100';

function payableFormErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Não foi possível salvar o título.';
  if (error.code === 'PAID_TITLE_IMMUTABLE') {
    return 'Este título já possui pagamento efetivo. Para alterar empresa, fornecedor, documento ou série, estorne o pagamento primeiro. Parcelas sem pagamento efetivo podem ser prorrogadas ou ajustadas pela aba Parcelas.';
  }
  if (error.code === 'PAID_INSTALLMENT_IMMUTABLE') {
    return 'Esta parcela já possui pagamento efetivo. Estorne o pagamento antes de alterar vencimento, valor ou forma de pagamento.';
  }
  return error.message || 'Não foi possível salvar o título.';
}

function optionLabel(item: Lookup): string {
  return item.legalName ?? item.name ?? item.code ?? item.id;
}

function useLookup(path: string): UseQueryResult<Lookup[]> {
  return useQuery({
    queryKey: ['payable-lookup', path],
    queryFn: async () => {
      const response = await httpClient.get<ListResponse<Lookup>>(`/api/v1${path}`, {
        params: { pageSize: 100, active: true }
      });
      return response.data.data;
    },
    staleTime: 60000
  });
}

function toDateOnly(value?: string): string {
  return value ? value.slice(0, 10) : '';
}

function normalizeCount(value: number | undefined): number {
  const count = Number(value || 1);
  if (!Number.isFinite(count) || count < 1) return 1;
  return Math.min(Math.trunc(count), 120);
}

function normalizeDay(value: number | undefined, fallbackDate: string): number {
  const fallback = Number(fallbackDate.slice(8, 10)) || 1;
  const day = Number(value || fallback);
  if (!Number.isFinite(day)) return fallback;
  return Math.min(Math.max(Math.trunc(day), 1), 31);
}

function isInstallmentLocked(item: Installment | undefined): boolean {
  if (!item?.id) return false;
  if (item.statusCode === 'PAID' || item.statusCode === 'PARTIALLY_PAID') return true;
  if (item.openBalance === null || item.openBalance === undefined) return false;
  return Math.round(Number(item.openBalance) * 100) <= 0;
}

function dueDateFrom(baseDate: string, monthOffset: number, dueDay: number): string {
  if (!baseDate) return '';

  const parts = baseDate.split('-').map(Number);
  const year = parts[0] ?? new Date().getFullYear();
  const month = parts[1] ?? 1;
  const fallbackDay = parts[2] ?? 1;
  const target = new Date(year, month - 1 + monthOffset, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const safeDay = Math.min(normalizeDay(dueDay, baseDate || today()) || fallbackDay, lastDay);
  target.setDate(safeDay);
  const yyyy = String(target.getFullYear()).padStart(4, '0');
  const mm = String(target.getMonth() + 1).padStart(2, '0');
  const dd = String(target.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function splitAmount(total: number, count: number): number[] {
  const normalizedCount = normalizeCount(count);
  const cents = Math.round(Number(total || 0) * 100);
  const base = Math.trunc(cents / normalizedCount);
  const remainder = cents - base * normalizedCount;
  return Array.from({ length: normalizedCount }, (_, index) => (base + (index < remainder ? 1 : 0)) / 100);
}
function installmentsMatch(current: Installment[] | undefined, next: Installment[]): boolean {
  if (!current || current.length !== next.length) return false;

  return current.every((item, index) => {
    const expected = next[index];
    if (!expected) return false;

    return (
      Number(item.installmentNumber) === expected.installmentNumber &&
      Number(item.installmentCount) === expected.installmentCount &&
      Math.round(Number(item.amount || 0) * 100) === Math.round(Number(expected.amount || 0) * 100) &&
      item.dueDate === expected.dueDate &&
      item.paymentMethodId === expected.paymentMethodId
    );
  });
}


function buildInstallments({
  total,
  baseDueDate,
  paymentMethodId,
  occurrenceType,
  dueDay,
  installmentCount
}: {
  total: number;
  baseDueDate: string;
  paymentMethodId: string;
  occurrenceType: OccurrenceType;
  dueDay: number;
  installmentCount: number;
}): Installment[] {
  const count = occurrenceType === 'INSTALLMENT' ? normalizeCount(installmentCount) : 1;
  const amounts = splitAmount(total, count);

  return amounts.map((amount, index) => ({
    installmentNumber: index + 1,
    installmentCount: count,
    amount,
    dueDate: count === 1 ? baseDueDate : dueDateFrom(baseDueDate, index, dueDay),
    paymentMethodId
  }));
}

function formatDatePtBr(value?: string): string {
  if (!value) return '\u2014';
  const [year, month, day] = value.split('-');
  if (!year || !month || !day) return '\u2014';
  return `${day}/${month}/${year}`;
}

function dueBadge(baseDueDate: string): { label: string; className: string } {
  if (!baseDueDate) {
    return { label: 'Sem vencimento', className: 'bg-slate-100 text-slate-700' };
  }

  const todayAtMidnight = new Date(`${today()}T00:00:00`);
  const dueAtMidnight = new Date(`${baseDueDate}T00:00:00`);
  const days = Math.round((dueAtMidnight.getTime() - todayAtMidnight.getTime()) / 86400000);

  if (days < 0) return { label: 'Vencida', className: 'bg-red-50 text-red-700' };
  if (days === 0) return { label: 'Vencendo hoje', className: 'bg-amber-50 text-amber-700' };
  if (days === 1) return { label: 'Vence amanhã', className: 'bg-blue-50 text-blue-700' };
  return { label: `Vence em ${days} dias`, className: 'bg-emerald-50 text-emerald-700' };
}

function defaultValues(): Values {
  const currentDate = today();

  return {
    supplierId: '',
    companyId: '',
    categoryId: '',
    documentTypeId: '',
    paymentTermId: '',
    costCenterId: '',
    documentNumber: '',
    documentSeries: '',
    description: '',
    issueDate: currentDate,
    baseDueDate: currentDate,
    originalAmount: 0,
    discountAmount: 0,
    additionalAmount: 0,
    defaultPaymentMethodId: '',
    occurrenceType: 'SINGLE',
    dueDay: Number(currentDate.slice(8, 10)),
    installmentCount: 1,
    notes: '',
    draft: false,
    installments: [
      {
        installmentNumber: 1,
        installmentCount: 1,
        amount: 0,
        dueDate: currentDate,
        paymentMethodId: '',
        notes: ''
      }
    ]
  };
}

export function PayableFormPage(): ReactElement {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const location = useLocation();
  const origin = location.state as { returnTo?: string; returnState?: unknown } | null;
  const returnTo = origin?.returnTo?.startsWith('/') && !origin.returnTo.startsWith('//') && origin.returnTo !== location.pathname
    ? origin.returnTo : '/payables';
  const returnOptions = { replace: true, state: origin?.returnState };

  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('Dados da Conta');
  const [duplicatePayload, setDuplicatePayload] = useState<Values>();
  const [saveMode, setSaveMode] = useState<SaveMode>('close');
  const [feedback, setFeedback] = useState('');

  const [selectedSupplierName, setSelectedSupplierName] = useState('');
  const sessionUser = sessionStore.getSnapshot()?.user;
  const canCreateSupplier = Boolean(sessionUser?.isMaster || sessionUser?.permissions.includes('MASTER_DATA_MANAGE'));
  const companies = useLookup('/companies');
  const categories = useLookup('/financial-categories');
  const documentTypes = useLookup('/document-types');
  const methods = useLookup('/payment-methods');
  const terms = useLookup('/payment-terms');
  const costCenters = useLookup('/cost-centers');

  const detail = useQuery({
    queryKey: ['payable', id],
    queryFn: async () => {
      const response = await httpClient.get<PayableDetail>(`/api/v1/payables/${id}`);
      return response.data;
    },
    enabled: editing
  });

  const {
    register,
    control,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors }
  } = useForm<Values>({
    defaultValues: defaultValues()
  });

  const installments = useFieldArray({ control, name: 'installments' });

  useEffect(() => {
    if (!detail.data) return;

    const existingInstallments = detail.data.installments.map(item => ({
      ...item,
      amount: Number(item.amount),
      dueDate: toDateOnly(item.dueDate)
    }));
    const firstInstallment = existingInstallments[0];
    const firstDueDate = firstInstallment?.dueDate || today();

    reset({
      companyId: detail.data.companyId ?? '',
      supplierId: detail.data.supplierId,
      categoryId: detail.data.categoryId,
      documentTypeId: detail.data.documentTypeId,
      paymentTermId: detail.data.paymentTermId ?? '',
      costCenterId: detail.data.costCenterId ?? '',
      documentNumber: detail.data.documentNumber,
      documentSeries: detail.data.documentSeries ?? '',
      description: detail.data.description,
      issueDate: toDateOnly(detail.data.issueDate),
      baseDueDate: firstDueDate,
      originalAmount: Number(detail.data.originalAmount),
      discountAmount: Number(detail.data.discountAmount),
      additionalAmount: Number(detail.data.additionalAmount),
      defaultPaymentMethodId: firstInstallment?.paymentMethodId ?? '',
      occurrenceType: existingInstallments.length > 1 ? 'INSTALLMENT' : 'SINGLE',
      dueDay: Number(firstDueDate.slice(8, 10)) || Number(today().slice(8, 10)),
      installmentCount: existingInstallments.length || 1,
      notes: detail.data.notes ?? '',
      draft: detail.data.statusCode === 'DRAFT',
      installments: existingInstallments
    });
  }, [detail.data, reset]);

  const original = watch('originalAmount') || 0;
  const discount = watch('discountAmount') || 0;
  const additional = watch('additionalAmount') || 0;
  const total = useMemo(() => Number(original) - Number(discount) + Number(additional), [original, discount, additional]);
  const companyId = watch('companyId');
  const documentTypeId = watch('documentTypeId');
  const baseDueDate = watch('baseDueDate');
  const defaultPaymentMethodId = watch('defaultPaymentMethodId');
  const occurrenceType = watch('occurrenceType');
  const dueDay = normalizeDay(watch('dueDay'), baseDueDate || today());
  const occurrenceInstallmentCount = occurrenceType === 'INSTALLMENT' ? normalizeCount(watch('installmentCount')) : 1;
  const installmentValues = watch('installments');
  const installmentTotal = installmentValues.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const displayedTotal = editing ? installmentTotal : total;
  const badge = dueBadge(baseDueDate);
  const boletoDocumentType = useMemo(() => documentTypes.data?.find(item => item.code === 'BOLETO' || optionLabel(item).toUpperCase() === 'BOLETO'), [documentTypes.data]);
  const boletoPaymentMethod = useMemo(() => methods.data?.find(item => item.code === 'BOLETO' || optionLabel(item).toUpperCase() === 'BOLETO'), [methods.data]);
  const selectedCompanyName = optionLabel(companies.data?.find(item => item.id === companyId) ?? { id: '' });
  const showAdditionalDetails = editing && detail.data?.originCode === 'XML';

  useEffect(() => {
    if (editing) return;
    if (!documentTypeId && boletoDocumentType?.id) setValue('documentTypeId', boletoDocumentType.id, { shouldValidate: true });
    if (!defaultPaymentMethodId && boletoPaymentMethod?.id) setValue('defaultPaymentMethodId', boletoPaymentMethod.id, { shouldValidate: true });
  }, [boletoDocumentType?.id, boletoPaymentMethod?.id, defaultPaymentMethodId, documentTypeId, editing, setValue]);

  useEffect(() => {
    if (editing) return;

    const nextInstallments = buildInstallments({
      total,
      baseDueDate,
      paymentMethodId: defaultPaymentMethodId,
      occurrenceType,
      dueDay,
      installmentCount: occurrenceInstallmentCount
    });

    if (installmentsMatch(installmentValues, nextInstallments)) return;

    installments.replace(nextInstallments);
  }, [baseDueDate, defaultPaymentMethodId, dueDay, editing, installmentValues, installments, occurrenceInstallmentCount, occurrenceType, total]);

  const mutation = useMutation({
    mutationFn: async ({ values, confirmed = false }: { values: Values; confirmed?: boolean }) => {
      if (editing) {
        const nextInstallmentTotal = values.installments.reduce((sum, item) => sum + Number(item.amount || 0), 0);
        const nextOriginalAmount = Math.max(0, nextInstallmentTotal + Number(values.discountAmount || 0) - Number(values.additionalAmount || 0));

        await httpClient.patch(`/api/v1/payables/${id}`, {
          supplierId: values.supplierId,
          companyId: values.companyId,
          categoryId: values.categoryId,
          documentTypeId: values.documentTypeId,
          paymentTermId: values.paymentTermId || null,
          costCenterId: values.costCenterId || null,
          documentNumber: values.documentNumber,
          documentSeries: values.documentSeries || null,
          description: values.description,
          issueDate: values.issueDate,
          originalAmount: nextOriginalAmount,
          discountAmount: values.discountAmount,
          additionalAmount: values.additionalAmount,
          notes: values.notes || null
        });

        await httpClient.patch(`/api/v1/payables/${id}/installments`, {
          installments: values.installments.map(item => ({
            id: item.id ?? null,
            installmentNumber: item.installmentNumber,
            installmentCount: item.installmentCount,
            amount: item.amount,
            dueDate: item.dueDate,
            paymentMethodId: item.paymentMethodId,
            notes: item.notes || null
          }))
        });

        return id;
      }

      const response = await httpClient.post<{ id: string }>('/api/v1/payables', {
        companyId: values.companyId,
        supplierId: values.supplierId,
        categoryId: values.categoryId,
        documentTypeId: values.documentTypeId,
        paymentTermId: values.paymentTermId || null,
        costCenterId: values.costCenterId || null,
        documentNumber: values.documentNumber,
        documentSeries: values.documentSeries || null,
        description: values.description,
        issueDate: values.issueDate,
        originalAmount: values.originalAmount,
        discountAmount: values.discountAmount,
        additionalAmount: values.additionalAmount,
        notes: values.notes || null,
        draft: values.draft,
        installments: values.installments,
        duplicateConfirmed: confirmed
      });

      return response.data.id;
    },
    onSuccess: async savedId => {
      setDuplicatePayload(undefined);
      await invalidatePayableQueries(queryClient);

      if (saveMode === 'new') {
        reset(defaultValues());
        setTab('Dados da Conta');
        await navigate('/payables/new', { replace: true });
        return;
      }

      if (editing) await navigate(returnTo, returnOptions);
      else await navigate(`/payables/${savedId}`, { replace: true });
    },
    onError: (error, variables) => {
      if (error instanceof ApiError && error.code === 'POSSIBLE_DUPLICATE') setDuplicatePayload(variables.values);
    }
  });

  const submit = handleSubmit(async values => {
    const normalizedValues: Values = {
      ...values,
      documentTypeId: values.documentTypeId || boletoDocumentType?.id || '',
      defaultPaymentMethodId: values.defaultPaymentMethodId || boletoPaymentMethod?.id || '',
      description: values.description.trim() || `${selectedCompanyName} - ${selectedSupplierName} - ${values.documentNumber} - ${formatDatePtBr(values.baseDueDate)}`,
      installments: values.installments.map(item => ({
        ...item,
        paymentMethodId: item.paymentMethodId || values.defaultPaymentMethodId || boletoPaymentMethod?.id || ''
      }))
    };
    const normalizedInstallmentTotal = normalizedValues.installments.reduce((sum, item) => sum + Number(item.amount || 0), 0);

    if (!editing && Math.round(normalizedInstallmentTotal * 100) !== Math.round(total * 100)) {
      setTab('Parcelas');
      return;
    }

    await mutation.mutateAsync({ values: normalizedValues }).catch(() => undefined);
  });

  const cancellation = useMutation({
    mutationFn: async (reason: string) => {
      await httpClient.post(`/api/v1/payables/${id}/cancel`, { reason });
    },
    onSuccess: async () => {
      await invalidatePayableQueries(queryClient);
      await navigate(returnTo, returnOptions);
    },
  });

  const cancelTitle = (): void => {
    if (!id || cancellation.isPending) return;
    const reason = window.prompt('Informe a justificativa do cancelamento deste título:');
    if (reason === null) return;
    if (reason.trim().length < 3) {
      window.alert('Informe uma justificativa com pelo menos 3 caracteres.');
      return;
    }
    cancellation.mutate(reason.trim());
  };

  const replaceInstallments = (items: Installment[]): void => {
    const count = items.length || 1;
    installments.replace(items.map((item, index) => ({ ...item, installmentNumber: index + 1, installmentCount: count })));
  };

  const addInstallment = (): void => {
    replaceInstallments([
      ...installmentValues,
      {
        installmentNumber: installmentValues.length + 1,
        installmentCount: installmentValues.length + 1,
        amount: 0,
        dueDate: '',
        paymentMethodId: defaultPaymentMethodId || boletoPaymentMethod?.id || ''
      }
    ]);
  };

  const removeInstallment = (index: number): void => {
    replaceInstallments(installmentValues.filter((_, currentIndex) => currentIndex !== index));
  };

  if (editing && detail.isLoading) {
    return <p className="py-20 text-center text-slate-500">Carregando título…</p>;
  }

  return (
    <form className="grid gap-6" onSubmit={event => void submit(event)}>
      <header className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <Breadcrumb
            items={[{ label: 'Financeiro', to: '/dashboard' }, { label: 'Contas a Pagar', to: '/payables' }, { label: editing ? 'Editar Conta' : 'Nova Conta' }]}
          />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-bold">{editing ? 'Editar Conta a Pagar' : 'Nova Conta a Pagar'}</h1>
            <span className={`rounded-full px-3 py-1 text-xs font-bold ${badge.className}`}>{badge.label}</span>
          </div>
          {detail.data && (
            <p className="mt-2 text-sm text-slate-600">
              {detail.data.documentNumber} • {statusLabel(detail.data.statusCode)}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {editing && detail.data?.recurrenceId && !isTerminalRecurrence(detail.data.recurrenceStatusCode) ? <RecurrenceActionsLauncher item={detail.data} onFeedback={setFeedback} /> : null}
          {editing && detail.data?.statusCode !== 'CANCELLED' && (
            <Button type="button" variant="danger" disabled={cancellation.isPending} onClick={cancelTitle}>
              {cancellation.isPending ? 'Cancelando…' : 'Cancelar título'}
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={() => void navigate(returnTo, returnOptions)}>
            Cancelar
          </Button>
          <Button type="submit" variant="secondary" disabled={mutation.isPending} onClick={() => setSaveMode('new')}>
            Salvar e Novo
          </Button>
          <Button type="submit" disabled={mutation.isPending} onClick={() => setSaveMode('close')}>
            {mutation.isPending ? 'Salvando…' : 'Salvar'}
          </Button>
        </div>
      </header>

      {cancellation.error ? (
        <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {cancellation.error instanceof ApiError && cancellation.error.code === 'TITLE_HAS_PAYMENTS'
            ? 'Este título possui pagamento efetivo. Estorne o pagamento antes de cancelar.'
            : cancellation.error instanceof Error ? cancellation.error.message : 'Não foi possível cancelar o título.'}
        </div>
      ) : null}
      {feedback ? <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{feedback}</div> : null}

      <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map(item => (
          <button
            key={item}
            type="button"
            onClick={() => setTab(item)}
            className={`whitespace-nowrap border-b-2 px-4 py-3 text-sm font-semibold ${
              tab === item ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {item}
          </button>
        ))}
      </div>

      {tab === 'Dados da Conta' && (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Card>
            <section className="grid gap-5">
              <div>
                <h2 className="text-lg font-bold text-slate-950">Dados da Conta</h2>
                <p className="mt-1 text-sm text-slate-500">
                  {editing
                    ? 'Dados principais do título. Para alterar vencimento ou valor de cobrança, use a aba Parcelas.'
                    : 'Informe os dados principais. Parcelas e vencimentos serão preparados automaticamente para a conta.'}
                </p>
              </div>

              <div className="grid gap-5 lg:grid-cols-2">
                <Select label="Empresa" required items={companies.data} registration={register('companyId', { required: true })} className="lg:col-span-2" />
                <Controller
                  control={control}
                  name="supplierId"
                  rules={{ required: true }}
                  render={({ field }) => (
                    <SupplierCombobox value={field.value} onChange={(id) => field.onChange(id)} onLabelChange={setSelectedSupplierName} required allowCreate={canCreateSupplier} invalid={Boolean(errors.supplierId)} className="lg:col-span-2" />
                  )}
                />
                <Field label="Vencimento" required>
                  <input
                    type="date"
                    disabled={editing}
                    title={editing ? 'Altere o vencimento pela aba Parcelas.' : undefined}
                    className={`${inputClass} disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed`}
                    {...register('baseDueDate', { required: true })}
                  />
                </Field>
                <Field label="Valor" required>
                  <Controller
                    control={control}
                    name="originalAmount"
                    rules={{ required: true, min: 0.01 }}
                    render={({ field }) => (
                      <CurrencyInput
                        disabled={editing}
                        title={editing ? 'Altere o valor pela aba Parcelas.' : undefined}
                        className={`${inputClass} disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed`}
                        value={field.value}
                        onValueChange={value => field.onChange(value ?? 0)}
                        onBlur={field.onBlur}
                      />
                    )}
                  />
                </Field>
                {!editing && (
                  <div className="grid gap-4 rounded-2xl border border-teal-100 bg-teal-50/50 p-4 lg:col-span-2 lg:grid-cols-[1fr_160px_160px]">
                    <Field label="Tipo de cobrança">
                      <select
                        className={inputClass}
                        {...register('occurrenceType', {
                          onChange: (event: ChangeEvent<HTMLSelectElement>) => {
                            if (event.target.value === 'SINGLE') setValue('installmentCount', 1, { shouldValidate: true });
                          },
                        })}
                      >
                        <option value="SINGLE">Única</option>
                        <option value="INSTALLMENT">Parcelada</option>
                      </select>
                    </Field>
                    <Field label="Nº de parcelas">
                      <input
                        type="number"
                        min="1"
                        max="120"
                        disabled={occurrenceType !== 'INSTALLMENT'}
                        className={`${inputClass} disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed`}
                        {...register('installmentCount', { valueAsNumber: true, min: 1, max: 120 })}
                      />
                    </Field>
                    <Field label="Dia de vencimento">
                      <input
                        type="number"
                        min="1"
                        max="31"
                        disabled={occurrenceType !== 'INSTALLMENT'}
                        className={`${inputClass} disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed`}
                        {...register('dueDay', { valueAsNumber: true, min: 1, max: 31 })}
                      />
                    </Field>
                    <p className="text-xs font-medium text-teal-900 lg:col-span-3">
                      Use Parcelada para o sistema dividir o valor e preparar os vencimentos automaticamente. Se precisar ajustar alguma parcela, revise a aba Parcelas antes de salvar.
                    </p>
                  </div>
                )}
                {editing && (
                  <div className="lg:col-span-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-900">
                    Vencimento e valor exibidos aqui são referência atual do título. Em edição, ajuste esses dados diretamente na aba Parcelas; ao salvar,
                    o total do título será sincronizado com a soma das parcelas.
                  </div>
                )}
                <Field label="Data de Emissão" required>
                  <input type="date" className={inputClass} {...register('issueDate', { required: true })} />
                </Field>
                <Field label="Nº do Documento" required>
                  <input className={inputClass} {...register('documentNumber', { required: true })} />
                </Field>
                <Field label="Histórico / Descrição" className="lg:col-span-2">
                  <textarea rows={3} className={textareaClass} placeholder="Opcional. Se ficar vazio, o sistema gera pelo contexto da conta." {...register('description')} />
                </Field>
                <Select label="Categoria" required items={categories.data} registration={register('categoryId', { required: true })} />
                <Select label="Tipo de Documento" items={documentTypes.data} registration={register('documentTypeId')} />
              </div>

              {showAdditionalDetails && <details className="rounded-2xl border border-slate-200 p-5">
                <summary className="cursor-pointer text-sm font-bold text-slate-800">Detalhes adicionais preservados</summary>
                <div className="mt-5 grid gap-5 lg:grid-cols-2">
                  <Field label="Série">
                    <input className={inputClass} {...register('documentSeries')} />
                  </Field>
                  <Select label="Condição de Pagamento" items={terms.data} registration={register('paymentTermId')} />
                  <Field label="Desconto">
                    <Controller
                      control={control}
                      name="discountAmount"
                      rules={{ min: 0 }}
                      render={({ field }) => (
                        <CurrencyInput className={inputClass} value={field.value} onValueChange={value => field.onChange(value ?? 0)} onBlur={field.onBlur} />
                      )}
                    />
                  </Field>
                  <Field label="Acréscimo">
                    <Controller
                      control={control}
                      name="additionalAmount"
                      rules={{ min: 0 }}
                      render={({ field }) => (
                        <CurrencyInput className={inputClass} value={field.value} onValueChange={value => field.onChange(value ?? 0)} onBlur={field.onBlur} />
                      )}
                    />
                  </Field>
                </div>
              </details>}

              {Object.keys(errors).length > 0 && <p className="text-sm text-red-700">Revise os campos obrigatórios.</p>}
            </section>
          </Card>

          <div className="h-fit">
            <Card>
              <aside className="grid gap-5">
              <div>
                <h2 className="text-lg font-bold text-slate-950">Resumo</h2>
                <p className="mt-1 text-sm text-slate-500">Prévia calculada antes de salvar.</p>
              </div>
              <SummaryItem label="Vencimento" value={formatDatePtBr(baseDueDate)} />
              <SummaryItem label="Valor" value={currency(displayedTotal)} />
              <SummaryItem label="Parcelas" value={installmentsSummary(installmentValues.map((item) => Number(item.amount || 0)))} />
              <SummaryItem label="Total das parcelas" value={currency(installmentTotal)} />
              <Link to="/agenda" className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-center text-sm font-bold text-teal-800 hover:bg-teal-100">
                Ver Agenda Financeira
              </Link>
              </aside>
            </Card>
          </div>
        </div>
      )}

      {tab === 'Parcelas' && (
        <Card>
          <div className="mb-5 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Parcelas</h2>
              <p className="text-sm text-slate-600">
                {editing ? 'Em edição, o total do título será ajustado para a soma das parcelas.' : `A soma deve ser igual a ${currency(total)}.`}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={addInstallment}
            >
              Adicionar parcela
            </Button>
          </div>
          <div className="grid gap-4">
            {installments.fields.map((field, index) => (
              <div
                key={field.id}
                className={`grid min-w-0 gap-3 rounded-xl border p-4 sm:grid-cols-2 xl:grid-cols-[96px_120px_minmax(180px,1fr)_minmax(180px,1fr)_auto] xl:items-end ${
                  isInstallmentLocked(installmentValues[index])
                    ? 'border-emerald-200 bg-emerald-50/60'
                    : 'border-slate-200'
                }`}
              >
                {isInstallmentLocked(installmentValues[index]) && (
                  <div className="sm:col-span-2 xl:col-span-full">
                    <span className="rounded-full border border-emerald-200 bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800">
                      Parcela paga - edição bloqueada
                    </span>
                  </div>
                )}
                <Field label="Parcela" small>
                  <input readOnly className={`${inputClass} w-full min-w-0 read-only:bg-slate-100 read-only:text-slate-500`} {...register(`installments.${index}.installmentNumber`, { valueAsNumber: true })} />
                </Field>
                <Field label="Total" small>
                  <input readOnly={isInstallmentLocked(installmentValues[index])} className={`${inputClass} w-full min-w-0 read-only:bg-slate-100 read-only:text-slate-500 read-only:cursor-not-allowed`} {...register(`installments.${index}.installmentCount`, { valueAsNumber: true, min: 1 })} />
                </Field>
                <Field label="Valor" small className="sm:col-span-2 xl:col-span-1">
                  <Controller
                    control={control}
                    name={`installments.${index}.amount`}
                    rules={{ required: true, min: 0.01 }}
                    render={({ field: amountField }) => (
                      <CurrencyInput
                        readOnly={isInstallmentLocked(installmentValues[index])}
                        className={`${inputClass} w-full min-w-0 read-only:bg-slate-100 read-only:text-slate-500 read-only:cursor-not-allowed`}
                        value={amountField.value}
                        onValueChange={value => amountField.onChange(value ?? 0)}
                        onBlur={amountField.onBlur}
                      />
                    )}
                  />
                </Field>
                <Field label="Vencimento" small className="sm:col-span-2 xl:col-span-1">
                  <input type="date" readOnly={isInstallmentLocked(installmentValues[index])} className={`${inputClass} w-full min-w-0 read-only:bg-slate-100 read-only:text-slate-500 read-only:cursor-not-allowed`} {...register(`installments.${index}.dueDate`, { required: true })} />
                </Field>
                <Field label="Descrição da parcela" small className="sm:col-span-2 xl:col-span-full">
                  <input
                    readOnly={isInstallmentLocked(installmentValues[index])}
                    className={`${inputClass} w-full min-w-0 read-only:bg-slate-100 read-only:text-slate-500 read-only:cursor-not-allowed`}
                    placeholder="Ex.: parcela antiga 03/12, referência do boleto ou observação interna"
                    {...register(`installments.${index}.notes`)}
                  />
                </Field>
                {installments.fields.length > 1 && !isInstallmentLocked(installmentValues[index]) && (
                  <button type="button" className="self-end justify-self-start rounded-lg px-2 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 xl:justify-self-end" onClick={() => removeInstallment(index)}>
                    Remover
                  </button>
                )}
              </div>
            ))}
          </div>
          <div
            className={`mt-5 rounded-lg p-3 text-sm font-semibold ${
              editing || Math.round(installmentTotal * 100) === Math.round(total * 100) ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'
            }`}
          >
            Total das parcelas: {currency(installmentTotal)}{' '}
            {editing ? '— total do título será sincronizado ao salvar' : Math.round(installmentTotal * 100) !== Math.round(total * 100) && '— ajuste necessário'}
          </div>
        </Card>
      )}

      {tab === 'Anexos' && (
        <Card>
          {detail.data?.attachments.length ? (
            <div className="grid gap-3">
              {detail.data.attachments.map((item, index) => (
                <div key={index} className="rounded-lg border border-slate-200 p-4 text-sm font-medium">
                  {String(item.originalName ?? 'Arquivo')}
                </div>
              ))}
            </div>
          ) : (
            <Empty title="Anexos" text="O armazenamento binário aguarda a política de arquivos. Metadados existentes serão exibidos aqui." />
          )}
        </Card>
      )}

      {tab === 'Observa\u00e7\u00f5es' && (
        <Card>
          <div className="grid gap-5">
            <Select label="Centro de Custo" items={costCenters.data} registration={register('costCenterId')} />
            <Field label="Observações">
              <textarea rows={6} className={textareaClass} {...register('notes')} />
            </Field>
            <label className="flex items-center gap-3 text-sm font-medium">
              <input type="checkbox" className="size-4 accent-teal-700" {...register('draft')} />
              Salvar como rascunho
            </label>
          </div>
        </Card>
      )}

      {mutation.error && !(mutation.error instanceof ApiError && mutation.error.code === 'POSSIBLE_DUPLICATE') && (
        <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
          {payableFormErrorMessage(mutation.error)}
        </p>
      )}

      {duplicatePayload && (
        <div className="fixed inset-0 z-30 grid place-items-center bg-slate-950/60 p-4">
          <div role="alertdialog" aria-modal="true" className="max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 className="text-xl font-bold">Possível duplicidade</h2>
            <p className="mt-3 text-sm leading-6 text-slate-600">
              Já existe um título com o mesmo fornecedor, documento e série. Revise os dados ou confirme conscientemente a continuidade.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <Button variant="secondary" onClick={() => setDuplicatePayload(undefined)}>
                Revisar
              </Button>
              <Button onClick={() => mutation.mutate({ values: duplicatePayload, confirmed: true })}>Confirmar e salvar</Button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}

function Field({
  label,
  children,
  required = false,
  small = false,
  className = ''
}: {
  label: string;
  children: ReactElement;
  required?: boolean;
  small?: boolean;
  className?: string;
}): ReactElement {
  return (
    <label className={`grid gap-1.5 ${small ? 'text-xs' : 'text-sm'} font-medium ${className}`}>
      <span>
        {label}
        {required && <span className="text-red-600"> *</span>}
      </span>
      {children}
    </label>
  );
}

function Select({
  label,
  items,
  registration,
  required = false,
  className = ''
}: {
  label: string;
  items: Lookup[] | undefined;
  registration: UseFormRegisterReturn;
  required?: boolean;
  className?: string;
}): ReactElement {
  return (
    <Field label={label} required={required} className={className}>
      <select className={inputClass} aria-required={required} {...registration}>
        <option value="">Selecione</option>
        {items?.map(item => (
          <option key={item.id} value={item.id}>
            {optionLabel(item)}
          </option>
        ))}
      </select>
    </Field>
  );
}

function SummaryItem({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-bold text-slate-950">{value}</p>
    </div>
  );
}

function Empty({ title, text }: { title: string; text: string }): ReactElement {
  return (
    <div className="py-12 text-center">
      <h2 className="font-bold">{title}</h2>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-slate-600">{text}</p>
    </div>
  );
}

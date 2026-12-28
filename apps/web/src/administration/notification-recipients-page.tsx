import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactElement } from 'react';
import { ApiError, httpClient } from '../api/http-client';
import { Breadcrumb } from '../components/ui/breadcrumb';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';

interface Recipient {
  id: string;
  companyId: string | null;
  companyName: string | null;
  fullName: string;
  email: string | null;
  whatsappNumber: string | null;
  receiveDaily: boolean;
  receiveWeekly: boolean;
  isActive: boolean;
}
interface CompanyOption { id: string; legalName?: string; tradeName?: string | null }
interface FormState { id?: string; fullName: string; email: string; whatsappNumber: string; companyId: string; receiveDaily: boolean; receiveWeekly: boolean; isActive: boolean }
interface Preview { recipient: string; subject: string; text: string; itemsCount: number; overdueCount: number; whatsapp?: { template: string; variables: string[] } | null }
interface ChannelResult { sent: number; skipped: number; failed: number; alreadySent: number }
interface SendResult extends ChannelResult { whatsapp?: ChannelResult }

const emptyForm: FormState = { fullName: '', email: '', whatsappNumber: '', companyId: '', receiveDaily: true, receiveWeekly: false, isActive: true };
const field = 'min-h-11 rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100';

function errorMessage(error: unknown): string | undefined {
  return error instanceof ApiError ? error.message : error ? 'Não foi possível concluir a operação.' : undefined;
}

type Kind = 'daily' | 'weekly';

function channelMessage(result: ChannelResult, kind: Kind, channel: 'e-mail' | 'WhatsApp'): string {
  const noun = kind === 'weekly' ? 'Resumo da semana' : 'Aviso';
  if (result.sent > 0) {
    return channel === 'WhatsApp'
      ? `${noun} aceito para envio por WhatsApp (a entrega pela Meta é assíncrona; confira o telefone).`
      : `${noun} enviado por e-mail. Confira a caixa de entrada (e o spam).`;
  }
  if (result.failed > 0) return channel === 'WhatsApp' ? 'O envio por WhatsApp falhou. Veja o log da API para o motivo.' : 'O servidor de e-mail recusou o envio. Veja o log da API para o motivo.';
  if (result.skipped > 0) return kind === 'weekly' ? 'Nada a avisar na semana (sem vencimentos e sem contas vencidas): nenhuma mensagem foi enviada.' : 'Nada a avisar hoje (sem vencimentos e sem contas vencidas): nenhuma mensagem foi enviada.';
  return '';
}

function sendMessage(result: SendResult, kind: Kind): string {
  const parts = [channelMessage(result, kind, 'e-mail'), result.whatsapp ? channelMessage(result.whatsapp, kind, 'WhatsApp') : ''].filter(Boolean);
  return [...new Set(parts)].join(' ') || 'Nenhum envio foi feito.';
}

export function NotificationRecipientsPage(): ReactElement {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [notice, setNotice] = useState<string>();

  const recipients = useQuery({
    queryKey: ['notification-recipients'],
    queryFn: async () => (await httpClient.get<{ data: Recipient[] }>('/api/v1/notification-recipients')).data.data,
  });
  const companies = useQuery({
    queryKey: ['notification-company-options'],
    queryFn: async () => (await httpClient.get<{ data: CompanyOption[] }>('/api/v1/companies', { params: { pageSize: 100, active: true } })).data.data,
    staleTime: 60000,
  });

  const save = useMutation({
    mutationFn: async (values: FormState) => {
      const payload = {
        fullName: values.fullName, email: values.email, whatsappNumber: values.whatsappNumber, companyId: values.companyId,
        receiveDaily: values.receiveDaily, receiveWeekly: values.receiveWeekly, isActive: values.isActive,
      };
      return values.id ? httpClient.patch(`/api/v1/notification-recipients/${values.id}`, payload) : httpClient.post('/api/v1/notification-recipients', payload);
    },
    onSuccess: async () => { setForm(null); await queryClient.invalidateQueries({ queryKey: ['notification-recipients'] }); },
  });
  const remove = useMutation({
    mutationFn: async (recipient: Recipient) => httpClient.delete(`/api/v1/notification-recipients/${recipient.id}`),
    onSuccess: async () => queryClient.invalidateQueries({ queryKey: ['notification-recipients'] }),
  });
  const loadPreview = useMutation({
    mutationFn: async ({ recipient, kind }: { recipient: Recipient; kind: Kind }) => (await httpClient.get<Preview>(`/api/v1/notifications/${kind}/preview`, { params: { recipientId: recipient.id } })).data,
    onSuccess: setPreview,
  });
  const sendNow = useMutation({
    mutationFn: async ({ recipient, kind }: { recipient: Recipient; kind: Kind }) => ({ kind, result: (await httpClient.post<SendResult>(`/api/v1/notifications/${kind}/send`, { recipientId: recipient.id })).data }),
    onSuccess: ({ kind, result }) => setNotice(sendMessage(result, kind)),
  });

  function openEdit(recipient: Recipient): void {
    setForm({
      id: recipient.id, fullName: recipient.fullName, email: recipient.email ?? '', whatsappNumber: recipient.whatsappNumber ?? '',
      companyId: recipient.companyId ?? '', receiveDaily: recipient.receiveDaily, receiveWeekly: recipient.receiveWeekly, isActive: recipient.isActive,
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (form) await save.mutateAsync(form);
  }

  const actionError = errorMessage(remove.error) ?? errorMessage(loadPreview.error) ?? errorMessage(sendNow.error);
  const list = recipients.data ?? [];

  return (
    <div className="grid gap-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <Breadcrumb items={[{ label: 'Configurações' }, { label: 'Avisos de vencimento' }]} />
          <h1 className="mt-3 text-3xl font-black tracking-tight text-slate-950">Avisos de vencimento</h1>
          <p className="mt-2 max-w-3xl text-slate-600">
            Quem recebe o aviso diário (por e-mail e, se ativado, por WhatsApp) com os vencimentos do dia e o resumo das contas vencidas em aberto.
            O aviso sai nos dias úteis, no início da manhã; na sexta inclui sábado e domingo.
            Quem marcar o resumo semanal recebe, na segunda-feira, um segundo e-mail com os vencimentos da semana por dia e por fornecedor.
          </p>
        </div>
        <Button onClick={() => { setNotice(undefined); setForm(emptyForm); }}>+ Novo destinatário</Button>
      </header>

      {notice ? <p role="status" className="rounded-2xl bg-teal-50 p-4 text-sm font-semibold text-teal-800">{notice}</p> : null}
      {actionError ? <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm font-semibold text-red-700">{actionError}</p> : null}

      <Card>
        {recipients.isLoading ? <p className="py-12 text-center text-slate-500">Carregando...</p> : recipients.isError ? <p role="alert" className="py-12 text-center text-red-700">Não foi possível carregar os destinatários.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead><tr className="border-b border-slate-200 text-slate-500">
                <th className="px-3 py-3">Destinatário</th><th className="px-3 py-3">Empresa</th><th className="px-3 py-3">Recebe</th>
                <th className="px-3 py-3">Situação</th><th className="px-3 py-3 text-right">Ações</th>
              </tr></thead>
              <tbody>
                {list.map((recipient) => (
                  <tr key={recipient.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-3 py-3">
                      <span className="block font-bold text-slate-950">{recipient.fullName}</span>
                      <span className="block text-xs text-slate-500">{recipient.email ?? 'Sem e-mail'}</span>
                      {recipient.whatsappNumber ? <span className="block text-xs text-slate-500">WhatsApp +{recipient.whatsappNumber}</span> : null}
                    </td>
                    <td className="px-3 py-3">{recipient.companyName ?? 'Todas as empresas'}</td>
                    <td className="px-3 py-3">{[recipient.receiveDaily ? 'Aviso diário' : '', recipient.receiveWeekly ? 'Resumo semanal' : ''].filter(Boolean).join(' · ') || '—'}</td>
                    <td className="px-3 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${recipient.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>{recipient.isActive ? 'Ativo' : 'Inativo'}</span></td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">
                      <button className="font-semibold text-blue-700 hover:underline" onClick={() => openEdit(recipient)}>Editar</button>
                      {recipient.email || recipient.whatsappNumber ? <>
                        <button className="ml-4 font-semibold text-blue-700 hover:underline" disabled={loadPreview.isPending} onClick={() => { setNotice(undefined); loadPreview.mutate({ recipient, kind: 'daily' }); }}>Pré-visualizar</button>
                        <button className="ml-4 font-semibold text-teal-700 hover:underline" disabled={sendNow.isPending}
                          onClick={() => { if (window.confirm(`Enviar agora o aviso de hoje para ${recipient.fullName}?`)) { setNotice(undefined); sendNow.mutate({ recipient, kind: 'daily' }); } }}>Enviar agora</button>
                        {recipient.receiveWeekly ? <>
                          <button className="ml-4 font-semibold text-blue-700 hover:underline" disabled={loadPreview.isPending} onClick={() => { setNotice(undefined); loadPreview.mutate({ recipient, kind: 'weekly' }); }}>Prévia semanal</button>
                          <button className="ml-4 font-semibold text-teal-700 hover:underline" disabled={sendNow.isPending}
                            onClick={() => { if (window.confirm(`Enviar agora o resumo da semana para ${recipient.fullName}?`)) { setNotice(undefined); sendNow.mutate({ recipient, kind: 'weekly' }); } }}>Enviar semanal</button>
                        </> : null}
                      </> : null}
                      <button className="ml-4 font-semibold text-red-700 hover:underline"
                        onClick={() => { if (window.confirm(`Remover ${recipient.fullName} dos avisos?`)) remove.mutate(recipient); }}>Remover</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.length === 0 ? <p className="py-12 text-center text-slate-500">Nenhum destinatário cadastrado. Inclua quem deve receber o aviso diário.</p> : null}
          </div>
        )}
      </Card>

      {form ? (
        <div className="fixed inset-0 z-30 grid place-items-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-label={form.id ? 'Editar destinatário' : 'Novo destinatário'}>
          <form className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl" onSubmit={(event) => void submit(event)}>
            <div className="mb-5 flex items-start justify-between gap-4">
              <h2 className="text-2xl font-black text-slate-950">{form.id ? 'Editar destinatário' : 'Novo destinatário'}</h2>
              <button type="button" className="text-2xl text-slate-400" onClick={() => setForm(null)} aria-label="Fechar">×</button>
            </div>
            <div className="grid gap-4">
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Nome
                <input aria-label="Nome" required minLength={2} value={form.fullName} onChange={(event) => setForm({ ...form, fullName: event.target.value })} className={field} /></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">E-mail
                <input aria-label="E-mail" type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} className={field} /></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">WhatsApp (opcional)
                <input aria-label="WhatsApp" inputMode="tel" placeholder="(11) 98888-7777" value={form.whatsappNumber} onChange={(event) => setForm({ ...form, whatsappNumber: event.target.value })} className={field} />
                <span className="text-xs font-normal text-slate-500">Recebe o resumo curto (quantidade, total e vencidas) quando o canal de WhatsApp estiver ativado no servidor; o detalhe segue por e-mail. Use DDD e número; o código do país (55) é acrescentado.</span></label>
              <label className="grid gap-1.5 text-sm font-semibold text-slate-700">Empresa
                <select aria-label="Empresa" value={form.companyId} onChange={(event) => setForm({ ...form, companyId: event.target.value })} className={`${field} bg-white`}>
                  <option value="">Todas as empresas</option>
                  {companies.data?.map((company) => <option key={company.id} value={company.id}>{company.tradeName || company.legalName || company.id}</option>)}
                </select></label>
              <div className="grid gap-2 rounded-2xl border border-slate-200 p-4">
                <label className="flex items-center gap-3 text-sm font-bold text-slate-700"><input type="checkbox" checked={form.receiveDaily} onChange={(event) => setForm({ ...form, receiveDaily: event.target.checked })} className="size-4 accent-teal-700" />Receber o aviso diário</label>
                <label className="flex items-center gap-3 text-sm font-bold text-slate-700"><input type="checkbox" checked={form.receiveWeekly} onChange={(event) => setForm({ ...form, receiveWeekly: event.target.checked })} className="size-4 accent-teal-700" />Receber o resumo semanal (segunda-feira)</label>
                <label className="flex items-center gap-3 text-sm font-bold text-slate-700"><input type="checkbox" checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} className="size-4 accent-teal-700" />Ativo</label>
              </div>
            </div>
            {errorMessage(save.error) ? <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{errorMessage(save.error)}</p> : null}
            <div className="mt-6 flex justify-end gap-3">
              <Button type="button" variant="secondary" onClick={() => setForm(null)}>Cancelar</Button>
              <Button type="submit" disabled={save.isPending}>{save.isPending ? 'Salvando...' : 'Salvar destinatário'}</Button>
            </div>
          </form>
        </div>
      ) : null}

      {preview ? (
        <div className="fixed inset-0 z-30 grid place-items-center bg-slate-950/50 p-4" role="dialog" aria-modal="true" aria-label="Pré-visualização do aviso">
          <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-2xl font-black text-slate-950">Pré-visualização do aviso</h2>
                <p className="mt-1 text-sm text-slate-500">Para {preview.recipient} · {preview.itemsCount} vencimento(s) · {preview.overdueCount} vencida(s) em aberto. Nada foi enviado.</p>
              </div>
              <button type="button" className="text-2xl text-slate-400" onClick={() => setPreview(null)} aria-label="Fechar">×</button>
            </div>
            <p className="rounded-xl bg-slate-50 p-3 text-sm"><strong>Assunto:</strong> {preview.subject}</p>
            <pre className="mt-3 whitespace-pre-wrap rounded-xl border border-slate-200 p-4 text-sm leading-relaxed text-slate-800">{preview.text}</pre>
            {preview.whatsapp ? (
              <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
                <p className="font-bold">WhatsApp · modelo <code>{preview.whatsapp.template}</code></p>
                <ol className="mt-2 list-decimal pl-5">
                  {preview.whatsapp.variables.map((value, index) => <li key={index}>{value}</li>)}
                </ol>
                <p className="mt-2 text-xs text-emerald-800">Estas são as variáveis {'{{1}}'}, {'{{2}}'}... do modelo aprovado na Meta.</p>
              </div>
            ) : null}
            <div className="mt-5 flex justify-end"><Button variant="secondary" onClick={() => setPreview(null)}>Fechar</Button></div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

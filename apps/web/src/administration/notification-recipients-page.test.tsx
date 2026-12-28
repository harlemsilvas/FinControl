// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationRecipientsPage } from './notification-recipients-page';

const recipient = { id: 'rec-1', companyId: null, companyName: null, fullName: 'Diretoria', email: 'dir@example.com', whatsappNumber: '5511988887777', receiveDaily: true, receiveWeekly: false, isActive: true };
interface MockState {
  override: Record<string, unknown>;
  whatsappPreview: { template: string; variables: string[] } | null;
  sendResult: Record<string, unknown>;
}
const mocks = vi.hoisted(() => {
  const initialState = (): MockState => ({ override: {}, whatsappPreview: null, sendResult: { sent: 1, skipped: 0, failed: 0, alreadySent: 0 } });
  return {
  initialState,
  state: initialState(),
  get: vi.fn((url: string) => {
    if (url === '/api/v1/notification-recipients') return Promise.resolve({ data: { data: [{ ...recipient, ...mocks.state.override }] } });
    if (url === '/api/v1/companies') return Promise.resolve({ data: { data: [{ id: 'company-abc', tradeName: 'ABC Center' }] } });
    if (url === '/api/v1/notifications/weekly/preview') return Promise.resolve({ data: { recipient: 'Diretoria', subject: 'FinControl · Resumo da semana', text: 'Corpo do resumo', itemsCount: 7, overdueCount: 1 } });
    if (url === '/api/v1/notifications/daily/preview') return Promise.resolve({ data: { recipient: 'Diretoria', subject: 'FinControl · Vencimentos de 22/12/2026', text: 'Corpo do aviso', itemsCount: 2, overdueCount: 5, whatsapp: mocks.state.whatsappPreview } });
    return Promise.resolve({ data: { data: [] } });
  }),
  post: vi.fn((url: string, payload?: unknown) => { void payload; return Promise.resolve({ data: url.endsWith('/send') ? mocks.state.sendResult : { id: 'rec-new' } }); }),
  patch: vi.fn((url: string, payload?: unknown) => { void url; void payload; return Promise.resolve({ data: {} }); }),
  delete: vi.fn((url: string) => { void url; return Promise.resolve({ data: {} }); }),
  };
});

vi.mock('../api/http-client', () => ({
  ApiError: class ApiError extends Error { constructor(readonly status: number, readonly code: string, message: string) { super(message); } },
  httpClient: { get: mocks.get, post: mocks.post, patch: mocks.patch, delete: mocks.delete },
}));

afterEach(() => { mocks.state = mocks.initialState(); cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

function renderPage(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><NotificationRecipientsPage /></QueryClientProvider>);
}

describe('NotificationRecipientsPage', () => {
  it('lista os destinatários com contato, empresa e situação', async () => {
    renderPage();
    expect(await screen.findByText('Diretoria')).toBeInTheDocument();
    expect(screen.getByText('dir@example.com')).toBeInTheDocument();
    expect(screen.getByText('WhatsApp +5511988887777')).toBeInTheDocument();
    expect(screen.getByText('Todas as empresas')).toBeInTheDocument();
    expect(screen.getByText('Ativo')).toBeInTheDocument();
  });

  it('cadastra um destinatário enviando os campos da API', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '+ Novo destinatário' }));
    const dialog = screen.getByRole('dialog', { name: 'Novo destinatário' });
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: 'Financeiro' } });
    fireEvent.change(within(dialog).getByLabelText('E-mail'), { target: { value: 'fin@example.com' } });
    await waitFor(() => expect(within(dialog).getByRole('option', { name: 'ABC Center' })).toBeInTheDocument());
    fireEvent.change(within(dialog).getByLabelText('Empresa'), { target: { value: 'company-abc' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar destinatário' }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/v1/notification-recipients', {
      fullName: 'Financeiro', email: 'fin@example.com', whatsappNumber: '', companyId: 'company-abc', receiveDaily: true, receiveWeekly: false, isActive: true,
    }));
  });

  it('pré-visualiza o aviso sem enviar nada', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Pré-visualizar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pré-visualização do aviso' });
    expect(within(dialog).getByText('Corpo do aviso')).toBeInTheDocument();
    expect(within(dialog).getByText(/2 vencimento\(s\) · 5 vencida\(s\) em aberto\. Nada foi enviado\./)).toBeInTheDocument();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('envia agora só depois de confirmar e mostra o resultado', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar agora' }));
    expect(mocks.post).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Enviar agora' }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/v1/notifications/daily/send', { recipientId: 'rec-1' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Aviso enviado');
  });

  it('só mostra as ações do resumo semanal para quem recebe o resumo', async () => {
    renderPage();
    await screen.findByText('Diretoria');
    expect(screen.queryByRole('button', { name: 'Prévia semanal' })).not.toBeInTheDocument();
    cleanup();
    mocks.state.override = { receiveWeekly: true };
    renderPage();
    expect(await screen.findByRole('button', { name: 'Prévia semanal' })).toBeInTheDocument();
    expect(screen.getByText('Aviso diário · Resumo semanal')).toBeInTheDocument();
  });

  it('marca o resumo semanal no cadastro e envia receiveWeekly', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '+ Novo destinatário' }));
    const dialog = screen.getByRole('dialog', { name: 'Novo destinatário' });
    fireEvent.change(within(dialog).getByLabelText('Nome'), { target: { value: 'Sócio' } });
    fireEvent.change(within(dialog).getByLabelText('E-mail'), { target: { value: 'socio@example.com' } });
    fireEvent.click(within(dialog).getByLabelText('Receber o resumo semanal (segunda-feira)'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Salvar destinatário' }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/v1/notification-recipients', expect.objectContaining({ receiveWeekly: true })));
  });

  it('pré-visualiza e envia o resumo semanal pelos endpoints semanais', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    mocks.state.override = { receiveWeekly: true };
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Prévia semanal' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pré-visualização do aviso' });
    expect(within(dialog).getByText('Corpo do resumo')).toBeInTheDocument();
    expect(mocks.post).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Fechar' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Enviar semanal' }));
    await waitFor(() => expect(mocks.post).toHaveBeenCalledWith('/api/v1/notifications/weekly/send', { recipientId: 'rec-1' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Resumo da semana enviado');
  });

  it('mostra o modelo e as variaveis do WhatsApp na previa quando o canal esta ligado', async () => {
    mocks.state.whatsappPreview = { template: 'fincontrol_vencimentos_dia', variables: ['Diretoria', '28/12/2026', '1 conta', 'R$ 100,00', 'nenhuma'] };
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Pré-visualizar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pré-visualização do aviso' });
    expect(within(dialog).getByText('fincontrol_vencimentos_dia')).toBeInTheDocument();
    expect(within(dialog).getByText('R$ 100,00')).toBeInTheDocument();
    expect(within(dialog).getByText('1 conta')).toBeInTheDocument();
  });

  it('sem o canal de WhatsApp a previa nao mostra o bloco do WhatsApp', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Pré-visualizar' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pré-visualização do aviso' });
    expect(within(dialog).queryByText(/modelo aprovado na Meta/)).not.toBeInTheDocument();
  });

  it('informa o resultado de cada canal ao enviar agora (e-mail falhou, WhatsApp aceito)', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    mocks.state.sendResult = { sent: 0, skipped: 0, failed: 1, alreadySent: 0, whatsapp: { sent: 1, skipped: 0, failed: 0, alreadySent: 0 } };
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Enviar agora' }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('O servidor de e-mail recusou o envio');
    expect(status).toHaveTextContent('aceito para envio por WhatsApp');
  });

  it('mostra as acoes de envio para quem so tem WhatsApp (sem e-mail) e esconde se nao tem nenhum contato', async () => {
    mocks.state.override = { email: null };
    renderPage();
    expect(await screen.findByRole('button', { name: 'Pré-visualizar' })).toBeInTheDocument();
    cleanup();
    mocks.state.override = { email: null, whatsappNumber: null };
    renderPage();
    await screen.findByText('Diretoria');
    expect(screen.queryByRole('button', { name: 'Pré-visualizar' })).not.toBeInTheDocument();
  });
});

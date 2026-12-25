// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationRecipientsPage } from './notification-recipients-page';

const recipient = { id: 'rec-1', companyId: null, companyName: null, fullName: 'Diretoria', email: 'dir@example.com', whatsappNumber: '5511988887777', receiveDaily: true, receiveWeekly: false, isActive: true };
const mocks = vi.hoisted(() => ({
  get: vi.fn((url: string) => {
    if (url === '/api/v1/notification-recipients') return Promise.resolve({ data: { data: [recipient] } });
    if (url === '/api/v1/companies') return Promise.resolve({ data: { data: [{ id: 'company-abc', tradeName: 'ABC Center' }] } });
    if (url === '/api/v1/notifications/daily/preview') return Promise.resolve({ data: { recipient: 'Diretoria', subject: 'FinControl · Vencimentos de 22/12/2026', text: 'Corpo do aviso', itemsCount: 2, overdueCount: 5 } });
    return Promise.resolve({ data: { data: [] } });
  }),
  post: vi.fn((url: string, payload?: unknown) => { void payload; return Promise.resolve({ data: url.endsWith('/send') ? { sent: 1, skipped: 0, failed: 0, alreadySent: 0 } : { id: 'rec-new' } }); }),
  patch: vi.fn((url: string, payload?: unknown) => { void url; void payload; return Promise.resolve({ data: {} }); }),
  delete: vi.fn((url: string) => { void url; return Promise.resolve({ data: {} }); }),
}));

vi.mock('../api/http-client', () => ({
  ApiError: class ApiError extends Error { constructor(readonly status: number, readonly code: string, message: string) { super(message); } },
  httpClient: { get: mocks.get, post: mocks.post, patch: mocks.patch, delete: mocks.delete },
}));

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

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
      fullName: 'Financeiro', email: 'fin@example.com', whatsappNumber: '', companyId: 'company-abc', receiveDaily: true, isActive: true,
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
});

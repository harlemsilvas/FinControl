// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/http-client';
import { SupplierCombobox } from './supplier-combobox';

const mocks = vi.hoisted(() => ({
  get: vi.fn((url: string) => {
    if (url === '/api/v1/suppliers/s-2') return Promise.resolve({ data: { id: 's-2', legalName: 'Beta Pecas LTDA' } });
    return Promise.resolve({ data: { data: [
      { id: 's-1', legalName: 'Alfa Distribuidora', tradeName: 'Alfa', documentNumber: '11111111000111' },
      { id: 's-2', legalName: 'Beta Pecas LTDA' }
    ] } });
  }),
  post: vi.fn(() => Promise.resolve({ data: { id: 's-new', legalName: 'Novo Fornecedor' } })),
}));

vi.mock('../api/http-client', async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return { ...actual, httpClient: { get: mocks.get, post: mocks.post } };
});

afterEach(() => { cleanup(); mocks.get.mockClear(); mocks.post.mockClear(); });

function Harness({ initial = '', allowCreate = false }: { initial?: string; allowCreate?: boolean }): ReactElement {
  const [value, setValue] = useState(initial);
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SupplierCombobox value={value} onChange={setValue} required allowCreate={allowCreate} />
      <output data-testid="value">{value}</output>
    </QueryClientProvider>
  );
}

describe('SupplierCombobox', () => {
  it('seleciona com o teclado (setas + Enter) e grava o id', async () => {
    render(<Harness />);
    const input = screen.getByRole('combobox', { name: /Fornecedor/ });
    fireEvent.change(input, { target: { value: 'be' } });
    await screen.findByRole('option', { name: /Alfa Distribuidora/ });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByTestId('value').textContent).toBe('s-2');
    expect(input).toHaveValue('Beta Pecas LTDA');
  });

  it('mostra o nome quando ja chega um id (edicao)', async () => {
    render(<Harness initial="s-2" />);
    expect(await screen.findByDisplayValue('Beta Pecas LTDA')).toBeTruthy();
  });

  it('apagar o texto limpa a selecao', async () => {
    render(<Harness initial="s-2" />);
    const input = await screen.findByDisplayValue('Beta Pecas LTDA');
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.getByTestId('value').textContent).toBe('');
    expect(input).toHaveValue('');
  });

  it('sem selecao, sair do campo descarta o texto digitado', () => {
    render(<Harness />);
    const input = screen.getByRole('combobox', { name: /Fornecedor/ });
    fireEvent.change(input, { target: { value: 'xyz' } });
    fireEvent.blur(input);
    expect(input).toHaveValue('');
    expect(screen.getByTestId('value').textContent).toBe('');
  });

  it('sem permissao nao oferece cadastrar', async () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole('combobox', { name: /Fornecedor/ }), { target: { value: 'be' } });
    await screen.findByRole('option', { name: /Beta Pecas/ });
    expect(screen.queryByRole('option', { name: /Cadastrar/ })).toBeNull();
  });

  it('cadastra um fornecedor novo a partir do texto digitado e o seleciona', async () => {
    render(<Harness allowCreate />);
    const input = screen.getByRole('combobox', { name: /Fornecedor/ });
    fireEvent.change(input, { target: { value: 'be' } });
    fireEvent.mouseDown(await screen.findByRole('option', { name: /Cadastrar/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(screen.getByLabelText(/Razão social/)).toHaveValue('be');
    fireEvent.change(screen.getByLabelText(/Razão social/), { target: { value: 'Novo Fornecedor' } });
    fireEvent.change(screen.getByLabelText(/CNPJ/), { target: { value: '11222333000181' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));
    await waitFor(() => expect(screen.getByTestId('value').textContent).toBe('s-new'));
    expect(mocks.post).toHaveBeenCalledWith('/api/v1/suppliers', { supplierType: 'COMPANY', legalName: 'Novo Fornecedor', documentNumber: '11222333000181' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(input).toHaveValue('Novo Fornecedor');
  });

  it('mostra o erro da API e mantem o dialogo aberto', async () => {
    mocks.post.mockRejectedValueOnce(new ApiError(409, 'CONFLICT', 'Já existe fornecedor com este documento.'));
    render(<Harness allowCreate />);
    fireEvent.change(screen.getByRole('combobox', { name: /Fornecedor/ }), { target: { value: 'be' } });
    fireEvent.mouseDown(await screen.findByRole('option', { name: /Cadastrar/ }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Já existe fornecedor');
    expect(screen.getByTestId('value').textContent).toBe('');
  });

  it('valida o nome minimo antes de enviar', async () => {
    render(<Harness allowCreate />);
    fireEvent.change(screen.getByRole('combobox', { name: /Fornecedor/ }), { target: { value: 'be' } });
    fireEvent.mouseDown(await screen.findByRole('option', { name: /Cadastrar/ }));
    await screen.findByRole('dialog');
    fireEvent.change(screen.getByLabelText(/Razão social/), { target: { value: 'a' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cadastrar' }));
    expect((await screen.findByRole('alert')).textContent).toContain('mínimo 2');
    expect(mocks.post).not.toHaveBeenCalled();
  });
});

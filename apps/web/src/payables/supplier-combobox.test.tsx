// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SupplierCombobox } from './supplier-combobox';

const mocks = vi.hoisted(() => ({
  get: vi.fn((url: string) => {
    if (url === '/api/v1/suppliers/s-2') return Promise.resolve({ data: { id: 's-2', legalName: 'Beta Pecas LTDA' } });
    return Promise.resolve({ data: { data: [
      { id: 's-1', legalName: 'Alfa Distribuidora', tradeName: 'Alfa', documentNumber: '11111111000111' },
      { id: 's-2', legalName: 'Beta Pecas LTDA' }
    ] } });
  })
}));

vi.mock('../api/http-client', () => ({ httpClient: { get: mocks.get } }));

afterEach(() => { cleanup(); mocks.get.mockClear(); });

function Harness({ initial = '' }: { initial?: string }): ReactElement {
  const [value, setValue] = useState(initial);
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SupplierCombobox value={value} onChange={setValue} required />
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
});

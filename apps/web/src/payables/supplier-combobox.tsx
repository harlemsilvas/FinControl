import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState, type KeyboardEvent, type ReactElement } from 'react';
import { httpClient } from '../api/http-client';
import type { ListResponse } from './payables-types';
import { QuickSupplierDialog } from './quick-supplier-dialog';

interface SupplierOption {
  id: string;
  legalName?: string;
  tradeName?: string | null;
  documentNumber?: string | null;
}

const SEARCH_DELAY_MS = 250;
const RESULT_LIMIT = 20;

function supplierLabel(item: SupplierOption): string {
  return item.legalName ?? item.tradeName ?? item.id;
}

function useDebounced(value: string): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), SEARCH_DELAY_MS);
    return (): void => clearTimeout(timer);
  }, [value]);
  return debounced;
}

export interface SupplierComboboxProps {
  value: string;
  onChange: (id: string) => void;
  /** Avisa o nome do fornecedor selecionado (ou '' quando nao ha selecao). */
  onLabelChange?: (label: string) => void;
  label?: string;
  required?: boolean;
  invalid?: boolean;
  /** Permite cadastrar um fornecedor novo a partir do texto digitado (exige MASTER_DATA_MANAGE). */
  allowCreate?: boolean;
  className?: string;
}

export function SupplierCombobox({ value, onChange, onLabelChange, label = 'Fornecedor', required = false, invalid = false, allowCreate = false, className = '' }: SupplierComboboxProps): ReactElement {
  const listId = useId();
  const inputId = `${listId}-input`;
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [selectedLabel, setSelectedLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const search = useDebounced(text.trim());

  const results = useQuery({
    queryKey: ['payable-supplier-search', search],
    enabled: open,
    queryFn: async () => (await httpClient.get<ListResponse<SupplierOption>>('/api/v1/suppliers', { params: { search: search || undefined, pageSize: RESULT_LIMIT, active: true } })).data.data,
    staleTime: 30000
  });

  // Edicao/duplicacao: resolve o nome quando ha id mas ainda nao ha selecao feita nesta tela.
  const resolved = useQuery({
    queryKey: ['payable-supplier', value],
    enabled: Boolean(value) && !selectedLabel,
    queryFn: async () => (await httpClient.get<SupplierOption>(`/api/v1/suppliers/${value}`)).data,
    staleTime: 60000
  });

  useEffect(() => {
    if (!value) {
      // Reset externo (ex.: Salvar e Novo): havia selecao e o valor foi zerado; limpa o texto.
      if (selectedLabel) {
        setSelectedLabel('');
        setText('');
        onLabelChange?.('');
      }
    } else if (!selectedLabel && resolved.data?.id === value) {
      const name = supplierLabel(resolved.data);
      setSelectedLabel(name);
      setText(name);
      onLabelChange?.(name);
    }
  }, [value, selectedLabel, resolved.data, onLabelChange]);

  // Enquanto o debounce nao dispara, nao mostra a lista da busca anterior (evita escolher o fornecedor errado).
  const pending = text.trim() !== search;
  const options = pending ? [] : results.data ?? [];
  const canOfferCreate = allowCreate && !pending && !results.isLoading && text.trim().length >= 2;
  const createIndex = options.length;

  function choose(item: SupplierOption): void {
    const name = supplierLabel(item);
    setSelectedLabel(name);
    setText(name);
    setOpen(false);
    onChange(item.id);
    onLabelChange?.(name);
  }

  function startCreate(): void {
    setOpen(false);
    setCreating(true);
  }

  function onType(next: string): void {
    setText(next);
    setOpen(true);
    setActive(0);
    if (value) {
      setSelectedLabel('');
      onChange('');
      onLabelChange?.('');
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(index + 1, canOfferCreate ? createIndex : Math.max(options.length - 1, 0)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter' && open && canOfferCreate && active === createIndex) {
      event.preventDefault();
      startCreate();
    } else if (event.key === 'Enter' && open && options[active]) {
      event.preventDefault();
      choose(options[active]);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  }

  function onBlur(): void {
    setOpen(false);
    // Sem selecao valida, nao deixa texto solto que pareca um fornecedor escolhido.
    if (!value) setText('');
  }

  return (
    <div className={`relative grid gap-1.5 text-sm font-medium ${className}`}>
      <label htmlFor={inputId}>
        {label}
        {required && <span className="text-red-600"> *</span>}
      </label>
      <input
        id={inputId}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-required={required}
        aria-invalid={invalid}
        aria-activedescendant={open && options[active] ? `${listId}-${options[active].id}` : undefined}
        autoComplete="off"
        placeholder="Digite o nome ou CNPJ do fornecedor"
        value={text}
        onChange={(event) => onType(event.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100 aria-[invalid=true]:border-red-600"
      />
      {open && (
        <ul id={listId} role="listbox" aria-label={label} className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {(pending || results.isLoading) && <li className="px-3 py-2 text-slate-500">Buscando...</li>}
          {!pending && !results.isLoading && options.length === 0 && !canOfferCreate && <li className="px-3 py-2 text-slate-500">Nenhum fornecedor encontrado</li>}
          {options.map((item, index) => (
            <li
              key={item.id}
              id={`${listId}-${item.id}`}
              role="option"
              aria-selected={item.id === value}
              onMouseDown={(event) => { event.preventDefault(); choose(item); }}
              onMouseEnter={() => setActive(index)}
              className={`cursor-pointer px-3 py-2 ${index === active ? 'bg-teal-50' : ''}`}
            >
              <span className="block font-semibold text-slate-900">{supplierLabel(item)}</span>
              {(item.tradeName || item.documentNumber) && <span className="block text-xs text-slate-500">{[item.tradeName, item.documentNumber].filter(Boolean).join(' · ')}</span>}
            </li>
          ))}
          {canOfferCreate && (
            <li
              role="option"
              aria-selected={false}
              onMouseDown={(event) => { event.preventDefault(); startCreate(); }}
              onMouseEnter={() => setActive(createIndex)}
              className={`cursor-pointer border-t border-slate-100 px-3 py-2 font-semibold text-teal-700 ${active === createIndex ? 'bg-teal-50' : ''}`}
            >
              + Cadastrar “{text.trim()}”
            </li>
          )}
        </ul>
      )}
      {creating && (
        <QuickSupplierDialog
          initialName={text}
          onClose={() => setCreating(false)}
          onCreated={(supplier) => { setCreating(false); choose(supplier); }}
        />
      )}
    </div>
  );
}

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, httpClient } from '../api/http-client';
import { digitsOnly, formatCnpj, formatCpf } from '../master-data/input-format';

type SupplierType = 'COMPANY' | 'INDIVIDUAL' | 'FOREIGN';

export interface CreatedSupplier {
  id: string;
  legalName?: string;
  tradeName?: string | null;
  documentNumber?: string | null;
}

const typeLabels: Record<SupplierType, string> = {
  COMPANY: 'Pessoa jurídica (CNPJ)',
  INDIVIDUAL: 'Pessoa física (CPF)',
  FOREIGN: 'Estrangeiro'
};

function formatDocument(value: string, type: SupplierType): string {
  if (type === 'COMPANY') return formatCnpj(value);
  if (type === 'INDIVIDUAL') return formatCpf(value);
  return value;
}

const fieldClass = 'min-h-10 rounded-lg border border-slate-300 bg-white px-3 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-100';

export function QuickSupplierDialog({ initialName, onCreated, onClose }: {
  initialName: string;
  onCreated: (supplier: CreatedSupplier) => void;
  onClose: () => void;
}): ReactElement {
  const queryClient = useQueryClient();
  const nameRef = useRef<HTMLInputElement>(null);
  const [supplierType, setSupplierType] = useState<SupplierType>('COMPANY');
  const [legalName, setLegalName] = useState(initialName.trim());
  const [documentNumber, setDocumentNumber] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => { nameRef.current?.focus(); }, []);

  async function submit(event: FormEvent): Promise<void> {
    // O dialogo e renderizado em portal dentro do <form> da conta: nao deixa o submit subir para ele.
    event.preventDefault();
    event.stopPropagation();
    if (legalName.trim().length < 2) { setError('Informe o nome do fornecedor (mínimo 2 caracteres).'); return; }
    setSaving(true);
    setError('');
    try {
      const document = documentNumber.trim();
      const response = await httpClient.post<CreatedSupplier>('/api/v1/suppliers', {
        supplierType,
        legalName: legalName.trim(),
        ...(document ? { documentNumber: supplierType === 'FOREIGN' ? document : digitsOnly(document) } : {})
      });
      await queryClient.invalidateQueries({ queryKey: ['suppliers'] });
      onCreated(response.data);
    } catch (caught) {
      setError(caught instanceof ApiError && caught.message ? caught.message : 'Não foi possível cadastrar o fornecedor.');
      setSaving(false);
    }
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4" onKeyDown={onKeyDown}>
      <form role="dialog" aria-modal="true" aria-labelledby="quick-supplier-title" onSubmit={(event) => { void submit(event); }} className="grid w-full max-w-md gap-4 rounded-2xl bg-white p-6 shadow-xl">
        <div>
          <h2 id="quick-supplier-title" className="text-lg font-bold text-slate-950">Cadastrar fornecedor</h2>
          <p className="text-sm text-slate-500">Cadastro rápido. Os demais dados podem ser completados depois em Cadastros &gt; Fornecedores.</p>
        </div>
        <label className="grid gap-1.5 text-sm font-medium">
          <span>Tipo</span>
          <select className={fieldClass} value={supplierType} onChange={(event) => { setSupplierType(event.target.value as SupplierType); setDocumentNumber(''); }}>
            {(Object.keys(typeLabels) as SupplierType[]).map((type) => <option key={type} value={type}>{typeLabels[type]}</option>)}
          </select>
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          <span>{supplierType === 'INDIVIDUAL' ? 'Nome' : 'Razão social'}<span className="text-red-600"> *</span></span>
          <input ref={nameRef} className={fieldClass} value={legalName} maxLength={200} onChange={(event) => setLegalName(event.target.value)} />
        </label>
        <label className="grid gap-1.5 text-sm font-medium">
          <span>{supplierType === 'COMPANY' ? 'CNPJ' : supplierType === 'INDIVIDUAL' ? 'CPF' : 'Documento'} (opcional)</span>
          <input className={fieldClass} value={documentNumber} inputMode={supplierType === 'FOREIGN' ? 'text' : 'numeric'} onChange={(event) => setDocumentNumber(formatDocument(event.target.value, supplierType))} />
        </label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700">Cancelar</button>
          <button type="submit" disabled={saving} className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Cadastrando...' : 'Cadastrar'}</button>
        </div>
      </form>
    </div>,
    document.body
  );
}

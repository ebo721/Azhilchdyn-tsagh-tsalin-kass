import { useState } from 'react';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import {
  type InventoryPurchase, type InventoryPurchaseBankSuggestion,
  useConfirmInventoryPurchasePayment, useListInventoryPurchasePaymentBankSuggestions,
  useListInventoryPurchaseReceivableOptions, useSettleInventoryPurchaseReceivable,
  getListInventoryPurchaseReceivableOptionsQueryKey,
  getListInventoryPurchasePaymentBankSuggestionsQueryKey,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Modal, ErrorBlock, LoadingBlock } from '@/components/ui-primitives';
import { dateLabel, money, today } from '@/lib/app-shared';
import { cn } from '@/lib/utils';

export function invalidateInventoryPayments(qc: QueryClient) {
  return qc.invalidateQueries({ predicate: query => {
    const path = query.queryKey[0];
    return typeof path === 'string' && [
      '/api/inventory', '/api/journal', '/api/ar-ap', '/api/cash', '/api/bank-transactions', '/api/dashboard',
    ].some(prefix => path.startsWith(prefix));
  } });
}

export function InventoryPurchasePayment({ purchase, onClose, onCancel, cancelling = false }: {
  purchase: InventoryPurchase; onClose: () => void; onCancel: () => void; cancelling?: boolean;
}) {
  const qc = useQueryClient();
  const [method, setMethod] = useState<'bank' | 'receivable'>('bank');
  const [bank, setBank] = useState<InventoryPurchaseBankSuggestion | null>(null);
  const [employeeId, setEmployeeId] = useState('');
  const [receivableId, setReceivableId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [requestKey] = useState(() => crypto.randomUUID());
  const [localError, setLocalError] = useState('');
  const bankMutation = useConfirmInventoryPurchasePayment();
  const receivableMutation = useSettleInventoryPurchaseReceivable();
  const bankOptions = useListInventoryPurchasePaymentBankSuggestions(purchase.id, {
    query: { queryKey: getListInventoryPurchasePaymentBankSuggestionsQueryKey(purchase.id), staleTime: 0, refetchOnMount: 'always' },
  });
  const receivables = useListInventoryPurchaseReceivableOptions(purchase.id, {
    query: { queryKey: getListInventoryPurchaseReceivableOptionsQueryKey(purchase.id), enabled: method === 'receivable', staleTime: 0, refetchOnMount: 'always' },
  });
  const remaining = purchase.remainingAmount ?? Math.max(0, purchase.totalAmount - (purchase.paymentAmount ?? 0));
  const employees = [...new Map((receivables.data ?? []).map(r => [r.employeeId, r.employeeName])).entries()];
  const options = (receivables.data ?? []).filter(r => String(r.employeeId) === employeeId);
  const selected = options.find(r => String(r.id) === receivableId);
  const busy = bankMutation.isPending || receivableMutation.isPending || cancelling;
  const error = bankMutation.error ?? receivableMutation.error;
  const message = localError || (error as { data?: { error?: string } } | null)?.data?.error
    || (error ? 'Төлбөрийг баталж чадсангүй. Мэдээллээ шинэчлээд дахин оролдоно уу.' : '');
  const changeMethod = (next: 'bank' | 'receivable') => {
    setMethod(next); setLocalError(''); bankMutation.reset(); receivableMutation.reset();
  };
  const saved = async () => {
    await invalidateInventoryPayments(qc);
    onClose();
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setLocalError('');
    if (method === 'bank') {
      if (!bank) return;
      if (Math.round(bank.amount * 100) !== Math.round(remaining * 100)) {
        setLocalError('Банкны гүйлгээний дүн үлдэгдэл төлбөртэй тэнцүү байх ёстой.'); return;
      }
      bankMutation.mutate({ id: purchase.id, data: {
        bankTransactionId: bank.id, amount: bank.amount, date: bank.transactionAt.slice(0, 10),
      } }, { onSuccess: saved });
    } else {
      const value = Number(amount);
      if (!selected || !Number.isFinite(value) || value <= 0 || value > Math.min(selected.openAmount, remaining)) {
        setLocalError('Хаах дүн авлага болон худалдан авалтын үлдэгдлээс хэтрэхгүй байх ёстой.'); return;
      }
      receivableMutation.mutate({ id: purchase.id, data: {
        employeeId: selected.employeeId, receivableId: selected.id, amount: value, date, requestKey,
      } }, { onSuccess: saved });
    }
  };
  const field = 'h-10 w-full rounded-lg border border-input bg-background px-3 text-sm';
  return <Modal title="Худалдан авалтын төлбөр" detail={`${purchase.supplierName} · Нийт ${money(purchase.totalAmount)}`} onClose={() => { if (!busy) onClose(); }}>
    <form onSubmit={submit} className="space-y-4" data-testid="form-inventory-payment">
      <div className="rounded-lg bg-secondary/50 p-3 text-sm" data-testid="inventory-payment-balances">
        <p>Төлсөн: <strong className="font-mono">{money(purchase.paymentAmount ?? 0)}</strong></p>
        <p>Үлдэгдэл: <strong className="font-mono">{money(remaining)}</strong></p>
      </div>
      {!!purchase.receivableSettlements?.length && <section className="space-y-2 text-xs" data-testid="inventory-receivable-history">
        <h3 className="font-bold">Авлагаас хаасан түүх</h3>
        {purchase.receivableSettlements.map(row => <p key={row.journalEntryId} className="flex flex-wrap justify-between gap-1 rounded border border-border p-2">
          <span>{row.employeeName} · Авлага #{row.receivableId} · {dateLabel(row.date)}</span><strong>{money(row.amount)}</strong>
        </p>)}
      </section>}
      {remaining > 0 && <>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Төлбөрийн эх үүсвэр">
          <Button type="button" disabled={busy} variant={method === 'bank' ? 'default' : 'outline'} onClick={() => changeMethod('bank')} data-testid="button-payment-method-bank">Банкнаас төлөх</Button>
          <Button type="button" disabled={busy} variant={method === 'receivable' ? 'default' : 'outline'} onClick={() => changeMethod('receivable')} data-testid="button-payment-method-receivable">Авлагаас хаах</Button>
        </div>
        {method === 'bank' ? <section>
          <h3 className="text-sm font-bold">Тохирох банкны гүйлгээ</h3>
          <p className="mt-1 text-xs text-muted-foreground">Бүх сарын бараа материал, хангамжийн материалаар ангилсан, өөр худалдан авалтад ашиглаагүй гүйлгээнүүд. Бүртгэл хүлээгдэж буй төлбөр мөн багтана. Үлдэгдэл {money(remaining)}-тэй тэнцүү дүнг сонгоно.</p>
          <div className="mt-3 max-h-56 space-y-2 overflow-y-auto" data-testid="inventory-payment-bank-suggestions">
            {bankOptions.isLoading ? <LoadingBlock className="h-20" /> : bankOptions.isError ? <ErrorBlock onRetry={() => bankOptions.refetch()} />
              : !bankOptions.data?.length ? <p className="py-3 text-sm text-muted-foreground">Тохирох банкны гүйлгээ олдсонгүй.</p>
              : bankOptions.data.map(row => <button key={row.id} type="button" disabled={busy} onClick={() => setBank(row)}
                className={cn('w-full rounded-lg border p-3 text-left text-sm', bank?.id === row.id ? 'border-primary bg-primary/5' : 'border-border')}
                data-testid={`button-select-inventory-bank-${row.id}`}>
                <span className="block break-words">{row.description || 'Банкны гүйлгээ'}</span>
                <span className="text-xs text-muted-foreground">{dateLabel(row.transactionAt.slice(0, 10))}</span>
                <strong className="float-right font-mono">{money(row.amount)}</strong>
              </button>)}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="space-y-1 text-xs font-semibold">Төлсөн огноо<input className={field} type="date" readOnly value={bank?.transactionAt.slice(0, 10) ?? ''} data-testid="input-inventory-payment-date" /></label>
            <label className="space-y-1 text-xs font-semibold">Төлсөн дүн<input className={field} readOnly value={bank?.amount ?? ''} data-testid="input-inventory-payment-amount" /></label>
          </div>
        </section> : <section className="space-y-3">
          <p className="text-xs text-muted-foreground">Ажилтны авлага багасна. Банк, кассаас дахин мөнгө гарахгүй.</p>
          {receivables.isLoading ? <LoadingBlock className="h-20" /> : receivables.isError ? <ErrorBlock onRetry={() => receivables.refetch()} /> : !employees.length
            ? <p className="text-sm text-muted-foreground">Нээлттэй авлагатай ажилтан олдсонгүй.</p>
            : <>
              <label className="block space-y-1 text-xs font-semibold">Ажилтан<select required disabled={busy} value={employeeId} className={field} onChange={e => { setEmployeeId(e.target.value); setReceivableId(''); setAmount(''); }} data-testid="select-inventory-payment-employee">
                <option value="">Ажилтан сонгох</option>{employees.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select></label>
              <label className="block space-y-1 text-xs font-semibold">Хаах авлага<select required disabled={!employeeId || busy} value={receivableId} className={field} onChange={e => {
                setReceivableId(e.target.value); const r = options.find(o => String(o.id) === e.target.value);
                setAmount(r ? String(Math.min(remaining, r.openAmount)) : '');
              }} data-testid="select-inventory-payment-receivable">
                <option value="">Авлага сонгох</option>{options.map(r => <option key={r.id} value={r.id}>#{r.id} · {dateLabel(r.date)} · {r.description} · Үлдэгдэл {money(r.openAmount)}</option>)}
              </select></label>
              {selected && <p className="text-xs" data-testid="text-inventory-receivable-open">Авлагын үлдэгдэл: {money(selected.openAmount)}</p>}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs font-semibold">Хаах огноо<input required disabled={busy} className={field} type="date" min={[purchase.date, selected?.date ?? ''].sort().at(-1)} value={date} onChange={e => setDate(e.target.value)} data-testid="input-inventory-receivable-date" /></label>
                <label className="space-y-1 text-xs font-semibold">Хаах дүн<input required disabled={busy} className={field} type="number" min="0.01" step="0.01" max={Math.min(remaining, selected?.openAmount ?? 0)} value={amount} onChange={e => setAmount(e.target.value)} data-testid="input-inventory-receivable-amount" /></label>
              </div>
            </>}
        </section>}
      </>}
      {message && <p role="alert" className="text-xs font-semibold text-destructive">{message}</p>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
        {(purchase.paymentAmount ?? 0) > 0 && <Button type="button" variant="destructive" disabled={busy} onClick={onCancel} data-testid="button-cancel-all-inventory-payments">Бүх төлбөр цуцлах</Button>}
        <Button type="button" variant="outline" disabled={busy} onClick={onClose} data-testid="button-cancel-inventory-payment">Болих</Button>
        {remaining > 0 && <Button type="submit" disabled={busy || (method === 'bank' ? !bank : !selected || !amount)} data-testid="button-confirm-inventory-payment">{busy ? 'Баталж байна...' : method === 'bank' ? 'Холбож батлах' : 'Авлагаас хаах'}</Button>}
      </div>
    </form>
  </Modal>;
}

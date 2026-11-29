import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getListBankTransactionJournalReviewQueryKey, getListBankTransactionsQueryKey,
  getListJournalReceivablesQueryKey, getListJournalPayablesQueryKey,
  getListCashPayableSettlementsQueryKey,
  useGetAuthSession, useListChartOfAccounts, useListEmployees, useListJournalSuppliers, usePostBankTransactionJournal,
  useListJournalReceivables, useListJournalPayables,
} from '@workspace/api-client-react';
import { allocateBankPaymentFifo } from '@workspace/api-zod/bank-payable-fifo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { LoadingBlock, Modal } from '@/components/ui-primitives';
import { dateLabel } from '@/lib/app-shared';
import { BankCounterpartyPicker } from './BankCounterpartyPicker';

export type BankArApRow = {
  id: number; type: 'income' | 'expense'; amount: number; description: string;
  counterparty?: string | null; date?: string; transactionAt?: string;
};

const exactMoney = (value: number) => `${new Intl.NumberFormat('mn-MN', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value)} ₮`;

const cls = 'h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary';

export function useBankDebtAccess() {
  const session = useGetAuthSession();
  return session.data?.role === 'admin' || session.data?.role === 'accountant';
}

export function BankArApOpenButton({ row, onOpen, disabled, mode = 'create' }: { row: BankArApRow; onOpen: () => void; disabled?: boolean; mode?: 'create' | 'settle' }) {
  const allowed = useBankDebtAccess();
  if (!allowed) return null;
  if (mode === 'settle') {
    const label = row.type === 'income' ? 'Авлагаас хасах' : 'Өглөгөөс хасах';
    return (
      <Button type="button" size="sm" variant="outline" onClick={onOpen} disabled={disabled}
        aria-label={`${row.description} ${label}`} data-testid={`settle-bank-debt-${row.id}`}>{label}</Button>
    );
  }
  return (
    <Button type="button" size="sm" variant="outline" onClick={onOpen} disabled={disabled}
      aria-label={`${row.description} шинэ ${row.type === 'expense' ? 'авлага' : 'өглөг'} үүсгэх`}
      data-testid={`button-create-bank-debt-${row.id}`}>
      {row.type === 'expense' ? 'Шинэ авлага үүсгэх' : 'Шинэ өглөг үүсгэх'}
    </Button>
  );
}

function message(error: unknown): string {
  const e = error as { data?: { error?: string } | null; message?: string } | null;
  const detail = typeof e?.data?.error === 'string' ? e.data.error : '';
  const hint = /1500|1510|1800|худалдан авалтын баримт|эд хөрөнгийн|эд хөрөнгө/i.test(detail)
    ? ' Банкны гүйлгээний жагсаалт дээр дансыг зориудаар өөрчилж ангилсны дараа дахин оролдоно уу; систем данс автоматаар солихгүй.' : '';
  return `Бүртгэх боломжгүй байна.${detail ? ` ${detail}` : ''}${hint} Сонгосон утгууд хэвээр байна, дахин оролдож болно.`;
}

function useAfterPosted(row: BankArApRow, onClose: () => void, onSaved?: () => void) {
  const qc = useQueryClient();
  return () => {
    qc.setQueryData<{ id: number }[] | undefined>(getListBankTransactionJournalReviewQueryKey(), (cur) => cur?.filter((r) => r.id !== row.id));
    void qc.invalidateQueries({ queryKey: getListBankTransactionJournalReviewQueryKey() });
    void qc.invalidateQueries({ queryKey: getListBankTransactionsQueryKey() });
    void qc.invalidateQueries({ queryKey: getListCashPayableSettlementsQueryKey() });
    void qc.invalidateQueries({ predicate: (query) => typeof query.queryKey[0] === 'string' && (query.queryKey[0] as string).startsWith('/api/journal') });
    onSaved?.();
    onClose();
  };
}

function FixedBankFacts({ row }: { row: BankArApRow }) {
  const when = row.date ?? row.transactionAt ?? '';
  return (
    <dl className="grid gap-3 rounded-xl border border-border bg-secondary/35 p-3 text-xs sm:grid-cols-3" data-testid="section-bank-ar-ap-fixed">
      <div><dt className="text-muted-foreground">Банкны огноо</dt><dd className="font-mono font-semibold" data-testid="text-bank-ar-ap-date">{when ? dateLabel(when.slice(0, 10)) : '-'}</dd></div>
      <div><dt className="text-muted-foreground">Дүн</dt><dd className="font-mono font-semibold" data-testid="text-bank-ar-ap-amount">{exactMoney(row.amount)}</dd></div>
      <div className="sm:col-span-3"><dt className="text-muted-foreground">Гүйлгээний утга</dt><dd className="break-words font-semibold" data-testid="text-bank-ar-ap-description">{row.description}{row.counterparty ? ` - ${row.counterparty}` : ''}</dd></div>
    </dl>
  );
}

const cents = (v: number) => Math.round(v * 100);

type Debt = { id: number; partyType: string; partyId: number; partyLabel: string; date?: string; description: string; balance: number };

function BankDebtSettleForm({ row, onClose, onSaved }: { row: BankArApRow; onClose: () => void; onSaved?: () => void }) {
  const income = row.type === 'income';
  const code = income ? '1200' : '2000';
  const allowed = useBankDebtAccess();
  const post = usePostBankTransactionJournal();
  const accounts = useListChartOfAccounts();
  const rp = { status: 'open' as const };
  const recv = useListJournalReceivables(rp, { query: { queryKey: getListJournalReceivablesQueryKey(rp), enabled: income, refetchOnMount: 'always', staleTime: 0 } });
  const pay = useListJournalPayables(rp, { query: { queryKey: getListJournalPayablesQueryKey(rp), enabled: !income, refetchOnMount: 'always', staleTime: 0 } });
  const done = useAfterPosted(row, onClose, onSaved);
  const [search, setSearch] = useState('');
  const [partyKey, setPartyKey] = useState('');
  const [payableMode, setPayableMode] = useState<'employee' | 'supplier'>('employee');
  const [lines, setLines] = useState([{ targetId: '', amount: String(row.amount) }]);
  const [touched, setTouched] = useState(false);
  const debtQuery = income ? recv : pay;
  const account = accounts.data?.find((a) => a.code === code && a.isActive);
  const bankDate = (row.date ?? row.transactionAt ?? '').slice(0, 10);
  const debts: Debt[] = useMemo(() => income
    ? (recv.data ?? []).map((r) => ({ id: r.id, partyType: r.partyType, partyId: r.partyId, partyLabel: r.partyLabel, date: r.date, description: r.description ?? '', balance: r.openAmount }))
    : (pay.data ?? []).map((r) => ({ id: r.id, partyType: r.partyType, partyId: r.partyId, partyLabel: r.partyLabel, date: r.date, description: r.description, balance: r.remainingBalance })),
  [income, recv.data, pay.data]);
  const q = search.trim().toLocaleLowerCase('mn-MN');
  const typeLabel = (t: string) => (t === 'employee' ? 'Ажилтан' : 'Нийлүүлэгч');
  const early = (d: Debt) => Boolean(d.date && bankDate && bankDate < d.date);
  const supplierDebts = income ? [] : debts.filter((debt) => debt.partyType === 'supplier');
  const manualDebts = income ? debts : supplierDebts;
  const options = manualDebts.filter((d) => !q || lines.some(line => String(d.id) === line.targetId) || `${d.partyLabel} ${d.description} ${d.date ?? ''}`.toLocaleLowerCase('mn-MN').includes(q));
  const payableParties = useMemo(() => {
    const grouped = new Map<string, { key: string; label: string; balance: number }>();
    for (const debt of debts) {
      if (debt.partyType !== 'employee' || !debt.date || !bankDate || debt.date > bankDate) continue;
      const key = `${debt.partyType}:${debt.partyId}`;
      const current = grouped.get(key) ?? { key, label: `${debt.partyLabel} (${typeLabel(debt.partyType)})`, balance: 0 };
      current.balance = (cents(current.balance) + cents(debt.balance)) / 100;
      grouped.set(key, current);
    }
    return [...grouped.values()].sort((a, b) => a.label.localeCompare(b.label, 'mn'));
  }, [debts, bankDate]);
  const visiblePayableParties = payableParties.filter((item) => !q || item.key === partyKey || item.label.toLocaleLowerCase('mn-MN').includes(q));
  const selectedParty = payableParties.find((item) => item.key === partyKey);
  const selectedPartyDebts = useMemo(() => partyKey
    ? debts.filter((debt) => debt.partyType === 'employee' && `${debt.partyType}:${debt.partyId}` === partyKey)
    : [], [debts, partyKey]);
  const hasEmployeePayables = debts.some((debt) => debt.partyType === 'employee');
  const hasSupplierPayables = supplierDebts.length > 0;
  const activePayableMode = payableMode === 'employee' && payableParties.length === 0 && hasSupplierPayables
    ? 'supplier'
    : payableMode === 'supplier' && !hasSupplierPayables && payableParties.length > 0 ? 'employee' : payableMode;
  const manualMode = income || activePayableMode === 'supplier';
  const fifo = useMemo(() => allocateBankPaymentFifo(
    selectedPartyDebts.map((debt) => ({ id: debt.id, date: debt.date, remainingBalance: debt.balance })),
    row.amount,
    bankDate,
  ), [selectedPartyDebts, row.amount, bankDate]);
  const loading = accounts.isLoading || debtQuery.isLoading || debtQuery.isFetching;
  const loadFailed = accounts.isError || debtQuery.isError;
  const lineProblem = (line: typeof lines[number]) => {
    const selected = manualDebts.find(d => String(d.id) === line.targetId);
    const amount = Number(line.amount);
    return !selected ? (line.targetId ? 'Сонгосон өр олдсонгүй эсвэл хаагдсан байна. Жагсаалтаас дахин сонгоно уу.' : 'Хасах өрөө сонгоно уу.')
      : early(selected) ? 'Банкны огноо сонгосон өрийн огнооноос өмнө байна.'
      : lines.filter(l => l.targetId === line.targetId).length > 1 ? 'Нэг өрийг давхар сонгож болохгүй.'
      : !/^\d+(\.\d{1,2})?$/.test(line.amount) || !Number.isSafeInteger(cents(amount)) || amount <= 0 ? 'Эерэг дүнг бутархайн хоёр хүртэл оронтой оруулна уу.'
      : cents(amount) > cents(selected.balance) ? 'Хуваарилалтын дүн өрийн үлдэгдлээс их байна.' : '';
  };
  const manualTotal = lines.reduce((sum, line) => sum + (Number.isFinite(Number(line.amount)) ? cents(Number(line.amount)) : 0), 0);
  const manualDifference = cents(row.amount) - manualTotal;
  const manualProblem = lines.map(lineProblem).find(Boolean) || (manualDifference !== 0 ? 'Хуваарилалтын нийлбэр банкны дүнтэй яг тэнцүү байх ёстой.' : '');
  const total = income || activePayableMode === 'supplier'
    ? manualTotal
    : cents(fifo.allocatedAmount);
  const difference = income || activePayableMode === 'supplier' ? manualDifference : cents(fifo.unallocatedAmount);
  const payableProblem = !partyKey ? 'Ажилтан сонгоно уу.'
    : fifo.unallocatedAmount !== 0 ? 'Сонгосон ажилтны тухайн өдрийн өглөгийн үлдэгдэл банкны дүнг хүрэхгүй байна.' : '';
  const problem = income || activePayableMode === 'supplier' ? manualProblem : payableProblem;
  const updateLine = (index: number, change: Partial<typeof lines[number]>) => setLines(cur => cur.map((line, i) => i === index ? { ...line, ...change } : line));
  const missingAccount = !loading && !loadFailed && !account;
  const pending = post.isPending;

  const submit = () => {
    setTouched(true);
    if (pending || loading || loadFailed || problem || !account || !allowed) return;
    const settlements = income
      ? lines.map(line => ({ amount: Number(line.amount), receivableId: Number(line.targetId) }))
      : activePayableMode === 'employee'
        ? fifo.settlements
        : lines.map(line => ({ amount: Number(line.amount), payableId: Number(line.targetId) }));
    post.mutate({ id: row.id, data: { accountId: account.id, settlements } }, { onSuccess: done, onError: () => { void debtQuery.refetch(); } });
  };
  const retry = () => { void accounts.refetch(); void debtQuery.refetch(); };

  return (
    <Modal title={income ? 'Банкны орлогоор авлагаас хасах' : 'Банкны зарлагаар өглөгөөс хасах'}
      detail="Одоо байгаа өрөөс хэсэгчлэн эсвэл бүтнээр хасна. Шинэ өр, зардал, кассын мөр, цалингийн суутгал үүсгэхгүй."
      onClose={() => { if (!pending) onClose(); }}>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }} data-testid="form-bank-settlement">
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900" data-testid="text-bank-settlement-notice">
          Журнал: {income ? 'Дебет 1010 Банк, Кредит 1200 Авлага' : 'Дебет 2000 Өглөг, Кредит 1010 Банк'}. {income ? 'Нэг эсвэл олон авлагыг сонгож банкны бүх дүнг хуваарилна.' : activePayableMode === 'employee' ? 'Ажилтан сонгоход банкны дүнг хамгийн хуучин өглөгүүдэд автоматаар хуваарилна.' : 'Нийлүүлэгчийн өглөгийг өр тус бүрээр сонгож хуваарилна.'}
        </div>
        <FixedBankFacts row={row} />
        {loading ? <LoadingBlock className="h-32" /> : loadFailed ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert" data-testid="status-bank-settlement-load-error">
            <span>Данс эсвэл өрийн жагсаалтыг ачаалж чадсангүй.</span>
            <button type="button" className="font-bold underline" onClick={retry} data-testid="button-retry-bank-settlement">Дахин оролдох</button>
          </div>
        ) : missingAccount ? (
          <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert" data-testid="status-bank-settlement-missing-account">
            Идэвхтэй {code} данс дансны төлөвлөгөөнд олдсонгүй. Данс идэвхжүүлсний дараа дахин оролдоно уу.
          </p>
        ) : income && debts.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-5 text-center text-xs text-muted-foreground" data-testid="text-bank-settlement-empty">
            Хасах боломжтой нээлттэй авлага олдсонгүй.
          </p>
        ) : !income && payableParties.length === 0 && supplierDebts.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-5 text-center text-xs text-muted-foreground" data-testid="text-bank-settlement-empty">
            Банкны огнооноос өмнө үүссэн нээлттэй өглөг олдсонгүй.
          </p>
        ) : (
          <div className="space-y-1.5 text-xs font-semibold">
            {!income && hasEmployeePayables && hasSupplierPayables && (
              <label className="block">Өглөгийн төрөл
                <select aria-label="Өглөгийн төрөл" value={activePayableMode} onChange={(e) => setPayableMode(e.target.value as 'employee' | 'supplier')} disabled={pending} className={cls} data-testid="select-bank-payable-mode">
                  <option value="employee" disabled={payableParties.length === 0}>Ажилтны өглөг — хуучнаас нь автоматаар</option>
                  <option value="supplier">Нийлүүлэгчийн өглөг — өр тус бүрээр</option>
                </select>
              </label>
            )}
            <label htmlFor="bank-settlement-search">{income ? 'Хасах авлага' : activePayableMode === 'employee' ? 'Ажилтан' : 'Хасах өглөг'}</label>
            <Input id="bank-settlement-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={income || activePayableMode === 'supplier' ? 'Нэр, утга, огноогоор хайх' : 'Ажилтны нэрээр хайх'} disabled={pending} data-testid="input-bank-settlement-search" />
            {manualMode ? (
              <>
                {lines.map((line, index) => {
                  const selected = manualDebts.find(d => String(d.id) === line.targetId);
                  const after = selected ? (cents(selected.balance) - cents(Number(line.amount))) / 100 : null;
                  const id = (base: string) => index === 0 ? base : `${base}-${index}`;
                  return <div key={index} className="space-y-2 rounded-lg border border-border p-3" data-testid={`bank-settlement-line-${index}`}>
                    <select aria-label={`Авлага сонгох ${index + 1}`} value={selected ? line.targetId : ''} onChange={(e) => updateLine(index, { targetId: e.target.value })} disabled={pending} className={cls} data-testid={id("select-bank-settlement-target")}>
                      <option value="">Авлага сонгоно уу</option>
                      {options.map((d) => (
                        <option key={d.id} value={d.id} disabled={early(d) || lines.some((l, i) => i !== index && l.targetId === String(d.id))}>
                          {d.partyLabel} ({typeLabel(d.partyType)}) | {d.date ? dateLabel(d.date) : 'огноогүй'} | {d.description || 'утгагүй'} | үлдэгдэл {exactMoney(d.balance)}{early(d) ? ' | банкны огноо өрөөс өмнө' : ''}
                        </option>
                      ))}
                    </select>
                    <label className="block">Хуваарилах дүн
                      <Input aria-label={`Хуваарилах дүн ${index + 1}`} inputMode="decimal" value={line.amount} onChange={e => updateLine(index, { amount: e.target.value })} disabled={pending} data-testid={id("input-bank-settlement-amount")} />
                    </label>
                    {selected && (
                      <div className="rounded-lg border border-border bg-secondary/35 px-3 py-2 font-normal" data-testid={id("text-bank-settlement-balance")}>
                        <p>Одоогийн үлдэгдэл: <span className="font-mono font-semibold">{exactMoney(selected.balance)}</span></p>
                        <p>Төлөлтийн дараах үлдэгдэл: <span className="font-mono font-semibold">{after !== null && after >= 0 ? exactMoney(after) : '-'}</span>{after === 0 ? ' (бүрэн хасагдана)' : ''}</p>
                      </div>
                    )}
                    {(touched || selected) && lineProblem(line) && <span className="block text-xs text-destructive" role="alert" data-testid={id("text-bank-settlement-error")}>{lineProblem(line)}</span>}
                    {lines.length > 1 && <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setLines(cur => cur.filter((_, i) => i !== index))} data-testid={id("button-remove-bank-settlement")}>Мөр хасах</Button>}
                  </div>;
                })}
                {options.length === 0 && <span className="block font-normal text-muted-foreground" data-testid="text-bank-settlement-no-match">Хайлтад тохирох авлага олдсонгүй.</span>}
                <Button type="button" variant="outline" size="sm" disabled={pending || lines.length >= 100} onClick={() => setLines(cur => [...cur, { targetId: '', amount: difference > 0 ? String(difference / 100) : '' }])} data-testid="button-add-bank-settlement">{income ? 'Авлага нэмэх' : 'Өр нэмэх'}</Button>
                <div className="rounded-lg bg-secondary/35 p-3 font-normal" data-testid="text-bank-settlement-total">
                  <p>Хуваарилсан: {exactMoney(total / 100)}</p>
                  <p>Хуваарилаагүй: {exactMoney(difference / 100)}</p>
                  {difference !== 0 && <p className="text-destructive" role="alert">Хуваарилалтын нийлбэр банкны дүнтэй яг тэнцүү байх ёстой.</p>}
                </div>
              </>
            ) : (
              <>
                <select aria-label="Ажилтан сонгох" value={selectedParty ? partyKey : ''} onChange={(e) => setPartyKey(e.target.value)} disabled={pending} className={cls} data-testid="select-bank-settlement-party">
                  <option value="">Ажилтан сонгоно уу</option>
                  {visiblePayableParties.map((item) => <option key={item.key} value={item.key}>{item.label} | нээлттэй үлдэгдэл {exactMoney(item.balance)}</option>)}
                </select>
                {visiblePayableParties.length === 0 && <span className="block font-normal text-muted-foreground" data-testid="text-bank-settlement-no-match">Хайлтад тохирох ажилтан олдсонгүй.</span>}
                {selectedParty && (
                  <div className="space-y-2 rounded-lg border border-border p-3 font-normal" data-testid="section-bank-settlement-fifo">
                    <p className="font-semibold">Хуваарилалтын дараалал: огноогоор хамгийн хуучин өглөгөөс</p>
                    {fifo.settlements.map((allocation) => {
                      const debt = selectedPartyDebts.find((item) => item.id === allocation.payableId)!;
                      const after = (cents(debt.balance) - cents(allocation.amount)) / 100;
                      return (
                        <div key={allocation.payableId} className="flex flex-col justify-between gap-1 rounded-md bg-secondary/40 px-3 py-2 sm:flex-row sm:items-center" data-testid={`bank-fifo-allocation-${allocation.payableId}`}>
                          <span>{debt.date ? dateLabel(debt.date) : 'Огноогүй'} · {debt.description || 'Утгагүй'}</span>
                          <span className="font-mono font-semibold tabular-nums">{exactMoney(allocation.amount)} <span className="font-normal text-muted-foreground">/ үлдэгдэл {exactMoney(after)}</span></span>
                        </div>
                      );
                    })}
                    <div className="rounded-lg bg-secondary/35 p-3" data-testid="text-bank-settlement-total">
                      <p>Хуваарилах дүн: {exactMoney(fifo.allocatedAmount)}</p>
                      <p>Хуваарилаагүй: {exactMoney(fifo.unallocatedAmount)}</p>
                    </div>
                  </div>
                )}
                {payableProblem && <span className="block text-xs font-semibold text-destructive" role="alert" data-testid="text-bank-settlement-error">{payableProblem}</span>}
              </>
            )}
          </div>
        )}
        {post.isError && <p className="text-xs font-semibold text-destructive" role="alert" data-testid="text-bank-settlement-server-error">{message(post.error)}</p>}
        <div className="flex justify-end gap-2 border-t border-border pt-5">
          <Button type="button" variant="outline" onClick={onClose} disabled={pending} data-testid="button-cancel-bank-settlement">Болих</Button>
          <Button type="submit" disabled={pending || loading || loadFailed || !account || !allowed || Boolean(problem)} data-testid="button-submit-bank-settlement">
            {pending ? 'Бүртгэж байна...' : post.isError ? 'Дахин оролдох' : income ? 'Авлагаас хасах' : 'Өглөгөөс хасах'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function BankArApForm({ row, onClose, onSaved, mode = 'create' }: { row: BankArApRow; onClose: () => void; onSaved?: () => void; mode?: 'create' | 'settle' }) {
  if (mode === 'settle') return <BankDebtSettleForm row={row} onClose={onClose} onSaved={onSaved} />;
  return <BankArApCreateForm row={row} onClose={onClose} onSaved={onSaved} />;
}

function BankArApCreateForm({ row, onClose, onSaved }: { row: BankArApRow; onClose: () => void; onSaved?: () => void }) {
  const receivable = row.type === 'expense';
  const code = receivable ? '1200' : '2000';
  const allowed = useBankDebtAccess();
  const post = usePostBankTransactionJournal();
  const done = useAfterPosted(row, onClose, onSaved);
  const employees = useListEmployees();
  const suppliers = useListJournalSuppliers();
  const accounts = useListChartOfAccounts();
  const [partyType, setPartyType] = useState<'employee' | 'supplier'>('employee');
  const [search, setSearch] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [creatingParty, setCreatingParty] = useState(false);
  const [touched, setTouched] = useState(false);

  const account = accounts.data?.find((a) => a.code === code && a.isActive);
  const q = search.trim().toLocaleLowerCase('mn-MN');
  const empOptions = useMemo(() => (employees.data ?? [])
    .filter((e) => (!receivable || e.status === 'active') && (!q || e.name.toLocaleLowerCase('mn-MN').includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name, 'mn')), [employees.data, q, receivable]);
  const supOptions = useMemo(() => [...(suppliers.data ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'mn')), [suppliers.data]);

  const loading = accounts.isLoading || (partyType === 'employee' ? employees.isLoading : suppliers.isLoading);
  const loadFailed = accounts.isError || (partyType === 'employee' ? employees.isError : suppliers.isError);
  const missingAccount = !loading && !loadFailed && !account;
  const partyError = partyType === 'employee' ? (!employeeId ? 'Ажилтан сонгоно уу.' : '') : (!supplierId ? 'Харилцагч / хувь хүн сонгоно уу.' : '');
  const pending = post.isPending || creatingParty;

  const submit = () => {
    setTouched(true);
    if (pending || partyError || !account || !allowed) return;
    const allocation = partyType === 'employee'
      ? { kind: 'create' as const, partyType: 'employee' as const, employeeId: Number(employeeId) }
      : { kind: 'create' as const, partyType: 'supplier' as const, supplierId: Number(supplierId) };
    post.mutate({ id: row.id, data: { accountId: account.id, allocation } }, {
      onSuccess: done,
      });
  };

  const retry = () => { void accounts.refetch(); void employees.refetch(); void suppliers.refetch(); };

  return (
    <Modal title={receivable ? 'Банкнаас шинэ авлага үүсгэх' : 'Банкнаас шинэ өглөг үүсгэх'}
      detail="Энэ нь ШИНЭ өр үүсгэнэ. Одоо байгаа өрийн төлөлт биш."
      onClose={() => { if (!pending) onClose(); }}>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }} data-testid="form-bank-ar-ap">
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="text-bank-ar-ap-new-notice">
          Шинэ {receivable ? 'авлага' : 'өглөг'}: журналд {receivable ? 'Дебет 1200 Авлага' : 'Кредит 2000 Өглөг'} бичигдэнэ. Одоо байгаа {receivable ? 'авлагын төлөлт' : 'өглөгийн төлбөр'} хаахыг энд хийхгүй.
        </div>
        <FixedBankFacts row={row} />
        {loading ? <LoadingBlock className="h-32" /> : loadFailed ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert" data-testid="status-bank-ar-ap-load-error">
            <span>Данс, ажилтан эсвэл харилцагчийн жагсаалтыг ачаалж чадсангүй.</span>
            <button type="button" className="font-bold underline" onClick={retry} data-testid="button-retry-bank-ar-ap">Дахин оролдох</button>
          </div>
        ) : missingAccount ? (
          <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert" data-testid="status-bank-ar-ap-missing-account">
            Идэвхтэй {code} данс дансны төлөвлөгөөнд олдсонгүй. Данс идэвхжүүлсний дараа дахин оролдоно уу.
          </p>
        ) : (
          <>
            <div role="radiogroup" aria-label="Талын төрөл" className="grid grid-cols-2 gap-2">
              {(['employee', 'supplier'] as const).map((t) => (
                <button key={t} type="button" role="radio" aria-checked={partyType === t} disabled={pending} onClick={() => setPartyType(t)}
                  className={`h-10 rounded-lg border text-sm font-semibold ${partyType === t ? 'border-primary bg-primary/10 text-primary' : 'border-input bg-background'}`}
                  data-testid={`button-bank-ar-ap-party-${t}`}>{t === 'employee' ? 'Ажилтан' : 'Харилцагч / хувь хүн'}</button>
              ))}
            </div>
            {partyType === 'employee' ? (
              <div className="space-y-1.5 text-xs font-semibold">
                <label htmlFor="bank-ar-ap-employee-search">Ажилтан</label>
                <Input id="bank-ar-ap-employee-search" value={search} onChange={(e) => { setSearch(e.target.value); setEmployeeId(''); }} placeholder="Ажилтны нэрээр хайх" aria-controls="bank-ar-ap-employee-results" disabled={pending} data-testid="input-bank-ar-ap-employee-search" />
                <select id="bank-ar-ap-employee-results" aria-label="Ажилтан сонгох" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}
                  size={q ? Math.max(2, Math.min(empOptions.length + 1, 6)) : 1}
                  disabled={pending} className={q ? cls.replace('h-10', 'h-auto py-2') : cls} data-testid="select-bank-ar-ap-employee">
                  <option value="">Ажилтан сонгоно уу</option>
                  {empOptions.map((e) => <option key={e.id} value={e.id}>{e.name} - {e.role}{e.status !== 'active' ? ' · Идэвхгүй' : ''}</option>)}
                </select>
                {empOptions.length === 0 && <span className="block font-normal text-muted-foreground" data-testid="text-bank-ar-ap-employee-empty">Идэвхтэй ажилтан олдсонгүй.</span>}
              </div>
            ) : (
              <BankCounterpartyPicker options={supOptions} value={supplierId} onChange={setSupplierId} disabled={pending} onBusyChange={setCreatingParty} />
            )}
            {touched && partyError && <span className="block text-xs text-destructive" data-testid="text-bank-ar-ap-party-error">{partyError}</span>}
          </>
        )}
        {post.isError && <p className="text-xs font-semibold text-destructive" role="alert" data-testid="text-bank-ar-ap-error">{message(post.error)}</p>}
        <div className="flex justify-end gap-2 border-t border-border pt-5">
          <Button type="button" variant="outline" onClick={onClose} disabled={pending} data-testid="button-cancel-bank-ar-ap">Болих</Button>
          <Button type="submit" disabled={pending || loading || loadFailed || !account || !allowed} data-testid="button-submit-bank-ar-ap">
            {pending ? 'Бүртгэж байна...' : post.isError ? 'Дахин оролдох' : receivable ? 'Шинэ авлага үүсгэх' : 'Шинэ өглөг үүсгэх'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

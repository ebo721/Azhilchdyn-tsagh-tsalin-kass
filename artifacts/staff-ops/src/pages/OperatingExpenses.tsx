import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link } from 'wouter';
import { useCanEditMenu } from '@/hooks/useCanEditMenu';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorBlock, LoadingBlock, Modal, PageHeading } from '@/components/ui-primitives';
import { AlertCircle, CalendarDays, CheckCircle2, ChevronRight, FileSpreadsheet, Landmark, Link2, Pencil, Plus, Receipt, Trash2 } from 'lucide-react';
import {
  getGetCashSummaryQueryKey, getListBankTransactionsQueryKey, getListCashTransactionsQueryKey,
  getListChartOfAccountsQueryKey, getListOperatingExpensePaymentBankSuggestionsQueryKey, getListOperatingExpensesQueryKey,
  getListUnlinkedOperatingExpenseEtaxReceiptsQueryKey,
  useCancelOperatingExpensePayment, useConfirmOperatingExpensePayment, useCreateOperatingExpense, useDeleteOperatingExpenseEtaxReceipt, useGetAuthSession,
  useListChartOfAccounts, useListOperatingExpensePaymentBankSuggestions, useListOperatingExpenses, useListUnlinkedOperatingExpenseEtaxReceipts,
  useResolveUnlinkedOperatingExpenseEtaxReceipt, useUpdateOperatingExpense,
  type ChartOfAccount, type OperatingExpense, type OperatingExpenseEtaxReceipt,
} from '@workspace/api-client-react';
import { currentMonth, money, mongolianMonthLabel, shiftMonth, today } from '@/lib/app-shared';
import { useQueueDeletion } from '@/hooks/useQueueDeletion';
import { ExpenseAccountingBadge } from '@/components/ExpenseAccountingStatus';
import { EtaxImportModal } from '@/components/EtaxImportModal';

function OperatingExpenseModal({ expense, onClose }: { expense?: OperatingExpense; onClose: () => void }) {
  const isEdit = !!expense;
  const isPaidEdit = Boolean(expense?.paymentDate);
  const create = useCreateOperatingExpense();
  const update = useUpdateOperatingExpense();
  const qc = useQueryClient();
  const accounts = useListChartOfAccounts();
  const form = useForm({
    defaultValues: {
      description: expense?.description ?? '',
      accountId: expense ? String(expense.accountId) : '',
      date: expense?.date ?? today(),
      amount: String(expense?.amount ?? ''),
    },
  });

  const submit = (values: { description: string; accountId: string; date: string; amount: string }) => {
    const data = isPaidEdit && expense
      ? { description: expense.description, accountId: Number(values.accountId), date: expense.date, amount: Number(expense.amount) }
      : { description: values.description, accountId: Number(values.accountId), date: values.date, amount: Number(values.amount) };
    const done = () => {
      qc.invalidateQueries({ queryKey: getListOperatingExpensesQueryKey() });
      qc.invalidateQueries({ queryKey: getGetCashSummaryQueryKey() });
      qc.invalidateQueries({ queryKey: getListCashTransactionsQueryKey() });
      qc.invalidateQueries({ queryKey: getListBankTransactionsQueryKey() });
      qc.invalidateQueries({ predicate: (query) => typeof query.queryKey[0] === 'string' && (query.queryKey[0] as string).startsWith('/api/journal') });
      onClose();
    };
    if (isEdit && expense) update.mutate({ id: expense.id, data }, { onSuccess: done, onError: (e) => window.alert(e instanceof Error ? e.message : 'Алдаа гарлаа.') });
    else create.mutate({ data }, { onSuccess: done, onError: (e) => window.alert(e instanceof Error ? e.message : 'Алдаа гарлаа.') });
  };

  return (
    <Modal
      title={isPaidEdit ? 'Зардлын ангилал засах' : isEdit ? 'Зардал засах' : 'Зардал бүртгэх'}
      detail={isPaidEdit ? 'Төлөгдсөн зардлын зөвхөн ангилал (зардлын данс)-ыг өөрчилнө. Холбогдсон банк болон журнал хамт шинэчлэгдэнэ.' : 'Үйл ажиллагааны зардлын мэдээлэл.'}
      onClose={onClose}
    >
      <Form {...form}>
        <form onSubmit={form.handleSubmit(submit)} className="space-y-4">
          <label className="block space-y-1.5 text-xs font-semibold">Утга<input disabled={isPaidEdit} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary disabled:opacity-60" {...form.register('description', { required: true })} data-testid="input-expense-description" /></label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5 text-xs font-semibold">Зардлын данс (Ангилал)<select className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('accountId', { required: true })} data-testid="select-expense-account"><option value="">Данс сонгоно уу</option>{accounts.data?.filter((account) => account.type === 'expense' && account.isActive).map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}</select></label>
            <label className="block space-y-1.5 text-xs font-semibold">Огноо<input type="date" disabled={isPaidEdit} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary disabled:opacity-60" {...form.register('date', { required: true })} data-testid="input-expense-date" /></label>
            <label className="block space-y-1.5 text-xs font-semibold">Дүн<input type="number" min="0" disabled={isPaidEdit} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary disabled:opacity-60" {...form.register('amount', { required: true })} data-testid="input-expense-amount" /></label>
          </div>
          <div className="mt-6 flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Болих</Button><Button type="submit" disabled={create.isPending || update.isPending} data-testid="button-save-expense">{create.isPending || update.isPending ? 'Хадгалж байна...' : 'Хадгалах'}</Button></div>
        </form>
      </Form>
    </Modal>
  );
}

function OperatingExpensePaymentModal({ expense, onClose }: { expense: OperatingExpense; onClose: () => void }) {
  const confirm = useConfirmOperatingExpensePayment();
  const suggestions = useListOperatingExpensePaymentBankSuggestions(expense.id, { query: { queryKey: getListOperatingExpensePaymentBankSuggestionsQueryKey(expense.id) } });
  const qc = useQueryClient();
  const form = useForm({ defaultValues: { date: today(), amount: String(expense.amount), bankTransactionId: 'none' } });
  const selectedBankTransactionId = form.watch('bankTransactionId');

  useEffect(() => {
    if (selectedBankTransactionId !== 'none' && suggestions.data) {
      const suggestion = suggestions.data.find((s) => String(s.id) === selectedBankTransactionId);
      if (suggestion) {
        form.setValue('date', suggestion.transactionAt.slice(0, 10));
        form.setValue('amount', String(suggestion.amount));
      }
    }
  }, [selectedBankTransactionId, suggestions.data, form]);

  const submit = (values: { date: string; amount: string; bankTransactionId: string }) => {
    const data = { date: values.date, amount: Number(values.amount), ...(values.bankTransactionId !== 'none' ? { bankTransactionId: Number(values.bankTransactionId) } : {}) };
    confirm.mutate({ id: expense.id, data }, {
      onSuccess: () => { qc.invalidateQueries({ queryKey: getListOperatingExpensesQueryKey() }); qc.invalidateQueries({ queryKey: getGetCashSummaryQueryKey() }); qc.invalidateQueries({ queryKey: getListCashTransactionsQueryKey() }); qc.invalidateQueries({ queryKey: getListBankTransactionsQueryKey() }); onClose(); },
      onError: (e) => window.alert(e instanceof Error ? e.message : 'Алдаа гарлаа.')
    });
  };

  return (
    <Modal title="Төлбөр төлөх" detail={`"${expense.description}" зардлын төлбөрийг кассаас гаргах.`} onClose={onClose}>
      {suggestions.isLoading ? <div className="space-y-3"><LoadingBlock className="h-14" /></div> : (
        <Form {...form}>
          <form onSubmit={form.handleSubmit(submit)} className="space-y-5">
            {suggestions.data && suggestions.data.length > 0 && (
              <div className="space-y-3">
                <p className="text-xs font-semibold text-muted-foreground">Төлбөртэй таарч болох банкны гүйлгээнүүд:</p>
                <div className="space-y-2">
                  <label className={cn('flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors hover:bg-secondary/50', selectedBankTransactionId === 'none' ? 'border-primary bg-primary/5' : 'border-border')}>
                    <input type="radio" value="none" {...form.register('bankTransactionId')} className="size-4 accent-primary" />
                    <span className="text-sm font-medium">Банкны гүйлгээ сонгохгүй (Касснаас бэлнээр эсвэл дараа холбоно)</span>
                  </label>
                  {suggestions.data.map((s) => (
                    <label key={s.id} className={cn('flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition-colors hover:bg-secondary/50', selectedBankTransactionId === String(s.id) ? 'border-primary bg-primary/5' : 'border-border')} data-testid={`radio-expense-bank-suggestion-${s.id}`}>
                      <input type="radio" value={String(s.id)} {...form.register('bankTransactionId')} className="size-4 accent-primary" />
                      <div className="flex-1"><div className="flex justify-between"><span className="text-sm font-bold">{money(s.amount)}</span><span className="font-mono text-xs text-muted-foreground">{s.transactionAt.slice(0, 10)}</span></div><p className="mt-1 text-xs text-muted-foreground">{s.description}</p></div>
                    </label>
                  ))}
                </div>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1.5 text-xs font-semibold">Төлбөр хийсэн огноо<input type="date" className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary disabled:opacity-50" disabled={selectedBankTransactionId !== 'none'} {...form.register('date', { required: true })} data-testid="input-expense-payment-date" /></label>
              <label className="block space-y-1.5 text-xs font-semibold">Төлсөн дүн<input type="number" min="0" className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary disabled:opacity-50" disabled={selectedBankTransactionId !== 'none'} {...form.register('amount', { required: true })} data-testid="input-expense-payment-amount" /></label>
            </div>
            <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Болих</Button><Button type="submit" disabled={confirm.isPending} data-testid="button-confirm-expense-payment">{confirm.isPending ? 'Төлж байна...' : 'Төлсөн болгох'}</Button></div>
          </form>
        </Form>
      )}
    </Modal>
  );
}

function OperatingExpenseBankModal({ expense, onClose }: { expense: OperatingExpense; onClose: () => void }) {
  const bank = expense.bankTransaction;
  if (!bank) return null;
  const dateTime = bank.transactionAt.replace('T', ' ').slice(0, 16);
  return (
    <Modal title={`Банкны гүйлгээ #${bank.id}`} detail="Энэ үйл ажиллагааны зардалтай холбогдсон банкны гүйлгээний мэдээлэл." onClose={onClose}>
      <div className="space-y-3 text-sm">
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-secondary/30 p-3">
          <div><p className="text-[11px] font-semibold text-muted-foreground">Огноо, цаг</p><p className="mt-0.5 font-mono text-xs font-medium">{dateTime}</p></div>
          <div className="text-right"><p className="text-[11px] font-semibold text-muted-foreground">Дүн</p><p className="mt-0.5 font-mono text-sm font-bold text-destructive">{money(bank.amount)}</p></div>
        </div>
        <div className="space-y-1"><p className="text-[11px] font-semibold text-muted-foreground">Харилцагч</p><p className="rounded-lg border border-border bg-background px-3 py-2 text-xs">{bank.counterparty || '—'}</p></div>
        <div className="space-y-1"><p className="text-[11px] font-semibold text-muted-foreground">Гүйлгээний утга</p><p className="rounded-lg border border-border bg-background px-3 py-2 text-xs">{bank.description || '—'}</p></div>
        <div className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2 text-xs">
          <span className="font-semibold text-muted-foreground">Холбогдсон журнал</span>
          {bank.journalEntryId ? (
            <Link href={`/journal?entryId=${bank.journalEntryId}`} onClick={onClose} className="font-mono font-semibold text-primary underline underline-offset-2" data-testid={`link-expense-bank-journal-${bank.journalEntryId}`}>
              Журнал #{bank.journalEntryId}
            </Link>
          ) : (
            <span className="text-muted-foreground">Байхгүй</span>
          )}
        </div>
        <div className="flex justify-end pt-2"><Button type="button" variant="outline" onClick={onClose}>Хаах</Button></div>
      </div>
    </Modal>
  );
}

function ResolveUnlinkedEtaxModal({
  receipt,
  expenses,
  expenseAccounts,
  onClose,
}: {
  receipt: OperatingExpenseEtaxReceipt;
  expenses: OperatingExpense[];
  expenseAccounts: ChartOfAccount[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const resolveMutation = useResolveUnlinkedOperatingExpenseEtaxReceipt();
  const [action, setAction] = useState<'link' | 'create'>('link');
  const [operatingExpenseId, setOperatingExpenseId] = useState('');
  const [accountId, setAccountId] = useState(expenseAccounts[0] ? String(expenseAccounts[0].id) : '');
  const [description, setDescription] = useState(receipt.vendorName);

  const sortedExpenses = useMemo(
    () => [...expenses].sort((a, b) => {
      const aExact = Math.abs(a.amount - receipt.totalAmount) <= 1 ? 0 : 1;
      const bExact = Math.abs(b.amount - receipt.totalAmount) <= 1 ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      return b.date.localeCompare(a.date) || b.id - a.id;
    }),
    [expenses, receipt.totalAmount],
  );

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (action === 'link' && !operatingExpenseId) {
      window.alert('Холбох зардлаа сонгоно уу.');
      return;
    }
    if (action === 'create' && !accountId) {
      window.alert('Шинэ зардлын дансаа сонгоно уу.');
      return;
    }
    resolveMutation.mutate(
      {
        id: receipt.id,
        data: action === 'link'
          ? { action: 'link', operatingExpenseId: Number(operatingExpenseId) }
          : { action: 'create', accountId: Number(accountId), description: description.trim() || receipt.vendorName },
      },
      {
        onSuccess: () => {
          qc.invalidateQueries({ queryKey: getListOperatingExpensesQueryKey() });
          qc.invalidateQueries({ queryKey: getListUnlinkedOperatingExpenseEtaxReceiptsQueryKey() });
          onClose();
        },
        onError: (e) => window.alert(e instanceof Error ? e.message : 'Хадгалахад алдаа гарлаа.'),
      },
    );
  };

  return (
    <Modal
      title="Холбогдоогүй eTax баримт тохируулах"
      detail={`${receipt.vendorName} · ${receipt.receiptDate} · ${money(receipt.totalAmount)}`}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-xl border border-border bg-secondary/30 p-3 text-xs">
          <p className="font-semibold">{receipt.vendorName}{receipt.vendorTin ? ` (ТТД: ${receipt.vendorTin})` : ''}</p>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">ДДТД: {receipt.ddtd}</p>
          <p className="mt-1 font-mono">Нийт дүн: <strong>{money(receipt.totalAmount)}</strong> · НӨАТ: {money(receipt.vatAmount)}</p>
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-xl bg-secondary p-1">
          <button
            type="button"
            onClick={() => setAction('link')}
            className={cn('rounded-lg py-2 text-xs font-bold', action === 'link' ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground')}
            data-testid="button-resolve-mode-link"
          >
            Одоо байгаа зардалтай холбох
          </button>
          <button
            type="button"
            onClick={() => setAction('create')}
            className={cn('rounded-lg py-2 text-xs font-bold', action === 'create' ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground')}
            data-testid="button-resolve-mode-create"
          >
            Шинэ зардал үүсгэх
          </button>
        </div>

        {action === 'link' ? (
          <label className="block space-y-1.5 text-xs font-semibold">
            Холбох үйл ажиллагааны зардал
            <select
              value={operatingExpenseId}
              onChange={(e) => setOperatingExpenseId(e.target.value)}
              className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary"
              required
              data-testid="select-resolve-expense"
            >
              <option value="">Зардал сонгоно уу</option>
              {sortedExpenses.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {Math.abs(ex.amount - receipt.totalAmount) <= 1 ? '★ ' : ''}{ex.date} · {money(ex.amount)} · {ex.description}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="space-y-3">
            <label className="block space-y-1.5 text-xs font-semibold">
              Зардлын данс (Ангилал)
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                required
                data-testid="select-resolve-account"
              >
                <option value="">Данс сонгоно уу</option>
                {expenseAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>{acc.code} · {acc.name}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5 text-xs font-semibold">
              Зардлын утга
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary"
                required
                data-testid="input-resolve-description"
              />
            </label>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={onClose}>Болих</Button>
          <Button type="submit" disabled={resolveMutation.isPending} data-testid="button-confirm-resolve-etax">
            {resolveMutation.isPending ? 'Хадгалж байна...' : 'Хадгалах'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function OperatingExpenses() {
  const query = useListOperatingExpenses({ query: { queryKey: getListOperatingExpensesQueryKey(), refetchOnMount: 'always' } });
  const unlinkedQuery = useListUnlinkedOperatingExpenseEtaxReceipts({
    query: { queryKey: getListUnlinkedOperatingExpenseEtaxReceiptsQueryKey(), refetchOnMount: 'always' },
  });
  const accounts = useListChartOfAccounts();
  const session = useGetAuthSession();
  const isViewer = !useCanEditMenu('/operating-expenses');
  const qc = useQueryClient();
  const deletion = useQueueDeletion();
  const cancelPayment = useCancelOperatingExpensePayment();
  const deleteEtaxReceipt = useDeleteOperatingExpenseEtaxReceipt();
  const [editing, setEditing] = useState<OperatingExpense | 'new' | null>(null);
  const [paying, setPaying] = useState<OperatingExpense | null>(null);
  const [viewingBank, setViewingBank] = useState<OperatingExpense | null>(null);
  const [resolvingEtax, setResolvingEtax] = useState<OperatingExpenseEtaxReceipt | null>(null);
  const [etaxModalOpen, setEtaxModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'all' | 'tax' | 'unlinked'>('all');
  const [showAllUnlinkedMonths, setShowAllUnlinkedMonths] = useState(false);
  const [filterAccountId, setFilterAccountId] = useState('all');
  const [filterMonth, setFilterMonth] = useState(currentMonth());
  const accountById = useMemo(() => new Map((accounts.data ?? []).map((account) => [account.id, account])), [accounts.data]);
  const activeExpenseAccounts = useMemo(
    () => (accounts.data ?? []).filter((account) => account.type === 'expense' && account.isActive),
    [accounts.data],
  );
  const filteredExpenses = (query.data ?? [])
    .filter(expense => expense.date.startsWith(`${filterMonth}-`)
      && (filterAccountId === 'all' || String(expense.accountId) === filterAccountId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const totalAmount = filteredExpenses.reduce((sum, expense) => sum + Number(expense.amount), 0);
  const taxReportRows = useMemo(() => {
    const rows: Array<{ expense: OperatingExpense; receipt: NonNullable<OperatingExpense['etaxReceipts']>[number] }> = [];
    for (const expense of filteredExpenses) {
      for (const receipt of expense.etaxReceipts ?? []) {
        rows.push({ expense, receipt });
      }
    }
    return rows.sort((a, b) => a.receipt.receiptDate.localeCompare(b.receipt.receiptDate) || a.receipt.id - b.receipt.id);
  }, [filteredExpenses]);
  const taxTotalAmount = taxReportRows.reduce((sum, item) => sum + Number(item.receipt.totalAmount), 0);
  const taxTotalVat = taxReportRows.reduce((sum, item) => sum + Number(item.receipt.vatAmount), 0);
  const allUnlinkedReceipts = unlinkedQuery.data ?? [];
  const filteredUnlinkedReceipts = useMemo(
    () => (showAllUnlinkedMonths
      ? allUnlinkedReceipts
      : allUnlinkedReceipts.filter((r) => r.receiptDate.startsWith(`${filterMonth}-`))),
    [allUnlinkedReceipts, filterMonth, showAllUnlinkedMonths],
  );
  const unlinkedTotalAmount = filteredUnlinkedReceipts.reduce((sum, r) => sum + Number(r.totalAmount), 0);
  const unlinkedTotalVat = filteredUnlinkedReceipts.reduce((sum, r) => sum + Number(r.vatAmount), 0);

  const onUnlinkEtax = (receiptId: number, ddtd: string, isUnlinked = false) => {
    const msg = isUnlinked
      ? `ДДТД ${ddtd} холбогдоогүй eTax баримтыг жагсаалтаас устгах уу?`
      : `ДДТД ${ddtd} eTax баталгаажуулалтыг салгах уу? Холбогдсон үйл ажиллагааны зардал устахгүй.`;
    if (!window.confirm(msg)) return;
    deleteEtaxReceipt.mutate(
      { id: receiptId },
      {
        onSuccess: () => {
          qc.invalidateQueries({ queryKey: getListOperatingExpensesQueryKey() });
          qc.invalidateQueries({ queryKey: getListUnlinkedOperatingExpenseEtaxReceiptsQueryKey() });
        },
        onError: (e) => window.alert(e instanceof Error ? e.message : 'Устгахад алдаа гарлаа.'),
      },
    );
  };

  const remove = (expense: OperatingExpense) => {
    if (window.confirm(`"${expense.description}" зардлыг устгах уу?`)) deletion.request(`/operating-expenses/${expense.id}`, `Зардал: ${expense.description}`);
  };

  const onCancelPayment = (expense: OperatingExpense) => {
    if (window.confirm('Энэ зардлын төлбөрийг цуцлах уу? Касс болон банкны холболт сална.')) {
      cancelPayment.mutate({ id: expense.id }, {
        onSuccess: () => { qc.invalidateQueries({ queryKey: getListOperatingExpensesQueryKey() }); qc.invalidateQueries({ queryKey: getGetCashSummaryQueryKey() }); qc.invalidateQueries({ queryKey: getListCashTransactionsQueryKey() }); qc.invalidateQueries({ queryKey: getListBankTransactionsQueryKey() }); },
        onError: (e) => window.alert(e instanceof Error ? e.message : 'Цуцлахад алдаа гарлаа.')
      });
    }
  };

  return (
    <div className="page-enter space-y-6">
      <PageHeading
        title="Үйл ажиллагааны зардал"
        detail="Байгууллагын тогтмол болон бусад үйл ажиллагааны зардлын бүртгэл."
        action={!isViewer && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => setEtaxModalOpen(true)} data-testid="button-open-etax-import">
              <FileSpreadsheet className="mr-2 size-4" />
              eTax баримт уншуулах
            </Button>
            <Button onClick={() => setEditing('new')} disabled={!accounts.data?.some((account) => account.type === 'expense')} data-testid="button-add-expense">
              <Plus className="mr-2 size-4" />
              Зардал нэмэх
            </Button>
          </div>
        )}
      />
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('all')}
          className={cn(
            'rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors',
            activeTab === 'all' ? 'bg-primary text-primary-foreground shadow-sm' : 'bg-secondary/60 text-muted-foreground hover:bg-secondary hover:text-foreground',
          )}
          data-testid="tab-operating-expenses-all"
        >
          Нийт зардал ({filteredExpenses.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('tax')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors',
            activeTab === 'tax' ? 'bg-primary text-primary-foreground shadow-sm' : 'bg-secondary/60 text-muted-foreground hover:bg-secondary hover:text-foreground',
          )}
          data-testid="tab-operating-expenses-tax"
        >
          <CheckCircle2 className="size-3.5" />
          Татварын тайланд тайлагнах зардал ({taxReportRows.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('unlinked')}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors',
            activeTab === 'unlinked' ? 'bg-primary text-primary-foreground shadow-sm' : 'bg-secondary/60 text-muted-foreground hover:bg-secondary hover:text-foreground',
          )}
          data-testid="tab-operating-expenses-unlinked"
        >
          <AlertCircle className="size-3.5" />
          Холбогдоогүй eTax баримт ({filteredUnlinkedReceipts.length})
        </button>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <span className="block text-xs font-semibold">Сар</span>
          <div className="flex w-fit items-center overflow-hidden rounded-lg border border-input bg-background">
            <button type="button" onClick={() => setFilterMonth(value => shiftMonth(value, -1))} className="grid size-10 place-items-center border-r border-border text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Өмнөх сар" data-testid="button-expense-previous-month"><ChevronRight className="size-4 rotate-180" /></button>
            <div className="flex items-center gap-2 px-3"><CalendarDays className="size-4 text-primary" /><label className="relative flex h-10 min-w-28 cursor-pointer items-center text-sm font-medium"><span>{mongolianMonthLabel(filterMonth)}</span><input type="month" value={filterMonth} onChange={event => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)) setFilterMonth(event.target.value); }} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Үйл ажиллагааны зардлын сар сонгох" data-testid="input-expense-filter-month" /></label></div>
            <button type="button" onClick={() => setFilterMonth(value => shiftMonth(value, 1))} className="grid size-10 place-items-center border-l border-border text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Дараагийн сар" data-testid="button-expense-next-month"><ChevronRight className="size-4" /></button>
          </div>
        </div>
        {!query.isLoading && !query.isError && query.data?.length ? <label className="w-full space-y-1 text-xs font-semibold sm:w-auto">Зардлын данс<select value={filterAccountId} onChange={(event) => setFilterAccountId(event.target.value)} className="block h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary sm:min-w-64" data-testid="select-operating-expense-category"><option value="all">Бүх данс</option>{(accounts.data ?? []).filter((account) => account.type === 'expense').map((account) => <option key={account.id} value={account.id}>{account.code} — {account.name}</option>)}</select></label> : null}
      </div>
      {query.isLoading ? <div className="space-y-4"><LoadingBlock className="h-16" /><LoadingBlock className="h-16" /></div> : query.isError ? <ErrorBlock onRetry={() => query.refetch()} /> : activeTab === 'unlinked' ? (
        <div className="space-y-3">
          {allUnlinkedReceipts.length > 0 && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {showAllUnlinkedMonths
                  ? `Бүх сарын холбогдоогүй eTax баримтууд (${allUnlinkedReceipts.length})`
                  : `${mongolianMonthLabel(filterMonth)}-ийн холбогдоогүй баримт: ${filteredUnlinkedReceipts.length} (нийт бүх сард ${allUnlinkedReceipts.length})`}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowAllUnlinkedMonths((v) => !v)}
                data-testid="button-toggle-all-unlinked-months"
              >
                {showAllUnlinkedMonths ? `${mongolianMonthLabel(filterMonth)} харах` : `Бүх сар харах (${allUnlinkedReceipts.length})`}
              </Button>
            </div>
          )}
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full text-left text-sm" data-testid="table-unlinked-etax-receipts">
              <thead className="border-b border-border bg-secondary/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-semibold">Баримтын огноо</th>
                  <th className="px-5 py-3 font-semibold">Харилцагч / ТТД</th>
                  <th className="px-5 py-3 font-semibold">ДДТД</th>
                  <th className="px-5 py-3 text-right font-semibold">НӨАТ</th>
                  <th className="px-5 py-3 text-right font-semibold">Нийт дүн</th>
                  <th className="px-5 py-3 font-semibold">Төрөл / Төлөв</th>
                  {!isViewer && <th className="px-5 py-3 text-right font-semibold">Үйлдэл</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredUnlinkedReceipts.map((receipt) => (
                  <tr key={receipt.id} className="transition-colors hover:bg-secondary/20" data-testid={`row-unlinked-etax-${receipt.id}`}>
                    <td className="px-5 py-3 font-mono text-xs">{receipt.receiptDate}</td>
                    <td className="px-5 py-3">
                      <p className="font-medium">{receipt.vendorName}</p>
                      {receipt.vendorTin && <p className="font-mono text-[11px] text-muted-foreground">ТТД: {receipt.vendorTin}</p>}
                    </td>
                    <td className="px-5 py-3 font-mono text-[11px] text-muted-foreground">{receipt.ddtd}</td>
                    <td className="px-5 py-3 text-right font-mono text-xs text-muted-foreground">{money(receipt.vatAmount)}</td>
                    <td className="px-5 py-3 text-right font-mono font-bold text-destructive">{money(receipt.totalAmount)}</td>
                    <td className="px-5 py-3 text-xs text-muted-foreground">
                      <p>{receipt.taxType || '—'}</p>
                      {receipt.status && <p className="text-[11px]">{receipt.status}</p>}
                    </td>
                    {!isViewer && (
                      <td className="px-5 py-3 text-right">
                        <div className="flex justify-end gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setResolvingEtax(receipt)}
                            data-testid={`button-resolve-unlinked-etax-${receipt.id}`}
                          >
                            <Link2 className="mr-1.5 size-3.5" />
                            Тохируулах
                          </Button>
                          <Button
                            variant="outline"
                            size="icon"
                            onClick={() => onUnlinkEtax(receipt.id, receipt.ddtd, true)}
                            disabled={deleteEtaxReceipt.isPending}
                            className="text-destructive hover:text-destructive"
                            title="Устгах"
                            aria-label="Устгах"
                            data-testid={`button-delete-unlinked-etax-${receipt.id}`}
                          >
                            <Trash2 className="size-4" />
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                {!filteredUnlinkedReceipts.length && (
                  <tr>
                    <td colSpan={isViewer ? 6 : 7} className="px-5 py-10 text-center text-sm text-muted-foreground">
                      Холбогдоогүй үлдсэн eTax баримт алга.
                    </td>
                  </tr>
                )}
              </tbody>
              {filteredUnlinkedReceipts.length > 0 && (
                <tfoot className="border-t-2 border-border bg-secondary/40 text-sm" data-testid="tfoot-unlinked-etax-total">
                  <tr>
                    <td colSpan={3} className="px-5 py-3 font-bold">Нийт ({filteredUnlinkedReceipts.length} холбогдоогүй баримт)</td>
                    <td className="px-5 py-3 text-right font-mono font-bold text-muted-foreground">{money(unlinkedTotalVat)}</td>
                    <td className="px-5 py-3 text-right font-mono font-bold text-destructive">{money(unlinkedTotalAmount)}</td>
                    <td colSpan={isViewer ? 1 : 2} className="px-5 py-3" />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      ) : activeTab === 'tax' ? (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full text-left text-sm" data-testid="table-tax-report-expenses">
            <thead className="border-b border-border bg-secondary/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-semibold">Баримтын огноо</th>
                <th className="px-5 py-3 font-semibold">Харилцагч / ТТД</th>
                <th className="px-5 py-3 font-semibold">ДДТД</th>
                <th className="px-5 py-3 font-semibold">Холбогдсон зардал</th>
                <th className="px-5 py-3 text-right font-semibold">НӨАТ</th>
                <th className="px-5 py-3 text-right font-semibold">Нийт дүн</th>
                <th className="px-5 py-3 text-center font-semibold">Холболт</th>
                {!isViewer && <th className="px-5 py-3 text-right font-semibold">Үйлдэл</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {taxReportRows.map(({ expense, receipt }) => (
                <tr key={receipt.id} className="transition-colors hover:bg-secondary/20" data-testid={`row-tax-receipt-${receipt.id}`}>
                  <td className="px-5 py-3 font-mono text-xs">{receipt.receiptDate}</td>
                  <td className="px-5 py-3">
                    <p className="font-medium">{receipt.vendorName}</p>
                    {receipt.vendorTin && <p className="font-mono text-[11px] text-muted-foreground">ТТД: {receipt.vendorTin}</p>}
                  </td>
                  <td className="px-5 py-3 font-mono text-[11px] text-muted-foreground">{receipt.ddtd}</td>
                  <td className="px-5 py-3 text-xs">
                    <p className="font-medium text-foreground">{expense.description}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {accountById.get(expense.accountId) ? `${accountById.get(expense.accountId)!.code} — ${accountById.get(expense.accountId)!.name}` : expense.category}
                      {' · '}{expense.date}
                    </p>
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-xs text-muted-foreground">{money(receipt.vatAmount)}</td>
                  <td className="px-5 py-3 text-right font-mono font-bold text-destructive">{money(receipt.totalAmount)}</td>
                  <td className="px-5 py-3 text-center">
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                      {receipt.matchType === 'created' ? 'Шинээр үүсгэсэн' : receipt.matchType === 'manual' ? 'Гараар холбосон' : 'Автомат'}
                    </span>
                  </td>
                  {!isViewer && (
                    <td className="px-5 py-3 text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onUnlinkEtax(receipt.id, receipt.ddtd)}
                        disabled={deleteEtaxReceipt.isPending}
                        className="text-destructive hover:text-destructive"
                        data-testid={`button-unlink-etax-${receipt.id}`}
                      >
                        Салгах
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
              {!taxReportRows.length && (
                <tr>
                  <td colSpan={isViewer ? 7 : 8} className="px-5 py-10 text-center text-sm text-muted-foreground">
                    Сонгосон сард eTax-аар баталгаажсан зардал алга. &quot;eTax баримт уншуулах&quot; товчоор Excel файлаа уншуулна уу.
                  </td>
                </tr>
              )}
            </tbody>
            {taxReportRows.length > 0 && (
              <tfoot className="border-t-2 border-border bg-secondary/40 text-sm" data-testid="tfoot-tax-expenses-total">
                <tr>
                  <td colSpan={4} className="px-5 py-3 font-bold">
                    Нийт ({taxReportRows.length} баримт · НӨАТ-гүй дүн: {money(taxTotalAmount - taxTotalVat)})
                  </td>
                  <td className="px-5 py-3 text-right font-mono font-bold text-muted-foreground" data-testid="text-tax-total-vat">{money(taxTotalVat)}</td>
                  <td className="px-5 py-3 text-right font-mono font-bold text-destructive" data-testid="text-tax-total-amount">{money(taxTotalAmount)}</td>
                  <td colSpan={isViewer ? 1 : 2} className="px-5 py-3" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      ) : query.data?.length ? (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full text-left text-sm" data-testid="table-expenses">
            <thead className="border-b border-border bg-secondary/50 text-xs text-muted-foreground">
              <tr><th className="px-5 py-3 font-semibold">Огноо</th><th className="px-5 py-3 font-semibold">Утга</th><th className="px-5 py-3 font-semibold">Ангилал</th><th className="px-5 py-3 text-right font-semibold">Дүн</th><th className="px-5 py-3 text-center font-semibold">Төлбөр</th><th className="px-5 py-3 font-semibold">Банкны гүйлгээ</th><th className="px-5 py-3 text-center font-semibold">Бичилт</th>{!isViewer && <th className="px-5 py-3 text-right font-semibold">Үйлдэл</th>}</tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredExpenses.map((ex) => (
                <tr key={ex.id} className="transition-colors hover:bg-secondary/20" data-testid={`row-expense-${ex.id}`}>
                  <td className="px-5 py-3 font-mono text-xs">{ex.date}</td>
                  <td className="px-5 py-3 font-medium">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>{ex.description}</span>
                      {(ex.etaxReceipts?.length ?? 0) > 0 && (
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800" data-testid={`badge-expense-etax-${ex.id}`}>
                          <CheckCircle2 className="size-2.5" />
                          eTax
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-5 py-3 text-xs">{accountById.get(ex.accountId) ? `${accountById.get(ex.accountId)!.code} — ${accountById.get(ex.accountId)!.name}` : ex.category}</td>
                  <td className="px-5 py-3 text-right font-mono font-bold text-destructive">{money(ex.amount)}</td>
                  <td className="px-5 py-3 text-center">
                    {ex.paymentDate ? (
                      <span className="inline-flex flex-col items-center gap-1"><span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary" data-testid={`status-paid-expense-${ex.id}`}>Төлөгдсөн</span><span className="font-mono text-[10px] text-muted-foreground">{ex.paymentDate}</span></span>
                    ) : (
                      <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-[10px] font-bold text-destructive" data-testid={`status-unpaid-expense-${ex.id}`}>Төлөгдөөгүй</span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-xs">
                    {ex.bankTransaction ? (
                      <button
                        type="button"
                        onClick={() => setViewingBank(ex)}
                        className="group flex max-w-[220px] flex-col items-start gap-0.5 text-left"
                        data-testid={`button-expense-bank-${ex.id}`}
                      >
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800 group-hover:bg-emerald-100">
                          <Landmark className="size-3" />
                          Банк #{ex.bankTransaction.id}
                        </span>
                        <span className="w-full truncate text-[11px] text-muted-foreground group-hover:text-foreground">
                          {ex.bankTransaction.counterparty || ex.bankTransaction.description}
                        </span>
                      </button>
                    ) : ex.bankTransactionId ? (
                      <span className="font-mono text-[11px] text-muted-foreground">Банк #{ex.bankTransactionId}</span>
                    ) : ex.paymentDate ? (
                      <span className="text-[11px] text-muted-foreground">Бэлэн (Касс)</span>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-center"><ExpenseAccountingBadge status={ex.accountingStatus} /></td>
                  {!isViewer && <td className="px-5 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      {!ex.paymentDate ? (
                        <>
                          <Button variant="outline" size="sm" onClick={() => setPaying(ex)} data-testid={`button-pay-expense-${ex.id}`}>Төлөх</Button>
                          <Button variant="outline" size="icon" onClick={() => setEditing(ex)} data-testid={`button-edit-expense-${ex.id}`}><Pencil className="size-4" /></Button>
                          <Button variant="outline" size="icon" onClick={() => remove(ex)} disabled={deletion.isPending} className="text-destructive hover:text-destructive" data-testid={`button-delete-expense-${ex.id}`}><Trash2 className="size-4" /></Button>
                        </>
                      ) : (
                        <>
                          <Button variant="outline" size="icon" title="Ангилал засах" aria-label="Ангилал засах" onClick={() => setEditing(ex)} data-testid={`button-edit-expense-${ex.id}`}><Pencil className="size-4" /></Button>
                          <Button variant="outline" size="sm" onClick={() => onCancelPayment(ex)} disabled={cancelPayment.isPending} className="text-destructive hover:text-destructive" data-testid={`button-cancel-payment-expense-${ex.id}`}>Цуцлах</Button>
                        </>
                      )}
                    </div>
                  </td>}
                </tr>
              ))}
              {!filteredExpenses.length && <tr><td colSpan={isViewer ? 7 : 8} className="px-5 py-10 text-center text-sm text-muted-foreground">Сонгосон сар, дансанд тохирох зардал алга.</td></tr>}
            </tbody>
            {filteredExpenses.length > 0 && (
              <tfoot className="border-t-2 border-border bg-secondary/40 text-sm" data-testid="tfoot-expenses-total">
                <tr>
                  <td colSpan={3} className="px-5 py-3 font-bold">Нийт ({filteredExpenses.length} зардал)</td>
                  <td className="px-5 py-3 text-right font-mono font-bold text-destructive" data-testid="text-expenses-total-amount">{money(totalAmount)}</td>
                  <td colSpan={isViewer ? 3 : 4} className="px-5 py-3" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      ) : <EmptyState title="Зардал бүртгэгдээгүй байна" detail="Шинээр үйл ажиллагааны зардал нэмж бүртгэнэ үү." icon={Receipt} />}
      {editing && <OperatingExpenseModal expense={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
      {paying && <OperatingExpensePaymentModal expense={paying} onClose={() => setPaying(null)} />}
      {viewingBank && <OperatingExpenseBankModal expense={viewingBank} onClose={() => setViewingBank(null)} />}
      {resolvingEtax && (
        <ResolveUnlinkedEtaxModal
          receipt={resolvingEtax}
          expenses={query.data ?? []}
          expenseAccounts={activeExpenseAccounts}
          onClose={() => setResolvingEtax(null)}
        />
      )}
      {etaxModalOpen && (
        <EtaxImportModal
          defaultMonth={filterMonth}
          expenses={query.data ?? []}
          expenseAccounts={activeExpenseAccounts}
          onClose={() => setEtaxModalOpen(false)}
        />
      )}
    </div>
  );
}
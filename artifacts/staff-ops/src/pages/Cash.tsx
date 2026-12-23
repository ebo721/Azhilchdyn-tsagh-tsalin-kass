import { type ChangeEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { useFieldArray, useForm } from 'react-hook-form';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { BankPayrollLinkPanel } from '@/components/BankPayrollLinkPanel';
import { BankCashSuggestionCard } from '@/components/BankCashSuggestionCard';
import { BankDocumentLinkPanel } from '@/components/BankDocumentLinkPanel';
import { BankPendingPurchaseButton } from '@/components/BankPendingPurchaseButton';
import { BankPayableCashBackfill } from '@/components/BankPayableCashBackfill';
import { useCanEditMenu } from '@/hooks/useCanEditMenu';
import { cn } from '@/lib/utils';
import { Link, useSearch } from 'wouter';
import { InternalTransferBadge, InternalTransferDialog, InternalTransferOpenButton } from '@/components/InternalTransfer';
import {
  Activity,
  ArrowDownLeft,
  ArrowRightLeft,
  ArrowUpRight,
  Banknote,
  BookOpen,
  BriefcaseBusiness,
  Copy,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  Clock3,
  Coins,
  EyeOff,
  LayoutDashboard,
  Landmark,
  LockKeyhole,
  LogOut,
  Menu,
  Pencil,
  PackageOpen,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Timer,
  Trash2,
  TrendingUp,
  Upload,
  UserRound,
  UsersRound,
  WalletCards,
  X,
} from 'lucide-react';
import {
  CashTransactionType,
  useUnlinkBankTransactionCash,
  useRestoreBankCashJournal,
  getGetCashSummaryQueryKey,
  getGetDashboardQueryKey,
  getGetAuthSessionQueryKey,
  getGetPayrollAdvanceQueryKey,
  getGetPayrollQueryKey,
  getGetPayrollScheduleQueryKey,
  getListCashTransactionsQueryKey,
  getListBankTransactionsQueryKey,
  getListBankAccountsQueryKey,
  getListBankTransactionCashSuggestionsQueryKey,
  getListCashTransactionBankSuggestionsQueryKey,
  getListBankTransactionJournalReviewQueryKey,
  getListCashClosuresQueryKey,
  getListEmployeesQueryKey,
  getListEmployeeSalaryHistoryQueryKey,
  getListInventoryPurchasesQueryKey,
  getListInventoryItemsQueryKey,
  getListInventoryPurchasePaymentBankSuggestionsQueryKey,
  getListInventorySuppliersQueryKey,
  getListInventoryIssuesQueryKey,
  getListFixedAssetsQueryKey,
  getListDeletionRequestsQueryKey,
  getListUsersQueryKey,
  getListChartOfAccountsQueryKey,
  getListUnclearTransactionsQueryKey,
  useCreateCashTransaction,
  useUpdateCashTransaction,
  useDeleteCashTransaction,
  usePostCashTransactionJournal,
  useListCashTransactionBankSuggestions,
  useCloseCashDay,
  useCreateEmployee,
  useDeleteAttendance,
  useDeleteEmployee,
  useDeleteShift,
  useGetCashSummary,
  useGetAuthSession,
  useGetDashboard,
  useGetHourBalance,
  useGetPayroll,
  useGetPayrollSchedule,
  useUpdatePayrollSchedule,
  useGetPayrollAdvance,
  useListCashTransactions,
  useListBankTransactions,
  useListBankAccounts,
  useListBankTransactionJournalReview,
  useCreateBankAccount,
  useUpdateBankTransactionAccount,
  useListCashClosures,
  useListEmployees,
  useListEmployeeSalaryHistory,
  useListInventoryPurchases,
  useListInventoryPurchasePaymentBankSuggestions,
  useListInventorySuppliers,
  useUpdateInventorySupplier,
  useCreateInventoryPurchase,
  useListInventoryItems,
  useUpdateInventoryItem,
  useUpdateInventoryPurchase,
  useConfirmInventoryPurchasePayment,
  useCancelInventoryPurchasePayment,
  useDeleteInventoryPurchase,
  useReclassifyInventoryPurchaseAsExpense,
  useListInventoryIssues,
  useCreateInventoryIssue,
  useUpdateInventoryIssue,
  useDeleteInventoryIssue,
  useListFixedAssets,
  useCreateFixedAsset,
  useUpdateFixedAsset,
  useDeleteFixedAsset,
  useCreateDeletionRequest,
  useListDeletionRequests,
  useApproveDeletionRequest,
  useCancelDeletionRequest,
  useListShifts,
  useListUsers,
  useListChartOfAccounts,
  useCreateChartOfAccount,
  useUpdateChartOfAccount,
  useDeleteChartOfAccount,
  useListUnclearTransactions,
  getListOperatingExpensesQueryKey,
  getListOperatingExpensePaymentBankSuggestionsQueryKey,
  useListOperatingExpenses,
  useCreateOperatingExpense,
  useUpdateOperatingExpense,
  useListOperatingExpensePaymentBankSuggestions,
  useConfirmOperatingExpensePayment,
  useCancelOperatingExpensePayment,
  useLoginHrManager,
  useLogoutHrManager,
  useRevertPayrollAdvanceApproval,
  useUpsertPayrollAdjustment,
  useApprovePayrollAdvance,
  useUpdateEmployee,
  useUpdateEmployeeSalaryHistory,
  useUpdatePayrollAdvancePayment,
  useUpdateUser,
  useDeleteUser,
  useImportKapitronBankTransactions,
  useLinkBankTransactionToCash,
  useListBankTransactionCashSuggestions,
  useTransferBankTransactionToCash,
  useMarkTransactionUnclear,
  type BankTransactionImportResult,
  type Employee,
  type EmployeeSalaryHistory,
  type CashTransaction,
  type InventoryPurchase,
  type InventoryPurchaseBankSuggestion,
  type InventorySupplier,
  type InventoryItem,
  type InventoryIssue,
  type FixedAsset,
  type PayrollLine,
  type PayrollScheduleInput,
  type User,
  type ChartOfAccount,
  type ChartOfAccountInput,
  type BankTransaction,
  type BankAccount,
  type CashTransactionSuggestion,
  type CashBankSuggestion,
  type UnclearTransaction,
  type OperatingExpense,
  type OperatingExpenseBankSuggestion,
} from '@workspace/api-client-react';

import { EmptyState, ErrorBlock, LoadingBlock, Modal, PageHeading, StatCard } from '@/components/ui-primitives';
import { currentMonth, dateLabel, exactMoney, money, mongolianMonthLabel, shiftMonth, today } from '@/lib/app-shared';
import { BankArApForm, BankArApOpenButton } from '@/components/BankArApForm';
import { useQueueDeletion } from '@/hooks/useQueueDeletion';
import { CashTransactionDetailDialog } from '@/components/CashTransactionDetailDialog';
import { CashPayableSettlementRow, PAYABLE_SETTLEMENT_CATEGORY } from '@/components/CashPayableSettlementRow';
import { getListCashPayableSettlementsQueryKey, useListCashPayableSettlements } from '@workspace/api-client-react';
type CashForm = { type: 'income' | 'expense'; category: string; accountId: string; description: string; amount: string; date: string; incomeMonth: string };
const CASH_EXPENSE_CATEGORIES = ['Цалин', 'Хүнсний бараа материал', 'Хангамжийн материал', 'Эд хөрөнгө', 'Үйл ажиллагааны зардал'] as const;

export function AccountLabel({ code, name, className }: { code: string | null; name: string | null; className?: string }) {
  return <p className={cn('text-xs font-medium text-muted-foreground', className)} data-testid="linked-chart-account">
    {code && name ? <>Данс: <span className="font-mono font-bold text-foreground">{code}</span> — <span className="text-foreground">{name}</span></> : 'Данс: Оноогоогүй'}
  </p>;
}

export function CashDayCloseControls() {
  const [date, setDate] = useState(today());
  const closures = useListCashClosures();
  const closeDay = useCloseCashDay();
  const qc = useQueryClient();
  const closed = closures.data?.some((closure) => closure.date === date) ?? false;
  const close = () => {
    if (closed || !window.confirm(`${date} өдрийн кассыг өндөрлөх үү? Өндөрлөсний дараа тухайн өдрийн гүйлгээг засах боломжгүй.`)) return;
    closeDay.mutate({ data: { date } }, {
      onSuccess: () => qc.invalidateQueries({ queryKey: getListCashClosuresQueryKey() }),
    });
  };
  return <div className="flex items-center overflow-hidden rounded-xl border border-border bg-card"><input type="date" max={today()} value={date} onChange={(event) => setDate(event.target.value)} className="h-10 bg-transparent px-3 text-sm outline-none" data-testid="input-cash-close-date" /><Button className="rounded-l-none" variant={closed ? 'outline' : 'default'} disabled={closed || closeDay.isPending || closures.isLoading} onClick={close} data-testid="button-close-cash-day">{closed ? 'Өндөрлөсөн' : closeDay.isPending ? 'Өндөрлөж байна...' : 'Өдөр өндөрлөх'}</Button></div>;
}

export function CashLegacy() {
  const summary = useGetCashSummary();
  const list = useListCashTransactions();
  const create = useCreateCashTransaction();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const form = useForm<CashForm>({ defaultValues: { type: 'income', category: '', description: '', amount: '', date: today(), incomeMonth: currentMonth() } });
  const submit = (v: CashForm) => create.mutate({ data: { type: v.type, category: v.category, description: v.description, amount: Number(v.amount), date: v.date, incomeMonth: v.type === 'income' ? v.incomeMonth : null } }, { onSuccess: () => { qc.invalidateQueries({ queryKey: getListCashTransactionsQueryKey() }); qc.invalidateQueries({ queryKey: getGetCashSummaryQueryKey() }); qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); form.reset({ type: 'income', category: '', description: '', amount: '', date: today(), incomeMonth: currentMonth() }); setOpen(false); } });
  return <div className="page-enter"><PageHeading eyebrow="Бэлэн мөнгө / cash desk" title="Касс" detail="Орлого, зарлага, үлдэгдлийн хөдөлгөөнийг өдөр тутамд цэгцтэй хөтөлнө." action={<Button onClick={() => setOpen(true)} data-testid="button-add-cash"><Plus className="size-4" />Гүйлгээ оруулах</Button>} />{summary.isLoading ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><LoadingBlock className="h-32" /><LoadingBlock className="h-32" /><LoadingBlock className="h-32" /><LoadingBlock className="h-32" /></div> : summary.isError ? <ErrorBlock onRetry={() => summary.refetch()} /> : <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><StatCard label="Кассын үлдэгдэл" value={money(summary.data?.balance)} meta="Бүх хугацааны цэвэр дүн" icon={WalletCards} tone="gold" /><StatCard label="Нийт орлого" value={money(summary.data?.income)} meta="Бүх орсон мөнгө" icon={ArrowDownLeft} /><StatCard label="Нийт зарлага" value={money(summary.data?.expense)} meta="Бүх гарсан мөнгө" icon={ArrowUpRight} tone="orange" /><StatCard label="Өнөөдрийн цэвэр" value={money((summary.data?.todayIncome ?? 0) - (summary.data?.todayExpense ?? 0))} meta={`Орлого ${money(summary.data?.todayIncome)}`} icon={CalendarDays} tone="blue" /></div>}<section className="mt-6 overflow-hidden rounded-2xl border border-border bg-card"><div className="border-b border-border px-5 py-4"><p className="font-mono text-[10px] font-bold uppercase tracking-[.18em] text-primary">Cash ledger</p><h2 className="mt-1 text-base font-bold">Сүүлийн гүйлгээ</h2></div>{list.isLoading ? <div className="space-y-3 p-5"><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /></div> : list.isError ? <ErrorBlock onRetry={() => list.refetch()} /> : !list.data?.length ? <EmptyState title="Гүйлгээний түүх хоосон" detail="Эхний орлого эсвэл зарлагаа оруулаарай." icon={WalletCards} /> : <div className="divide-y divide-border">{list.data.map((row) => <div className="flex items-center gap-4 px-5 py-4 transition-colors hover:bg-secondary/35" key={row.id} data-testid={`row-cash-${row.id}`}><span className={cn('grid size-9 shrink-0 place-items-center rounded-xl', row.type === CashTransactionType.income ? 'bg-primary/10 text-primary' : 'bg-orange-100 text-orange-800')}>{row.type === CashTransactionType.income ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}</span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold">{row.description}</p>{(row.bankVerifiedAt || row.bankTransactionId) && <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Банкны хуулгаар баталгаажсан</span>}</div><p className="mt-0.5 text-xs text-muted-foreground">{row.category} · {dateLabel(row.date)}</p></div><p className={cn('font-mono text-sm font-bold', row.type === CashTransactionType.income ? 'text-primary' : 'text-orange-800')}>{row.type === CashTransactionType.income ? '+' : '−'}{money(row.amount)}</p></div>)}</div>}</section>{open && <Modal title="Кассын гүйлгээ" detail="Гүйлгээний төрлийг зөв сонгож, дүнг бүхэл тоогоор оруулна." onClose={() => setOpen(false)}><Form {...form}><form onSubmit={form.handleSubmit(submit)} className="space-y-5" data-testid="form-cash"><div className="grid grid-cols-2 gap-2 rounded-xl bg-secondary p-1"><button type="button" className={cn('rounded-lg py-2.5 text-sm font-bold', form.watch('type') === 'income' ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground')} onClick={() => form.setValue('type', 'income')} data-testid="button-cash-income">Орлого</button><button type="button" className={cn('rounded-lg py-2.5 text-sm font-bold', form.watch('type') === 'expense' ? 'bg-card text-orange-800 shadow-sm' : 'text-muted-foreground')} onClick={() => form.setValue('type', 'expense')} data-testid="button-cash-expense">Зарлага</button></div><div className="grid gap-4 sm:grid-cols-2"><label className="space-y-2 text-xs font-semibold">Ангилал<input className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('category', { required: true })} placeholder="Жишээ: Борлуулалт" data-testid="input-cash-category" /></label><label className="space-y-2 text-xs font-semibold">Дүн<input type="number" min="0" className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm outline-none focus:border-primary" {...form.register('amount', { required: true, min: 0 })} data-testid="input-cash-amount" /></label></div><label className="block space-y-2 text-xs font-semibold">Тайлбар<input className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('description', { required: true })} placeholder="Гүйлгээний утга" data-testid="input-cash-description" /></label><label className="block space-y-2 text-xs font-semibold">Огноо<input type="date" className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('date', { required: true })} data-testid="input-cash-date" /></label>{form.watch('type') === 'income' && <label className="block space-y-2 text-xs font-semibold">Хамаарах сар<input type="month" className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('incomeMonth', { required: true })} /></label>}<div className="flex justify-end gap-2 border-t border-border pt-5"><Button type="button" variant="outline" onClick={() => setOpen(false)} data-testid="button-cancel-cash">Болих</Button><Button type="submit" disabled={create.isPending} data-testid="button-save-cash">{create.isPending ? 'Хадгалж байна...' : 'Гүйлгээ хадгалах'}</Button></div></form></Form></Modal>}</div>;
}

export function Cash() {
  const session = useGetAuthSession();
  const [filterMonth, setFilterMonth] = useState(currentMonth());
  const listParams = { month: filterMonth };
  const list = useListCashTransactions(listParams, {
    query: { queryKey: getListCashTransactionsQueryKey(listParams) },
  });
  const closures = useListCashClosures();
  const chartAccounts = useListChartOfAccounts();
  const create = useCreateCashTransaction();
  const update = useUpdateCashTransaction();
  const postJournal = usePostCashTransactionJournal();
  const linkJournalToBank = useLinkBankTransactionToCash();
  const unlinkBankCash = useUnlinkBankTransactionCash();
  const restoreBankJournal = useRestoreBankCashJournal();
  const deletion = useQueueDeletion();
  const remove = deletion;
  const qc = useQueryClient();
  const [editing, setEditing] = useState<CashTransaction | null>(null);
  const [journalCash, setJournalCash] = useState<CashTransaction | null>(null);
  const [journalAccountId, setJournalAccountId] = useState('');
  const [journalBankTransactionId, setJournalBankTransactionId] = useState('');
  const [open, setOpen] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const payableSettlements = useListCashPayableSettlements({ month: filterMonth }, {
    query: { queryKey: getListCashPayableSettlementsQueryKey({ month: filterMonth }), refetchOnMount: 'always', staleTime: 0 },
  });
  const [filterType, setFilterType] = useState<'all' | 'income' | 'expense'>('all');
  const [filterCategory, setFilterCategory] = useState('all');
  const form = useForm<CashForm>({ defaultValues: { type: 'income', category: '', accountId: '', description: '', amount: '', date: today(), incomeMonth: currentMonth() } });
  const closedDates = new Set(closures.data?.map((closure) => closure.date) ?? []);
  const canEditCash = useCanEditMenu('/cash');
  const canPostJournal = canEditCash;
  const journalAccounts = (chartAccounts.data ?? []).filter((account) => account.isActive && !['1000', '1200'].includes(account.code));
  const expenseAccounts = (chartAccounts.data ?? []).filter((account) => account.type === 'expense' && (account.isActive || account.id === editing?.accountId));
  const cashCategories = [...CASH_EXPENSE_CATEGORIES, PAYABLE_SETTLEMENT_CATEGORY];
  const bankSuggestions = useListCashTransactionBankSuggestions(journalCash?.id ?? 0, {
    query: {
      queryKey: getListCashTransactionBankSuggestionsQueryKey(journalCash?.id ?? 0),
      enabled: Boolean(journalCash) && journalCash?.bankTransactionId === null,
    },
  });
  const cashListLoading = list.isLoading || payableSettlements.isLoading;
  const cashListError = list.isError || payableSettlements.isError;
  const cashIds = new Set((list.data ?? []).flatMap(row => row.bankTransactionId == null ? [] : [row.bankTransactionId]));
  const journalIds = new Set((list.data ?? []).flatMap(row => row.journalEntryId == null ? [] : [row.journalEntryId]));
  const projectedSettlements = (payableSettlements.data ?? [])
    .filter(row => !cashIds.has(row.bankTransaction.id) && !journalIds.has(row.journalEntryId))
    .map(settlement => ({
      ...settlement.bankTransaction, date: settlement.date,
      incomeMonth: settlement.bankTransaction.type === 'income' ? settlement.date.slice(0, 7) : null,
      category: PAYABLE_SETTLEMENT_CATEGORY, payableSettlement: settlement,
    }));
  const filteredTransactions = [...(list.data ?? []), ...projectedSettlements].filter((row) =>
    (row.type === CashTransactionType.income ? row.incomeMonth === filterMonth : row.date.startsWith(filterMonth))
    && (filterType === 'all' || row.type === filterType)
    && (filterCategory === 'all' || row.category.trim() === filterCategory)
  ).sort((left, right) => right.date.localeCompare(left.date) || right.id - left.id);
  const filteredIncome = filteredTransactions
    .filter((row) => row.type === CashTransactionType.income)
    .reduce((total, row) => total + Number(row.amount), 0);
  const filteredExpense = filteredTransactions
    .filter((row) => row.type === CashTransactionType.expense)
    .reduce((total, row) => total + Number(row.amount), 0);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: getListCashTransactionsQueryKey() });
    qc.invalidateQueries({ queryKey: getListCashPayableSettlementsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetCashSummaryQueryKey() });
    qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
    qc.invalidateQueries({ queryKey: getListOperatingExpensesQueryKey() });
    qc.invalidateQueries({ predicate: (query) => typeof query.queryKey[0] === 'string' && (query.queryKey[0] as string).startsWith('/api/journal') });
  };
  const startCreate = () => {
    setEditing(null);
    form.reset({ type: 'income', category: '', accountId: '', description: '', amount: '', date: today(), incomeMonth: currentMonth() });
    setOpen(true);
  };
  const startEdit = (row: CashTransaction) => {
    setEditing(row);
    form.reset({
      type: row.type,
      category: row.type === CashTransactionType.expense ? (row.subcategory ?? 'Бусад') : row.category,
      accountId: row.type === CashTransactionType.expense && row.accountId != null ? String(row.accountId) : '',
      description: row.description,
      amount: String(row.amount),
      date: row.date,
      incomeMonth: row.incomeMonth ?? row.date.slice(0, 7),
    });
    setOpen(true);
  };
  const submit = (values: CashForm) => {
    const options = {
      onSuccess: () => { refresh(); setOpen(false); setEditing(null); },
      onError: (error: unknown) => {
        const message = (error as { data?: { error?: string }; message?: string } | null)?.data?.error
          || (error instanceof Error ? error.message : 'Кассын гүйлгээ хадгалахад алдаа гарлаа.');
        window.alert(message);
      },
    };
    const selectedExpenseAccount = values.type === 'expense'
      ? expenseAccounts.find((account) => String(account.id) === values.accountId)
      : undefined;
    const data = {
      type: values.type,
      category: values.type === 'expense' ? (selectedExpenseAccount?.name ?? 'Үйл ажиллагааны зардал') : values.category,
      accountId: values.type === 'expense' && values.accountId ? Number(values.accountId) : null,
      description: values.description,
      amount: Number(values.amount),
      date: values.date,
      incomeMonth: values.type === 'income' ? values.incomeMonth : null,
    };
    if (editing) update.mutate({ id: editing.id, data }, options);
    else create.mutate({ data }, options);
  };
  const deleteRow = (row: CashTransaction) => {
    if (!window.confirm(`${row.description} гүйлгээг устгах уу?`)) return;
    deletion.request(`/cash/transactions/${row.id}`, `${row.description} кассын гүйлгээ`);
  };
  const unlinkCash = (row: CashTransaction) => {
    if (!row.bankTransactionId || !window.confirm('Банк–кассын холбоосыг салгах уу? Хоёр гүйлгээ үлдэнэ. Холбоотой журнал байвал эсрэг бичилтээр цуцална.')) return;
    unlinkBankCash.mutate({ id: row.bankTransactionId }, {
      onSuccess: () => { qc.invalidateQueries(); },
      onError: (error) => window.alert(error instanceof Error ? error.message : 'Холбоос салгаж чадсангүй.'),
    });
  };
  const startJournal = (row: CashTransaction) => {
    const preferredAccount = journalAccounts.find((account) => account.id === row.accountId);
    setJournalCash(row);
    setJournalAccountId(preferredAccount ? String(preferredAccount.id) : '');
    setJournalBankTransactionId('');
  };
  const closeJournal = () => {
    setJournalCash(null);
    setJournalAccountId('');
    setJournalBankTransactionId('');
  };
  const submitJournal = () => {
    if (!journalCash) return;
    if (journalCash.bankTransactionId !== null) {
      if (!journalAccountId) return;
      restoreBankJournal.mutate({ id: journalCash.bankTransactionId, data: { accountId: Number(journalAccountId) } }, {
        onSuccess: () => { qc.invalidateQueries(); closeJournal(); },
        onError: (error) => window.alert(error instanceof Error ? error.message : 'Журнал дахин бичиж чадсангүй.'),
      });
      return;
    }
    if (journalBankTransactionId) {
      linkJournalToBank.mutate({ id: Number(journalBankTransactionId), data: { cashTransactionId: journalCash.id } }, {
        onSuccess: () => {
          refresh();
          qc.invalidateQueries({ queryKey: getListBankTransactionsQueryKey() });
          qc.invalidateQueries({ queryKey: getListBankTransactionJournalReviewQueryKey() });
          closeJournal();
        },
        onError: (error) => window.alert(error instanceof Error ? error.message : 'Банкны гүйлгээтэй холбож журнал бичих үед алдаа гарлаа.'),
      });
      return;
    }
    if (!journalAccountId) return;
    postJournal.mutate({ id: journalCash.id, data: { accountId: Number(journalAccountId) } }, {
      onSuccess: () => {
        refresh();
        closeJournal();
      },
      onError: (error) => window.alert(error instanceof Error ? error.message : 'Журнал бичих үед алдаа гарлаа.'),
    });
  };
  return <div className="page-enter">
    <div className="mb-7 flex flex-wrap items-center justify-end gap-2">{session.data?.role === 'admin' && <BankPayableCashBackfill />}{canEditCash && <CashDayCloseControls />}{canEditCash && <Button onClick={startCreate} data-testid="button-add-cash"><Plus className="size-4" />Гүйлгээ оруулах</Button>}</div>
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex flex-col justify-between gap-4 border-b border-border px-5 py-4 lg:flex-row lg:items-end">
        <div><h2 className="text-base font-bold">Кассын гүйлгээ</h2><p className="mt-1 text-xs text-muted-foreground">Сар, орлого зарлага болон ангиллаар шүүж харах</p></div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1"><span className="block text-xs font-semibold">Сар</span><div className="flex items-center overflow-hidden rounded-lg border border-input bg-background"><button type="button" onClick={() => setFilterMonth((value) => shiftMonth(value, -1))} className="grid size-10 place-items-center border-r border-border text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground" aria-label="Өмнөх сар" data-testid="button-cash-filter-previous-month"><ChevronRight className="size-4 rotate-180" /></button><label className="relative flex h-10 min-w-32 cursor-pointer items-center justify-center px-3 text-sm font-medium"><span>{mongolianMonthLabel(filterMonth)}</span><input type="month" value={filterMonth} onChange={(event) => setFilterMonth(event.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Кассын сар сонгох" data-testid="input-cash-filter-month" /></label><button type="button" onClick={() => setFilterMonth((value) => shiftMonth(value, 1))} className="grid size-10 place-items-center border-l border-border text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground" aria-label="Дараагийн сар" data-testid="button-cash-filter-next-month"><ChevronRight className="size-4" /></button></div></div>
          <label className="space-y-1 text-xs font-semibold">Төрөл<select value={filterType} onChange={(event) => setFilterType(event.target.value as 'all' | 'income' | 'expense')} className="block h-10 min-w-36 rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" data-testid="select-cash-filter-type"><option value="all">Бүгд</option><option value="income">Орлого</option><option value="expense">Зарлага</option></select></label>
          <label className="space-y-1 text-xs font-semibold">Ангилал<select value={filterCategory} onChange={(event) => setFilterCategory(event.target.value)} className="block h-10 min-w-44 rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" data-testid="select-cash-filter-category"><option value="all">Бүх ангилал</option>{cashCategories.map((category) => <option key={category} value={category}>{category}</option>)}</select></label>
        </div>
      </div>
      {cashListLoading ? <div className="space-y-3 p-5"><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /></div> : cashListError ? <ErrorBlock onRetry={() => { void list.refetch(); void payableSettlements.refetch(); }} /> : !filteredTransactions.length ? <EmptyState title="Шүүлтэд тохирох гүйлгээ алга" detail="Өөр сар эсвэл гүйлгээний төрөл сонгоно уу." icon={WalletCards} /> : <div className="divide-y divide-border">{filteredTransactions.map((row) => {
        if ('payableSettlement' in row) return <CashPayableSettlementRow key={`payable-${row.id}`} settlement={row.payableSettlement} />;
        const closed = closedDates.has(row.date);
        const bankLinked = row.bankTransactionId !== null;
        const supportedPair = ['manual', 'payroll', 'payroll_advance', 'bank_transaction'].includes(row.transactionKind);
        const journalEligible = canPostJournal && row.journalEntryId === null && supportedPair
          && (bankLinked ? Boolean(row.bankVerifiedAt) : !row.bankVerifiedAt);
        return <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 transition-colors hover:bg-secondary/35" key={row.id} data-testid={`row-cash-${row.id}`}>
          <time dateTime={row.date} title={dateLabel(row.date)} aria-label={dateLabel(row.date)} className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl text-center font-mono text-sm font-semibold tabular-nums', row.type === CashTransactionType.income ? 'bg-primary/10 text-primary' : 'bg-orange-100 text-orange-800')} data-testid={`date-cash-${row.id}`}>{Number(row.date.slice(8, 10))}</time>
          <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold">{row.description}</p><span className="rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-800">{row.category}</span>{row.journalEntryId && <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-800" data-testid={`badge-cash-journal-${row.id}`}>Журнал бичигдсэн #{row.journalEntryId}</span>}{(row.bankVerifiedAt || row.bankTransactionId) && <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Банкны хуулгаар баталгаажсан</span>}</div><p className="mt-0.5 text-xs text-muted-foreground">{dateLabel(row.date)}{row.type === CashTransactionType.income && row.incomeMonth ? ` · ${mongolianMonthLabel(row.incomeMonth)}-ийн орлого` : ''}{closed ? ' · Өндөрлөсөн' : ''}</p><AccountLabel code={row.accountCode} name={row.accountName} className="mt-1" /></div>
          {(session.data?.role === 'admin' || (canEditCash && row.editable) || journalEligible || (canPostJournal && bankLinked && supportedPair)) && <div className="flex flex-wrap justify-end gap-1">{journalEligible && <Button size="sm" variant="outline" disabled={closed || postJournal.isPending || restoreBankJournal.isPending || unlinkBankCash.isPending} title={closed ? 'Өндөрлөсөн өдрийн гүйлгээ' : bankLinked ? 'Журнал дахин бичих' : 'Журнал бичих'} onClick={() => startJournal(row)} data-testid={`button-post-cash-journal-${row.id}`}><BookOpen className="size-4" />{bankLinked ? 'Журнал дахин бичих' : 'Журнал бичих'}</Button>}{canPostJournal && bankLinked && supportedPair && <Button size="sm" variant="outline" disabled={closed || unlinkBankCash.isPending || restoreBankJournal.isPending} onClick={() => unlinkCash(row)} title={closed ? 'Өндөрлөсөн өдрийн гүйлгээ' : 'Буруу холбосон банк–кассын холбоос салгах'} data-testid={`button-unlink-bank-cash-${row.id}`}>Холбоос салгах</Button>}{session.data?.role === 'admin' && <Button size="icon" variant="ghost" disabled={closed} title={closed ? 'Өндөрлөсөн өдрийн гүйлгээ' : 'Засах'} onClick={() => startEdit(row)} data-testid={`button-edit-cash-${row.id}`}><Pencil className="size-4" /></Button>}{canEditCash && row.editable && <Button size="sm" variant="outline" className="text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={closed || deletion.isPending} title={closed ? 'Өндөрлөсөн өдрийн гүйлгээ' : deletion.isAdmin ? 'Гүйлгээ устгах' : 'Устгах хүсэлт илгээх'} aria-label={`${row.description} гүйлгээг устгах`} onClick={() => deleteRow(row)} data-testid={`button-delete-cash-${row.id}`}><Trash2 className="size-4" />Устгах</Button>}</div>}
          <Button size="sm" variant="outline" onClick={() => setDetailId(row.id)} aria-label={`${row.description} гүйлгээг харах`} data-testid={`button-view-cash-${row.id}`}>Харах</Button>
          <p className={cn('font-mono text-sm font-bold', row.type === CashTransactionType.income ? 'text-primary' : 'text-orange-800')}>{row.type === CashTransactionType.income ? '+' : '−'}{money(row.amount)}</p>
        </div>;
      })}</div>}
      {!cashListLoading && !cashListError && <div className="grid gap-px border-t-2 border-border bg-border sm:grid-cols-3" data-testid="cash-filter-totals">
        <div className="bg-primary/5 px-5 py-4"><p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Нийт орлого</p><p className="mt-1 font-mono text-base font-bold text-primary" data-testid="value-filtered-cash-income">{money(filteredIncome)}</p></div>
        <div className="bg-orange-50 px-5 py-4"><p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Нийт зарлага</p><p className="mt-1 font-mono text-base font-bold text-orange-800" data-testid="value-filtered-cash-expense">{money(filteredExpense)}</p></div>
        <div className="bg-secondary/40 px-5 py-4"><p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Цэвэр дүн</p><p className={cn('mt-1 font-mono text-base font-bold', filteredIncome - filteredExpense >= 0 ? 'text-primary' : 'text-orange-800')} data-testid="value-filtered-cash-net">{money(filteredIncome - filteredExpense)}</p></div>
      </div>}
    </section>
    {detailId !== null && <CashTransactionDetailDialog id={detailId} onClose={() => setDetailId(null)} />}
    {open && <Modal title={editing ? 'Кассын гүйлгээ засах' : 'Кассын гүйлгээ'} detail="Гүйлгээний төрөл, дүн болон огноог оруулна." onClose={() => setOpen(false)}>
      <Form {...form}><form onSubmit={form.handleSubmit(submit)} className="space-y-5" data-testid="form-cash">
        {editing && <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3"><AccountLabel code={editing.accountCode} name={editing.accountName} /></div>}
        <div className="grid grid-cols-2 gap-2 rounded-xl bg-secondary p-1"><button type="button" className={cn('rounded-lg py-2.5 text-sm font-bold', form.watch('type') === 'income' ? 'bg-card text-primary shadow-sm' : 'text-muted-foreground')} onClick={() => form.setValue('type', 'income')}>Орлого</button><button type="button" className={cn('rounded-lg py-2.5 text-sm font-bold', form.watch('type') === 'expense' ? 'bg-card text-orange-800 shadow-sm' : 'text-muted-foreground')} onClick={() => form.setValue('type', 'expense')}>Зарлага</button></div>
        <div className="grid gap-4 sm:grid-cols-2">
          {form.watch('type') === 'expense' ? (
            <label className="space-y-2 text-xs font-semibold">Зардлын данс (Ангилал)
              <select className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('accountId', { required: true })} data-testid="select-cash-expense-account">
                <option value="">Данс сонгоно уу</option>
                {expenseAccounts.map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
              </select>
            </label>
          ) : (
            <label className="space-y-2 text-xs font-semibold">Ангилал<input className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('category', { required: true })} placeholder="Жишээ: Борлуулалт" /></label>
          )}
          <label className="space-y-2 text-xs font-semibold">Дүн<input type="number" min="0" className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm outline-none focus:border-primary" {...form.register('amount', { required: true, min: 0 })} /></label>
        </div>
        <label className="block space-y-2 text-xs font-semibold">Тайлбар<input className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('description', { required: true })} /></label>
        <label className="block space-y-2 text-xs font-semibold">Огноо<input type="date" className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('date', { required: true })} /></label>
        {form.watch('type') === 'income' && <label className="block space-y-2 text-xs font-semibold">Хамаарах сар<input type="month" className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('incomeMonth', { required: true })} data-testid="input-cash-income-month" /></label>}
        <div className="flex justify-end gap-2 border-t border-border pt-5"><Button type="button" variant="outline" onClick={() => setOpen(false)}>Болих</Button><Button type="submit" disabled={create.isPending || update.isPending}>{create.isPending || update.isPending ? 'Хадгалж байна...' : 'Хадгалах'}</Button></div>
      </form></Form>
    </Modal>}
    {journalCash && <Modal title={journalCash.bankTransactionId !== null ? 'Банкны журнал дахин бичих' : 'Кассын журнал бичих'} detail={journalCash.bankTransactionId !== null ? 'Банк–кассын холбоосыг хэвээр хадгалж, банкны 1010 дансаар журнал дахин бичнэ.' : 'Тохирох банкны гүйлгээ сонгох эсвэл кассын 1000 дансаар шууд журнал бичнэ.'} onClose={closeJournal} wide>
      <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); submitJournal(); }} data-testid="form-post-cash-journal">
        <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3">
          <p className="text-sm font-semibold">{journalCash.description}</p>
          <p className="mt-1 text-xs text-muted-foreground">{dateLabel(journalCash.date)} · {journalCash.type === CashTransactionType.income ? 'Орлого' : 'Зарлага'} · {money(journalCash.amount)}</p>
        </div>
        {journalCash.bankTransactionId === null && <section className="space-y-2">
          <div><p className="text-xs font-semibold">Тохирох банкны гүйлгээ</p><p className="mt-1 text-xs text-muted-foreground">Сонговол банк, касс, журнал нэг холбоостой болно.</p></div>
          {bankSuggestions.isLoading ? <LoadingBlock className="h-20" /> : bankSuggestions.isError ? <ErrorBlock onRetry={() => bankSuggestions.refetch()} /> : !bankSuggestions.data?.length ? <p className="rounded-xl border border-dashed border-border px-4 py-4 text-center text-xs text-muted-foreground" data-testid="empty-cash-bank-suggestions">Тохирох банкны гүйлгээ олдсонгүй.</p> : <div className="max-h-56 space-y-2 overflow-y-auto">{bankSuggestions.data.map((suggestion: CashBankSuggestion) => <label key={suggestion.id} className={cn('flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors', journalBankTransactionId === String(suggestion.id) ? 'border-primary bg-primary/5' : 'border-border hover:bg-secondary/35')} data-testid={`cash-bank-suggestion-${suggestion.id}`}><input type="radio" name="cash-bank-suggestion" value={suggestion.id} checked={journalBankTransactionId === String(suggestion.id)} onChange={(event) => setJournalBankTransactionId(event.target.value)} className="mt-1" /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold">{suggestion.description || suggestion.counterparty || 'Банкны гүйлгээ'}</p><p className="font-mono text-sm font-bold">{money(suggestion.amount)}</p></div><p className="mt-1 text-xs text-muted-foreground">{bankDateTimeLabel(suggestion.transactionAt)} · {suggestion.bankName || 'Банк'} · {suggestion.account || suggestion.counterparty || 'Харьцсан дансгүй'}</p><p className="mt-1 text-xs text-primary">Тохирц: {suggestion.score.toFixed(2)}%</p></div></label>)}</div>}
          {journalBankTransactionId && <Button type="button" size="sm" variant="ghost" onClick={() => setJournalBankTransactionId('')}>Банкны сонголтыг арилгах</Button>}
        </section>}
        {!journalBankTransactionId && <label className="block space-y-2 text-xs font-semibold">Эсрэг GL данс
          <select value={journalAccountId} onChange={(event) => setJournalAccountId(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" required data-testid="select-cash-journal-account">
            <option value="">Данс сонгох</option>
            {journalAccounts.map((account) => <option key={account.id} value={account.id}>{account.code} — {account.name}</option>)}
          </select>
        </label>}
        <div className="flex justify-end gap-2 border-t border-border pt-5"><Button type="button" variant="outline" onClick={closeJournal}>Болих</Button><Button type="submit" disabled={(!journalBankTransactionId && !journalAccountId) || postJournal.isPending || linkJournalToBank.isPending || restoreBankJournal.isPending} data-testid="button-confirm-cash-journal">{postJournal.isPending || linkJournalToBank.isPending || restoreBankJournal.isPending ? 'Бичиж байна...' : journalBankTransactionId ? 'Банктай холбож журнал бичих' : 'Журнал бичих'}</Button></div>
      </form>
    </Modal>}
  </div>;
}

export function bankDateTimeLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const parts = new Intl.DateTimeFormat('en-CA', {
    // The statement timestamp is a bank-local wall-clock value stored without
    // applying an offset. Format its UTC fields so the Excel clock stays exact.
    timeZone: 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date).reduce<Record<string, string>>((result, part) => {
    result[part.type] = part.value;
    return result;
  }, {});
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

export function BankTransactions() {
  const searchParams = new URLSearchParams(useSearch());
  const peerParam = Number(searchParams.get('transferPeerId')) || null;
  const transactionParam = Number(searchParams.get('transactionId')) || null;
  const [filterMonth, setFilterMonth] = useState(currentMonth());
  const listParams = transactionParam || peerParam ? undefined : { month: filterMonth };
  const list = useListBankTransactions(listParams, {
    query: { queryKey: getListBankTransactionsQueryKey(listParams) },
  });
  const bankAccounts = useListBankAccounts();
  const chartAccounts = useListChartOfAccounts();
  const createBankAccount = useCreateBankAccount();
  const updateTransactionAccount = useUpdateBankTransactionAccount();
  const importStatement = useImportKapitronBankTransactions();
  const transfer = useTransferBankTransactionToCash();
  const linkToCash = useLinkBankTransactionToCash();
  const deletion = useQueueDeletion();
  const markUnclear = useMarkTransactionUnclear();
  const session = useGetAuthSession();
  const canManage = useCanEditMenu('/bank-transactions');
  const journalReview = useListBankTransactionJournalReview({
    query: {
      queryKey: getListBankTransactionJournalReviewQueryKey(),
      enabled: canManage,
      refetchOnMount: 'always',
    },
  });
  const qc = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [importResult, setImportResult] = useState<BankTransactionImportResult | null>(null);
  const [selectedBank, setSelectedBank] = useState<BankTransaction | null>(null);
  const [debtBank, setDebtBank] = useState<BankTransaction | null>(null);
  const [view, setView] = useState<'all' | 'unlinked' | 'linked' | 'paired'>(searchParams.get('view') === 'paired' || peerParam ? 'paired' : 'all');
  const [transferBank, setTransferBank] = useState<BankTransaction | null>(null);
  useEffect(() => { if (peerParam || searchParams.get('view') === 'paired') setView('paired'); }, [peerParam, searchParams.get('view')]);
  const [debtMode, setDebtMode] = useState<'create' | 'settle'>('create');
  const [incomeMonth, setIncomeMonth] = useState(currentMonth());
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false);
  const [bankTypeFilter, setBankTypeFilter] = useState<'all' | 'income' | 'expense'>('all');
  const [minAmountFilter, setMinAmountFilter] = useState('');
  const [maxAmountFilter, setMaxAmountFilter] = useState('');
  const [selectedAccountId, setSelectedAccountId] = useState<number | null>(null);
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const transferAccount = chartAccounts.data?.find((account) => account.id === selectedBank?.accountId);
  const payrollAccountSelected = selectedBank?.type === 'expense' && transferAccount?.code === '6000';
  const requiresPurchaseDocument = selectedBank?.type === 'expense' && ['1500', '1510'].includes(transferAccount?.code ?? '');
  const requiresFixedAssetDocument = selectedBank?.type === 'expense' && transferAccount?.code === '1800';
  const requiresBankDocumentFlow = requiresPurchaseDocument || requiresFixedAssetDocument;
  const canTransferWithAccount = Boolean(transferAccount?.isActive && (
    selectedBank?.type === 'income' ? transferAccount.type === 'revenue'
      : transferAccount.type === 'expense' || (transferAccount.type === 'asset' && transferAccount.code === '1800')
  ));
  const suggestions = useListBankTransactionCashSuggestions(selectedBank?.id ?? 0, { query: {
    queryKey: getListBankTransactionCashSuggestionsQueryKey(selectedBank?.id ?? 0), enabled: Boolean(selectedBank),
    select: (rows) => rows.filter((row) => payrollAccountSelected || !['payroll', 'payroll_advance'].includes(row.transactionKind)),
  } });
  const minBankAmount = minAmountFilter.trim() !== '' ? Number(minAmountFilter) : Number.NaN;
  const maxBankAmount = maxAmountFilter.trim() !== '' ? Number(maxAmountFilter) : Number.NaN;
  const hasBankAmountFilter = minAmountFilter.trim() !== '' || maxAmountFilter.trim() !== '';
  const matchesBankAmount = (amount: number) =>
    (!Number.isFinite(minBankAmount) || amount >= minBankAmount)
    && (!Number.isFinite(maxBankAmount) || amount <= maxBankAmount);
  const pendingJournalReviewCount = journalReview.data?.length ?? 0;
  const monthRows = (list.data ?? []).filter((transaction) =>
    (bankTypeFilter === 'all' || transaction.type === bankTypeFilter)
    && transaction.transactionAt.slice(0, 7) === filterMonth
    && matchesBankAmount(transaction.amount),
  );
  const viewCounts = {
    all: monthRows.filter((t) => !t.internalTransfer).length,
    unlinked: monthRows.filter((t) => !t.internalTransfer && !t.linked).length,
    linked: monthRows.filter((t) => !t.internalTransfer && Boolean(t.linked)).length,
    paired: monthRows.filter((t) => Boolean(t.internalTransfer)).length,
  };
  const filteredBankTransactions = (list.data ?? []).filter((transaction) => {
    if (transactionParam) return transaction.id === transactionParam;
    if (peerParam) return transaction.id === peerParam;
    if (bankTypeFilter !== 'all' && transaction.type !== bankTypeFilter) return false;
    if (transaction.transactionAt.slice(0, 7) !== filterMonth) return false;
    if (!matchesBankAmount(transaction.amount)) return false;
    if (view === 'paired') return Boolean(transaction.internalTransfer);
    if (transaction.internalTransfer) return false;
    if (view === 'unlinked') return !transaction.linked;
    if (view === 'linked') return Boolean(transaction.linked);
    return true;
  });
  useEffect(() => {
    if (selectedAccountId === null && bankAccounts.data?.length) setSelectedAccountId(bankAccounts.data[0].id);
  }, [bankAccounts.data, selectedAccountId]);
  const refreshBankTransactions = () => {
    qc.invalidateQueries({ queryKey: getListBankTransactionsQueryKey() });
    qc.invalidateQueries({ queryKey: getListBankTransactionJournalReviewQueryKey() });
  };
  const refreshAfterTransfer = () => {
    refreshBankTransactions();
    qc.invalidateQueries({ queryKey: getListCashTransactionsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetCashSummaryQueryKey() });
    qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
  };
  const importFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!selectedAccountId) {
      window.alert('Хуулга уншуулах банкны дансаа сонгоно уу.');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      window.alert('Зөвхөн .xlsx өргөтгөлтэй Kapitron банкны хуулга сонгоно уу.');
      return;
    }
    setImportResult(null);
    importStatement.mutate({ data: file, params: { bankAccountId: selectedAccountId } }, {
      onSuccess: (result) => {
        setImportResult(result);
        refreshBankTransactions();
      },
      onError: (error) => window.alert(error instanceof Error ? error.message : 'Банкны хуулга уншихад алдаа гарлаа.'),
    });
  };
  const saveBankAccount = () => {
    const nextBankName = bankName.trim();
    const nextAccountNumber = accountNumber.trim();
    if (!nextBankName || !nextAccountNumber) return;
    createBankAccount.mutate({ data: { bankName: nextBankName, accountNumber: nextAccountNumber } }, {
      onSuccess: (created: BankAccount) => {
        qc.invalidateQueries({ queryKey: getListBankAccountsQueryKey() });
        setSelectedAccountId(created.id);
        setBankName('');
        setAccountNumber('');
      },
      onError: (error) => window.alert(error instanceof Error ? error.message : 'Банкны данс хадгалахад алдаа гарлаа.'),
    });
  };
  const openCashTransfer = (row: BankTransaction) => {
    setIncomeMonth(row.transactionAt.slice(0, 7));
    setSelectedBank(row);
  };
  const closeCashTransfer = () => {
    setIncomeMonth(currentMonth());
    setSelectedBank(null);
  };
  const createCashTransaction = () => {
    if (!selectedBank || !canTransferWithAccount || requiresFixedAssetDocument) return;
    transfer.mutate({ id: selectedBank.id, data: { incomeMonth: selectedBank.type === 'income' ? incomeMonth : null } }, {
      onSuccess: () => {
        refreshAfterTransfer();
        closeCashTransfer();
      },
      onError: (error) => window.alert(error instanceof Error ? error.message : 'Касс болон журнал үүсгэхэд алдаа гарлаа.'),
    });
  };
  const linkCashTransaction = (cashTransaction: CashTransactionSuggestion) => {
    if (!selectedBank || requiresBankDocumentFlow) return;
    const excess = cashTransaction.overpaymentAmount ?? 0;
    if (excess > 0 && !window.confirm(
      `Банкны ${money(selectedBank.amount)}-өөс байгаа ${money(cashTransaction.amount)} цалинг холбож, зөрүү ${money(excess)}-ийг тухайн ажилтны авлага болгох уу?\nЦалингийн дүн, бүртгэсэн төлөлтийг өөрчлөхгүй.`,
    )) return;
    linkToCash.mutate({ id: selectedBank.id, data: {
      cashTransactionId: cashTransaction.id,
      overpaymentToReceivable: excess > 0,
    } }, {
      onSuccess: () => {
        refreshAfterTransfer();
        qc.invalidateQueries();
        closeCashTransfer();
      },
      onError: (error) => window.alert(error instanceof Error ? error.message : 'Кассын гүйлгээг журналтай холбох үед алдаа гарлаа.'),
    });
  };
  const deleteRow = (row: BankTransaction) => {
    if (!window.confirm(`"${row.description || row.counterparty || 'Банкны гүйлгээ'}" гүйлгээг устгах уу?`)) return;
    void deletion.request(`/bank-transactions/${row.id}`, `${row.description || row.counterparty || 'Банкны'} гүйлгээ`).then(refreshBankTransactions);
  };
  const hideAsUnclear = (row: BankTransaction) => {
    if (!window.confirm(`"${row.description || row.counterparty || 'Банкны гүйлгээ'}" гүйлгээг тодорхойгүй болгож нуух уу?`)) return;
    markUnclear.mutate({ source: 'bank', id: row.id }, { onSuccess: refreshBankTransactions });
  };
  const assignTransactionAccount = (row: BankTransaction, value: string) => {
    updateTransactionAccount.mutate({
      id: row.id,
      data: { accountId: value ? Number(value) : null },
    }, {
      onSuccess: refreshBankTransactions,
      onError: (error) => window.alert(error instanceof Error ? error.message : 'Данс онооход алдаа гарлаа.'),
    });
  };
  return <div className="page-enter">
    <PageHeading eyebrow="Kapitron / bank statement" title="Банкны гүйлгээ" detail="Банкны гүйлгээнээс кассын мөр үүсгэх эсвэл өмнөх мөр сонгоод нэг журналын бичилтээр холбоно." action={canManage ? <><Button variant="outline" onClick={() => setAccountSettingsOpen(true)} data-testid="button-bank-account-settings"><Landmark className="size-4" />Дансны тохиргоо</Button><select value={selectedAccountId ?? ''} onChange={(event) => setSelectedAccountId(Number(event.target.value) || null)} className="h-10 min-w-56 rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" aria-label="Хуулга уншуулах банкны данс" data-testid="select-bank-account"><option value="">Данс сонгох</option>{bankAccounts.data?.map((account) => <option key={account.id} value={account.id}>{account.bankName} · {account.accountNumber}</option>)}</select><input ref={fileInput} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={importFile} className="sr-only" aria-label="Kapitron банкны хуулга сонгох" data-testid="input-bank-transactions-import" /><Button onClick={() => fileInput.current?.click()} disabled={importStatement.isPending || !selectedAccountId} data-testid="button-import-bank-transactions"><Upload className="size-4" />{importStatement.isPending ? 'Хуулга уншиж байна...' : 'Капитрон банкны хуулга уншуулах'}</Button></> : undefined} />
    {canManage && <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-foreground" role="status" data-testid="bank-import-result">
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {importResult ? <>
          <span><strong>{importResult.totalRead}</strong> гүйлгээ уншсанаас: </span>
          <span><strong>{importResult.recognized}</strong> танигдсан, </span>
          <span><strong>{importResult.unrecognized}</strong> тодорхойгүй байна.</span>
          {(importResult.transferSuggestionCount ?? 0) > 0 && <span className="font-semibold text-sky-800" data-testid="notice-transfer-suggestions"><strong>{importResult.transferSuggestionCount}</strong> гүйлгээнд дотоод шилжүүлгийн санал олдлоо. «Дотоод шилжүүлэг эсэх» үйлдлээр шалгана уу.</span>}
        </> : <span>{journalReview.isLoading ? 'Журналд шивэх гүйлгээг шалгаж байна...' : journalReview.data ? <><strong>{pendingJournalReviewCount}</strong> гүйлгээ журналд шивэхээр хүлээгдэж байна.</> : 'Журналд шивэх гүйлгээнүүдийг шалгана уу.'}</span>}
      </div>
      <Link href="/bank-transactions/journal-review" className="inline-flex h-8 items-center justify-center rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90" data-testid="link-journal-review">
        Журналд шивэх
      </Link>
    </div>}
    <section className="overflow-hidden rounded-2xl border border-border bg-card" data-testid="panel-bank-transactions">
      <div className="flex flex-col gap-3 border-b border-border px-5 py-4 lg:flex-row lg:items-center lg:justify-between"><div><h2 className="text-base font-bold">Импортлосон банкны гүйлгээ</h2><p className="mt-1 text-xs text-muted-foreground">Кассын мөрийг шинээр үүсгэх эсвэл өмнөхөөс сонгоод банк, касс, журналыг нэг холбоостой болгоно.</p></div><div className="flex shrink-0 items-center overflow-hidden rounded-xl border border-border bg-card"><button type="button" onClick={() => setFilterMonth((value) => shiftMonth(value, -1))} className="grid size-10 place-items-center border-r border-border text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground" aria-label="Өмнөх сар" data-testid="button-bank-previous-month"><ChevronRight className="size-4 rotate-180" /></button><div className="flex items-center gap-2 px-3"><CalendarDays className="size-4 text-primary" /><label className="relative flex h-10 min-w-28 cursor-pointer items-center text-sm font-medium"><span>{mongolianMonthLabel(filterMonth)}</span><input type="month" value={filterMonth} onChange={(event) => setFilterMonth(event.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Банкны гүйлгээний сар сонгох" data-testid="input-bank-filter-month" /></label></div><button type="button" onClick={() => setFilterMonth((value) => shiftMonth(value, 1))} className="grid size-10 place-items-center border-l border-border text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground" aria-label="Дараагийн сар" data-testid="button-bank-next-month"><ChevronRight className="size-4" /></button></div></div>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3" data-testid="bank-view-filter">
        <button type="button" onClick={() => setView('all')} className={cn('rounded-lg px-3 py-1.5 text-xs font-bold', view === 'all' && !peerParam && !transactionParam ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground')} data-testid="button-view-all">Бүгд ({viewCounts.all})</button>
        <button type="button" onClick={() => setView('unlinked')} className={cn('rounded-lg px-3 py-1.5 text-xs font-bold', view === 'unlinked' && !peerParam && !transactionParam ? 'bg-amber-600 text-white' : 'bg-secondary text-muted-foreground')} data-testid="button-view-unresolved">Холбогдоогүй ({viewCounts.unlinked})</button>
        <button type="button" onClick={() => setView('linked')} className={cn('rounded-lg px-3 py-1.5 text-xs font-bold', view === 'linked' && !peerParam && !transactionParam ? 'bg-emerald-600 text-white' : 'bg-secondary text-muted-foreground')} data-testid="button-view-linked">Холбогдсон ({viewCounts.linked})</button>
        <button type="button" onClick={() => setView('paired')} className={cn('rounded-lg px-3 py-1.5 text-xs font-bold', (view === 'paired' || peerParam) && !transactionParam ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground')} data-testid="button-view-paired">Дотоод шилжүүлэг ({viewCounts.paired})</button>
        {peerParam && <Link href="/bank-transactions" className="text-xs font-semibold text-primary underline" data-testid="link-clear-peer">Хос гүйлгээ #{peerParam} харуулж байна · цэвэрлэх</Link>}
        {transactionParam && <Link href="/bank-transactions" className="text-xs font-semibold text-primary underline" data-testid="link-clear-transaction">Гүйлгээ #{transactionParam} харуулж байна · цэвэрлэх</Link>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs font-semibold">
            <span className="text-muted-foreground">Дүн:</span>
            <input
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={minAmountFilter}
              onChange={(event) => setMinAmountFilter(event.target.value)}
              placeholder="Доод дүн (₮)"
              aria-label="Доод дүн (₮)"
              className="h-9 w-32 rounded-lg border border-input bg-background px-2 font-mono text-xs outline-none focus:border-primary"
              data-testid="input-bank-min-amount"
            />
            <span className="text-muted-foreground">–</span>
            <input
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              value={maxAmountFilter}
              onChange={(event) => setMaxAmountFilter(event.target.value)}
              placeholder="Дээд дүн (₮)"
              aria-label="Дээд дүн (₮)"
              className="h-9 w-32 rounded-lg border border-input bg-background px-2 font-mono text-xs outline-none focus:border-primary"
              data-testid="input-bank-max-amount"
            />
          </label>
          {hasBankAmountFilter && (
            <button
              type="button"
              onClick={() => { setMinAmountFilter(''); setMaxAmountFilter(''); }}
              className="h-9 rounded-lg px-2 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
              data-testid="button-clear-bank-amount-filter"
            >
              Цэвэрлэх
            </button>
          )}
          <label className="flex items-center gap-2 text-xs font-semibold">
            Гүйлгээний төрөл
            <select value={bankTypeFilter} onChange={(event) => setBankTypeFilter(event.target.value as typeof bankTypeFilter)}
              className="h-9 rounded-lg border border-input bg-background px-2 text-sm" data-testid="select-bank-type-filter">
              <option value="all">Бүгд</option>
              <option value="income">Орлого</option>
              <option value="expense">Зарлага</option>
            </select>
          </label>
        </div>
      </div>
      {list.isLoading ? <div className="space-y-3 p-5"><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /></div> : list.isError ? <ErrorBlock onRetry={() => list.refetch()} /> : !filteredBankTransactions.length ? <EmptyState title={view === 'paired' ? 'Дотоод шилжүүлэг алга' : view === 'linked' ? 'Сонгосон сард холбогдсон гүйлгээ алга' : view === 'unlinked' ? 'Сонгосон сард холбогдоогүй гүйлгээ алга' : 'Сонгосон сард банкны гүйлгээ алга'} detail="Өмнөх эсвэл дараагийн сар руу шилжих, эсвэл Kapitron банкны .xlsx хуулгыг уншуулна уу." icon={Landmark} /> : <div className="overflow-x-auto"><table className="w-full min-w-[1480px] text-left" data-testid="table-bank-transactions"><thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground"><tr><th className="px-4 py-3">Гүйлгээний огноо</th><th className="px-4 py-3">Төрөл</th><th className="px-4 py-3">Холбоос</th><th className="px-4 py-3">Банк</th><th className="px-4 py-3">Өөрийн данс</th><th className="px-4 py-3">Харьцсан данс</th><th className="px-4 py-3">Гүйлгээний утга</th><th className="px-4 py-3">GL данс</th><th className="px-4 py-3 text-right">Дүн</th><th className="px-4 py-3 text-right">Үйлдэл</th></tr></thead><tbody className="divide-y divide-border">{filteredBankTransactions.map((row) => {
        const income = row.type === 'income';
        const isLinked = Boolean(row.linked);
        const summary = row.linkSummary;
        return <tr key={row.id} className={cn('transition-colors', isLinked ? 'bg-emerald-50/45 hover:bg-emerald-50/75 dark:bg-emerald-950/20 dark:hover:bg-emerald-950/35' : 'hover:bg-secondary/35')} data-testid={`row-bank-transaction-${row.id}`}>
          <td className="whitespace-nowrap px-4 py-4 font-mono text-xs">{bankDateTimeLabel(row.transactionAt)}</td>
          <td className="px-4 py-4"><span className={cn('inline-flex rounded-full px-2.5 py-1 text-[11px] font-bold', income ? 'bg-primary/10 text-primary' : 'bg-orange-100 text-orange-800')}>{income ? 'Орлого' : 'Зарлага'}</span></td>
          <td className="max-w-64 px-4 py-4" data-testid={`cell-bank-link-status-${row.id}`}>
            {row.internalTransfer ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-1 text-[11px] font-bold text-sky-800 dark:bg-sky-950/50 dark:text-sky-300">
                Дотоод шилжүүлэг
              </span>
            ) : isLinked ? (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300" data-testid={`badge-bank-linked-${row.id}`}>
                    <CheckCircle2 className="size-3.5" />
                    Холбогдсон
                  </span>
                  {summary?.label && (
                    <span className="inline-flex rounded-md bg-secondary px-2 py-0.5 text-[11px] font-semibold text-foreground">
                      {summary.label}
                    </span>
                  )}
                </div>
                {summary?.detail && (
                  <p className="line-clamp-2 text-xs text-muted-foreground" title={summary.detail} data-testid={`text-bank-link-detail-${row.id}`}>
                    {summary.detail}
                  </p>
                )}
                {(summary?.journalEntryId ?? row.journalEntryId) != null && (
                  <Link href={`/journal?entryId=${summary?.journalEntryId ?? row.journalEntryId}`} className="inline-block font-mono text-[11px] font-semibold text-primary hover:underline">
                    Журнал #{summary?.journalEntryId ?? row.journalEntryId}
                  </Link>
                )}
              </div>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100/90 px-2.5 py-1 text-[11px] font-bold text-amber-900 dark:bg-amber-950/50 dark:text-amber-300" data-testid={`badge-bank-unlinked-${row.id}`}>
                <CircleDashed className="size-3.5" />
                Холбогдоогүй
              </span>
            )}
          </td>
          <td className="px-4 py-4 text-sm font-semibold">{row.bankName || '—'}</td>
          <td className="whitespace-nowrap px-4 py-4 font-mono text-xs">{row.bankAccountNumber || '—'}</td>
          <td className="max-w-52 px-4 py-4 text-sm">{row.account || '—'}</td>
          <td className="max-w-80 px-4 py-4 text-sm font-medium">{row.description || '—'}</td>
          <td className="px-4 py-4"><AccountLabel code={row.accountCode} name={row.accountName} />{canManage && !isLinked && !row.internalTransfer && <select value={row.accountId ?? ''} onChange={(event) => assignTransactionAccount(row, event.target.value)} disabled={updateTransactionAccount.isPending || chartAccounts.isLoading} className="mt-2 h-9 min-w-60 rounded-lg border border-input bg-background px-2 text-xs outline-none focus:border-primary" aria-label={`${row.description || 'Банкны гүйлгээний'} GL данс`} data-testid={`select-bank-transaction-account-${row.id}`}><option value="">Данс оноогоогүй</option>{chartAccounts.data?.map((account) => <option key={account.id} value={account.id}>Данс: {account.code} — {account.name}</option>)}</select>}</td>
          <td className={cn('whitespace-nowrap px-4 py-4 text-right font-mono text-sm font-bold', income ? 'text-primary' : 'text-orange-800')}>{income ? '+' : '−'}{exactMoney(row.amount)}</td>
          <td className="px-4 py-4"><div className="flex justify-end gap-1">{row.internalTransfer ? <InternalTransferBadge row={row} canManage={canManage} /> : isLinked ? <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Бүртгэгдсэн</span> : canManage && <><InternalTransferOpenButton row={row} onOpen={() => setTransferBank(row)} /><Button size="sm" variant="outline" disabled={transfer.isPending || linkToCash.isPending} onClick={() => openCashTransfer(row)} aria-label={`${row.description || 'Банкны гүйлгээг'} журналд бичих`} data-testid={`button-transfer-bank-transaction-${row.id}`}><BookOpen className="size-4" />Журнал бичих</Button>{journalReview.data?.some((r) => r.id === row.id) && <><BankArApOpenButton row={row} onOpen={() => { setDebtMode('create'); setDebtBank(row); }} /><BankArApOpenButton mode="settle" row={row} onOpen={() => { setDebtMode('settle'); setDebtBank(row); }} /></>}{session.data?.role === 'admin' && <Button size="icon" variant="ghost" disabled={markUnclear.isPending} onClick={() => hideAsUnclear(row)} aria-label={`${row.description || 'Банкны гүйлгээг'} тодорхойгүй болгох`} data-testid={`button-unclear-bank-${row.id}`}><EyeOff className="size-4" /></Button>}<Button size="icon" variant="ghost" disabled={deletion.isPending} onClick={() => deleteRow(row)} aria-label={`${row.description || 'Банкны гүйлгээг'} устгах`} data-testid={`button-delete-bank-transaction-${row.id}`}><Trash2 className="size-4" /></Button></>}</div></td>
        </tr>;
      })}</tbody></table></div>}
    </section>
    {accountSettingsOpen && <Modal title="Дансны тохиргоо" detail="Банкны нэр болон өөрийн дансны дугаарыг бүртгэнэ." onClose={() => setAccountSettingsOpen(false)}>
      <div className="space-y-5"><div className="grid gap-4 sm:grid-cols-2"><label className="space-y-2 text-xs font-semibold">Банкны нэр<Input value={bankName} onChange={(event) => setBankName(event.target.value)} placeholder="Жишээ: Капитрон банк" data-testid="input-bank-name" /></label><label className="space-y-2 text-xs font-semibold">Дансны дугаар<Input value={accountNumber} onChange={(event) => setAccountNumber(event.target.value)} placeholder="Дансны дугаар" data-testid="input-bank-account-number" /></label></div><Button className="w-full" onClick={saveBankAccount} disabled={!bankName.trim() || !accountNumber.trim() || createBankAccount.isPending} data-testid="button-save-bank-account">{createBankAccount.isPending ? 'Хадгалж байна...' : 'Данс хадгалах'}</Button><div className="border-t border-border pt-4"><h3 className="mb-3 text-sm font-bold">Бүртгэлтэй данс</h3>{!bankAccounts.data?.length ? <p className="text-sm text-muted-foreground">Данс бүртгэгдээгүй байна.</p> : <div className="space-y-2">{bankAccounts.data.map((account) => <div key={account.id} className="flex items-center justify-between rounded-xl border border-border px-4 py-3"><span className="text-sm font-semibold">{account.bankName}</span><span className="font-mono text-xs text-muted-foreground">{account.accountNumber}</span></div>)}</div>}</div></div>
    </Modal>}
    {transferBank && <InternalTransferDialog row={transferBank} onClose={() => setTransferBank(null)} />}
    {debtBank && <BankArApForm mode={debtMode} row={debtBank} onClose={() => setDebtBank(null)} />}
    {selectedBank && <Modal title="Банкны гүйлгээг журналд бичих" detail={requiresFixedAssetDocument ? 'Банктай холбогдоогүй эд хөрөнгөнөөс сонгох эсвэл шинээр бүртгэж холбоно.' : requiresPurchaseDocument ? 'Банктай холбогдоогүй худалдан авалтаас сонгох эсвэл шинээр бүртгэж холбоно.' : 'Кассын мөрийг шинээр үүсгэх эсвэл өмнөхөөс сонгоод нэг журналын бичилт үүсгэнэ.'} onClose={closeCashTransfer}>
      {requiresBankDocumentFlow ? (
        <div className="space-y-5" data-testid="form-bank-transfer-to-cash">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3 sm:col-span-2"><AccountLabel code={selectedBank.accountCode} name={selectedBank.accountName} /></div>
            <label className="space-y-2 text-xs font-semibold">Банкны огноо<input readOnly value={bankDateTimeLabel(selectedBank.transactionAt)} className="h-10 w-full rounded-lg border border-input bg-muted px-3 font-mono text-sm" aria-label="Банкны огноо" data-testid="input-bank-transfer-date" /></label>
            <label className="space-y-2 text-xs font-semibold">Төрөл<input readOnly value={selectedBank.type === 'income' ? 'Орлого' : 'Зарлага'} className="h-10 w-full rounded-lg border border-input bg-muted px-3 text-sm" aria-label="Банкны гүйлгээний төрөл" data-testid="input-bank-transfer-type" /></label>
            <label className="space-y-2 text-xs font-semibold sm:col-span-2">Гүйлгээний утга<input readOnly value={selectedBank.description} className="h-10 w-full rounded-lg border border-input bg-muted px-3 text-sm" aria-label="Банкны гүйлгээний утга" data-testid="input-bank-transfer-description" /></label>
            <label className="space-y-2 text-xs font-semibold">Дүн<input readOnly value={money(selectedBank.amount)} className="h-10 w-full rounded-lg border border-input bg-muted px-3 font-mono text-sm" aria-label="Банкны гүйлгээний дүн" data-testid="input-bank-transfer-amount" /></label>
          </div>
          <BankDocumentLinkPanel
            key={`${selectedBank.id}-${transferAccount?.code ?? 'doc'}`}
            row={{
              id: selectedBank.id,
              date: selectedBank.transactionAt.slice(0, 10),
              amount: selectedBank.amount,
              description: selectedBank.description,
              counterparty: selectedBank.counterparty || selectedBank.account || '',
            }}
            initialPurchaseMaterialType={requiresPurchaseDocument ? (transferAccount?.code === '1510' ? 'supply' : 'food') : undefined}
            initialFixedAsset={requiresFixedAssetDocument}
            onLinked={refreshAfterTransfer}
            onClose={closeCashTransfer}
          />
          {selectedBank.accountId && (
            <div className="space-y-2 border-t border-border pt-4">
              <p className="text-xs text-muted-foreground">
                {requiresFixedAssetDocument
                  ? 'Эд хөрөнгийн дэлгэрэнгүй мэдээлэл одоохондоо тодорхойгүй бол касс, журналд түр бичиж дараа бүртгэж болно.'
                  : 'Задаргаа тодорхойгүй бол бүртгэлгүй худалдан авалт үүсгэж дараа бүртгэж болно. Барааны үлдэгдэл нэмэгдэхгүй.'}
              </p>
              <BankPendingPurchaseButton
                id={selectedBank.id}
                accountId={selectedBank.accountId}
                label={requiresFixedAssetDocument ? 'Эд хөрөнгийг дараа бүртгэх · Касс, журналд бичих' : undefined}
                onSaved={() => { refreshAfterTransfer(); closeCashTransfer(); }}
              />
            </div>
          )}
        </div>
      ) : (
        <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); createCashTransaction(); }} data-testid="form-bank-transfer-to-cash">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-secondary/35 px-4 py-3 sm:col-span-2"><AccountLabel code={selectedBank.accountCode} name={selectedBank.accountName} /></div>
            <label className="space-y-2 text-xs font-semibold">Банкны огноо<input readOnly value={bankDateTimeLabel(selectedBank.transactionAt)} className="h-10 w-full rounded-lg border border-input bg-muted px-3 font-mono text-sm" aria-label="Банкны огноо" data-testid="input-bank-transfer-date" /></label>
            <label className="space-y-2 text-xs font-semibold">Төрөл<input readOnly value={selectedBank.type === 'income' ? 'Орлого' : 'Зарлага'} className="h-10 w-full rounded-lg border border-input bg-muted px-3 text-sm" aria-label="Банкны гүйлгээний төрөл" data-testid="input-bank-transfer-type" /></label>
            <label className="space-y-2 text-xs font-semibold sm:col-span-2">Гүйлгээний утга<input readOnly value={selectedBank.description} className="h-10 w-full rounded-lg border border-input bg-muted px-3 text-sm" aria-label="Банкны гүйлгээний утга" data-testid="input-bank-transfer-description" /></label>
            <label className="space-y-2 text-xs font-semibold">Дүн<input readOnly value={money(selectedBank.amount)} className="h-10 w-full rounded-lg border border-input bg-muted px-3 font-mono text-sm" aria-label="Банкны гүйлгээний дүн" data-testid="input-bank-transfer-amount" /></label>
          </div>
          <section aria-labelledby="cash-suggestions-title" data-testid="section-bank-cash-suggestions">
            <h3 id="cash-suggestions-title" className="text-sm font-bold">Ижил төстэй кассын гүйлгээ</h3>
            <p className="mt-1 text-xs text-muted-foreground">Огноо, төрөл, тайлбар, дүнгээр санал болгосон холбогдоогүй кассын мөрүүд.</p>
            <div className="mt-3 space-y-3">
              {suggestions.isLoading ? <><LoadingBlock className="h-24" /><LoadingBlock className="h-24" /></> : suggestions.isError ? <ErrorBlock onRetry={() => suggestions.refetch()} /> : !suggestions.data?.length ? <p className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground" data-testid="empty-bank-cash-suggestions">Холбох ижил төстэй кассын гүйлгээ олдсонгүй.</p> : suggestions.data.map((suggestion) => <BankCashSuggestionCard key={suggestion.id} suggestion={suggestion} pending={transfer.isPending || linkToCash.isPending} onLink={linkCashTransaction} />)}
            </div>
          </section>
          {payrollAccountSelected && <BankPayrollLinkPanel key={selectedBank.id} bank={selectedBank} onLinked={() => { refreshAfterTransfer(); closeCashTransfer(); }} />}
          <div className="flex items-center gap-3" aria-label="эсвэл"><div className="h-px flex-1 bg-border" /><span className="text-xs font-semibold text-muted-foreground">эсвэл</span><div className="h-px flex-1 bg-border" /></div>
          <section aria-labelledby="create-cash-title">
            <h3 id="create-cash-title" className="text-sm font-bold">Касс шинээр үүсгээд журнал бичих</h3>
            <p className="mt-3 text-sm text-muted-foreground">Касс болон журналын дансыг дээр оноосон GL данснаас авна.</p>
            {!canTransferWithAccount && <p className="mt-2 text-sm font-semibold text-destructive" role="alert">Касс үүсгэхээс өмнө энэ гүйлгээнд тохирох идэвхтэй GL данс онооно уу.</p>}
            {selectedBank.type === 'income' && <label className="mt-3 block space-y-2 text-xs font-semibold">Хамаарах сар<input type="month" value={incomeMonth} onChange={(event) => setIncomeMonth(event.target.value)} className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" data-testid="input-bank-transfer-income-month" required /></label>}
          </section>
          <div className="flex justify-end gap-2 border-t border-border pt-5"><Button type="button" variant="outline" onClick={closeCashTransfer} disabled={transfer.isPending || linkToCash.isPending} data-testid="button-cancel-bank-transfer">Болих</Button><Button type="submit" disabled={!canTransferWithAccount || (selectedBank.type === 'income' && !incomeMonth) || transfer.isPending || linkToCash.isPending} data-testid="button-confirm-bank-transfer">{transfer.isPending ? 'Журнал бичиж байна...' : 'Касс үүсгээд журнал бичих'}</Button></div>
        </form>
      )}
    </Modal>}
  </div>;
}


import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import {
  getGetJournalAccountLedgerQueryKey,
  useGetJournalAccountLedger,
  useGetJournalTrialBalance,
  useListChartOfAccounts,
} from '@workspace/api-client-react';
import { EmptyState, ErrorBlock, LoadingBlock, Modal, PageHeading } from '@/components/ui-primitives';
import { Button } from '@/components/ui/button';
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, Landmark, Search, Scale, Wallet, XCircle } from 'lucide-react';
import { money } from '@/lib/app-shared';
import { cn } from '@/lib/utils';

type BalanceAccountRow = {
  accountId: number;
  code: string;
  name: string;
  type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
  normalBalance: 'debit' | 'credit';
  debit: number;
  credit: number;
  balance: number;
};

const TYPE_LABELS: Record<BalanceAccountRow['type'], string> = {
  asset: 'Хөрөнгө',
  liability: 'Өр төлбөр',
  equity: 'Эздийн өмч',
  revenue: 'Орлого',
  expense: 'Зардал',
};

const SOURCE_LABELS: Record<string, string> = {
  bank_transaction: 'Банк',
  bank: 'Банк',
  cash: 'Касс',
  manual: 'Гараар',
  reversal: 'Буцаалт',
  inventory_purchase: 'Бараа худалдан авалт',
  fixed_asset: 'Эд хөрөнгө',
  fixed_asset_group: 'Эд хөрөнгө',
  payroll: 'Цалин',
  payroll_receivable: 'Цалингийн суутгал',
  payroll_advance_receivable: 'Урьдчилгааны суутгал',
};

function formatDateTimeUB(date: string, createdAt?: string) {
  if (!createdAt) return date;
  const parsed = new Date(createdAt);
  if (Number.isNaN(parsed.getTime())) return date;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ulaanbaatar',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(parsed);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hh = pick('hour');
  const mm = pick('minute');
  return `${date} ${hh}:${mm}`;
}

function BalanceAccountEntriesModal({
  account,
  onClose,
}: {
  account: BalanceAccountRow;
  onClose: () => void;
}) {
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const { data: ledger, isLoading, isError, refetch } = useGetJournalAccountLedger(account.accountId, {
    query: {
      enabled: account.accountId > 0,
      queryKey: getGetJournalAccountLedgerQueryKey(account.accountId),
      refetchOnMount: 'always',
    },
  });

  const filteredEntries = useMemo(() => {
    const entries = ledger?.entries ?? [];
    const q = search.trim().toLowerCase();
    return entries.filter((entry) => {
      if (dateFrom && entry.date < dateFrom) return false;
      if (dateTo && entry.date > dateTo) return false;
      if (!q) return true;
      const haystack = [
        entry.date,
        `#${entry.journalEntryId}`,
        entry.bankTransactionId ? `#${entry.bankTransactionId}` : '',
        entry.cashTransactionId ? `#${entry.cashTransactionId}` : '',
        entry.description ?? '',
        entry.memo ?? '',
      ].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [ledger?.entries, search, dateFrom, dateTo]);

  const totalDebit = useMemo(() => filteredEntries.reduce((sum, e) => sum + e.debit, 0), [filteredEntries]);
  const totalCredit = useMemo(() => filteredEntries.reduce((sum, e) => sum + e.credit, 0), [filteredEntries]);

  return (
    <Modal
      title={`${account.code} — ${account.name}`}
      detail={`${TYPE_LABELS[account.type]} · Хэвийн үлдэгдэл: ${account.normalBalance === 'debit' ? 'Дебет' : 'Кредит'}`}
      onClose={onClose}
      wide
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-border bg-secondary/30 p-3">
            <p className="text-[11px] font-semibold text-muted-foreground">Нийт дебет</p>
            <p className="mt-0.5 font-mono text-sm font-bold">{money(account.debit)}</p>
          </div>
          <div className="rounded-xl border border-border bg-secondary/30 p-3">
            <p className="text-[11px] font-semibold text-muted-foreground">Нийт кредит</p>
            <p className="mt-0.5 font-mono text-sm font-bold">{money(account.credit)}</p>
          </div>
          <div className="rounded-xl border border-border bg-secondary/30 p-3">
            <p className="text-[11px] font-semibold text-muted-foreground">Эцсийн үлдэгдэл</p>
            <p className={cn('mt-0.5 font-mono text-sm font-bold', account.balance < 0 ? 'text-destructive' : 'text-primary')}>
              {money(Math.abs(account.balance))}
              <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                {account.normalBalance === 'debit' ? (account.balance >= 0 ? 'Дт' : 'Кт') : (account.balance >= 0 ? 'Кт' : 'Дт')}
              </span>
            </p>
          </div>
          <div className="rounded-xl border border-border bg-secondary/30 p-3">
            <p className="text-[11px] font-semibold text-muted-foreground">Бичилтийн тоо</p>
            <p className="mt-0.5 font-mono text-sm font-bold">{filteredEntries.length}</p>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Утга, журнал №, банкны гүйлгээ № хайх..."
              className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-xs outline-none focus:border-primary"
              data-testid="input-balance-ledger-search"
            />
          </div>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus:border-primary"
              aria-label="Эхлэх огноо"
            />
            <span className="text-xs text-muted-foreground">—</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-9 rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus:border-primary"
              aria-label="Дуусах огноо"
            />
          </div>
        </div>

        {isLoading ? (
          <LoadingBlock className="h-64" />
        ) : isError ? (
          <ErrorBlock onRetry={() => refetch()} />
        ) : (
          <div className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="max-h-[55vh] overflow-auto">
              <table className="w-full text-left text-xs" data-testid="table-balance-account-entries">
                <thead className="sticky top-0 z-10 border-b border-border bg-secondary/80 text-[11px] font-semibold text-muted-foreground backdrop-blur">
                  <tr>
                    <th className="whitespace-nowrap px-3 py-2.5">Огноо, цаг</th>
                    <th className="px-3 py-2.5">Утга</th>
                    <th className="whitespace-nowrap px-3 py-2.5">Журнал</th>
                    <th className="whitespace-nowrap px-3 py-2.5">Банк / Касс</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">Дебет</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">Кредит</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right">Үлдэгдэл</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredEntries.map((entry) => (
                    <tr
                      key={entry.journalEntryId}
                      className={cn('transition-colors hover:bg-secondary/25', entry.status === 'void' && 'opacity-60')}
                      data-testid={`row-balance-entry-${entry.journalEntryId}`}
                    >
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px]">
                        {formatDateTimeUB(entry.date, entry.createdAt)}
                      </td>
                      <td className="max-w-[280px] px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-foreground">{entry.description || '—'}</span>
                          {entry.status === 'void' && (
                            <span className="rounded-full bg-destructive/10 px-1.5 py-0.5 text-[10px] font-bold text-destructive">Хүчингүй</span>
                          )}
                        </div>
                        {entry.memo && <p className="mt-0.5 text-[11px] text-muted-foreground">{entry.memo}</p>}
                        {entry.sourceType && (
                          <span className="mt-0.5 inline-block text-[10px] text-muted-foreground">
                            {SOURCE_LABELS[entry.sourceType] ?? entry.sourceType}
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono">
                        <Link
                          href={`/journal?entryId=${entry.journalEntryId}`}
                          onClick={onClose}
                          className="font-semibold text-primary underline underline-offset-2 hover:text-primary/80"
                          data-testid={`link-balance-journal-${entry.journalEntryId}`}
                        >
                          #{entry.journalEntryId}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {entry.bankTransactionId ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-800">
                            <Landmark className="size-3" />
                            Банк #{entry.bankTransactionId}
                          </span>
                        ) : entry.cashTransactionId ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                            <Wallet className="size-3" />
                            Касс #{entry.cashTransactionId}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                        {entry.debit > 0 ? money(entry.debit) : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right font-mono">
                        {entry.credit > 0 ? money(entry.credit) : '—'}
                      </td>
                      <td className={cn('whitespace-nowrap px-3 py-2 text-right font-mono font-bold', entry.balance < 0 && 'text-destructive')}>
                        {money(Math.abs(entry.balance))}
                        <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                          {account.normalBalance === 'debit' ? (entry.balance >= 0 ? 'Дт' : 'Кт') : (entry.balance >= 0 ? 'Кт' : 'Дт')}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {filteredEntries.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                        Энэ дансанд тохирох бичилт алга.
                      </td>
                    </tr>
                  )}
                </tbody>
                {filteredEntries.length > 0 && (
                  <tfoot className="sticky bottom-0 border-t-2 border-border bg-secondary/60 font-bold">
                    <tr>
                      <td colSpan={4} className="px-3 py-2.5 text-right text-[11px] uppercase tracking-wider">Шүүсэн нийлбэр</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono">{money(totalDebit)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono">{money(totalCredit)}</td>
                      <td className="px-3 py-2.5" />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <Button type="button" variant="outline" onClick={onClose}>Хаах</Button>
        </div>
      </div>
    </Modal>
  );
}

function BalanceSideCard({
  side,
  title,
  subtitle,
  accounts,
  onSelect,
}: {
  side: 'debit' | 'credit';
  title: string;
  subtitle: string;
  accounts: BalanceAccountRow[];
  onSelect: (account: BalanceAccountRow) => void;
}) {
  const netTotal = useMemo(() => accounts.reduce((sum, acc) => sum + acc.balance, 0), [accounts]);
  const sumDebit = useMemo(() => accounts.reduce((sum, acc) => sum + acc.debit, 0), [accounts]);
  const sumCredit = useMemo(() => accounts.reduce((sum, acc) => sum + acc.credit, 0), [accounts]);

  return (
    <section
      className="flex flex-col overflow-hidden rounded-2xl border border-border bg-card"
      data-testid={`card-balance-${side}`}
    >
      <div className="flex items-center justify-between border-b border-border bg-secondary/40 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span className={cn(
            'grid size-9 place-items-center rounded-xl',
            side === 'debit' ? 'bg-primary/10 text-primary' : 'bg-amber-500/10 text-amber-700',
          )}>
            {side === 'debit' ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}
          </span>
          <div>
            <h2 className="text-base font-bold">{title}</h2>
            <p className="text-xs text-muted-foreground">{subtitle} · {accounts.length} данс</p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-[11px] font-semibold text-muted-foreground">Нийт үлдэгдэл</p>
          <p className={cn('font-mono text-base font-bold', netTotal < 0 ? 'text-destructive' : 'text-foreground')} data-testid={`text-balance-${side}-total`}>
            {money(Math.abs(netTotal))}
            <span className="ml-1 text-[11px] font-normal text-muted-foreground">
              {side === 'debit' ? (netTotal >= 0 ? 'Дт' : 'Кт') : (netTotal >= 0 ? 'Кт' : 'Дт')}
            </span>
          </p>
        </div>
      </div>

      <div className="flex-1 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-secondary/20 text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Код</th>
              <th className="px-4 py-2.5 font-semibold">Дансны нэр</th>
              <th className="px-4 py-2.5 text-right font-semibold">Гүйлгээ (Дт / Кт)</th>
              <th className="px-4 py-2.5 text-right font-semibold">Үлдэгдэл</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {accounts.map((acc) => (
              <tr
                key={acc.accountId}
                onClick={() => onSelect(acc)}
                className="cursor-pointer transition-colors hover:bg-primary/5"
                data-testid={`row-balance-account-${acc.code}`}
              >
                <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-semibold text-primary">{acc.code}</td>
                <td className="px-4 py-3">
                  <p className="font-medium leading-tight">{acc.name}</p>
                  <span className="text-[11px] text-muted-foreground">{TYPE_LABELS[acc.type]}</span>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-[11px] text-muted-foreground">
                  <div>Дт {money(acc.debit)}</div>
                  <div>Кт {money(acc.credit)}</div>
                </td>
                <td className={cn('whitespace-nowrap px-4 py-3 text-right font-mono text-xs font-bold', acc.balance < 0 ? 'text-destructive' : acc.balance === 0 ? 'text-muted-foreground' : 'text-foreground')}>
                  {money(Math.abs(acc.balance))}
                  {acc.balance !== 0 && (
                    <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                      {side === 'debit' ? (acc.balance >= 0 ? 'Дт' : 'Кт') : (acc.balance >= 0 ? 'Кт' : 'Дт')}
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {accounts.length === 0 && (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-xs text-muted-foreground">
                  Тохирох данс алга.
                </td>
              </tr>
            )}
          </tbody>
          {accounts.length > 0 && (
            <tfoot className="border-t-2 border-border bg-secondary/40 text-xs font-bold">
              <tr>
                <td colSpan={2} className="px-4 py-3">Нийт ({accounts.length} данс)</td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-[11px] text-muted-foreground">
                  <div>Дт {money(sumDebit)}</div>
                  <div>Кт {money(sumCredit)}</div>
                </td>
                <td className={cn('whitespace-nowrap px-4 py-3 text-right font-mono', netTotal < 0 && 'text-destructive')}>
                  {money(Math.abs(netTotal))}
                  <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                    {side === 'debit' ? (netTotal >= 0 ? 'Дт' : 'Кт') : (netTotal >= 0 ? 'Кт' : 'Дт')}
                  </span>
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}

export function Balance() {
  const trialBalance = useGetJournalTrialBalance();
  const chartOfAccounts = useListChartOfAccounts();
  const [search, setSearch] = useState('');
  const [showZero, setShowZero] = useState(true);
  const [selectedAccount, setSelectedAccount] = useState<BalanceAccountRow | null>(null);

  const allAccounts = useMemo<BalanceAccountRow[]>(() => {
    const tbById = new Map((trialBalance.data?.accounts ?? []).map((a) => [a.accountId, a]));
    const rows: BalanceAccountRow[] = [];
    const seen = new Set<number>();

    for (const acc of chartOfAccounts.data ?? []) {
      const tb = tbById.get(acc.id);
      if (!acc.isActive && !tb) continue;
      seen.add(acc.id);
      const normalBalance: 'debit' | 'credit' = tb?.normalBalance
        ?? (acc.type === 'asset' || acc.type === 'expense' ? 'debit' : 'credit');
      rows.push({
        accountId: acc.id,
        code: acc.code,
        name: acc.name,
        type: acc.type as BalanceAccountRow['type'],
        normalBalance,
        debit: tb?.debit ?? 0,
        credit: tb?.credit ?? 0,
        balance: tb?.balance ?? 0,
      });
    }

    for (const tb of trialBalance.data?.accounts ?? []) {
      if (seen.has(tb.accountId)) continue;
      rows.push({
        accountId: tb.accountId,
        code: tb.code,
        name: tb.name,
        type: (tb.type ?? (tb.normalBalance === 'debit' ? 'asset' : 'liability')) as BalanceAccountRow['type'],
        normalBalance: tb.normalBalance,
        debit: tb.debit,
        credit: tb.credit,
        balance: tb.balance,
      });
    }

    return rows.sort((a, b) => a.code.localeCompare(b.code) || a.accountId - b.accountId);
  }, [chartOfAccounts.data, trialBalance.data]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allAccounts.filter((acc) => {
      if (!showZero && acc.debit === 0 && acc.credit === 0 && acc.balance === 0) return false;
      if (!q) return true;
      return acc.code.toLowerCase().includes(q) || acc.name.toLowerCase().includes(q);
    });
  }, [allAccounts, search, showZero]);

  const debitAccounts = useMemo(
    () => filteredAccounts.filter((acc) => acc.normalBalance === 'debit'),
    [filteredAccounts],
  );
  const creditAccounts = useMemo(
    () => filteredAccounts.filter((acc) => acc.normalBalance === 'credit'),
    [filteredAccounts],
  );

  const isLoading = trialBalance.isLoading || chartOfAccounts.isLoading;
  const isError = trialBalance.isError || chartOfAccounts.isError;

  return (
    <div className="page-enter space-y-6">
      <PageHeading
        eyebrow="Санхүү"
        title="Баланс"
        detail="Дебет болон Кредит талын бүх дансны үлдэгдэл. Данс дээр дарж бүх бичилтийг дэлгэрэнгүй харна."
      />

      {trialBalance.data && (
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            {trialBalance.data.balanced ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800" data-testid="badge-balance-status">
                <CheckCircle2 className="size-4" />
                Баланс тэнцсэн
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-destructive/30 bg-destructive/10 px-3 py-1 text-xs font-bold text-destructive" data-testid="badge-balance-status">
                <XCircle className="size-4" />
                Баланс тэнцээгүй
              </span>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              <span className="text-muted-foreground">Нийт дебет: <strong className="font-mono text-foreground">{money(trialBalance.data.totalDebit)}</strong></span>
              <span className="text-muted-foreground">Нийт кредит: <strong className="font-mono text-foreground">{money(trialBalance.data.totalCredit)}</strong></span>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Дансны код, нэрээр хайх..."
                className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-xs outline-none focus:border-primary sm:w-56"
                data-testid="input-balance-search"
              />
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground select-none">
              <input
                type="checkbox"
                checked={showZero}
                onChange={(e) => setShowZero(e.target.checked)}
                className="size-4 rounded border-input accent-primary"
                data-testid="checkbox-balance-show-zero"
              />
              Тэг үлдэгдэлтэй данс
            </label>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <LoadingBlock className="h-96" />
          <LoadingBlock className="h-96" />
        </div>
      ) : isError ? (
        <ErrorBlock onRetry={() => { trialBalance.refetch(); chartOfAccounts.refetch(); }} />
      ) : allAccounts.length === 0 ? (
        <EmptyState title="Данс бүртгэгдээгүй байна" detail="Тохиргоо → Дансны төлөвлөгөө хэсэгт данс нэмнэ үү." icon={Scale} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <BalanceSideCard
            side="debit"
            title="Дебет"
            subtitle="Хөрөнгө, зардал"
            accounts={debitAccounts}
            onSelect={setSelectedAccount}
          />
          <BalanceSideCard
            side="credit"
            title="Кредит"
            subtitle="Өр төлбөр, эздийн өмч, орлого"
            accounts={creditAccounts}
            onSelect={setSelectedAccount}
          />
        </div>
      )}

      {selectedAccount && (
        <BalanceAccountEntriesModal
          account={selectedAccount}
          onClose={() => setSelectedAccount(null)}
        />
      )}
    </div>
  );
}

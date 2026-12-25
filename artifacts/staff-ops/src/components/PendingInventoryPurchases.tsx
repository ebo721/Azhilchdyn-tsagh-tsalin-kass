import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, ChevronLeft, ChevronRight, Clock3, Undo2, X } from 'lucide-react';
import {
  getListPendingInventoryPurchasesQueryKey,
  useListPendingInventoryPurchases,
  useRevertPendingInventoryPurchase,
  useUpdatePendingInventoryPurchaseMaterialType,
  type PendingInventoryPurchase,
} from '@workspace/api-client-react';
import { ErrorBlock, LoadingBlock } from '@/components/ui-primitives';
import { dateLabel, mongolianMonthLabel, shiftMonth } from '@/lib/app-shared';
import { cn } from '@/lib/utils';
import { BankPendingPurchaseButton } from '@/components/BankPendingPurchaseButton';
import { useCanEditMenu } from '@/hooks/useCanEditMenu';

type Scope = { month: string; materialType?: 'food' | 'supply' };
const amount = (n: number) => `${new Intl.NumberFormat('mn-MN', { maximumFractionDigits: 2 }).format(n)} ₮`;
const materialTypeLabel = (materialType: 'food' | 'supply') => (materialType === 'food' ? 'Хүнсний материал' : 'Хангамжийн материал');

function usePendingRows({ month }: Scope) {
  const query = useListPendingInventoryPurchases({ query: { queryKey: getListPendingInventoryPurchasesQueryKey() } });
  const allRows = query.data ?? [];
  const rows = allRows.filter((row) => row.date.startsWith(month));
  const otherMonthsCount = allRows.length - rows.length;
  return { query, rows, otherMonthsCount };
}

/** Toolbar launcher: bank-paid purchases awaiting item registration. */
export function PendingPurchasesLauncher({ onOpen, ...scope }: Scope & { onOpen: () => void }) {
  const { query, rows } = usePendingRows(scope);
  const count = rows.length;
  return <button type="button" onClick={onOpen} className={cn('inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-bold transition-colors', count > 0 ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100' : 'border-border bg-card text-muted-foreground hover:bg-secondary')} aria-label={`Бүртгэл хүлээгдэж буй ${query.isLoading ? '' : query.isError ? 'мэдээлэл татахад алдаатай' : count}`} aria-haspopup="dialog" data-testid="button-open-pending-purchases">
    <Clock3 className="size-4" /><span className="sm:hidden">Хүлээгдэж буй</span><span className="hidden sm:inline">Бүртгэл хүлээгдэж буй</span>
    <span className={cn('min-w-6 rounded-full px-1.5 py-0.5 text-center font-mono text-[11px]', count > 0 ? 'bg-amber-600 text-amber-50' : 'bg-secondary')} data-testid="value-pending-purchases-count">{query.isLoading ? '…' : query.isError ? '!' : count}</span>
  </button>;
}

/** Right-side drawer (fullscreen on phones) listing pending registrations. */
export function PendingInventoryPurchasesDrawer({ open, onOpenChange, canRegister, onRegister, month, materialType }: Scope & {
  open: boolean; onOpenChange: (open: boolean) => void; canRegister: boolean; monthLabel?: string;
  onRegister: (row: PendingInventoryPurchase) => void;
}) {
  const qc = useQueryClient();
  const [activeMonth, setActiveMonth] = useState(month);
  const [busyId, setBusyId] = useState<number | null>(null);
  const canPost = useCanEditMenu('/bank-transactions');
  const switchMaterialType = useUpdatePendingInventoryPurchaseMaterialType();
  const revertPending = useRevertPendingInventoryPurchase();
  useEffect(() => {
    if (open) setActiveMonth(month);
  }, [open, month]);
  const { query, rows, otherMonthsCount } = usePendingRows({ month: activeMonth, materialType });
  const groups = [
    { key: 'posted', title: 'Касс, журналд бичсэн', rows: rows.filter((row) => row.posted !== false) },
    { key: 'unposted', title: 'Касс, журналд бичээгүй', rows: rows.filter((row) => row.posted === false) },
  ].filter((group) => group.rows.length > 0);
  const activeMonthLabel = `${mongolianMonthLabel(activeMonth)} · Бараа материал ба хангамж`;
  const handleSwitchType = (row: PendingInventoryPurchase) => {
    const nextType: 'food' | 'supply' = row.materialType === 'supply' ? 'food' : 'supply';
    const nextLabel = nextType === 'food' ? 'Хүнсний материал (1500)' : 'Хангамжийн материал (1510)';
    if (!window.confirm(`Энэ гүйлгээг "${nextLabel}" болгож солих уу? Банк, касс болон журналын данс хамт шинэчлэгдэнэ.`)) return;
    setBusyId(row.id);
    switchMaterialType.mutate({ id: row.id, data: { materialType: nextType } }, {
      onSuccess: () => {
        void qc.invalidateQueries();
      },
      onError: (error) => {
        const message = (error as { data?: { error?: string }; message?: string } | null)?.data?.error
          || (error instanceof Error ? error.message : 'Төрөл солих боломжгүй байна.');
        window.alert(message);
      },
      onSettled: () => setBusyId(null),
    });
  };
  const handleRevert = (row: PendingInventoryPurchase) => {
    if (!window.confirm('Энэ гүйлгээг хүлээгдэж буйгаас буцаах уу? Кассын мөр устгагдаж, журнал эсрэг бичилтээр цуцлагдаад банкны хуулга дээр "Холбогдоогүй" төлөвт орно.')) return;
    setBusyId(row.id);
    revertPending.mutate({ id: row.id }, {
      onSuccess: () => {
        void qc.invalidateQueries();
      },
      onError: (error) => {
        const message = (error as { data?: { error?: string }; message?: string } | null)?.data?.error
          || (error instanceof Error ? error.message : 'Гүйлгээг буцаах боломжгүй байна.');
        window.alert(message);
      },
      onSettled: () => setBusyId(null),
    });
  };
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-foreground/30 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
      <Dialog.Content className="fixed inset-y-0 right-0 z-50 flex h-[100dvh] w-full flex-col border-l border-border bg-card shadow-2xl outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-right sm:max-w-2xl" data-testid="pending-inventory-purchases">
        <header className="flex items-start justify-between gap-4 border-b border-border px-5 pb-4 pt-[calc(env(safe-area-inset-top)+1rem)] sm:px-6">
          <div>
            <Dialog.Title className="text-lg font-bold tracking-tight">Бүртгэл хүлээгдэж буй ({rows.length})</Dialog.Title>
            <Dialog.Description className="mt-1 text-xs text-muted-foreground">Банкаар төлөгдсөн боловч бараа, тоо хэмжээ, харилцагч бүртгэгдээгүй тул үлдэгдэлд ороогүй. {activeMonthLabel}.</Dialog.Description>
          </div>
          <Dialog.Close className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Хаах" data-testid="button-close-pending-purchases"><X className="size-4" /></Dialog.Close>
        </header>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/25 px-5 py-2.5 sm:px-6">
          <div className="inline-flex h-9 items-center rounded-lg border border-border bg-card">
            <button type="button" className="grid size-9 place-items-center text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Өмнөх сар" onClick={() => setActiveMonth((value) => shiftMonth(value, -1))} data-testid="button-pending-purchases-prev-month"><ChevronLeft className="size-4" /></button>
            <label className="relative flex h-full cursor-pointer items-center px-2.5 text-xs font-bold">
              <span data-testid="value-pending-purchases-month">{mongolianMonthLabel(activeMonth)}</span>
              <input type="month" value={activeMonth} onChange={(event) => { if (event.target.value) setActiveMonth(event.target.value); }} aria-label="Сар сонгох" className="absolute inset-0 cursor-pointer opacity-0" data-testid="input-pending-purchases-month" />
            </label>
            <button type="button" className="grid size-9 place-items-center text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Дараах сар" onClick={() => setActiveMonth((value) => shiftMonth(value, 1))} data-testid="button-pending-purchases-next-month"><ChevronRight className="size-4" /></button>
          </div>
          {otherMonthsCount > 0 && <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900" data-testid="value-pending-purchases-other-months">Бусад сард: {otherMonthsCount}</span>}
        </div>
        {rows.length > 0 && <div className="flex items-center justify-between border-b border-border bg-secondary/40 px-5 py-2 text-xs sm:px-6"><span className="font-semibold text-muted-foreground">Нийт банкны дүн</span><strong className="font-mono" data-testid="value-pending-purchases-total">{amount(rows.reduce((t, r) => t + r.amount, 0))}</strong></div>}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {query.isLoading ? <div className="space-y-2 p-5"><LoadingBlock className="h-16" /><LoadingBlock className="h-16" /><LoadingBlock className="h-16" /></div>
            : query.isError ? <div className="p-5"><ErrorBlock onRetry={() => query.refetch()} /></div>
            : rows.length === 0 ? <div className="grid place-items-center px-6 py-16 text-center" data-testid="pending-purchases-empty"><Clock3 className="size-8 text-muted-foreground/60" /><p className="mt-3 text-sm font-bold">Бүртгэл хүлээгдэж буй худалдан авалт алга</p><p className="mt-1 max-w-xs text-xs text-muted-foreground">Сонгосон сард банкаар төлөгдөөд бараа нь бүртгэгдээгүй гүйлгээ байхгүй.</p></div>
            : groups.map((group) => <section key={group.key} data-testid={`pending-purchases-${group.key}`}>
              <div className="flex items-center justify-between gap-3 border-b border-border bg-secondary/40 px-5 py-2 text-xs sm:px-6">
                <h3 className="font-semibold text-muted-foreground">{group.title} ({group.rows.length})</h3>
                <strong className="font-mono" data-testid={`value-pending-purchases-total-${group.key}`}>{amount(group.rows.reduce((t, r) => t + r.amount, 0))}</strong>
              </div>
              <ul className="divide-y divide-border">{group.rows.map((row) => {
              const unposted = row.posted === false;
              const canOpen = canRegister && !unposted;
              const body = <>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-bold', row.materialType === 'supply' ? 'border-sky-200 bg-sky-50 text-sky-900' : 'border-violet-200 bg-violet-50 text-violet-900')}>{materialTypeLabel(row.materialType)}</span><span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900">Бараа бүртгээгүй</span><span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Банкаар төлсөн · #{row.id}</span>{unposted && <span className="rounded-full border border-destructive/30 px-2 py-0.5 text-[10px] font-bold text-destructive">Журналд бичээгүй</span>}<span className="text-xs text-muted-foreground">{dateLabel(row.date)}</span></div>
                  <p className="mt-1.5 break-words text-sm font-semibold">{row.description || 'Утгагүй'}</p>
                  <p className="mt-0.5 break-words text-[11px] text-muted-foreground">{row.accountCode} {row.accountName} · Данс: {row.bankAccount || '—'}</p>
                </div>
                <strong className="shrink-0 font-mono text-sm">{amount(row.amount)}</strong>
                {canOpen && <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
              </>;
              return <li key={row.id} data-testid={`pending-purchase-${row.id}`} className="flex items-stretch">
                {canOpen
                  ? <>
                    <button type="button" onClick={() => onRegister(row)} className="flex min-w-0 flex-1 items-start gap-3 py-3 pl-5 pr-2 text-left transition-colors hover:bg-secondary/50 focus-visible:bg-secondary/50 focus-visible:outline-none sm:pl-6" aria-label={`${row.description || 'Гүйлгээ'} бүртгэх`} data-testid={`register-pending-purchase-${row.id}`}>{body}</button>
                    <div className="flex shrink-0 items-center gap-1.5 pr-4 sm:pr-5">
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => handleSwitchType(row)}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-semibold text-foreground transition-colors hover:bg-secondary disabled:opacity-50"
                        title={row.materialType === 'supply' ? 'Хүнсний материал (1500) болгох' : 'Хангамжийн материал (1510) болгох'}
                        data-testid={`switch-pending-purchase-type-${row.id}`}
                      >
                        <ArrowRightLeft className="size-3.5" />
                        <span>{row.materialType === 'supply' ? 'Хүнс рүү' : 'Хангамж руу'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => handleRevert(row)}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-destructive/30 bg-background px-2 text-[11px] font-semibold text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
                        title="Хүлээгдэж буйгаас буцааж банкны холбогдоогүй төлөв рүү оруулах"
                        data-testid={`revert-pending-purchase-${row.id}`}
                      >
                        <Undo2 className="size-3.5" />
                        <span>Буцаах</span>
                      </button>
                    </div>
                  </>
                  : <div className="w-full px-5 py-3 sm:px-6">
                    <div className="flex items-start gap-3">{body}</div>
                    {unposted && canPost && <div className="mt-2"><BankPendingPurchaseButton id={row.id} accountId={row.accountId} label="Касс, журналд бичих" /></div>}
                  </div>}
              </li>;
            })}</ul>
            </section>)}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

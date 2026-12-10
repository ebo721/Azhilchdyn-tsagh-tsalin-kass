import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Clock3, X } from 'lucide-react';
import {
  getListPendingFixedAssetsQueryKey,
  getListPendingFixedAssetSuggestionsQueryKey,
  useListPendingFixedAssets,
  useListPendingFixedAssetSuggestions,
  useRegisterPendingFixedAsset,
  type PendingFixedAsset,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ErrorBlock, LoadingBlock } from '@/components/ui-primitives';
import { dateLabel, money, mongolianMonthLabel, shiftMonth } from '@/lib/app-shared';
import { cn } from '@/lib/utils';

export function PendingFixedAssetsLauncher({ onOpen }: { onOpen: () => void }) {
  const query = useListPendingFixedAssets({ query: { queryKey: getListPendingFixedAssetsQueryKey() } });
  const count = query.data?.length ?? 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-bold transition-colors',
        count > 0 ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100' : 'border-border bg-card text-muted-foreground hover:bg-secondary',
      )}
      aria-label={`Бүртгэл хүлээгдэж буй эд хөрөнгө ${query.isLoading ? '' : query.isError ? 'мэдээлэл татахад алдаатай' : count}`}
      aria-haspopup="dialog"
      data-testid="button-open-pending-fixed-assets"
    >
      <Clock3 className="size-4" />
      <span className="sm:hidden">Хүлээгдэж буй</span>
      <span className="hidden sm:inline">Бүртгэл хүлээгдэж буй</span>
      <span className={cn('min-w-6 rounded-full px-1.5 py-0.5 text-center font-mono text-[11px]', count > 0 ? 'bg-amber-600 text-amber-50' : 'bg-secondary')} data-testid="value-pending-fixed-assets-count">
        {query.isLoading ? '…' : query.isError ? '!' : count}
      </span>
    </button>
  );
}

export function PendingFixedAssetsDrawer({
  open,
  onOpenChange,
  canRegister,
  onRegister,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canRegister: boolean;
  onRegister: (row: PendingFixedAsset) => void;
}) {
  const query = useListPendingFixedAssets({ query: { queryKey: getListPendingFixedAssetsQueryKey() } });
  const currentMonth = new Date().toISOString().slice(0, 7);
  const [activeMonth, setActiveMonth] = useState(currentMonth);
  useEffect(() => {
    if (open && query.data?.length) {
      const hasCurrent = query.data.some((row) => row.date.startsWith(currentMonth));
      setActiveMonth(hasCurrent ? currentMonth : query.data[0].date.slice(0, 7));
    } else if (open) {
      setActiveMonth(currentMonth);
    }
  }, [open, currentMonth, query.data]);
  const allRows = query.data ?? [];
  const rows = allRows.filter((row) => row.date.startsWith(activeMonth));
  const otherMonthsCount = allRows.length - rows.length;
  const total = rows.reduce((sum, row) => sum + row.amount, 0);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-foreground/30 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content className="fixed inset-y-0 right-0 z-50 flex h-[100dvh] w-full flex-col border-l border-border bg-card shadow-2xl outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-right sm:max-w-2xl" data-testid="pending-fixed-assets-drawer">
          <header className="flex items-start justify-between gap-4 border-b border-border px-5 pb-4 pt-[calc(env(safe-area-inset-top)+1rem)] sm:px-6">
            <div>
              <Dialog.Title className="text-lg font-bold tracking-tight">Бүртгэл хүлээгдэж буй эд хөрөнгө ({rows.length})</Dialog.Title>
              <Dialog.Description className="mt-1 text-xs text-muted-foreground">Банкаар төлөгдсөн, 1800 дансны касс ба журнал бичигдсэн. Эд хөрөнгийн нэр, үнэ, мэдээлэл хараахан бүртгэгдээгүй гүйлгээнүүд.</Dialog.Description>
            </div>
            <Dialog.Close className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Хаах" data-testid="button-close-pending-fixed-assets"><X className="size-4" /></Dialog.Close>
          </header>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/25 px-5 py-2.5 sm:px-6">
            <div className="inline-flex h-9 items-center rounded-lg border border-border bg-card">
              <button type="button" className="grid size-9 place-items-center text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Өмнөх сар" onClick={() => setActiveMonth((value) => shiftMonth(value, -1))} data-testid="button-pending-fixed-assets-prev-month"><ChevronLeft className="size-4" /></button>
              <label className="relative flex h-full cursor-pointer items-center px-2.5 text-xs font-bold">
                <span data-testid="value-pending-fixed-assets-month">{mongolianMonthLabel(activeMonth)}</span>
                <input type="month" value={activeMonth} onChange={(event) => { if (event.target.value) setActiveMonth(event.target.value); }} aria-label="Сар сонгох" className="absolute inset-0 cursor-pointer opacity-0" data-testid="input-pending-fixed-assets-month" />
              </label>
              <button type="button" className="grid size-9 place-items-center text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Дараах сар" onClick={() => setActiveMonth((value) => shiftMonth(value, 1))} data-testid="button-pending-fixed-assets-next-month"><ChevronRight className="size-4" /></button>
            </div>
            {otherMonthsCount > 0 && <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900" data-testid="value-pending-fixed-assets-other-months">Бусад сард: {otherMonthsCount}</span>}
          </div>
          {rows.length > 0 && <div className="flex items-center justify-between border-b border-border bg-secondary/40 px-5 py-2 text-xs sm:px-6"><span className="font-semibold text-muted-foreground">Нийт банкны дүн</span><strong className="font-mono">{money(total)}</strong></div>}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {query.isLoading ? <div className="space-y-2 p-5"><LoadingBlock className="h-16" /><LoadingBlock className="h-16" /></div>
              : query.isError ? <div className="p-5"><ErrorBlock onRetry={() => query.refetch()} /></div>
              : rows.length === 0 ? (
                <div className="grid place-items-center px-6 py-16 text-center" data-testid="pending-fixed-assets-empty">
                  <Clock3 className="size-8 text-muted-foreground/60" />
                  <p className="mt-3 text-sm font-bold">Бүртгэл хүлээгдэж буй эд хөрөнгө алга</p>
                  <p className="mt-1 max-w-xs text-xs text-muted-foreground">Сонгосон сард банкаар төлөгдөөд эд хөрөнгө нь бүртгэгдээгүй гүйлгээ байхгүй.</p>
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {rows.map((row) => {
                    const body = (
                      <>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900">Хөрөнгө бүртгээгүй</span>
                            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Банкаар төлсөн · #{row.id}</span>
                            <span className="text-xs text-muted-foreground">{dateLabel(row.date)}</span>
                          </div>
                          <p className="mt-1.5 break-words text-sm font-semibold">{row.description || 'Утгагүй'}</p>
                          <p className="mt-0.5 break-words text-[11px] text-muted-foreground">{row.accountCode} {row.accountName} · Данс: {row.bankAccount || '—'}</p>
                        </div>
                        <strong className="shrink-0 font-mono text-sm">{money(row.amount)}</strong>
                        {canRegister && <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
                      </>
                    );
                    return (
                      <li key={row.id} data-testid={`pending-fixed-asset-${row.id}`}>
                        {canRegister ? (
                          <button type="button" onClick={() => onRegister(row)} className="flex w-full items-start gap-3 px-5 py-3 text-left transition-colors hover:bg-secondary/50 focus-visible:bg-secondary/50 focus-visible:outline-none sm:px-6" data-testid={`register-pending-fixed-asset-${row.id}`}>{body}</button>
                        ) : (
                          <div className="flex items-start gap-3 px-5 py-3 sm:px-6">{body}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function PendingFixedAssetSuggestions({
  pending,
  onLinked,
  onBusyChange,
  disabled,
}: {
  pending: PendingFixedAsset;
  onLinked: () => void;
  onBusyChange: (busy: boolean) => void;
  disabled: boolean;
}) {
  const qc = useQueryClient();
  const query = useListPendingFixedAssetSuggestions(pending.id, {
    query: { queryKey: getListPendingFixedAssetSuggestionsQueryKey(pending.id), staleTime: 0, refetchOnMount: 'always' },
  });
  const mutation = useRegisterPendingFixedAsset();
  useEffect(() => {
    onBusyChange(mutation.isPending);
    return () => onBusyChange(false);
  }, [mutation.isPending, onBusyChange]);
  const [selected, setSelected] = useState<number | null>(null);
  const link = () => {
    if (!selected) return;
    mutation.mutate({ id: pending.id, data: { fixedAssetId: selected } }, {
      onSuccess: async () => {
        await qc.invalidateQueries();
        onLinked();
      },
      onError: () => { void query.refetch(); },
    });
  };
  return (
    <section className="mb-4 space-y-3 rounded-xl border border-border p-3" aria-label="Холбох эд хөрөнгийн санал">
      <h3 className="text-sm font-bold">Өмнө бүртгэсэн эд хөрөнгөтэй холбох</h3>
      <p className="text-xs text-muted-foreground">Төлбөр холбогдоогүй эд хөрөнгүүд. Огноо болон нийт дүн таарсан хөрөнгийг сонгож холбовол касс, журнал давхар бичигдэхгүй.</p>
      {query.isLoading ? <LoadingBlock className="h-14" />
        : query.isError ? <ErrorBlock onRetry={() => query.refetch()} />
        : !query.data?.length ? <p className="text-xs text-muted-foreground">Төлбөр холбогдоогүй эд хөрөнгө олдсонгүй. Доорх маягтаар шинээр бүртгэж болно.</p>
        : (
          <div className="max-h-52 space-y-2 overflow-y-auto">
            {query.data.map((row) => (
              <label key={row.id} className={`flex items-start gap-2 rounded-lg border p-2 text-xs ${row.linkable ? 'cursor-pointer border-emerald-200 bg-emerald-50/40' : 'opacity-60'}`}>
                <input type="radio" name="pending-fixed-asset-link" disabled={!row.linkable || mutation.isPending || disabled} checked={selected === row.id} onChange={() => setSelected(row.id)} />
                <span className="min-w-0 break-words">
                  #{row.id} · {dateLabel(row.date)} · <strong>{row.name}</strong> ({row.quantity} ш)<br />
                  <strong className="font-mono">{money(row.totalAmount)}</strong> · {row.sameAmount ? 'Дүн таарсан' : 'Дүн зөрүүтэй'} · {row.sameDate ? 'Огноо таарсан' : 'Огноо өөр'}
                </span>
              </label>
            ))}
          </div>
        )}
      {mutation.isError && <p role="alert" className="text-xs text-destructive">{(mutation.error as { data?: { error?: string } })?.data?.error ?? 'Холбож чадсангүй. Дахин оролдоно уу.'}</p>}
      <Button type="button" size="sm" disabled={disabled || mutation.isPending || query.isFetching || !query.data?.some((row) => row.id === selected && row.linkable)} onClick={link}>
        {mutation.isPending ? 'Холбож байна...' : 'Сонгосон эд хөрөнгөтэй холбох'}
      </Button>
    </section>
  );
}

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useListPendingPurchaseSuggestions,
  getListPendingPurchaseSuggestionsQueryKey,
  useRegisterPendingInventoryPurchase,
  useLinkPendingInventoryPurchases,
  type PendingInventoryPurchase,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ErrorBlock, LoadingBlock } from '@/components/ui-primitives';
import { dateLabel } from '@/lib/app-shared';
import { confirmPurchaseLinkDifference, evaluatePurchaseLinkDifference } from '@/lib/purchase-link-difference';

const formatMoney = (value: number) => `${new Intl.NumberFormat('mn-MN', { maximumFractionDigits: 2 }).format(value)} ₮`;

export function PendingPurchaseSuggestions({ pending, onLinked, onBusyChange, disabled }: {
  pending: PendingInventoryPurchase; onLinked: () => void; onBusyChange: (busy: boolean) => void; disabled: boolean;
}) {
  const qc = useQueryClient();
  const query = useListPendingPurchaseSuggestions(pending.id, {
    query: { queryKey: getListPendingPurchaseSuggestionsQueryKey(pending.id), staleTime: 0, refetchOnMount: 'always' },
  });
  const singleMutation = useRegisterPendingInventoryPurchase();
  const groupMutation = useLinkPendingInventoryPurchases();
  const isPending = singleMutation.isPending || groupMutation.isPending;
  const activeError = singleMutation.isError ? singleMutation.error : groupMutation.isError ? groupMutation.error : null;

  useEffect(() => { onBusyChange(isPending); return () => onBusyChange(false); }, [isPending, onBusyChange]);

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const rows = query.data ?? [];
  const selectedRows = rows.filter((row) => selectedIds.includes(row.id));
  const singleWrongType = selectedRows.length === 1 && !selectedRows[0].sameType;
  const selectedTypes = new Set(selectedRows.map((row) => row.materialType));
  const isMixedTypes = selectedTypes.size > 1;
  const diff = evaluatePurchaseLinkDifference(
    pending.amount,
    selectedRows.map((row) => ({ totalAmount: row.totalAmount, supplierName: row.documentName })),
  );
  const { selectedTotal, diffCents, absDiff, exactMatch, singleSupplierName } = diff;
  const canLink = diff.canLink && !singleWrongType;

  const toggleSelection = (id: number) => {
    singleMutation.reset();
    groupMutation.reset();
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const link = () => {
    if (!canLink) return;
    if (!confirmPurchaseLinkDifference(diff)) return;
    const onSuccess = async () => {
      await qc.invalidateQueries();
      onLinked();
    };
    const onError = () => { void query.refetch(); };
    if (selectedRows.length === 1) {
      singleMutation.mutate(
        { id: pending.id, data: { inventoryPurchaseId: selectedRows[0].id, allowDifference: diffCents !== 0 } },
        { onSuccess, onError },
      );
      return;
    }
    groupMutation.mutate(
      { id: pending.id, data: { inventoryPurchaseIds: selectedRows.map((row) => row.id), allowDifference: diffCents !== 0 } },
      { onSuccess, onError },
    );
  };

  return <section className="mb-4 space-y-3 rounded-xl border border-border p-3" aria-label="Холбох худалдан авалтын санал">
    <h3 className="text-sm font-bold">Өмнө бүртгэсэн худалдан авалттай холбох</h3>
    <p className="text-xs text-muted-foreground">Нэг эсвэл хэд хэдэн холбогдоогүй худалдан авалтыг сонгож холбоно. Хүнс (1500) болон хангамжийн (1510) баримтыг хамт сонгоход журнал тус бүрийн дансанд зэрэг бичигдэнэ. Дүн зөрвөл зөрүүг ижил харилцагчийн авлага эсвэл өглөг болгон бүртгэх боломжтой. Касс давхар үүсэхгүй.</p>
    {query.isLoading ? <LoadingBlock className="h-16" /> : query.isError ? <ErrorBlock onRetry={() => query.refetch()} /> :
      !rows.length ? <p className="text-xs text-muted-foreground">Холбох боломжтой бүртгэл олдсонгүй. Доорх маягтаар шинээр бүртгэж болно.</p> :
      <div className="max-h-64 space-y-2 overflow-y-auto">{rows.map((row) => {
        const checked = selectedIds.includes(row.id);
        return <label key={row.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-xs hover:bg-secondary/35 ${checked ? 'border-primary bg-primary/5' : ''}`}>
          <input
            type="checkbox"
            disabled={isPending || disabled}
            checked={checked}
            onChange={() => toggleSelection(row.id)}
            aria-label={`Худалдан авалт #${row.id}`}
            data-testid={`checkbox-pending-suggestion-${row.id}`}
          />
          <span className="min-w-0 flex-1 break-words">#{row.id} · {dateLabel(row.date)} · {row.documentName}<br />
            <strong>{formatMoney(row.totalAmount)}</strong> · {row.materialType === 'food' ? 'Хүнс (1500)' : 'Хангамж (1510)'}<br />
            {row.sameAmount ? 'Дүн яг таарсан' : 'Дүн зөрүүтэй (олон баримт эсвэл авлага/өглөгөөр холбох боломжтой)'} · {row.sameType ? 'Төрөл таарсан' : 'Хамт холбох боломжтой'}
          </span>
        </label>;
      })}</div>}
    {selectedRows.length > 0 && <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/30 px-3 py-2 text-xs" data-testid="pending-suggestions-selection-summary">
        <span>Сонгосон: <strong>{selectedRows.length}</strong>{isMixedTypes ? ' (Хүнс + Хангамж)' : ''} · Нийлбэр: <strong className="font-mono">{formatMoney(selectedTotal)}</strong></span>
        {exactMatch
          ? <span className="font-semibold text-emerald-700">Банкны дүнтэй яг таарлаа</span>
          : <span className="font-semibold text-amber-800">Зөрүү: <span className="font-mono">{diffCents > 0 ? '+' : '−'}{formatMoney(absDiff)}</span></span>}
      </div>
      {singleWrongType && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950" role="status" data-testid="pending-suggestions-single-wrong-type-warning">
          Ганц баримт холбоход төрөл таарах шаардлагатай. Бараа материал ба хангамжийг хамт холбох бол 2 ба түүнээс дээш баримт сонгох, эсвэл өмнөх жагсаалтаас гүйлгээний төрлийг солино уу.
        </div>
      )}
      {diffCents !== 0 && (singleSupplierName ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950" role="status" data-testid="pending-suggestions-difference-warning">
          <strong>Анхаар — Дүн зөрүүтэй байна:</strong>{' '}
          {diffCents > 0
            ? <>Банкнаас <strong className="font-mono">{formatMoney(absDiff)}</strong> илүү төлөгдсөн тул холбоход <strong>{singleSupplierName}</strong> харилцагчийн <strong>АВЛАГА (1200)</strong> болж бүртгэгдэнэ.</>
            : <>Банкнаас <strong className="font-mono">{formatMoney(absDiff)}</strong> дутуу төлөгдсөн тул зөрүү нь <strong>{singleSupplierName}</strong> харилцагчийн <strong>ӨГЛӨГ (2000)</strong> болж бүртгэгдэнэ.</>}
        </div>
      ) : (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive" role="alert" data-testid="pending-suggestions-mixed-suppliers-warning">
          Дүн зөрүүтэй үед өөр өөр харилцагчийн падааныг хамт холбох боломжгүй. Ижил харилцагчийн падаанууд сонгоно уу.
        </div>
      ))}
    </div>}
    {activeError != null && <p role="alert" className="text-xs text-destructive">{(activeError as { data?: { error?: string } })?.data?.error ?? 'Холбож чадсангүй. Саналыг шинэчиллээ.'}</p>}
    <Button type="button" size="sm" disabled={disabled || isPending || query.isFetching || !canLink} onClick={link} data-testid="button-link-pending-purchases">
      {isPending
        ? 'Холбож байна...'
        : diffCents !== 0 && singleSupplierName
          ? (diffCents > 0 ? `Холбож ${formatMoney(absDiff)} авлага үүсгэх` : `Холбож ${formatMoney(absDiff)} өглөг үүсгэх`)
          : selectedRows.length > 1
            ? `Сонгосон ${selectedRows.length} худалдан авалттай холбох`
            : 'Сонгосон худалдан авалттай холбох'}
    </Button>
  </section>;
}

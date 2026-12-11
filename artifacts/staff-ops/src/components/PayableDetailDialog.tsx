import { Building2, Landmark, Package, ReceiptText } from 'lucide-react';
import { getGetJournalPayableDetailQueryKey, useGetJournalPayableDetail } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ErrorBlock, LoadingBlock, Modal } from '@/components/ui-primitives';
import { dateLabel, money } from '@/lib/app-shared';

const formatDateTime = (value: string) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString('mn-MN');
};

export function PayableDetailDialog({ payableId, onClose }: { payableId: number; onClose: () => void }) {
  const query = useGetJournalPayableDetail(payableId, {
    query: {
      queryKey: getGetJournalPayableDetailQueryKey(payableId),
      refetchOnMount: 'always',
    },
  });

  const data = query.data;

  return (
    <Modal
      title="Өглөгийн дэлгэрэнгүй"
      detail={data ? `${data.payable.partyLabel} · ${dateLabel(data.payable.date ?? data.payable.createdAt)}` : undefined}
      onClose={onClose}
    >
      <div className="space-y-4" data-testid="dialog-payable-detail">
        {query.isLoading ? (
          <LoadingBlock className="h-44" />
        ) : query.isError || !data ? (
          <ErrorBlock onRetry={() => { void query.refetch(); }} />
        ) : (
          <>
            <div className="grid gap-3 rounded-xl border border-border bg-secondary/30 p-3.5 text-xs sm:grid-cols-2">
              <div>
                <p className="text-muted-foreground">Тал</p>
                <p className="mt-0.5 font-semibold text-foreground">
                  {data.payable.partyLabel}{' '}
                  <span className="font-normal text-muted-foreground">
                    ({data.payable.partyType === 'employee' ? 'Ажилтан' : 'Харилцагч'})
                  </span>
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Огноо · Төлөв</p>
                <p className="mt-0.5 font-semibold text-foreground">
                  {dateLabel(data.payable.date ?? data.payable.createdAt)} ·{' '}
                  <span className={data.payable.status === 'open' ? 'text-primary' : 'text-emerald-700 dark:text-emerald-400'}>
                    {data.payable.status === 'open' ? 'Нээлттэй' : 'Хаагдсан'}
                  </span>
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Анхны дүн</p>
                <p className="mt-0.5 font-mono text-sm font-bold text-foreground">{money(data.payable.originalAmount)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Үлдэгдэл</p>
                <p className="mt-0.5 font-mono text-sm font-bold text-primary">{money(data.payable.remainingBalance)}</p>
              </div>
              {data.payable.description && (
                <div className="sm:col-span-2">
                  <p className="text-muted-foreground">Тайлбар</p>
                  <p className="mt-0.5 font-medium text-foreground">{data.payable.description}</p>
                </div>
              )}
            </div>

            {data.linkedFixedAsset && (
              <div className="space-y-2 rounded-xl border border-border p-3.5 text-xs" data-testid="section-payable-detail-fixed-asset">
                <div className="flex items-center gap-1.5 font-bold">
                  <Building2 className="size-3.5 text-primary" />
                  <span>Холбогдсон үндсэн хөрөнгө</span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/40 px-3 py-2">
                  <div>
                    <p className="font-semibold">{data.linkedFixedAsset.name}</p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      {dateLabel(data.linkedFixedAsset.date)} · {data.linkedFixedAsset.quantity} ш × {money(data.linkedFixedAsset.unitPrice)}
                    </p>
                  </div>
                  <p className="font-mono font-bold text-primary">{money(data.linkedFixedAsset.totalAmount)}</p>
                </div>
              </div>
            )}

            {data.linkedInventoryPurchases.length > 0 && (
              <div className="space-y-2 rounded-xl border border-border p-3.5 text-xs" data-testid="section-payable-detail-purchases">
                <div className="flex items-center gap-1.5 font-bold">
                  <Package className="size-3.5 text-primary" />
                  <span>Холбогдсон бараа материалын худалдан авалт ({data.linkedInventoryPurchases.length})</span>
                </div>
                <div className="space-y-1.5">
                  {data.linkedInventoryPurchases.map((p) => (
                    <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/40 px-3 py-2">
                      <div>
                        <p className="font-semibold">{p.supplierName}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">{p.documentNumber} · {dateLabel(p.date)}</p>
                      </div>
                      <p className="font-mono font-bold text-primary">{money(p.totalAmount)}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2" data-testid="section-payable-detail-settlements">
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <Landmark className="size-3.5 text-primary" />
                <span>Хаалт болон холбогдсон банкны гүйлгээ ({data.settlements.length})</span>
              </div>
              {data.settlements.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-3.5 py-4 text-center text-xs text-muted-foreground" data-testid="text-payable-no-settlements">
                  Энэ өглөгт одоогоор хаалтын гүйлгээ холбогдоогүй байна.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {data.settlements.map((s) => (
                    <div
                      key={s.allocationId}
                      className="space-y-2 rounded-xl border border-border bg-card p-3 text-xs"
                      data-testid={`payable-settlement-${s.allocationId}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <ReceiptText className="size-3.5 text-muted-foreground" />
                          {dateLabel(s.date)} · Журнал #{s.settlementJournalEntryId}
                        </span>
                        <span className="font-mono text-sm font-bold text-emerald-700 dark:text-emerald-400">
                          {money(s.amount)}
                        </span>
                      </div>
                      {s.description && <p className="text-muted-foreground">{s.description}</p>}
                      {s.bankTransaction ? (
                        <div
                          className="space-y-1 rounded-lg border border-primary/25 bg-primary/5 px-3 py-2"
                          data-testid={`payable-settlement-bank-${s.bankTransaction.id}`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-primary">
                              Банкны гүйлгээ #{s.bankTransaction.id}
                              {s.bankTransaction.bankName ? ` · ${s.bankTransaction.bankName}` : ''}
                              {s.bankTransaction.bankAccountNumber ? ` (${s.bankTransaction.bankAccountNumber})` : ''}
                            </span>
                            <span className="font-mono font-bold">{money(s.bankTransaction.amount)}</span>
                          </div>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {formatDateTime(s.bankTransaction.transactionAt)}
                            {s.bankTransaction.counterparty ? ` · ${s.bankTransaction.counterparty}` : ''}
                          </p>
                          {s.bankTransaction.description && (
                            <p className="text-foreground">{s.bankTransaction.description}</p>
                          )}
                        </div>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">Банкны гүйлгээгүй (журналаар хаагдсан).</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        <div className="flex justify-end border-t border-border pt-3">
          <Button type="button" variant="outline" onClick={onClose} data-testid="button-close-payable-detail">
            Хаах
          </Button>
        </div>
      </div>
    </Modal>
  );
}

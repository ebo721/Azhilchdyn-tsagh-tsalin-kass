import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getPreviewBankPayableCashBackfillQueryKey, useApplyBankPayableCashBackfill, usePreviewBankPayableCashBackfill } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ErrorBlock, LoadingBlock, Modal } from '@/components/ui-primitives';
import { dateLabel } from '@/lib/app-shared';

const money = (value: number) => `${new Intl.NumberFormat('mn-MN', { maximumFractionDigits: 2 }).format(value)} ₮`;
const errorText = (error: unknown) => {
  const e = error as { data?: { error?: string }; message?: string } | null;
  return e?.data?.error || e?.message || 'Нөхөн бүртгэж чадсангүй.';
};

export function BankPayableCashBackfill() {
  const [open, setOpen] = useState(false);
  const [includeClosed, setIncludeClosed] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const preview = usePreviewBankPayableCashBackfill(undefined, { query: { queryKey: getPreviewBankPayableCashBackfillQueryKey(), enabled: open, staleTime: 0, refetchOnWindowFocus: false } });
  const apply = useApplyBankPayableCashBackfill();
  const report = preview.data;
  const start = () => { setDone(null); setIncludeClosed(false); apply.reset(); setOpen(true); };
  const submit = () => {
    if (!report) return;
    apply.mutate({ data: { previewToken: report.previewToken, includeClosedDays: includeClosed } }, {
      onSuccess: result => {
        setDone(result.createdCount);
        void queryClient.invalidateQueries();
      },
    });
  };
  return <>
    <Button variant="outline" onClick={start} data-testid="button-bank-payable-backfill">Банкны өглөгийг касст нөхөх</Button>
    {open && <Modal title="Өглөгийн кассын нөхөн бүртгэл" detail="Зөвхөн банкнаас үүссэн өглөг болон банкаар төлсөн өглөг" onClose={() => { if (!apply.isPending) setOpen(false); }}>
      <div className="space-y-4" data-testid="bank-payable-backfill">
        {done !== null ? <p role="status" data-testid="bank-payable-backfill-success">{done} кассын гүйлгээ нөхөж бүртгэлээ. Өглөг, төлөлт, журнал нэмж үүсгээгүй.</p>
          : preview.isFetching ? <LoadingBlock className="h-24" />
            : preview.isError ? <ErrorBlock onRetry={() => { void preview.refetch(); }} />
              : report && <>
                <p className="text-sm">Банкны огноо, дүн, байгаа журналыг ашиглана. Давхар касс үүсгэхгүй, өглөгийн үлдэгдлийг өөрчлөхгүй.</p>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  {[['Нөхөх гүйлгээ', report.readyCount], ['Касст бүртгэлтэй', report.existingCount], ['Шалгах зөрүү', report.conflictCount],
                    ['Нэмэгдэх орлого', money(report.income)], ['Нэмэгдэх зарлага', money(report.expense)], ['Цэвэр өөрчлөлт', money(report.income - report.expense)]].map(([label, value]) =>
                    <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold">{value}</dd></div>)}
                </dl>
                {report.closedDates.length > 0 && <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                  <p>Өндөрлөсөн {report.closedDates.length} өдрийн кассын тайлангийн дүн өөрчлөгдөнө. Өндөрлөсөн тэмдэглэгээ, огноог өөрчлөхгүй.</p>
                  <p className="break-words text-xs">{report.closedDates.map(dateLabel).join(', ')}</p>
                  <label className="flex items-start gap-2"><input type="checkbox" checked={includeClosed} onChange={e => setIncludeClosed(e.target.checked)} data-testid="checkbox-backfill-closed-days" />
                    Өндөрлөсөн өдрийн тайланд үзүүлэх нөлөөг зөвшөөрч байна</label>
                </div>}
                {report.conflictCount > 0 && <p role="alert" className="text-sm text-destructive">Холбоосын зөрүүг шийдтэл нөхөн бүртгэл хийхгүй.</p>}
                <div className="max-h-56 space-y-2 overflow-y-auto text-xs">
                  {report.rows.filter(row => row.status !== 'existing').map(row => <div key={row.bankTransactionId} className="rounded-lg border p-2" data-testid={`backfill-bank-${row.bankTransactionId}`}>
                    <p>#{row.bankTransactionId} · {dateLabel(row.date)} · {row.type === 'income' ? 'Орлого' : 'Зарлага'} · {money(row.amount)}</p>
                    <p className={row.status === 'conflict' ? 'text-destructive' : 'text-muted-foreground'}>{row.reason}{row.closed ? ' · Өндөрлөсөн' : ''}</p>
                  </div>)}
                </div>
                {apply.isError && <p role="alert" className="text-sm text-destructive">{errorText(apply.error)}</p>}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" disabled={apply.isPending} onClick={() => { setIncludeClosed(false); apply.reset(); void preview.refetch(); }}>Дахин шалгах</Button>
                  <Button onClick={submit} disabled={apply.isPending || !report.readyCount || report.conflictCount > 0 || (report.closedDates.length > 0 && !includeClosed)} data-testid="button-apply-bank-payable-backfill">
                    {apply.isPending ? 'Нөхөж байна…' : 'Баталгаажуулж нөхөх'}</Button>
                </div>
              </>}
      </div>
    </Modal>}
  </>;
}

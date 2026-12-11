import { useState } from 'react';
import { format } from 'date-fns';
import { useQueryClient } from '@tanstack/react-query';
import { Percent, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorBlock, LoadingBlock, PageHeading } from '@/components/ui-primitives';
import { cn } from '@/lib/utils';
import {
  getGetPayrollQueryKey,
  getListPayrollSocialInsuranceRatesQueryKey,
  useDeletePayrollSocialInsuranceRate,
  useGetAuthSession,
  useListPayrollSocialInsuranceRates,
  useSavePayrollSocialInsuranceRate,
} from '@workspace/api-client-react';

const RATE_OPTIONS = [
  { value: 0.125, label: '12.5%', note: 'Хуулийн хувь' },
  { value: 0.135, label: '13.5%', note: 'Хуулийн хувь' },
  { value: 0.145, label: '14.5%', note: 'Хуулийн хувь' },
  { value: 0.115, label: '11.5%', note: 'Өмнөх суурь хувь' },
] as const;

const pct = (rate: number) => `${Number((rate * 100).toFixed(2))}%`;
const errorText = (error: unknown, fallback: string) =>
  (error as { data?: { error?: string } })?.data?.error || (error instanceof Error && error.message) || fallback;

export function PayrollSettings() {
  const qc = useQueryClient();
  const session = useGetAuthSession();
  const isAdmin = session.data?.authenticated === true && session.data.role === 'admin';
  const query = useListPayrollSocialInsuranceRates({
    query: {
      queryKey: getListPayrollSocialInsuranceRatesQueryKey(),
      refetchOnMount: 'always',
    },
  });
  const saveMutation = useSavePayrollSocialInsuranceRate();
  const deleteMutation = useDeletePayrollSocialInsuranceRate();

  const [rate, setRate] = useState<0.115 | 0.125 | 0.135 | 0.145>(0.125);
  const [effectiveDate, setEffectiveDate] = useState(() => `${format(new Date(), 'yyyy-MM')}-01`);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ open: string[]; closed: string[]; action: 'saved' | 'deleted' } | null>(null);

  const busy = saveMutation.isPending || deleteMutation.isPending;

  const refreshCaches = () => {
    void qc.invalidateQueries({ queryKey: getListPayrollSocialInsuranceRatesQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetPayrollQueryKey() });
    void qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && (q.queryKey[0] as string).startsWith('/api/payroll') });
  };

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) {
      setError('Тооцож эхлэх огноог зөв сонгоно уу.');
      return;
    }
    saveMutation.mutate(
      { data: { effectiveDate, rate } },
      {
        onSuccess: (res) => {
          refreshCaches();
          setNotice({ open: res.affectedOpenMonths, closed: res.affectedClosedMonths, action: 'saved' });
        },
        onError: (e) => setError(errorText(e, 'НДШ-ийн тохиргоог хадгалж чадсангүй.')),
      },
    );
  };

  const handleDelete = (id: number, dateText: string, rateValue: number) => {
    if (!window.confirm(`${dateText} өдрөөс эхлэх ${pct(rateValue)} НДШ тохиргоог устгах уу?`)) return;
    setError(null);
    setNotice(null);
    deleteMutation.mutate(
      { id },
      {
        onSuccess: (res) => {
          refreshCaches();
          setNotice({ open: res.affectedOpenMonths, closed: res.affectedClosedMonths, action: 'deleted' });
        },
        onError: (e) => setError(errorText(e, 'НДШ-ийн тохиргоог устгаж чадсангүй.')),
      },
    );
  };

  const items = query.data?.items ?? [];
  const defaultRate = query.data?.defaultRate ?? 0.115;

  return (
    <div className="page-enter space-y-4">
      <PageHeading
        eyebrow="УДИРДЛАГА / ЦАЛИНГИЙН ТОХИРУУЛГА"
        title="Цалингийн тохируулга"
        detail="НДШ тооцох хувийг эхлэх огноогоор тохируулна. Урьдчилгаа болон сүүл цалингийн бусад логик өөрчлөгдөхгүй, зөвхөн НДШ-ийн хувь солигдоно."
      />

      {isAdmin && (
        <section className="rounded-2xl border border-border bg-card p-5" data-testid="section-ndsh-rate-form">
          <div className="mb-4 flex items-center gap-2">
            <Percent className="size-4 text-primary" />
            <h2 className="text-sm font-bold">НДШ-ийн хувь тохируулах</h2>
          </div>
          <form className="space-y-4" onSubmit={handleSave}>
            <div className="space-y-2">
              <span className="block text-xs font-semibold">НДШ-ийн хувь</span>
              <div className="grid gap-2 sm:grid-cols-4" role="radiogroup" aria-label="НДШ-ийн хувь">
                {RATE_OPTIONS.map((opt) => {
                  const selected = rate === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={busy}
                      onClick={() => setRate(opt.value)}
                      data-testid={`button-ndsh-rate-${opt.label.replace('%', '')}`}
                      className={cn(
                        'flex flex-col items-start rounded-xl border px-3.5 py-2.5 text-left transition-colors',
                        selected
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border bg-background hover:bg-secondary/40',
                      )}
                    >
                      <span className="font-mono text-base font-bold">{opt.label}</span>
                      <span className="text-[11px] text-muted-foreground">{opt.note}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <label className="block space-y-1.5 text-xs font-semibold">
                Тооцож эхлэх огноо
                <Input
                  type="date"
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                  disabled={busy}
                  className="w-48"
                  data-testid="input-ndsh-effective-date"
                />
              </label>
              <Button type="submit" disabled={busy} data-testid="button-save-ndsh-rate">
                {saveMutation.isPending ? 'Хадгалж байна...' : 'Хадгалах'}
              </Button>
            </div>

            <p className="text-xs text-muted-foreground">
              Хадгалсны дараа эхлэх огнооноос хойшх нээлттэй саруудын цалин шинэчлэх төлөвт орно (ажилтныг шинэчлэх эсвэл цаг татахад шинэ хувиар бодогдоно). Хаалттай сар байвал эхлээд тухайн сарыг Цалин хэсгээс нээж байж шинэчилнэ.
            </p>

            {error && (
              <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive" data-testid="text-ndsh-error">
                {error}
              </p>
            )}

            {notice && (
              <div className="space-y-1 rounded-xl border border-emerald-300/60 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-100" data-testid="text-ndsh-notice">
                <p className="font-semibold">
                  {notice.action === 'saved' ? 'НДШ-ийн хувь хадгалагдлаа.' : 'НДШ-ийн тохиргоо устгагдлаа.'}
                </p>
                {notice.open.length > 0 && (
                  <p>Нээлттэй сарууд ({notice.open.join(', ')}) шинэчлэх төлөвт орлоо — Цалин хэсэгт ажилтныг эсвэл сарыг шинэчлэхэд шинэ хувиар бодогдоно.</p>
                )}
                {notice.closed.length > 0 && (
                  <p>Хаалттай сарууд ({notice.closed.join(', ')}) автоматаар өөрчлөгдөөгүй — шинэчлэх бол Цалин хэсгээс тухайн сарыг эхлээд нээгээд шинэчилнэ үү.</p>
                )}
              </div>
            )}
          </form>
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-border bg-card" data-testid="table-ndsh-rates">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-bold">НДШ хувийн түүх</h2>
            <p className="text-xs text-muted-foreground">Тохируулсан огнооноос өмнөх саруудад суурь {pct(defaultRate)} хувь үйлчилнэ.</p>
          </div>
        </div>
        {query.isLoading ? (
          <div className="space-y-2 p-5">
            <LoadingBlock className="h-10" />
            <LoadingBlock className="h-10" />
          </div>
        ) : query.isError ? (
          <ErrorBlock onRetry={() => void query.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            title="Тусгай НДШ хувь тохируулаагүй байна"
            detail={`Бүх сард үндсэн ${pct(defaultRate)} хувиар тооцож байна.`}
            icon={Percent}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5">Тооцож эхлэх огноо</th>
                  <th className="px-4 py-2.5">НДШ хувь</th>
                  <th className="px-4 py-2.5">Шинэчилсэн</th>
                  {isAdmin && <th className="px-4 py-2.5 text-right">Үйлдэл</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((item) => (
                  <tr key={item.id} data-testid={`row-ndsh-rate-${item.id}`}>
                    <td className="px-4 py-2.5 font-mono text-xs font-semibold">{item.effectiveDate}</td>
                    <td className="px-4 py-2.5 font-mono text-sm font-bold text-primary">{pct(item.rate)}</td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">{new Date(item.updatedAt).toLocaleString('mn-MN')}</td>
                    {isAdmin && (
                      <td className="px-4 py-2.5 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-8 text-destructive hover:text-destructive"
                          disabled={busy}
                          onClick={() => handleDelete(item.id, item.effectiveDate, item.rate)}
                          data-testid={`button-delete-ndsh-rate-${item.id}`}
                        >
                          <Trash2 className="size-3.5" />
                          Устгах
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

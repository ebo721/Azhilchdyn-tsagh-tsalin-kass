import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorBlock, LoadingBlock, Modal, PageHeading } from '@/components/ui-primitives';
import { cn } from '@/lib/utils';
import type { QueryClient } from '@tanstack/react-query';
import {
  getGetDashboardQueryKey,
  getGetHourBalanceQueryKey,
  getGetPayrollAdvanceQueryKey,
  getGetPayrollQueryKey,
  getListPublicHolidaysQueryKey,
  useCreatePublicHoliday,
  useGetAuthSession,
  useListPublicHolidays,
  useUpdatePublicHoliday,
  type PublicHoliday,
  type PublicHolidayInput,
} from '@workspace/api-client-react';

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;
const sourceLabel: Record<PublicHoliday['source'], string> = { statutory: 'Хуулиар тогтсон', lunar: 'Билгийн тооллоор тооцоолсон', custom: 'Нэмэлт өдөр' };
const weekday = (date: string) => { const [y, m, d] = date.split('-').map(Number); return ['Ням', 'Даваа', 'Мягмар', 'Лхагва', 'Пүрэв', 'Баасан', 'Бямба'][new Date(y, m - 1, d).getDay()]; };
// Rest flags persist into future years: refresh every holiday year plus views that read
// holidays. Saved payroll is NOT recalculated; users re-pull attendance explicitly.
const refreshAfterHolidaySave = (qc: QueryClient) => {
  for (const queryKey of [getListPublicHolidaysQueryKey(), getGetPayrollQueryKey(), getGetPayrollAdvanceQueryKey(), getGetHourBalanceQueryKey(), getGetDashboardQueryKey()]) {
    void qc.invalidateQueries({ queryKey });
  }
};
const errorText = (error: unknown, fallback: string) => (error as { data?: { error?: string } })?.data?.error || (error instanceof Error && error.message) || fallback;

function HolidayModal({ year, holiday, onClose }: { year: number; holiday?: PublicHoliday; onClose: () => void }) {
  const qc = useQueryClient();
  const create = useCreatePublicHoliday();
  const update = useUpdatePublicHoliday();
  const [form, setForm] = useState<PublicHolidayInput>(holiday
    ? { date: holiday.date, name: holiday.name, enabled: holiday.enabled, officeRest: holiday.officeRest, shiftRest: holiday.shiftRest, fiveTwoRest: holiday.fiveTwoRest }
    : { date: `${year}-01-01`, name: '', enabled: true, officeRest: true, shiftRest: true, fiveTwoRest: true });
  const [error, setError] = useState<string | null>(null);
  const pending = create.isPending || update.isPending;
  const submit = () => {
    setError(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date) || !form.date.startsWith(`${year}-`)) { setError(`Огноо ${year} онд байх ёстой.`); return; }
    const name = form.name.trim();
    if (!name || name.length > 200) { setError('Нэр 1-200 тэмдэгт байна.'); return; }
    const data = { ...form, name };
    // Rest flags may carry into future years, so refresh every cached year.
    const done = () => { refreshAfterHolidaySave(qc); onClose(); };
    const onError = (e: unknown) => setError(errorText(e, 'Хадгалж чадсангүй.'));
    if (holiday) update.mutate({ id: holiday.id, data }, { onSuccess: done, onError });
    else create.mutate({ data }, { onSuccess: done, onError });
  };
  const flag = (key: 'officeRest' | 'shiftRest' | 'fiveTwoRest', label: string) => <label className="flex items-center gap-2 rounded-lg border border-border bg-secondary/35 px-3 py-2 text-xs font-semibold"><input type="checkbox" className="size-4 accent-primary" checked={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.checked })} data-testid={`checkbox-holiday-${key}`} />{label}</label>;
  return <Modal title={holiday ? 'Баярын өдөр засах' : 'Нэмэлт амралтын өдөр'} detail="Хадгалсны дараа цалин автоматаар дахин бодогдохгүй. Нээлттэй сарын ирцийг цалингийн хэсгээс дахин татна." onClose={onClose}>
    <div className="space-y-4" data-testid="form-public-holiday">
      {holiday?.source === 'lunar' && <p className="rounded-lg border border-accent bg-accent/15 p-3 text-xs">Энэ огноог монгол билгийн тооллоор тооцоолсон. Албан ёсоор зарласан огноо өөр бол засна уу.</p>}
      <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
        <label className="space-y-1.5 text-xs font-semibold">Огноо<Input type="date" min={`${year}-01-01`} max={`${year}-12-31`} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} data-testid="input-holiday-date" /></label>
        <label className="space-y-1.5 text-xs font-semibold">Нэр<Input maxLength={200} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Жишээ: Нэмэлт амралтын өдөр" data-testid="input-holiday-name" /></label>
      </div>
      <div><p className="mb-2 text-xs font-bold">Цалинтай амрах бүлэг</p><div className="grid gap-2 sm:grid-cols-3">{flag('officeRest', 'Оффис')}{flag('shiftRest', 'Ээлжийн')}{flag('fiveTwoRest', '5/2')}</div></div>
      <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" className="size-4 accent-primary" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} data-testid="checkbox-holiday-enabled" />Идэвхтэй</label>
      {error && <p role="alert" className="text-xs text-destructive" data-testid="text-holiday-error">{error}</p>}
      <div className="flex justify-end gap-2"><Button variant="outline" onClick={onClose}>Болих</Button><Button onClick={submit} disabled={pending} data-testid="button-save-holiday">{pending ? 'Хадгалж байна...' : 'Хадгалах'}</Button></div>
    </div>
  </Modal>;
}

export function PublicHolidays() {
  const qc = useQueryClient();
  const [year, setYear] = useState(new Date().getFullYear());
  const [modal, setModal] = useState<{ holiday?: PublicHoliday } | null>(null);
  const session = useGetAuthSession();
  const isAdmin = session.data?.authenticated === true && session.data.role === 'admin';
  const query = useListPublicHolidays({ year }, { query: { queryKey: getListPublicHolidaysQueryKey({ year }), refetchOnMount: 'always', refetchOnWindowFocus: true } });
  const update = useUpdatePublicHoliday();
  const [rowError, setRowError] = useState<string | null>(null);
  const toggle = (h: PublicHoliday) => {
    if (h.enabled && !window.confirm(`${h.date} ${h.name}-г идэвхгүй болгох уу?`)) return;
    setRowError(null);
    update.mutate({ id: h.id, data: { date: h.date, name: h.name, enabled: !h.enabled, officeRest: h.officeRest, shiftRest: h.shiftRest, fiveTwoRest: h.fiveTwoRest } }, {
      onSuccess: () => refreshAfterHolidaySave(qc),
      onError: (e) => setRowError(errorText(e, 'Төлөв өөрчилж чадсангүй.')),
    });
  };
  const setYearSafe = (value: number) => { if (Number.isInteger(value) && value >= MIN_YEAR && value <= MAX_YEAR) setYear(value); };
  const rows = [...(query.data ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  const restCell = (on: boolean, enabled: boolean) => <td className="px-3 py-2 text-center"><span className={cn('inline-block rounded px-1.5 py-0.5 text-[10px] font-bold', on && enabled ? 'bg-primary/15 text-primary' : 'text-muted-foreground')}>{on ? 'Амарна' : 'Ажиллана'}</span></td>;
  return <div className="page-enter space-y-4">
    <PageHeading eyebrow="УДИРДЛАГА / БАЯРЫН ӨДӨР" title="Нийтээр амрах өдрүүд" detail="Хуулийн болон билгийн тооллын өдрүүд жил бүр автоматаар гарна. Хадгалсан өөрчлөлт цалинг автоматаар дахин бодохгүй; нээлттэй сарын ирцийг цалингийн хэсгээс дахин татна." action={<div className="flex items-center gap-2">
      <div className="flex items-center overflow-hidden rounded-xl border border-border bg-card"><button type="button" onClick={() => setYearSafe(year - 1)} disabled={year <= MIN_YEAR} className="grid size-10 place-items-center border-r border-border hover:bg-secondary disabled:opacity-40" aria-label="Өмнөх он" data-testid="button-holiday-previous-year"><ChevronRight className="size-4 rotate-180" /></button><label className="flex items-center gap-2 px-3"><CalendarDays className="size-4 text-primary" /><input type="number" min={MIN_YEAR} max={MAX_YEAR} value={year} onChange={(e) => setYearSafe(Number(e.target.value))} className="w-16 bg-transparent font-mono text-sm outline-none" aria-label="Он" data-testid="input-holiday-year" /></label><button type="button" onClick={() => setYearSafe(year + 1)} disabled={year >= MAX_YEAR} className="grid size-10 place-items-center border-l border-border hover:bg-secondary disabled:opacity-40" aria-label="Дараагийн он" data-testid="button-holiday-next-year"><ChevronRight className="size-4" /></button></div>
      {isAdmin && <Button disabled={update.isPending} onClick={() => setModal({})} data-testid="button-add-holiday"><Plus className="size-4" />Өдөр нэмэх</Button>}
    </div>} />
    {rowError && <p role="alert" data-testid="text-holiday-row-error" className="rounded-xl border border-destructive/30 p-3 text-sm text-destructive">{rowError}</p>}
    <section className="overflow-hidden rounded-2xl border border-border bg-card" data-testid="table-public-holidays">
      {query.isLoading ? <div className="space-y-2 p-5"><LoadingBlock className="h-10" /><LoadingBlock className="h-10" /><LoadingBlock className="h-10" /></div>
        : query.isError ? <ErrorBlock onRetry={() => void query.refetch()} />
        : !rows.length ? <EmptyState title={`${year} онд баярын өдөр алга`} detail={isAdmin ? 'Нэмэлт өдөр нэмж болно.' : undefined} icon={CalendarDays} />
        : <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-left text-sm">
          <thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground"><tr><th className="px-4 py-2.5">Огноо</th><th className="px-4 py-2.5">Нэр</th><th className="px-4 py-2.5">Эх сурвалж</th><th className="px-3 py-2.5 text-center">Оффис</th><th className="px-3 py-2.5 text-center">Ээлж</th><th className="px-3 py-2.5 text-center">5/2</th><th className="px-4 py-2.5">Төлөв</th>{isAdmin && <th className="px-4 py-2.5 text-right">Үйлдэл</th>}</tr></thead>
          <tbody className="divide-y divide-border">{rows.map((h) => <tr key={h.id} className={cn(!h.enabled && 'bg-muted/40 text-muted-foreground')} data-testid={`row-holiday-${h.id}`}>
            <td className="px-4 py-2 whitespace-nowrap"><span className="font-mono text-xs">{h.date}</span><span className="ml-2 text-[11px] text-muted-foreground">{weekday(h.date)}</span></td>
            <td className="px-4 py-2 font-semibold">{h.name}</td>
            <td className="px-4 py-2 text-xs">{sourceLabel[h.source]}{h.source === 'lunar' && <span className="block text-[10px] text-muted-foreground">Албан ёсны огноо өөр бол засна</span>}{h.overridden && <span className="mt-0.5 inline-block rounded border border-accent px-1 text-[10px] font-bold">Засварласан</span>}</td>
            {restCell(h.officeRest, h.enabled)}{restCell(h.shiftRest, h.enabled)}{restCell(h.fiveTwoRest, h.enabled)}
            <td className="px-4 py-2 text-xs font-semibold">{h.enabled ? 'Идэвхтэй' : 'Идэвхгүй'}</td>
            {isAdmin && <td className="px-4 py-2"><div className="flex justify-end gap-1"><Button size="icon" variant="outline" disabled={update.isPending} onClick={() => setModal({ holiday: h })} aria-label="Засах" data-testid={`button-edit-holiday-${h.id}`}><Pencil className="size-3.5" /></Button><Button size="sm" variant="outline" disabled={update.isPending} onClick={() => toggle(h)} data-testid={`button-toggle-holiday-${h.id}`}>{h.enabled ? 'Идэвхгүй болгох' : 'Сэргээх'}</Button></div></td>}
          </tr>)}</tbody>
        </table></div>}
    </section>
    {modal && <HolidayModal year={year} holiday={modal.holiday} onClose={() => setModal(null)} />}
  </div>;
}

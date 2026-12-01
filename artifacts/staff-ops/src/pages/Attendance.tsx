import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { CalendarDays, ChevronRight, Clock3, Copy, Pencil, Trash2, UsersRound } from 'lucide-react';
import {
  EmployeeEmployeeType,
  EmployeeStatus,
  getGetDashboardQueryKey,
  getGetHourBalanceQueryKey,
  getGetPayrollQueryKey,
  getListAttendanceQueryKey,
  getListAttendanceClosuresQueryKey,
  getListShiftPlansQueryKey,
  getListShiftsQueryKey,
  useCopyPreviousShiftPlans,
  useCreateShift,
  useDeleteShift,
  useListAttendance,
  useListAttendanceClosures,
  useListPublicHolidays,
  getListPublicHolidaysQueryKey,
  type PublicHoliday,
  useListEmployees,
  useListShiftPlans,
  useListShifts,
  useUpdateShift,
  useUpsertAttendance,
  useUpsertShiftPlan,
  type Shift,
} from '@workspace/api-client-react';
import { EmptyState, ErrorBlock, LoadingBlock, Modal } from '@/components/ui-primitives';
import { currentMonth, dateLabel, shiftMonth, today } from '@/lib/app-shared';
import { useQueueDeletion } from '@/hooks/useQueueDeletion';

const mongolianMonthLabel = (value: string) => {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
  return match ? `${match[1]} он ${Number(match[2])} сар` : value;
};
const calendarDays = (month: string) => {
  const [year, monthNumber] = month.split('-').map(Number);
  const dayCount = new Date(year, monthNumber, 0).getDate();
  return Array.from({ length: dayCount }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`);
};
const mongolianWeekdayLabel = (value: string) => {
  const [year, month, day] = value.split('-').map(Number);
  return ['Ням', 'Да', 'Мя', 'Лха', 'Пү', 'Ба', 'Бя'][new Date(year, month - 1, day).getDay()];
};
type ShiftForm = { name: string; startTime: string; endTime: string };

export function ShiftSettingsModal({ onClose }: { onClose: () => void }) {
  const shifts = useListShifts();
  const create = useCreateShift();
  const update = useUpdateShift();
  const deletion = useQueueDeletion();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Shift | null>(null);
  const form = useForm<ShiftForm>({ defaultValues: { name: '', startTime: '09:00', endTime: '18:00' } });
  const reset = () => { setEditing(null); form.reset({ name: '', startTime: '09:00', endTime: '18:00' }); };
  const submit = (data: ShiftForm) => {
    const done = () => { qc.invalidateQueries({ queryKey: getListShiftsQueryKey() }); reset(); };
    if (editing) update.mutate({ id: editing.id, data }, { onSuccess: done });
    else create.mutate({ data }, { onSuccess: done });
  };
  const edit = (shift: Shift) => {
    setEditing(shift);
    form.reset({ name: shift.name, startTime: shift.startTime, endTime: shift.endTime });
  };
  const del = (shift: Shift) => {
    if (!window.confirm(`${shift.name} ээлжийг устгах уу?`)) return;
    deletion.request(`/attendance/shifts/${shift.id}`, `${shift.name} ээлж`);
  };
  return <Modal title="Ээлжийн тохиргоо" detail="Ээлжийн нэр болон өдөр бүрийн эхлэх, тарах цагийг удирдана." onClose={onClose}>
    <Form {...form}><form onSubmit={form.handleSubmit(submit)} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_120px_120px]">
        <label className="space-y-1.5 text-xs font-semibold">Ээлжийн нэр<Input {...form.register('name', { required: true })} placeholder="Өдрийн ээлж" data-testid="input-shift-name" /></label>
        <label className="space-y-1.5 text-xs font-semibold">Эхлэх цаг<Input type="time" {...form.register('startTime', { required: true })} data-testid="input-shift-start" /></label>
        <label className="space-y-1.5 text-xs font-semibold">Тарах цаг<Input type="time" {...form.register('endTime', { required: true })} data-testid="input-shift-end" /></label>
      </div>
      <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={editing ? reset : onClose}>{editing ? 'Болих' : 'Хаах'}</Button><Button type="submit" disabled={create.isPending || update.isPending}>{editing ? 'Өөрчлөх' : 'Ээлж нэмэх'}</Button></div>
    </form></Form>
    <div className="mt-6 border-t border-border pt-5">
      <p className="mb-3 text-xs font-bold uppercase tracking-wider text-muted-foreground">Бүртгэлтэй ээлжүүд</p>
      {shifts.isLoading ? <LoadingBlock className="h-20" /> : !shifts.data?.length ? <div className="rounded-xl bg-secondary/50 p-4 text-center text-xs text-muted-foreground">Ээлж бүртгээгүй байна.</div> : <div className="space-y-2">{shifts.data.map((shift) => <div key={shift.id} className="flex items-center gap-3 rounded-xl border border-border p-3"><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{shift.name}</p><p className="font-mono text-xs text-muted-foreground">{shift.startTime} — {shift.endTime}</p></div><button type="button" onClick={() => edit(shift)} className="grid size-8 place-items-center rounded-lg hover:bg-secondary" aria-label={`${shift.name} засах`}><Pencil className="size-4" /></button><button type="button" onClick={() => del(shift)} className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive" aria-label={`${shift.name} устгах`}><Trash2 className="size-4" /></button></div>)}</div>}
      {deletion.isError && <p className="mt-2 text-xs text-destructive">Устгах хүсэлт үүсгэхэд алдаа гарлаа.</p>}
    </div>
  </Modal>;
}

export function AttendancePage() {
  const [month, setMonth] = useState(currentMonth());
  const [shiftFilter, setShiftFilter] = useState('all');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const days = useMemo(() => calendarDays(month), [month]);
  const query = useListAttendance({ month });
  const closures = useListAttendanceClosures({ month }, { query: { queryKey: getListAttendanceClosuresQueryKey({ month }), refetchOnMount: 'always', refetchInterval: 15_000, retry: false } });
  const closureUnavailable = closures.isLoading || closures.isError;
  const dayLocked = (date: string) => closureUnavailable
    || (closures.data ?? []).some(period => period.periodStart <= date && date <= period.periodEnd);
  const copyLocked = closureUnavailable || Boolean(closures.data?.length);
  const holidayYear = Number(month.slice(0, 4));
  const holidays = useListPublicHolidays({ year: holidayYear }, { query: { queryKey: getListPublicHolidaysQueryKey({ year: holidayYear }), refetchOnMount: 'always', refetchOnWindowFocus: true } });
  // Several enabled holidays may share a date: merge names and union group flags.
  const holidayMap = useMemo(() => {
    const merged = new Map<string, PublicHoliday>();
    for (const holiday of holidays.data ?? []) {
      if (!holiday.enabled) continue;
      const prev = merged.get(holiday.date);
      merged.set(holiday.date, prev ? {
        ...prev,
        name: `${prev.name} / ${holiday.name}`,
        officeRest: prev.officeRest || holiday.officeRest,
        shiftRest: prev.shiftRest || holiday.shiftRest,
        fiveTwoRest: prev.fiveTwoRest || holiday.fiveTwoRest,
        source: prev.source === 'lunar' || holiday.source === 'lunar' ? 'lunar' : prev.source,
      } : holiday);
    }
    return merged;
  }, [holidays.data]);
  const isWeekend = (date: string) => { const [y, m, d] = date.split('-').map(Number); const dow = new Date(y, m - 1, d).getDay(); return dow === 0 || dow === 6; };
  const holidayRestFor = (holiday: PublicHoliday | undefined, employee: { employeeType: string; joinedAt: string; inactiveAt: string | null }, date: string) => {
    if (!holiday) return false;
    if (employee.joinedAt && date < employee.joinedAt) return false;
    if (employee.inactiveAt && date > employee.inactiveAt) return false;
    if (employee.employeeType === EmployeeEmployeeType.shift) return holiday.shiftRest;
    if (isWeekend(date)) return false; // office and 5/2 already rest on weekends
    return employee.employeeType === EmployeeEmployeeType.five_two ? holiday.fiveTwoRest : holiday.officeRest;
  };
  const holidayGroups = (holiday: PublicHoliday) => [holiday.officeRest && 'Оффис', holiday.shiftRest && 'Ээлж', holiday.fiveTwoRest && '5/2'].filter(Boolean).join(', ') || 'цалинтай амралтгүй';
  const employees = useListEmployees();
  const shifts = useListShifts();
  const plans = useListShiftPlans({ month });
  const upsert = useUpsertAttendance();
  const deletion = useQueueDeletion();
  const clearAttendance = deletion;
  const upsertPlan = useUpsertShiftPlan();
  const copyPreviousPlans = useCopyPreviousShiftPlans();
  const qc = useQueryClient();
  const attendanceMap = useMemo(() => new Map((query.data ?? []).map((row) => [`${row.employeeId}-${row.date}`, row])), [query.data]);
  const planMap = useMemo(() => new Map((plans.data ?? []).map((row) => [`${row.employeeId}-${row.date}`, row])), [plans.data]);
  const recordedEmployeeIds = new Set([
    ...(query.data ?? []).map((record) => record.employeeId),
    ...(plans.data ?? []).map((plan) => plan.employeeId),
  ]);
  const calendarEmployees = (employees.data ?? []).filter((employee) =>
    employee.status === EmployeeStatus.active
    || recordedEmployeeIds.has(employee.id)
    || (employee.joinedAt <= days[days.length - 1]
      && employee.inactiveAt !== null && employee.inactiveAt >= days[0]));
  const officeEmployees = calendarEmployees.filter((employee) => employee.employeeType === EmployeeEmployeeType.office);
  const shiftEmployees = calendarEmployees.filter((employee) => employee.employeeType === EmployeeEmployeeType.shift);
  const fiveTwoEmployees = calendarEmployees.filter((employee) => employee.employeeType === EmployeeEmployeeType.five_two);
  const activeEmployees = [...officeEmployees, ...fiveTwoEmployees, ...shiftEmployees];
  const filteredEmployees = shiftFilter === 'all'
    ? activeEmployees
    : shiftEmployees.filter((employee) =>
        (plans.data ?? []).some((plan) => plan.employeeId === employee.id && String(plan.shiftId) === shiftFilter));
  const setAttendance = (employeeId: number, date: string, value: string) => {
    if (dayLocked(date)) return;
    const refreshAttendance = () => {
      qc.invalidateQueries({ queryKey: getListAttendanceQueryKey() });
      qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
      qc.invalidateQueries({ queryKey: getGetPayrollQueryKey() });
      qc.invalidateQueries({ queryKey: getGetHourBalanceQueryKey({ month: date.slice(0, 7) }) });
    };
    if (!value) {
      const employeeName = activeEmployees.find((employee) => employee.id === employeeId)?.name ?? `#${employeeId}`;
      if (window.confirm(`${employeeName} ажилтны ${dateLabel(date)}-ны ирцийг устгах уу?`)) {
        deletion.request(`/attendance?employeeId=${employeeId}&date=${date}`, `${employeeName} · ${dateLabel(date)}-ны ирц`);
      }
      return;
    }
    const isLeave = value === 'leave';
    const hours = isLeave ? 0 : 8;
    upsert.mutate({ data: { employeeId, date, status: isLeave ? 'leave' : 'present', hours } }, { onSuccess: refreshAttendance });
  };
  const setPlan = (employeeId: number, date: string, value: string) => {
    if (dayLocked(date)) return;
    upsertPlan.mutate({ data: { employeeId, date, shiftId: value ? Number(value) : null } }, {
      onSuccess: () => qc.invalidateQueries({ queryKey: getListShiftPlansQueryKey({ month }) }),
    });
  };
  const copyPreviousMonth = () => {
    if (copyLocked) return;
    const sourceMonth = window.prompt('Аль сараас ээлжийн төлөвлөгөө хуулах вэ? (Жишээ: 2026-08)', shiftMonth(month, -1));
    if (!sourceMonth) return;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(sourceMonth)) { window.alert('Сарыг YYYY-MM хэлбэрээр зөв оруулна уу.'); return; }
    if (sourceMonth === month) { window.alert('Эх сар болон зорилтот сар ижил байж болохгүй.'); return; }
    if (!window.confirm(`${sourceMonth} сарын ээлжийн төлөвлөгөөг ${month} сар руу хуулах уу?`)) return;
    const hasExistingPlans = Boolean(plans.data?.length);
    const overwrite = hasExistingPlans ? window.confirm(`${month} сард аль хэдийн төлөвлөсөн ээлж байна. Давхардсан өдрүүдийг дарж бичих үү?\n\n“Цуцлах” сонговол одоо байгаа ээлжүүдийг хэвээр үлдээн, зөвхөн хоосон өдрүүдийг хуулна.`) : false;
    copyPreviousPlans.mutate({ data: { sourceMonth, month, overwrite } }, {
      onSuccess: (result) => {
        qc.invalidateQueries({ queryKey: getListShiftPlansQueryKey({ month }) });
        window.alert(`${result.sourceMonth} сараас ${result.copied} ээлж хууллаа.${result.overwritten ? ` ${result.overwritten} ээлжийг дарж бичлээ.` : ''}${result.skipped ? ` ${result.skipped} давхардлыг алгаслаа.` : ''}${result.unavailableDates ? ` Шинэ сард байхгүй ${result.unavailableDates} өдрийг алгаслаа.` : ''}`);
      },
    });
  };
  return <div className="page-enter">
    {(upsert.isError || upsertPlan.isError || copyPreviousPlans.isError) && <p role="alert" className="mb-4 rounded-xl border border-destructive/30 p-4 text-sm text-destructive" data-testid="attendance-write-error">
      {(upsert.error ?? upsertPlan.error ?? copyPreviousPlans.error)?.message ?? 'Ирц эсвэл ээлжийн өөрчлөлтийг хадгалж чадсангүй.'}
    </p>}
    {closures.isError && <div role="alert" className="mb-4 rounded-xl border border-destructive/30 p-4 text-sm text-destructive" data-testid="attendance-closure-error">
      Сарын хаалтын төлөвийг ачаалж чадсангүй. Ирц засах боломжийг түр түгжлээ.
      <Button variant="outline" className="ml-2" onClick={() => void closures.refetch()}>Дахин оролдох</Button>
    </div>}
    {!!closures.data?.length && <div className="mb-4 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm" data-testid="attendance-closed-periods">
      <strong>Цалинтай хамт ирц хаагдсан.</strong> Зөвхөн админ цалингийн хэсгээс сарыг дахин нээнэ.
      {closures.data.map(period => <p key={period.month}>{period.month}: {period.periodStart} – {period.periodEnd}</p>)}
    </div>}
    <div className="flex flex-wrap items-center justify-end gap-2"><label className="flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-semibold"><Clock3 className="size-4 text-primary" /><span>Ээлж</span><select value={shiftFilter} onChange={(event) => setShiftFilter(event.target.value)} className="min-w-32 bg-transparent text-sm font-medium outline-none" aria-label="Ирцийг ээлжээр шүүх" data-testid="select-attendance-shift-filter"><option value="all">Бүх ээлж</option>{shifts.data?.map((shift) => <option value={shift.id} key={shift.id}>{shift.name}</option>)}</select></label>
      <Button variant="outline" onClick={copyPreviousMonth} disabled={copyLocked || copyPreviousPlans.isPending || plans.isLoading} data-testid="button-copy-previous-shift-plans"><Copy className="size-4" />{copyPreviousPlans.isPending ? 'Хуулж байна...' : 'Ээлж хуулах'}</Button>
      <Button variant="outline" onClick={() => setSettingsOpen(true)} data-testid="button-shift-settings"><Clock3 className="size-4" />Ээлжийн тохиргоо</Button><div className="flex items-center overflow-hidden rounded-xl border border-border bg-card"><button type="button" onClick={() => setMonth((value) => shiftMonth(value, -1))} className="grid size-10 place-items-center border-r border-border text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground" aria-label="Өмнөх сар" data-testid="button-attendance-previous-month"><ChevronRight className="size-4 rotate-180" /></button><div className="flex items-center gap-2 px-3"><CalendarDays className="size-4 text-primary" /><label className="relative flex h-10 min-w-28 cursor-pointer items-center text-sm font-medium"><span>{mongolianMonthLabel(month)}</span><input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Ирцийн сар сонгох" data-testid="input-attendance-month" /></label></div><button type="button" onClick={() => setMonth((value) => shiftMonth(value, 1))} className="grid size-10 place-items-center border-l border-border text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground" aria-label="Дараагийн сар" data-testid="button-attendance-next-month"><ChevronRight className="size-4" /></button></div></div>
    <section className="overflow-hidden rounded-2xl border border-border bg-card" data-testid="attendance-calendar">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4"><h2 className="text-base font-bold">{month.replace('-', ' оны ')} сарын ирц</h2><div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-secondary px-3 py-1 text-[10px] font-bold">Оффис {officeEmployees.length}</span><span className="rounded-full bg-primary/10 px-3 py-1 text-[10px] font-bold text-primary">Ээлжийн {shiftEmployees.length}</span><span className="rounded-full bg-accent/25 px-3 py-1 text-[10px] font-bold" data-testid="count-attendance-five-two">5/2 {fiveTwoEmployees.length}</span>{holidayMap.size > 0 && <span className="rounded-full border border-accent px-3 py-1 text-[10px] font-bold" title="Амралтын өдрийн тэмдэглэгээ нь ирц үүсгэхгүй. Цалинд тусгахын тулд цалингийн хэсгээс ирцээ дахин татна.">Баярын өдөр: тэмдэглэгээ</span>}{holidays.isError && <button type="button" onClick={() => void holidays.refetch()} className="rounded-full border border-destructive/40 px-3 py-1 text-[10px] font-bold text-destructive" data-testid="button-retry-attendance-holidays">Баярын өдөр ачаалсангүй · дахин</button>}<span className="rounded-full bg-secondary px-3 py-1 font-mono text-[10px] font-bold">{days.length} хоног</span></div></div>
      {query.isLoading || employees.isLoading || shifts.isLoading || plans.isLoading ? <div className="space-y-3 p-5"><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /></div> : query.isError || employees.isError || shifts.isError || plans.isError ? <ErrorBlock onRetry={() => { query.refetch(); employees.refetch(); shifts.refetch(); plans.refetch(); }} /> : !activeEmployees.length ? <EmptyState title="Идэвхтэй ажилтан алга" detail="Эхлээд ажилтны бүртгэлээс ажилтан нэмнэ үү." icon={UsersRound} /> : !filteredEmployees.length ? <EmptyState title="Энэ ээлжид ажилтан алга" detail="Сонгосон сард тухайн ээлжээр төлөвлөсөн ажилтан байхгүй байна." icon={UsersRound} /> : <div className="overflow-x-auto"><table className="w-full table-fixed text-left" style={{ minWidth: `${208 + days.length * 84}px` }}><thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground"><tr><th className="sticky left-0 z-10 w-52 border-r border-border bg-secondary/95 px-5 py-3">Ажилтан</th>{days.map((day) => { const holiday = holidayMap.get(day); return <th className={cn('w-[84px] px-1 py-3 text-center align-top', day === today() && 'bg-accent/35 text-foreground', holiday && 'bg-accent/20 text-foreground')} key={day} title={holiday ? `${holiday.name}${holiday.source === 'lunar' ? ' (тооцоолсон огноо)' : ''} · Цалинтай амралт: ${holidayGroups(holiday)}` : undefined} data-testid={holiday ? `holiday-attendance-${day}` : undefined}><div className="font-mono text-[11px]">{day.slice(8)}</div><div className="mt-1 text-[9px] uppercase">{mongolianWeekdayLabel(day)}</div>{holiday && <div className="mt-1 truncate text-[9px] font-bold normal-case tracking-normal">{holiday.name}</div>}</th>; })}</tr></thead><tbody className="divide-y divide-border">{filteredEmployees.map((employee) => <tr key={employee.id} data-testid={`row-attendance-calendar-${employee.id}`} className={cn(employee.status === EmployeeStatus.inactive && 'bg-muted/50 [&>td:first-child]:bg-muted')}><td className="sticky left-0 z-10 border-r border-border bg-card px-5 py-3"><div className="flex items-center gap-2"><p className={cn('min-w-0 truncate text-sm font-semibold', employee.status === EmployeeStatus.inactive && 'text-muted-foreground')}>{employee.name}</p>{employee.status === EmployeeStatus.inactive && <span className="shrink-0 rounded border border-border bg-background px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">Идэвхгүй</span>}</div><p className="truncate text-[11px] text-muted-foreground">{employee.role}</p><p className="mt-1 text-[10px] font-medium text-primary">{employee.employeeType === EmployeeEmployeeType.shift ? 'Ээлжийн' : employee.employeeType === EmployeeEmployeeType.five_two ? '5/2' : 'Оффис'}</p></td>{days.map((day) => {
        const row = attendanceMap.get(`${employee.id}-${day}`);
        const plan = planMap.get(`${employee.id}-${day}`);
        const value = row?.status === 'leave' ? 'leave' : row ? 'worked' : '';
        const isShiftEmployee = employee.employeeType === EmployeeEmployeeType.shift;
        const locked = dayLocked(day);
        const paidRest = holidayRestFor(holidayMap.get(day), employee, day);
        return <td className={cn('border-l border-border/60 p-1 text-center', day === today() && 'bg-accent/10', paidRest && 'bg-accent/15', locked && 'bg-muted/50')} key={day}>
          {paidRest && <div className="mb-1 rounded bg-accent/40 px-1 text-[9px] font-bold" title="Цалинтай амралт. Ирц бүртгэгдээгүй, ажилласан бол ирцээ оруулна." data-testid={`paid-rest-${employee.id}-${day}`}>Цалинтай амралт</div>}
          {isShiftEmployee && <select value={plan?.shiftId ?? ''} disabled={locked || upsertPlan.isPending} onChange={(event) => setPlan(employee.id, day, event.target.value)} className="h-8 w-full rounded-md border border-border bg-background px-1 text-[10px] font-semibold outline-none focus:ring-2 focus:ring-primary/30" aria-label={`${employee.name} ${day} ээлж`} data-testid={`select-shift-plan-${employee.id}-${day}`}><option value="">Ээлжгүй</option>{shifts.data?.map((shift) => <option value={shift.id} key={shift.id}>{shift.name}</option>)}</select>}
          <select value={value} disabled={locked || upsert.isPending || clearAttendance.isPending} onChange={(event) => setAttendance(employee.id, day, event.target.value)} className={cn(isShiftEmployee && 'mt-1', 'h-7 w-full rounded-md border-0 text-center font-mono text-[10px] font-bold outline-none transition-colors focus:ring-2 focus:ring-primary/30', value === 'worked' ? 'bg-primary text-primary-foreground' : value === 'leave' ? 'bg-sky-100 text-sky-800' : 'bg-secondary/60 text-muted-foreground/60')} aria-label={`${employee.name} ${day} ирц`} data-testid={`select-attendance-${employee.id}-${day}`}><option value="">Ирц</option><option value="worked">Ажилласан</option><option value="leave">Чөлөө</option></select>
        </td>;
      })}</tr>)}</tbody></table></div>}
    </section>
    {settingsOpen && <ShiftSettingsModal onClose={() => setSettingsOpen(false)} />}
  </div>;
}
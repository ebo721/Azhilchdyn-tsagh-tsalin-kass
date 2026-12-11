import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorBlock, LoadingBlock, Modal, StatusPill } from '@/components/ui-primitives';
import { Download, FileSpreadsheet, Pencil, Plus, Search, Trash2, UsersRound } from 'lucide-react';
import {
  getEmployeeSalaryBankAccount,
  EmployeeEmployeeType,
  getGetDashboardQueryKey,
  getGetPayrollAdvanceQueryKey,
  getGetPayrollQueryKey,
  getListEmployeesQueryKey,
  getListEmployeeSalaryHistoryQueryKey,
  useCreateEmployee,
  useGetAuthSession,
  useListEmployeeSalaryHistory,
  useListEmployees,
  useListShiftPlans,
  useListShifts,
  useUpdateEmployee,
  useUpdateEmployeeSalaryHistory,
  type Employee,
  type EmployeeSalaryHistory,
  type SocialInsuranceProfile,
} from '@workspace/api-client-react';
import { currentMonth, dateLabel, money, today } from '@/lib/app-shared';
import { useQueueDeletion } from '@/hooks/useQueueDeletion';
import { useCanEditMenu } from '@/hooks/useCanEditMenu';
import { EmployeeInsuranceImport } from '@/components/EmployeeInsuranceImport';
import { EmployeeIdentityFields } from '@/components/EmployeeIdentityFields';
import { employeeIdentityDefaults, employeeIdentityErrors, employeeIdentityNeedsReview, normalizeEmployeeIdentityProfile, normalizeEmployeePhone } from '@workspace/api-zod/employee-identity';
import type { EmployeeInsuranceImportResult } from '@workspace/api-client-react';
type EmployeeForm = { identityReviewed: boolean; role: string; phone: string; bankAccountNumber: string; employeeType: 'shift' | 'office' | 'five_two'; salaryType: 'daily' | 'monthly'; payFrequency: 'once' | 'twice'; baseSalary: string; socialInsuranceSalary: string; socialInsuranceMode: 'prorated' | 'fixed'; payrollTaxExempt: boolean; fullSalaryRegardlessAttendance: boolean; monthlyExpectedWorkDays: string; joinedAt: string; status?: 'active' | 'inactive'; inactiveAt: string; salaryEffectiveDate: string; socialInsuranceProfile: SocialInsuranceProfile };
const normalizeBankAccount = (value: string) => value.replace(/\s/g, '').toUpperCase();


function SalaryHistoryRowEditor({ employee, row, isBaseline, isCurrent, canChange, isAdmin, deletionPending, onDelete, onSaved }: { employee: Employee; row: EmployeeSalaryHistory; isBaseline: boolean; isCurrent: boolean; canChange: boolean; isAdmin: boolean; deletionPending: boolean; onDelete: () => void; onSaved: (row: EmployeeSalaryHistory, isCurrent: boolean) => void }) {
  const update = useUpdateEmployeeSalaryHistory();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState(row.effectiveFrom);
  const [baseSalary, setBaseSalary] = useState(String(row.baseSalary));
  const [socialInsuranceSalary, setSocialInsuranceSalary] = useState(String(row.socialInsuranceSalary));
  const [socialInsuranceMode, setSocialInsuranceMode] = useState<'prorated' | 'fixed'>(row.socialInsuranceMode ?? 'prorated');
  const [payrollTaxExempt, setPayrollTaxExempt] = useState(row.payrollTaxExempt);
  const [fullSalaryRegardlessAttendance, setFullSalaryRegardlessAttendance] = useState(row.fullSalaryRegardlessAttendance);
  const [salaryType, setSalaryType] = useState(row.salaryType);
  const [payFrequency, setPayFrequency] = useState(row.payFrequency);
  const [monthlyExpectedWorkDays, setMonthlyExpectedWorkDays] = useState(String(row.monthlyExpectedWorkDays));
  const startEditing = () => {
    setEffectiveFrom(row.effectiveFrom);
    setBaseSalary(String(row.baseSalary));
    setSocialInsuranceSalary(String(row.socialInsuranceSalary));
    setSocialInsuranceMode(row.socialInsuranceMode ?? 'prorated');
    setPayrollTaxExempt(row.payrollTaxExempt);
    setFullSalaryRegardlessAttendance(row.fullSalaryRegardlessAttendance);
    setSalaryType(row.salaryType);
    setPayFrequency(row.payFrequency);
    setMonthlyExpectedWorkDays(String(row.monthlyExpectedWorkDays));
    setEditing(true);
  };
  const save = () => {
    const base = Number(baseSalary);
    const social = Number(socialInsuranceSalary);
    const monthlyExpected = Number(monthlyExpectedWorkDays);
    if (!effectiveFrom || !Number.isFinite(base) || base < 0 || !Number.isFinite(social) || social < 0 || !Number.isFinite(monthlyExpected) || monthlyExpected < 0) {
      window.alert('Огноо болон цалингийн дүнг зөв оруулна уу.');
      return;
    }
    update.mutate({ id: employee.id, historyId: row.id, data: { effectiveFrom, baseSalary: base, socialInsuranceSalary: social, socialInsuranceMode, payrollTaxExempt, ...(isAdmin ? { fullSalaryRegardlessAttendance } : {}), salaryType, payFrequency, monthlyExpectedWorkDays: monthlyExpected } }, {
      onSuccess: (saved) => {
        qc.invalidateQueries({ queryKey: getListEmployeeSalaryHistoryQueryKey(employee.id) });
        qc.invalidateQueries({ queryKey: getListEmployeesQueryKey() });
        qc.invalidateQueries({ queryKey: getGetPayrollQueryKey() });
        qc.invalidateQueries({ queryKey: getGetPayrollAdvanceQueryKey() });
        onSaved(saved, isCurrent);
        setEditing(false);
      },
      onError: (error) => window.alert(error instanceof Error ? error.message : 'Цалингийн түүхийг засаж чадсангүй.'),
    });
  };
  if (editing) {
    return <tr data-testid={`row-salary-history-${row.id}`}>
      <td className="px-2 py-2"><input type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} className="h-8 rounded-lg border border-input bg-background px-2 font-mono text-xs" data-testid={`input-salary-history-date-${row.id}`} /></td>
      <td className="px-2 py-2"><div className="flex flex-col gap-1">
        {row.employeeType !== 'shift' ? <span className="px-2 text-xs">{row.employeeType === 'five_two' ? '5/2' : 'Оффис'}</span> : <>
          <select value={salaryType} onChange={(e) => setSalaryType(e.target.value as 'daily' | 'monthly')} className="h-8 rounded-lg border border-input bg-background px-2 text-xs" data-testid={`select-salary-history-type-${row.id}`}><option value="daily">Өдрийн</option><option value="monthly">Сарын</option></select>
          <input type="number" min="0" max="31" value={monthlyExpectedWorkDays} onChange={(e) => setMonthlyExpectedWorkDays(e.target.value)} className="h-8 w-24 rounded-lg border border-input bg-background px-2 text-xs" placeholder="Хоног" aria-label="Сард ажиллах ёстой хоног" title="НДШ-ийн сарын суурийг хуваах ажиллах ёстой хоног" data-testid={`input-salary-history-expected-days-${row.id}`} />
        </>}
        <select value={payFrequency} onChange={(event) => setPayFrequency(event.target.value as 'once' | 'twice')} className="h-8 rounded-lg border border-input bg-background px-2 text-xs" data-testid={`select-salary-history-pay-frequency-${row.id}`}><option value="once">Сард 1 удаа</option><option value="twice">Сард 2 удаа</option></select>
      </div></td>
      <td className="px-2 py-2 text-right"><input type="number" min="0" value={baseSalary} onChange={(event) => setBaseSalary(event.target.value)} className="h-8 w-28 rounded-lg border border-input bg-background px-2 text-right font-mono text-xs" data-testid={`input-salary-history-base-${row.id}`} /></td>
      <td className="px-2 py-2 text-right"><input type="number" min="0" value={socialInsuranceSalary} onChange={(event) => setSocialInsuranceSalary(event.target.value)} className="h-8 w-28 rounded-lg border border-input bg-background px-2 text-right font-mono text-xs" data-testid={`input-salary-history-social-${row.id}`} /></td>
      <td className="px-2 py-2"><select value={socialInsuranceMode} onChange={(event) => setSocialInsuranceMode(event.target.value as 'prorated' | 'fixed')} disabled={payrollTaxExempt || update.isPending} aria-label="НДШ тооцох арга" className="h-8 rounded-lg border border-input bg-background px-2 text-xs disabled:opacity-50" data-testid={`select-salary-history-social-mode-${row.id}`}><option value="prorated">Бүтэн</option><option value="fixed">Зөвхөн оруулсан дүнгээр</option></select></td>
      <td className="px-2 py-2 text-center">{isAdmin ? <select value={String(fullSalaryRegardlessAttendance)} onChange={(event) => setFullSalaryRegardlessAttendance(event.target.value === 'true')} disabled={update.isPending} aria-label="Ирцээс үл хамааран цалинг бүтэн бодох" className="h-8 rounded-lg border border-input bg-background px-2 text-xs" data-testid={`select-salary-history-full-salary-${row.id}`}><option value="false">Ирцээр</option><option value="true">Бүтэн бодно</option></select> : <span className="text-xs text-muted-foreground">{row.fullSalaryRegardlessAttendance ? 'Бүтэн бодно' : 'Ирцээр'}</span>}</td>
      <td className="px-2 py-2"><select value={String(payrollTaxExempt)} onChange={(event) => setPayrollTaxExempt(event.target.value === 'true')} disabled={update.isPending} aria-label="НДШ, ХХОАТ тооцох төлөв" className="h-8 rounded-lg border border-input bg-background px-2 text-xs" data-testid={`select-salary-history-tax-${row.id}`}><option value="false">Татвар тооцно</option><option value="true">Чөлөөлсөн</option></select></td>
      <td className="px-2 py-2"><div className="flex justify-end gap-1"><Button type="button" size="sm" onClick={save} disabled={update.isPending} data-testid={`button-save-salary-history-${row.id}`}>{update.isPending ? 'Хадгалж байна...' : 'Хадгалах'}</Button><Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>Болих</Button></div></td>
    </tr>;
  }
  return <tr data-testid={`row-salary-history-${row.id}`}><td className="px-4 py-3 font-mono text-xs">{row.effectiveFrom}</td><td className="px-4 py-3 text-xs">{row.employeeType === 'five_two' ? '5/2 (сарын)' : row.employeeType === 'office' ? 'Оффис' : row.salaryType === 'monthly' ? `Ээлж (сарын, ${row.monthlyExpectedWorkDays} өдөр)` : 'Ээлж (өдрийн)'}<span className="mt-1 block text-[10px] text-muted-foreground">{row.payFrequency === 'once' ? 'Сард 1 удаа' : 'Сард 2 удаа'}</span></td><td className="px-4 py-3 text-right font-mono text-xs">{money(row.baseSalary)}</td><td className="px-4 py-3 text-right font-mono text-xs">{money(row.socialInsuranceSalary)}</td><td className="px-4 py-3 text-xs">{row.payrollTaxExempt ? <span className="text-muted-foreground">—</span> : row.socialInsuranceMode === 'fixed' ? 'Зөвхөн оруулсан дүнгээр' : 'Бүтэн'}</td><td className="px-4 py-3 text-center text-xs">{row.fullSalaryRegardlessAttendance ? 'Бүтэн бодно' : <span className="text-muted-foreground">Ирцээр</span>}</td><td className="px-4 py-3 text-center text-xs">{row.payrollTaxExempt ? 'Чөлөөлсөн' : 'Тооцно'}</td><td className="px-4 py-3"><div className="flex justify-end gap-1">{canChange && <><Button type="button" size="icon" variant="outline" onClick={startEditing} aria-label="Цалингийн түүх засах" data-testid={`button-edit-salary-history-${row.id}`}><Pencil className="size-3.5" /></Button><Button type="button" size="icon" variant="outline" disabled={isBaseline || deletionPending} title={isBaseline ? 'Анхны цалингийн мөрийг устгах боломжгүй' : 'Буруу цалингийн мөр устгах'} onClick={onDelete} data-testid={`button-delete-salary-history-${row.id}`}><Trash2 className="size-3.5" /></Button></>}</div></td></tr>;
}

function EmployeeModal({ employee, onClose }: { employee?: Employee; onClose: () => void }) {
  const isEdit = !!employee;
  const create = useCreateEmployee();
  const update = useUpdateEmployee();
  const qc = useQueryClient();
  const session = useGetAuthSession();
  const isAdmin = session.data?.authenticated === true && session.data.role === 'admin';
  const salaryHistoryEmployeeId = employee?.id ?? 0;
  const salaryHistory = useListEmployeeSalaryHistory(salaryHistoryEmployeeId, {
    query: { enabled: isEdit, queryKey: getListEmployeeSalaryHistoryQueryKey(salaryHistoryEmployeeId) },
  });
  const salaryHistoryDeletion = useQueueDeletion();
  const [serverError, setServerError] = useState<string | null>(null);
  const [bankAccountLoading, setBankAccountLoading] = useState(false);
  const [bankAccountMessage, setBankAccountMessage] = useState<{ text: string; error: boolean } | null>(null);
  const form = useForm<EmployeeForm>({ defaultValues: { socialInsuranceProfile: employeeIdentityDefaults(employee), identityReviewed: false, role: employee?.role ?? '', phone: employee?.phone ?? '', bankAccountNumber: employee?.bankAccountNumber ?? '', employeeType: employee?.employeeType ?? 'office', salaryType: employee?.salaryType ?? 'monthly', payFrequency: employee?.payFrequency ?? 'twice', baseSalary: '', socialInsuranceSalary: String(employee?.socialInsuranceSalary ?? ''), socialInsuranceMode: employee?.socialInsuranceMode ?? 'prorated', payrollTaxExempt: employee?.payrollTaxExempt ?? false, fullSalaryRegardlessAttendance: employee?.fullSalaryRegardlessAttendance ?? false, monthlyExpectedWorkDays: String(employee?.monthlyExpectedWorkDays ?? 0), joinedAt: employee?.joinedAt ?? today(), status: employee?.status ?? 'active', inactiveAt: employee?.inactiveAt ?? '', salaryEffectiveDate: '' } });
  const [salaryBaseline, setSalaryBaseline] = useState({
    baseSalary: Number(employee?.baseSalary ?? 0),
    socialInsuranceSalary: employee?.payrollTaxExempt ? 0 : Number(employee?.socialInsuranceSalary ?? 0),
    socialInsuranceMode: (employee?.socialInsuranceMode ?? 'prorated') as 'prorated' | 'fixed',
    payrollTaxExempt: employee?.payrollTaxExempt ?? false,
    fullSalaryRegardlessAttendance: employee?.fullSalaryRegardlessAttendance ?? false,
    employeeType: employee?.employeeType ?? 'office',
    salaryType: employee?.salaryType ?? 'monthly',
    payFrequency: employee?.payFrequency ?? 'twice',
    monthlyExpectedWorkDays: Number(employee?.monthlyExpectedWorkDays ?? 0),
  });
  const submit = (values: EmployeeForm) => {
    setServerError(null);
    const profile = normalizeEmployeeIdentityProfile(values.socialInsuranceProfile);
    const phone = normalizeEmployeePhone(values.phone);
    const identityErrors = employeeIdentityErrors(profile, phone);
    const reviewNeeded = isEdit && !!employee && employeeIdentityNeedsReview(employee.name, profile);
    if (reviewNeeded && !values.identityReviewed) identityErrors.identityReviewed = 'Нэрийн зөрүүг шалгаж баталгаажуулна уу.';
    const errorKeys = Object.keys(identityErrors);
    if (errorKeys.length) {
      errorKeys.forEach((key, index) => form.setError(key as Parameters<typeof form.setError>[0], { type: 'validate', message: identityErrors[key] }, { shouldFocus: index === 0 }));
      return;
    }
    const socialInsuranceProfile = { ...profile, givenName: profile.givenName ?? '' };
    const data = { socialInsuranceProfile, role: values.role, phone, bankAccountNumber: normalizeBankAccount(values.bankAccountNumber), employeeType: values.employeeType, salaryType: values.employeeType === 'shift' ? values.salaryType : 'monthly', payFrequency: values.payFrequency, baseSalary: Number(values.baseSalary.trim() === '' && isEdit ? salaryBaseline.baseSalary : values.baseSalary), socialInsuranceSalary: values.payrollTaxExempt ? 0 : Number(values.socialInsuranceSalary), socialInsuranceMode: values.socialInsuranceMode, payrollTaxExempt: values.payrollTaxExempt, ...(isAdmin ? { fullSalaryRegardlessAttendance: values.fullSalaryRegardlessAttendance } : {}), monthlyExpectedWorkDays: values.employeeType === 'shift' ? Number(values.monthlyExpectedWorkDays) : 0, joinedAt: values.joinedAt, ...(isEdit ? { status: values.status, inactiveAt: values.status === 'inactive' ? values.inactiveAt : null, ...(values.salaryEffectiveDate ? { salaryEffectiveDate: values.salaryEffectiveDate } : {}) } : {}) };
    if (isEdit && !salaryChanged) delete data.salaryEffectiveDate;
    const done = () => { qc.invalidateQueries({ queryKey: getListEmployeesQueryKey() }); if (employee) qc.invalidateQueries({ queryKey: getListEmployeeSalaryHistoryQueryKey(employee.id) }); qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() }); qc.invalidateQueries({ queryKey: getGetPayrollQueryKey() }); qc.invalidateQueries({ queryKey: getGetPayrollAdvanceQueryKey() }); onClose(); };
    const onError = (error: unknown) => {
      const payload = (error as { data?: { error?: string; fields?: Record<string, string> } })?.data;
      for (const [key, message] of Object.entries(payload?.fields ?? {})) {
        form.setError(key as Parameters<typeof form.setError>[0], { type: 'server', message }, { shouldFocus: true });
      }
      setServerError(payload?.error || (error instanceof Error && error.message ? error.message : 'Ажилтны мэдээллийг хадгалж чадсангүй.'));
    };
    if (isEdit && employee) {
      const { baseSalary: _baseSalary, ...withoutSalary } = data;
      const updateData = values.baseSalary.trim() === '' ? withoutSalary : data;
      update.mutate({ id: employee.id, data: reviewNeeded ? { ...updateData, identityReviewed: true } : updateData }, { onSuccess: done, onError });
    } else {
      create.mutate({ data }, { onSuccess: done, onError });
    }
  };
  const pending = create.isPending || update.isPending || bankAccountLoading;
  const pullSalaryBankAccount = async () => {
    if (!employee || bankAccountLoading) return;
    setBankAccountLoading(true);
    setBankAccountMessage(null);
    try {
      const account = await getEmployeeSalaryBankAccount(employee.id);
      const current = normalizeBankAccount(form.getValues('bankAccountNumber'));
      if (current && current !== account.bankAccountNumber && !window.confirm(`Оруулсан ${current} дансыг цалингийн гүйлгээний ${account.bankAccountNumber} дансаар солих уу?`)) {
        setBankAccountMessage({ text: 'Дансыг өөрчлөөгүй.', error: false });
        return;
      }
      form.setValue('bankAccountNumber', account.bankAccountNumber, { shouldDirty: true, shouldValidate: true });
      setBankAccountMessage({ text: `Гүйлгээ #${account.bankTransactionId}-ээс данс татлаа. «Хадгалах» дарж баталгаажуулна.`, error: false });
    } catch (error) {
      setBankAccountMessage({ text: error instanceof Error ? error.message : 'Цалингийн гүйлгээнээс данс татаж чадсангүй.', error: true });
    } finally {
      setBankAccountLoading(false);
    }
  };
  const deleteSalaryHistory = (historyId: number, effectiveFrom: string) => {
    if (!employee || !window.confirm(`${effectiveFrom}-с хүчинтэй цалингийн мөрийг устгах уу?`)) return;
    void salaryHistoryDeletion.request(
      `/employees/${employee.id}/salary-history/${historyId}`,
      `${employee.name} ажилтны ${effectiveFrom}-с хүчинтэй цалингийн түүх`,
    ).then(() => {
      qc.invalidateQueries({ queryKey: getListEmployeeSalaryHistoryQueryKey(employee.id) });
      qc.invalidateQueries({ queryKey: getListEmployeesQueryKey() });
      qc.invalidateQueries({ queryKey: getGetPayrollQueryKey() });
      qc.invalidateQueries({ queryKey: getGetPayrollAdvanceQueryKey() });
    });
  };
  const employeeType = form.watch('employeeType');
  const salaryType = form.watch('salaryType');
  const payFrequency = form.watch('payFrequency');
  const baseSalary = form.watch('baseSalary');
  const socialInsuranceSalary = form.watch('socialInsuranceSalary');
  const socialInsuranceMode = form.watch('socialInsuranceMode');
  const payrollTaxExempt = form.watch('payrollTaxExempt');
  const fullSalaryRegardlessAttendance = form.watch('fullSalaryRegardlessAttendance');
  const monthlyExpectedWorkDays = form.watch('monthlyExpectedWorkDays');
  const status = form.watch('status');
  const watchedProfile = form.watch('socialInsuranceProfile');
  const watchedGivenName = watchedProfile?.givenName?.trim() ?? '';
  const identityNeedsReview = isEdit && !!employee && employeeIdentityNeedsReview(employee.name, normalizeEmployeeIdentityProfile(watchedProfile));
  const showLegacyLabel = isEdit && !!employee && (!watchedGivenName || employee.name.trim() !== watchedGivenName);
  const joinedAt = form.watch('joinedAt');
  const joinedAtChanged = isEdit && !!employee && joinedAt !== employee.joinedAt;
  const salaryChanged = isEdit && !!employee && (
    (baseSalary.trim() !== '' && Number(baseSalary) !== salaryBaseline.baseSalary)
    || Number(payrollTaxExempt ? 0 : socialInsuranceSalary) !== salaryBaseline.socialInsuranceSalary
    || (!payrollTaxExempt && socialInsuranceMode !== salaryBaseline.socialInsuranceMode)
    || payrollTaxExempt !== salaryBaseline.payrollTaxExempt
    || fullSalaryRegardlessAttendance !== salaryBaseline.fullSalaryRegardlessAttendance
    || employeeType !== salaryBaseline.employeeType
    || salaryType !== salaryBaseline.salaryType
    || payFrequency !== salaryBaseline.payFrequency
    || (employeeType === 'shift' && Number(monthlyExpectedWorkDays) !== salaryBaseline.monthlyExpectedWorkDays)
  );
  const syncSavedSalary = (saved: EmployeeSalaryHistory, isCurrent: boolean) => {
    if (!isCurrent) return;
    form.setValue('baseSalary', '');
    form.setValue('socialInsuranceSalary', String(saved.socialInsuranceSalary));
    form.setValue('socialInsuranceMode', saved.socialInsuranceMode ?? 'prorated');
    form.setValue('payrollTaxExempt', saved.payrollTaxExempt);
    form.setValue('fullSalaryRegardlessAttendance', saved.fullSalaryRegardlessAttendance);
    form.setValue('employeeType', saved.employeeType);
    form.setValue('salaryType', saved.salaryType);
    form.setValue('payFrequency', saved.payFrequency);
    form.setValue('monthlyExpectedWorkDays', String(saved.monthlyExpectedWorkDays));
    setSalaryBaseline({
      baseSalary: Number(saved.baseSalary),
      socialInsuranceSalary: saved.payrollTaxExempt ? 0 : Number(saved.socialInsuranceSalary),
      socialInsuranceMode: saved.socialInsuranceMode ?? 'prorated',
      payrollTaxExempt: saved.payrollTaxExempt,
      fullSalaryRegardlessAttendance: saved.fullSalaryRegardlessAttendance,
      employeeType: saved.employeeType,
      salaryType: saved.salaryType,
      payFrequency: saved.payFrequency,
      monthlyExpectedWorkDays: Number(saved.monthlyExpectedWorkDays),
    });
  };
  return <Modal title={isEdit ? 'Ажилтны мэдээлэл засах' : 'Шинэ ажилтан бүртгэх'} onClose={onClose}>
    <Form {...form}><form onSubmit={form.handleSubmit(submit)} noValidate className="space-y-5" data-testid="form-employee">
      <EmployeeIdentityFields legacyLabel={showLegacyLabel ? employee?.name : undefined} missingGivenName={isEdit && !employee?.socialInsuranceProfile?.givenName?.trim() && !form.formState.defaultValues?.socialInsuranceProfile?.givenName?.trim()} needsReview={identityNeedsReview} />
      <h3 className="text-sm font-bold">Ажил, цалин</h3>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="space-y-2 text-xs font-semibold">Албан тушаал<span className="text-destructive" aria-hidden="true">*</span><input aria-required="true" aria-invalid={form.formState.errors.role ? true : undefined} className="mt-1 flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('role', { required: 'Албан тушаал оруулна уу' })} data-testid="input-employee-role" />{form.formState.errors.role && <span role="alert" className="block text-[11px] text-destructive">{form.formState.errors.role.message}</span>}</label>
        <label className="space-y-2 text-xs font-semibold">Ажилд орсон огноо<input type="date" className="mt-1 flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('joinedAt', { required: true })} data-testid="input-employee-joined-at" /></label>
        <label className="space-y-2 text-xs font-semibold">Ажилтны төрөл<select className="mt-1 flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('employeeType')} data-testid="select-employee-type"><option value="office">Оффис ажилтан</option><option value="shift">Ээлжийн ажилтан</option><option value="five_two">5/2 ажилтан (ажлын өдрөөр, сарын)</option></select></label>
        <label className="space-y-2 text-xs font-semibold">Цалин авах давтамж<select className="mt-1 flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('payFrequency')} data-testid="select-employee-pay-frequency"><option value="once">Сард 1 удаа · зөвхөн сүүл цалин</option><option value="twice">Сард 2 удаа · урьдчилгаа, сүүл цалин</option></select></label>
        {employeeType === 'shift' && <label className="space-y-2 text-xs font-semibold">Цалингийн төрөл<select className="mt-1 flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('salaryType')} data-testid="select-employee-salary-type"><option value="daily">Өдрийн цалин</option><option value="monthly">Сарын цалин</option></select></label>}
        <label className="space-y-2 text-xs font-semibold">{isEdit ? 'Шинэ цалин' : (employeeType !== 'shift' || salaryType === 'monthly') ? 'Сарын цалингийн хэмжээ' : 'Өдрийн цалингийн хэмжээ'}<input type="number" min="0" placeholder={isEdit ? 'Өөрчлөх бол шинэ дүн оруулна' : undefined} className="mt-1 flex h-10 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm outline-none focus:border-primary" {...form.register('baseSalary', { required: !isEdit, min: 0 })} data-testid="input-employee-salary" />{isEdit && <span className="block text-[11px] font-normal text-muted-foreground" data-testid="value-employee-current-salary">Одоогийн цалин: {money(salaryBaseline.baseSalary)}. Хоосон бол өөрчлөхгүй.</span>}</label>
        <label className="space-y-2 text-xs font-semibold">НДШ тооцох сарын цалин<input type="number" min="0" disabled={payrollTaxExempt} className="mt-1 flex h-10 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm outline-none disabled:cursor-not-allowed disabled:opacity-50 focus:border-primary" {...form.register('socialInsuranceSalary', { required: !payrollTaxExempt, min: 0 })} data-testid="input-employee-social-insurance-salary" /></label>
        <label className="space-y-2 text-xs font-semibold">НДШ тооцох арга<select disabled={payrollTaxExempt} className="mt-1 flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none disabled:cursor-not-allowed disabled:opacity-50 focus:border-primary" {...form.register('socialInsuranceMode')} data-testid="select-employee-social-insurance-mode"><option value="prorated">Бүтэн (ажилласан өдрөөр / нийт цалингаар)</option><option value="fixed">Зөвхөн оруулсан дүнгээр (тогтмол)</option></select></label>
        <div className="space-y-2 text-xs font-semibold sm:col-span-2"><label htmlFor="employee-bank-account">Цалин хүлээн авах банкны данс</label>
          <input id="employee-bank-account" type="text" maxLength={40} autoComplete="off" spellCheck={false} className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm outline-none focus:border-primary" {...form.register('bankAccountNumber', { setValueAs: normalizeBankAccount, pattern: { value: /^(|[0-9]{6,34}|MN[0-9]{18})$/, message: 'Дансны дугаар эсвэл MN-ээр эхэлсэн бүтэн IBAN оруулна уу.' } })} data-testid="input-employee-bank-account" />
          {form.formState.errors.bankAccountNumber && <span className="block text-[11px] text-destructive">{form.formState.errors.bankAccountNumber.message}</span>}
          {isEdit && <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => void pullSalaryBankAccount()} data-testid="button-pull-employee-bank-account">{bankAccountLoading ? 'Данс татаж байна…' : 'Цалингийн гүйлгээнээс данс татах'}</Button>}
          {bankAccountMessage && <p role={bankAccountMessage.error ? 'alert' : 'status'} className={`text-[11px] font-normal ${bankAccountMessage.error ? 'text-destructive' : 'text-muted-foreground'}`} data-testid="message-employee-bank-account">{bankAccountMessage.text}</p>}
        </div>
        <label className="flex items-center gap-3 rounded-xl border border-border bg-secondary/35 px-4 py-3 text-sm font-semibold sm:col-span-2"><input type="checkbox" className="size-4 accent-primary" {...form.register('payrollTaxExempt')} data-testid="checkbox-employee-payroll-tax-exempt" /><span><span className="block">НДШ, ХХОАТ төлөхгүй</span><span className="mt-0.5 block text-[11px] font-normal text-muted-foreground">Цалин бодоход НДШ, ХХОАТ болон татварын хөнгөлөлт 0 байна.</span></span></label>
        {isAdmin && <label className="flex items-center gap-3 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm font-semibold sm:col-span-2"><input type="checkbox" className="size-4 accent-primary" {...form.register('fullSalaryRegardlessAttendance')} data-testid="checkbox-employee-full-salary" /><span>Ирцээс үл хамааран цалинг бүтэн бодох</span></label>}
        {employeeType === 'shift' && <label className="space-y-2 text-xs font-semibold">Сард ажиллах ёстой хоног<input type="number" min={salaryType === 'monthly' || (!payrollTaxExempt && Number(socialInsuranceSalary) > 0) ? 1 : 0} max="31" className="mt-1 flex h-10 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm outline-none focus:border-primary" {...form.register('monthlyExpectedWorkDays', { required: true, min: salaryType === 'monthly' || (!payrollTaxExempt && Number(socialInsuranceSalary) > 0) ? 1 : 0, max: 31 })} data-testid="input-employee-expected-work-days" /><span className="text-[11px] font-normal text-muted-foreground">НДШ-ийн суурь = НДШ тооцох сарын цалин ÷ энэ хоног × бодит ажилласан хоног. Өдрийн цалинтай ажилтанд ч ашиглана.</span>{form.formState.errors.monthlyExpectedWorkDays && <span className="block text-[11px] text-destructive">Хоногийг зөв оруулна уу (1–31).</span>}</label>}
        {isEdit && <label className="space-y-2 text-xs font-semibold">Төлөв<select className="mt-1 flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('status')} data-testid="select-employee-status"><option value="active">Идэвхтэй</option><option value="inactive">Идэвхгүй</option></select></label>}
        {isEdit && status === 'inactive' && <label className="space-y-2 text-xs font-semibold">Идэвхгүй болсон огноо<input type="date" min={form.getValues('joinedAt')} className="mt-1 flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('inactiveAt', { required: status === 'inactive' })} data-testid="input-employee-inactive-at" /><span className="text-[11px] font-normal text-muted-foreground">Энэ өдрийг цалин бодох сүүлийн өдөрт оруулна.</span></label>}
        {salaryChanged && !joinedAtChanged && <label className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-4 text-xs font-semibold sm:col-span-2">Цалин өөрчлөгдөж буй огноо<input type="date" min={form.getValues('joinedAt')} className="mt-1 flex h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('salaryEffectiveDate', { required: salaryChanged && !joinedAtChanged ? 'Цалин өөрчлөгдөж буй огноог сонгоно уу' : false })} data-testid="input-employee-salary-effective-date" />{form.formState.errors.salaryEffectiveDate ? <span className="text-[11px] text-destructive">{form.formState.errors.salaryEffectiveDate.message}</span> : <span className="text-[11px] font-normal text-muted-foreground">Шинэ цалинг энэ өдрөөс эхлэн тооцно. Өмнөх өдрүүд хуучин цалингаар бодогдоно.</span>}</label>}
        {salaryChanged && joinedAtChanged && <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 text-xs text-muted-foreground sm:col-span-2">Ажилд орсон огноо өөрчлөгдөж байгаа тул энэ цалинг анхны цалингийн залруулга болгон хадгална.</div>}
      </div>
      {isEdit && <section className="overflow-hidden rounded-xl border border-border">
        <div className="flex items-center justify-between border-b border-border bg-secondary/35 px-4 py-3"><div><h3 className="text-sm font-bold">Цалингийн түүх</h3><p className="text-[11px] text-muted-foreground">Анхны болон өмнөх цалинг засах бол тухайн мөрийн харандааг дарна. Дээрх «Шинэ цалин» талбарыг бөглөх шаардлагагүй.</p></div><span className="font-mono text-xs text-muted-foreground">{salaryHistory.data?.length ?? 0} мөр</span></div>
        {salaryHistory.isLoading ? <div className="p-4"><LoadingBlock className="h-20" /></div> : salaryHistory.isError ? <div className="p-4"><ErrorBlock onRetry={() => salaryHistory.refetch()} /></div> : !salaryHistory.data?.length ? <p className="p-4 text-sm text-muted-foreground">Цалингийн түүх олдсонгүй.</p> : <div className="max-h-64 overflow-auto"><table className="w-full min-w-[880px] text-left"><thead className="bg-secondary/20 text-[10px] uppercase text-muted-foreground"><tr><th className="px-4 py-2">Хүчинтэй огноо</th><th className="px-4 py-2">Төрөл</th><th className="px-4 py-2 text-right">Үндсэн цалин</th><th className="px-4 py-2 text-right">НДШ цалин</th><th className="px-4 py-2">НДШ тооцох арга</th><th className="px-4 py-2 text-center">Ирцээс үл хамааран</th><th className="px-4 py-2 text-center">Татвар</th><th className="px-4 py-2 text-right">Үйлдэл</th></tr></thead><tbody className="divide-y divide-border">{salaryHistory.data.map((row, index) => <SalaryHistoryRowEditor key={row.id} employee={employee!} row={row} isBaseline={index === salaryHistory.data.length - 1} isCurrent={index === 0} canChange={session.data?.role !== 'viewer'} isAdmin={isAdmin} deletionPending={salaryHistoryDeletion.isPending} onDelete={() => deleteSalaryHistory(row.id, row.effectiveFrom)} onSaved={syncSavedSalary} />)}</tbody></table></div>}
      </section>}
      {serverError && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs font-semibold text-destructive" data-testid="error-employee-form">{serverError}</p>}
      <div className="flex justify-end gap-2 border-t border-border pt-5"><Button type="button" variant="outline" onClick={onClose} data-testid="button-cancel-employee">Болих</Button><Button type="submit" disabled={pending} data-testid="button-save-employee">{pending ? 'Хадгалж байна...' : isEdit ? 'Өөрчлөлт хадгалах' : 'Ажилтан нэмэх'}</Button></div>
    </form></Form>
  </Modal>;
}

export function Employees() {
  const query = useListEmployees();
  const shifts = useListShifts();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [insuranceExporting, setInsuranceExporting] = useState(false);
  const [insuranceExportError, setInsuranceExportError] = useState('');
  const shiftMonth = currentMonth();
  const shiftPlans = useListShiftPlans({ month: shiftMonth });
  const downloadInsuranceRegistration = async () => {
    if (!query.data) return;
    setInsuranceExporting(true);
    setInsuranceExportError('');
    try {
      const { downloadInsuranceRegistrationExcel } = await import('@/lib/insurance-registration-excel');
      await downloadInsuranceRegistrationExcel(query.data);
    } catch (error) {
      setInsuranceExportError(error instanceof Error ? error.message : 'НДШ Excel бэлтгэж чадсангүй. Дахин оролдоно уу.');
    } finally {
      setInsuranceExporting(false);
    }
  };
  const downloadExcel = async () => {
    if (!query.data || !shifts.data || !shiftPlans.data) return;
    setExporting(true);
    setExportError('');
    try {
      const { downloadEmployeeExcel } = await import('@/lib/employee-excel');
      await downloadEmployeeExcel(query.data, shifts.data, shiftPlans.data, shiftMonth);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Excel файл бэлтгэж чадсангүй. Дахин оролдоно уу.');
    } finally {
      setExporting(false);
    }
  };
  const deletion = useQueueDeletion();
  const qc = useQueryClient();
  const session = useGetAuthSession();
  const canEditEmployees = useCanEditMenu('/employees');
  const canImportInsurance = canEditEmployees;
  const [importOpen, setImportOpen] = useState(false);
  const [importResult, setImportResult] = useState<EmployeeInsuranceImportResult | null>(null);
  const [modal, setModal] = useState<{ open: boolean; employee?: Employee }>({ open: false });
  const [search, setSearch] = useState('');
  const [employeeTypeFilter, setEmployeeTypeFilter] = useState<'all' | 'office' | 'shift' | 'five_two'>('all');
  const [shiftFilter, setShiftFilter] = useState<'all' | 'unassigned' | `${number}`>('all');
  const employeeShiftIds = useMemo(() => {
    const result = new Map<number, Set<number>>();
    for (const plan of shiftPlans.data ?? []) {
      const assigned = result.get(plan.employeeId) ?? new Set<number>();
      assigned.add(plan.shiftId);
      result.set(plan.employeeId, assigned);
    }
    return result;
  }, [shiftPlans.data]);
  const employees = useMemo(() => (query.data ?? []).filter((employee) => {
    if (!`${employee.name} ${employee.role} ${employee.phone} ${employee.socialInsuranceProfile?.givenName ?? ''} ${employee.socialInsuranceProfile?.clanName ?? ''} ${employee.socialInsuranceProfile?.parentName ?? ''} ${employee.socialInsuranceProfile?.registrationNumber ?? ''}`.toLowerCase().includes(search.toLowerCase())) return false;
    if (employeeTypeFilter !== 'all' && employee.employeeType !== employeeTypeFilter) return false;
    if (employee.employeeType === EmployeeEmployeeType.shift && shiftFilter !== 'all') {
      const assigned = employeeShiftIds.get(employee.id);
      if (shiftFilter === 'unassigned') return !assigned?.size;
      return assigned?.has(Number(shiftFilter)) ?? false;
    }
    return true;
  }), [employeeShiftIds, employeeTypeFilter, query.data, search, shiftFilter]);
  const del = (employee: Employee) => { if (window.confirm(`${employee.name}-г устгах уу?`)) deletion.request(`/employees/${employee.id}`, `${employee.name} ажилтны бүртгэл`); };
  const officeEmployees = employees.filter((employee) => employee.employeeType === EmployeeEmployeeType.office);
  const shiftEmployees = employees.filter((employee) => employee.employeeType === EmployeeEmployeeType.shift);
  const fiveTwoEmployees = employees.filter((employee) => employee.employeeType === EmployeeEmployeeType.five_two);
  const employeeTable = (rows: Employee[]) => (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[850px] text-left">
        <thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground"><tr><th className="px-5 py-3 font-bold">Ажилтан</th><th className="px-5 py-3 font-bold whitespace-nowrap">Ажилд орсон огноо</th><th className="px-5 py-3 font-bold">Утас</th><th className="px-5 py-3 font-bold">Банкны данс</th><th className="px-5 py-3 font-bold">Төрөл</th><th className="px-5 py-3 font-bold">Цалин</th><th className="px-5 py-3 font-bold">НДШ-ийн цалин</th><th className="px-5 py-3 font-bold">Төлөв</th><th className="px-5 py-3 text-right font-bold">Үйлдэл</th></tr></thead>
        <tbody className="divide-y divide-border">{rows.map((employee) => <tr className="group transition-colors hover:bg-secondary/35" key={employee.id} data-testid={`row-employee-${employee.id}`}><td className="px-5 py-4"><div className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-xl bg-accent/30 text-xs font-bold text-foreground">{employee.name.slice(0, 1)}</span><div><p className="text-sm font-semibold">{employee.name}</p><p className="text-xs text-muted-foreground">{employee.role}</p>{(employee.socialInsuranceProfile?.givenName || employee.socialInsuranceProfile?.parentName || employee.socialInsuranceProfile?.registrationNumber || employee.socialInsuranceProfile?.clanName) && <p className="text-[10px] text-muted-foreground" data-testid={`text-employee-identity-${employee.id}`}>{[employee.socialInsuranceProfile?.clanName, employee.socialInsuranceProfile?.parentName, employee.socialInsuranceProfile?.givenName].filter(Boolean).join(' · ')}{employee.socialInsuranceProfile?.registrationNumber && <span className="ml-1 font-mono">{employee.socialInsuranceProfile.registrationNumber}</span>}</p>}</div></div></td>
          <td className="px-5 py-4 whitespace-nowrap text-sm text-muted-foreground" data-testid={`value-employee-joined-at-${employee.id}`}>{employee.joinedAt ? <time dateTime={employee.joinedAt}>{dateLabel(employee.joinedAt)}</time> : '—'}</td>
          <td className="px-5 py-4 text-sm text-muted-foreground">{employee.phone || '—'}</td><td className="px-5 py-4 whitespace-nowrap font-mono text-xs select-all" data-testid={`value-employee-bank-account-${employee.id}`}>{employee.bankAccountNumber || '—'}</td><td className="px-5 py-4 text-sm">{employee.employeeType === EmployeeEmployeeType.five_two ? '5/2' : employee.employeeType === EmployeeEmployeeType.office ? 'Оффис' : employee.salaryType === 'monthly' ? 'Ээлж (сарын)' : 'Ээлж (өдрийн)'}</td><td className="px-5 py-4"><p className="font-mono text-sm">{money(employee.baseSalary)}</p><p className="text-[10px] text-muted-foreground">{employee.salaryType === 'monthly' ? 'сарын' : 'өдрийн'}</p></td><td className="px-5 py-4 font-mono text-sm">{money(employee.socialInsuranceSalary)}</td><td className="px-5 py-4"><StatusPill value={employee.status} /></td><td className="px-5 py-4"><div className="flex justify-end gap-1"><button className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => setModal({ open: true, employee })} aria-label={`${employee.name} засах`} data-testid={`button-edit-employee-${employee.id}`}><Pencil className="size-4" /></button><button className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => del(employee)} aria-label={`${employee.name} устгах хүсэлт`} data-testid={`button-delete-employee-${employee.id}`}><Trash2 className="size-4" /></button></div></td></tr>)}</tbody>
      </table>
    </div>
  );
  return <div className="page-enter space-y-5">
    {canImportInsurance && importResult && <p role="status" className="rounded-xl border border-primary/30 bg-primary/5 px-4 py-2 text-sm" data-testid="status-employee-insurance-last-result">НДШ Excel: {importResult.updated} шинэчилсэн, {importResult.skipped} алгассан, {importResult.unchanged} өөрчлөлтгүй.</p>}
    {exportError && <p role="alert" className="text-sm text-destructive" data-testid="error-export-employees">{exportError}</p>}
    {canImportInsurance && insuranceExportError && <p role="alert" className="whitespace-pre-line text-sm text-destructive" data-testid="error-export-insurance-registration">{insuranceExportError}</p>}
    <section className="rounded-2xl border border-border bg-card p-3" data-testid="section-employee-toolbar">
      <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center">
        <div className="flex shrink-0 gap-1 rounded-xl bg-secondary/60 p-1" role="group" aria-label="Ажилтны төрлөөр шүүх">
          {([
            ['all', 'Бүгд', query.data?.length ?? 0],
            ['office', 'Оффис', (query.data ?? []).filter((employee) => employee.employeeType === EmployeeEmployeeType.office).length],
            ['shift', 'Ээлж', (query.data ?? []).filter((employee) => employee.employeeType === EmployeeEmployeeType.shift).length],
            ['five_two', '5/2', (query.data ?? []).filter((employee) => employee.employeeType === EmployeeEmployeeType.five_two).length],
          ] as const).map(([value, label, count]) => <Button key={value} type="button" size="sm" className="h-8 gap-1.5 px-2.5 text-xs" variant={employeeTypeFilter === value ? 'default' : 'ghost'} aria-pressed={employeeTypeFilter === value} onClick={() => setEmployeeTypeFilter(value)} data-testid={`button-employee-type-${value}`}>{label}<span className={employeeTypeFilter === value ? 'text-primary-foreground/75' : 'text-muted-foreground'}>{count}</span></Button>)}
        </div>
        <select aria-label="Ээлжээр шүүх" title="Ээлжээр шүүх" value={shiftFilter} onChange={(event) => setShiftFilter(event.target.value as typeof shiftFilter)} className="flex h-9 w-full shrink-0 rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary xl:w-[156px]" data-testid="select-employee-shift-filter"><option value="all">Бүх ээлж</option>{(shifts.data ?? []).map((shift) => <option key={shift.id} value={shift.id}>{shift.name} · {shift.startTime}–{shift.endTime}</option>)}<option value="unassigned">Ээлж оноогоогүй</option></select>
        <div className="relative min-w-0 flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Ажилтан хайх" value={search} onChange={(event) => setSearch(event.target.value)} className="h-9 pl-9" placeholder="Нэр, албан тушаал, утас" data-testid="input-search-employees" />
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {canImportInsurance && <Button type="button" variant="outline" size="icon" onClick={downloadInsuranceRegistration}
            disabled={insuranceExporting || query.isFetching || query.isError || !query.data?.length}
            aria-label={insuranceExporting ? 'НДШ Excel бэлтгэж байна' : 'НДШ-д бүртгэх Excel татах'} title="НДШ Excel татах"
            data-testid="button-export-insurance-registration">
            <Download className="size-4" />
          </Button>}
          <Button type="button" variant="outline" size="icon" onClick={downloadExcel}
            disabled={exporting || query.isFetching || shifts.isFetching || shiftPlans.isFetching || query.isError || shifts.isError || shiftPlans.isError || !query.data?.length || !shifts.data || !shiftPlans.data}
            aria-label={exporting ? 'Excel бэлтгэж байна' : 'Бүх ажилтны Excel татах'} title="Бүх ажилтан · Excel"
            data-testid="button-export-employees">
            <Download className="size-4" />
          </Button>
          {canImportInsurance && <Button type="button" variant="outline" size="icon" onClick={() => setImportOpen(true)} disabled={!query.data} aria-label="НДШ Excel уншуулах" title="НДШ Excel уншуулах" data-testid="button-import-employee-insurance"><FileSpreadsheet className="size-4" /></Button>}
          <Button type="button" size="sm" className="h-9 shrink-0 px-3" onClick={() => setModal({ open: true })} aria-label="Ажилтан нэмэх" title="Ажилтан нэмэх" data-testid="button-add-employee"><Plus className="size-4" /><span>Нэмэх</span></Button>
        </div>
      </div>
    </section>
    {query.isLoading || shiftPlans.isLoading || shifts.isLoading ? <section className="space-y-3 rounded-2xl border border-border bg-card p-5"><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /></section> : query.isError || shiftPlans.isError || shifts.isError ? <ErrorBlock onRetry={() => { query.refetch(); shiftPlans.refetch(); shifts.refetch(); }} /> : employees.length === 0 ? <section className="rounded-2xl border border-border bg-card"><EmptyState title="Ажилтан олдсонгүй" icon={UsersRound} /></section> : <>
      {(employeeTypeFilter === 'all' || employeeTypeFilter === 'office') && officeEmployees.length > 0 && <section className="overflow-hidden rounded-2xl border border-border bg-card"><div className="flex items-center justify-between border-b border-border px-5 py-4"><h2 className="font-bold">Оффис ажилтнууд</h2><span className="rounded-full bg-secondary px-3 py-1 font-mono text-xs font-bold">{officeEmployees.length}</span></div>{employeeTable(officeEmployees)}</section>}
      {(employeeTypeFilter === 'all' || employeeTypeFilter === 'shift') && shiftEmployees.length > 0 && <section className="overflow-hidden rounded-2xl border border-border bg-card"><div className="flex items-center justify-between border-b border-border px-5 py-4"><h2 className="font-bold">Ээлжийн ажилтнууд</h2><span className="rounded-full bg-secondary px-3 py-1 font-mono text-xs font-bold">{shiftEmployees.length}</span></div>{employeeTable(shiftEmployees)}</section>}
      {(employeeTypeFilter === 'all' || employeeTypeFilter === 'five_two') && fiveTwoEmployees.length > 0 && <section className="overflow-hidden rounded-2xl border border-border bg-card" data-testid="section-employees-five-two"><div className="flex items-center justify-between border-b border-border px-5 py-4"><div><h2 className="font-bold">5/2 ажилтнууд</h2><p className="text-[11px] text-muted-foreground">Даваа-Баасан ажиллана, сарын цалинг ажлын өдрөөр бодно.</p></div><span className="rounded-full bg-secondary px-3 py-1 font-mono text-xs font-bold">{fiveTwoEmployees.length}</span></div>{employeeTable(fiveTwoEmployees)}</section>}
    </>}
    {importOpen && canImportInsurance && <EmployeeInsuranceImport roster={query.data ?? []} onClose={() => setImportOpen(false)} onApplied={setImportResult} />}
    {modal.open && <EmployeeModal employee={modal.employee} onClose={() => setModal({ open: false })} />}
  </div>;
  /*
  return <div className="page-enter"><div className="mb-6 flex justify-end"><Button onClick={() => setModal({ open: true })} data-testid="button-add-employee"><Plus className="size-4" />Ажилтан нэмэх</Button></div><section className="overflow-hidden rounded-2xl border border-border bg-card"><div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between"><p className="text-sm font-bold">Бүх ажилтан <span className="ml-1 font-mono text-xs text-muted-foreground">{query.data?.length ?? 0}</span></p><div className="relative w-full sm:w-64"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" placeholder="Нэрээр хайх" data-testid="input-search-employees" /></div></div>{query.isLoading ? <div className="space-y-3 p-5"><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /></div> : query.isError ? <ErrorBlock onRetry={() => query.refetch()} /> : employees.length === 0 ? <EmptyState title="Ажилтан олдсонгүй" detail={search ? 'Хайлтын үгээ өөрчлөөд үзнэ үү.' : 'Эхний ажилтнаа бүртгэж эхлээрэй.'} icon={UsersRound} /> : <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left"><thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground"><tr><th className="px-5 py-3 font-bold">Ажилтан</th><th className="px-5 py-3 font-bold">Утас</th><th className="px-5 py-3 font-bold">Ажилтны төрөл</th><th className="px-5 py-3 font-bold">Цалин</th><th className="px-5 py-3 font-bold">НДШ-ийн цалин</th><th className="px-5 py-3 font-bold">Төлөв</th><th className="px-5 py-3 text-right font-bold">Үйлдэл</th></tr></thead><tbody className="divide-y divide-border">{employees.map((employee) => <tr className="group transition-colors hover:bg-secondary/35" key={employee.id} data-testid={`row-employee-${employee.id}`}><td className="px-5 py-4"><div className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-xl bg-accent/30 text-xs font-bold text-foreground">{employee.name.slice(0, 1)}</span><div><p className="text-sm font-semibold">{employee.name}</p><p className="text-xs text-muted-foreground">{employee.role}</p></div></div></td><td className="px-5 py-4 text-sm text-muted-foreground">{employee.phone || '—'}</td><td className="px-5 py-4 text-sm">{employee.employeeType === EmployeeEmployeeType.five_two ? '5/2' : employee.employeeType === EmployeeEmployeeType.office ? 'Оффис' : employee.salaryType === 'monthly' ? 'Ээлж (сарын)' : 'Ээлж (өдрийн)'}</td><td className="px-5 py-4"><p className="font-mono text-sm">{money(employee.baseSalary)}</p><p className="text-[10px] text-muted-foreground">{employee.salaryType === 'monthly' ? 'сарын' : 'өдрийн'}</p></td><td className="px-5 py-4 font-mono text-sm">{money(employee.socialInsuranceSalary)}</td><td className="px-5 py-4"><StatusPill value={employee.status} /></td><td className="px-5 py-4"><div className="flex justify-end gap-1"><button className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => setModal({ open: true, employee })} aria-label={`${employee.name} засах`} data-testid={`button-edit-employee-${employee.id}`}><Pencil className="size-4" /></button><button className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => del(employee)} aria-label={`${employee.name} устгах хүсэлт`} data-testid={`button-delete-employee-${employee.id}`}><Trash2 className="size-4" /></button></div></td></tr>)}</tbody></table></div>}</section>{modal.open && <EmployeeModal employee={modal.employee} onClose={() => setModal({ open: false })} />}</div>;
}

  */
}

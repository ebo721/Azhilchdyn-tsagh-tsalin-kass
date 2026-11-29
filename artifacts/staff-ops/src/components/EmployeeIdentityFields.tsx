import { useFormContext, type FieldPath, type FieldValues } from 'react-hook-form';
import type { SocialInsuranceProfile } from '@workspace/api-client-react';
import { IdCard } from 'lucide-react';
import { normalizeEmployeePhone, normalizeEmployeeRegistration } from '@workspace/api-zod/employee-identity';

export type EmployeeIdentityFormValues = { phone: string; identityReviewed: boolean; socialInsuranceProfile: SocialInsuranceProfile };

const inputClass = 'mt-1 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/15 aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-2 aria-[invalid=true]:ring-destructive/15';

function errorAt(errors: Record<string, unknown>, path: string): string | undefined {
  let node: unknown = errors;
  for (const key of path.split('.')) node = node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined;
  const message = node && typeof node === 'object' ? (node as { message?: unknown }).message : undefined;
  return typeof message === 'string' ? message : undefined;
}

type FieldProps = { path: string; label: string; required?: boolean; optionalNote?: string; testId: string; placeholder?: string; maxLength: number; hint?: string; inputMode?: 'numeric' | 'email' | 'text'; type?: string; autoComplete?: string; className?: string; mono?: boolean };

function Field({ path, label, required, optionalNote, testId, placeholder, maxLength, hint, inputMode, type = 'text', autoComplete, className, mono }: FieldProps) {
  const { register, formState } = useFormContext<FieldValues>();
  const error = errorAt(formState.errors as Record<string, unknown>, path);
  const id = `employee-field-${path.replace(/\./g, '-')}`;
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return <div className={`text-xs ${className ?? ''}`}>
    <label htmlFor={id} className="flex items-baseline gap-1 font-semibold">
      {label}{required && <span className="text-destructive" aria-hidden="true">*</span>}
      {optionalNote && <span className="font-normal text-muted-foreground">({optionalNote})</span>}
    </label>
    <input id={id} type={type} inputMode={inputMode} autoComplete={autoComplete} maxLength={maxLength} placeholder={placeholder} spellCheck={false}
      aria-required={required || undefined} aria-invalid={error ? true : undefined} aria-describedby={describedBy}
      className={`${inputClass} ${mono ? 'font-mono tracking-wide' : ''}`}
      {...register(path as FieldPath<FieldValues>, {
        required: required ? `${label} оруулна уу.` : false,
        setValueAs: (value: string) => path === 'phone' ? normalizeEmployeePhone(value)
          : path === 'socialInsuranceProfile.registrationNumber' ? normalizeEmployeeRegistration(value) : value.trim(),
        validate: (value: string) => {
          if (required && !value?.trim()) return `${label} оруулна уу.`;
          if (path === 'phone' && !/^[0-9]{8}$/.test(value)) return 'Утасны дугаар 8 цифр байх ёстой.';
          if (path === 'socialInsuranceProfile.registrationNumber' && !/^[А-ЯӨҮЁ]{2}[0-9]{8}$/u.test(value)) return 'Регистр 2 кирилл үсэг, 8 цифр байх ёстой.';
          return true;
        },
      })} data-testid={testId} />
    {error ? <p id={`${id}-error`} role="alert" className="mt-1 text-[11px] font-medium text-destructive" data-testid={`error-${testId}`}>{error}</p>
      : hint ? <p id={`${id}-hint`} className="mt-1 text-[11px] text-muted-foreground">{hint}</p> : null}
  </div>;
}

export function EmployeeIdentityFields({ legacyLabel, missingGivenName, needsReview }: { legacyLabel?: string; missingGivenName: boolean; needsReview: boolean }) {
  const { register, formState } = useFormContext<FieldValues>();
  const reviewError = errorAt(formState.errors as Record<string, unknown>, 'identityReviewed');
  return <section className="rounded-xl border border-border bg-card" data-testid="section-employee-identity">
    <header className="flex items-start gap-3 border-b border-border bg-secondary/35 px-4 py-3">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><IdCard className="size-4" /></span>
      <div className="min-w-0">
        <h3 className="text-sm font-bold">Хувийн мэдээлэл</h3>
        <p className="text-[11px] text-muted-foreground">Цалин, ирц, НДШ тайланд нэг л бүртгэл ашиглана. <span className="text-destructive">*</span> заавал.</p>
      </div>
    </header>
    <div className="space-y-4 p-4">
      {legacyLabel !== undefined && <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-dashed border-border bg-background/60 px-3 py-2 text-[11px]" data-testid="text-employee-legacy-label">
        <span className="text-muted-foreground">Жагсаалтад харагдах нэр:</span>
        <span className="font-semibold">{legacyLabel}</span>
        <span className="text-muted-foreground">· өөрчлөгдөхгүй</span>
      </div>}
      {missingGivenName && <p role="status" className="rounded-lg border border-accent/60 bg-accent/15 px-3 py-2 text-[11px] font-medium" data-testid="message-employee-missing-given-name">Албан ёсны нэр бүртгэгдээгүй байна. Иргэний үнэмлэхийн дагуу «Нэр» талбарыг бөглөнө үү.</p>}
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <Field path="socialInsuranceProfile.clanName" label="Ургийн овог" optionalNote="заавал биш" testId="input-employee-insurance-clanName" maxLength={100} autoComplete="off" />
        <Field path="socialInsuranceProfile.parentName" label="Эцэг/эхийн нэр" optionalNote="заавал биш" testId="input-employee-insurance-parentName" maxLength={100} autoComplete="off" />
        <Field path="socialInsuranceProfile.givenName" label="Нэр" required testId="input-employee-name" maxLength={100} autoComplete="off" />
        <Field path="socialInsuranceProfile.registrationNumber" label="Регистрийн дугаар" required testId="input-employee-insurance-registrationNumber" maxLength={12} placeholder="УБ12345678" hint="2 кирилл үсэг, 8 цифр" mono />
        <Field path="phone" label="Утас" required testId="input-employee-phone" maxLength={10} inputMode="numeric" type="tel" autoComplete="tel" placeholder="99112233" hint="8 цифр" mono />
        <Field path="socialInsuranceProfile.email" label="Цахим шуудан" optionalNote="заавал биш" testId="input-employee-insurance-email" maxLength={200} type="email" inputMode="email" autoComplete="email" />
      </div>
      <details className="group rounded-lg border border-border" data-testid="section-employee-insurance-profile">
        <summary className="cursor-pointer select-none px-3 py-2 text-xs font-semibold text-muted-foreground hover:text-foreground">НДШ тайлангийн код, иргэншил</summary>
        <div className="grid gap-x-4 gap-y-3 border-t border-border p-3 sm:grid-cols-3">
          <Field path="socialInsuranceProfile.insuranceTypeCode" label="Даатгуулагчийн төрөл" testId="input-employee-insurance-insuranceTypeCode" maxLength={20} placeholder="01001" hint="5 оронтой код" mono />
          <Field path="socialInsuranceProfile.occupationCode" label="Ажил мэргэжлийн код" testId="input-employee-insurance-occupationCode" maxLength={30} placeholder="0000-00" mono />
          <Field path="socialInsuranceProfile.citizenship" label="Иргэншил" testId="input-employee-insurance-citizenship" maxLength={100} placeholder="Монгол" />
        </div>
      </details>
      {needsReview && <label className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs" data-testid="section-employee-identity-review">
        <input type="checkbox" className="mt-0.5 size-4 accent-primary" aria-invalid={reviewError ? true : undefined} aria-describedby={reviewError ? 'employee-identity-review-error' : undefined} {...register('identityReviewed')} data-testid="checkbox-employee-identity-reviewed" />
        <span><span className="block font-semibold">Нэр жагсаалтын нэртэй таарахгүй байна. Зөв гэдгийг шалгасан.</span>
          <span className="mt-0.5 block text-[11px] text-muted-foreground">«{legacyLabel}» болон оруулсан албан ёсны нэр өөр хүн биш эсэхийг баталгаажуулна уу.</span>
          {reviewError && <span id="employee-identity-review-error" role="alert" className="mt-1 block text-[11px] font-medium text-destructive">{reviewError}</span>}</span>
      </label>}
    </div>
  </section>;
}

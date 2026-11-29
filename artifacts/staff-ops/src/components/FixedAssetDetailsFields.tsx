import { useState } from 'react';
import { useListEmployees, type FixedAssetDetailsInput } from '@workspace/api-client-react';
import { money } from '@/lib/app-shared';

export function FixedAssetDetailsFields({ value, onChange, totalAmount, assetCode, requireBasics = false }: {
  value: FixedAssetDetailsInput;
  onChange: (value: FixedAssetDetailsInput) => void;
  totalAmount: number;
  assetCode?: string;
  requireBasics?: boolean;
}) {
  const employees = useListEmployees();
  const [search, setSearch] = useState('');
  const set = (update: Partial<FixedAssetDetailsInput>) => onChange({ ...value, ...update });
  const inputClass = 'mt-1 h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm';
  const enabled = value.depreciationEnabled === true;
  const selected = (employees.data ?? []).find(employee => employee.id === value.responsibleEmployeeId);
  const matches = (employees.data ?? []).filter(employee => employee.id === value.responsibleEmployeeId
    || employee.name.toLocaleLowerCase('mn').includes(search.trim().toLocaleLowerCase('mn')));
  const monthly = enabled && value.usefulLifeMonths && totalAmount > (value.salvageValue ?? 0)
    ? (totalAmount - (value.salvageValue ?? 0)) / value.usefulLifeMonths : null;
  return <fieldset className="min-w-0 space-y-3 rounded-xl border border-border p-3" data-testid="fixed-asset-details-fields">
    <legend className="px-1 text-xs font-bold">Хөрөнгийн дэлгэрэнгүй</legend>
    <p className="text-xs text-muted-foreground" data-testid="fixed-asset-code">Хөрөнгийн код: {assetCode || 'Хадгалахад автоматаар үүснэ'}</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="min-w-0 text-xs font-semibold">Ангилал
        <select required={requireBasics} value={value.category ?? ''} onChange={e => set({ category: e.target.value })}
          className={inputClass} data-testid="select-fixed-asset-category">
          <option value="">Сонгох</option>
          {Array.from(new Set(['Тоног төхөөрөмж', 'Тавилга', 'Компьютер', 'Тээврийн хэрэгсэл', 'Барилга', 'Бусад', ...(value.category ? [value.category] : [])]))
            .map(category => <option key={category} value={category}>{category}</option>)}
        </select>
      </label>
      <label className="min-w-0 text-xs font-semibold">Ашиглалтад орсон огноо
        <input type="date" required={requireBasics || enabled} value={value.commissionedAt ?? ''} className={inputClass}
          data-testid="input-fixed-asset-commissioned-at" onChange={e => set({ commissionedAt: e.target.value || null })} />
      </label>
      <label className="min-w-0 text-xs font-semibold">Байршил
        <input maxLength={200} value={value.location ?? ''} className={inputClass}
          data-testid="input-fixed-asset-location" onChange={e => set({ location: e.target.value })} />
      </label>
      <div className="min-w-0 space-y-1 text-xs">
        <label className="font-semibold">Хариуцагч ажилтан
          <input aria-label="Хариуцагч ажилтан хайх" value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Нэрээр хайх" className={inputClass} data-testid="input-fixed-asset-responsible-search" />
        </label>
        <select aria-label="Хариуцагч ажилтан сонгох" className={inputClass} value={value.responsibleEmployeeId ?? ''}
          data-testid="select-fixed-asset-responsible"
          onChange={e => set({ responsibleEmployeeId: e.target.value ? Number(e.target.value) : null })}>
          <option value="">Хариуцагчгүй</option>
          {value.responsibleEmployeeId && !selected && <option value={value.responsibleEmployeeId}>{value.responsibleName || 'Хадгалсан хариуцагч'}</option>}
          {matches.map(employee => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
        </select>
        {employees.isError && <button type="button" className="text-destructive underline" onClick={() => void employees.refetch()}>Ажилтны жагсаалт татагдсангүй. Дахин оролдох</button>}
        {value.responsibleName && <p className="text-muted-foreground">Бүртгэсэн нэр: {value.responsibleName}</p>}
      </div>
    </div>
    <label className="flex items-center gap-2 text-xs font-bold">
      <input type="checkbox" checked={enabled} data-testid="checkbox-fixed-asset-depreciation" onChange={e => {
        set(e.target.checked
          ? { depreciationEnabled: true, depreciationStartMonth: value.depreciationStartMonth ?? value.commissionedAt?.slice(0, 7) ?? null, salvageValue: value.salvageValue ?? 0 }
          : { depreciationEnabled: false, usefulLifeMonths: null, depreciationStartMonth: null, salvageValue: 0 });
      }} />Элэгдэл тооцох
    </label>
    {enabled && <div className="grid gap-3 sm:grid-cols-3">
      <label className="min-w-0 text-xs font-semibold">Ашиглах хугацаа, сар
        <input type="number" min="1" max="1200" step="1" required value={value.usefulLifeMonths ?? ''} className={inputClass}
          data-testid="input-fixed-asset-useful-life" onChange={e => set({ usefulLifeMonths: e.target.value ? Number(e.target.value) : null })} />
      </label>
      <label className="min-w-0 text-xs font-semibold">Элэгдэл эхлэх сар
        <input type="month" min={value.commissionedAt?.slice(0, 7)} required value={value.depreciationStartMonth ?? ''} className={inputClass}
          data-testid="input-fixed-asset-depreciation-start" onChange={e => set({ depreciationStartMonth: e.target.value || null })} />
      </label>
      <label className="min-w-0 text-xs font-semibold">Эцсийн үлдэх үнэ
        <input type="number" min="0" max={totalAmount > 0 ? totalAmount - 0.01 : 0} step="0.01" required value={value.salvageValue ?? 0} className={inputClass}
          data-testid="input-fixed-asset-salvage" onChange={e => set({ salvageValue: Number(e.target.value) })} />
      </label>
      <p className="text-xs text-muted-foreground sm:col-span-3">Арга: шулуун шугамын. Төлөвлөсөн сарын элэгдэл: <strong data-testid="value-fixed-asset-monthly-depreciation">{monthly === null ? '—' : money(monthly)}</strong></p>
    </div>}
    <p className="text-xs">Балансын үлдэгдэл өртөг: <strong data-testid="value-fixed-asset-book-value">{money(Number.isFinite(totalAmount) ? totalAmount : 0)}</strong></p>
    <p className="text-[11px] text-muted-foreground">Энд элэгдлийн тохиргоог хадгална. Сарын элэгдэл бодож журналдах үйлдэл хараахан хийгдэхгүй тул үлдэгдэл өртөг нь анхны өртөгтэй тэнцүү байна.</p>
  </fieldset>;
}

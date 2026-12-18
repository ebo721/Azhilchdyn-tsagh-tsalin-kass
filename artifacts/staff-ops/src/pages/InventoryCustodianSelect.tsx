import { useEffect, useRef } from 'react';
import { getListInventoryCustodiansQueryKey, useListInventoryCustodians } from '@workspace/api-client-react';

export function InventoryCustodianSelect({ value, onChange, isNew, savedId, savedName, testId }: {
  value: string;
  onChange: (value: string) => void;
  isNew: boolean;
  savedId?: number | null;
  savedName?: string | null;
  testId: string;
}) {
  const custodians = useListInventoryCustodians({ query: { queryKey: getListInventoryCustodiansQueryKey(), refetchOnMount: 'always', staleTime: 0 } });
  const list = custodians.data ?? [];
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const defaulted = useRef(false);
  useEffect(() => {
    if (!isNew || defaulted.current || value || !custodians.data) return;
    if (custodians.data.length === 1) { defaulted.current = true; onChangeRef.current(String(custodians.data[0].id)); }
  }, [isNew, value, custodians.data]);
  const cls = 'mt-1 h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary';
  const savedActive = !isNew && savedId != null && savedName ? savedId : null;
  const savedMissing = savedActive !== null && !list.some((c) => c.id === savedId);
  const legacy = !isNew && savedId == null && !!savedName;
  return <div className="block space-y-1 text-xs font-semibold" data-testid={`${testId}-field`}>
    <label className="block">Хариуцагч
      {custodians.isLoading ? <div className="mt-1 h-9 animate-pulse rounded-lg bg-secondary" data-testid={`${testId}-loading`} /> : custodians.isError ? <div className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive" data-testid={`${testId}-error`}><span>Хариуцагчийн жагсаалтыг ачаалж чадсангүй.</span><button type="button" className="font-bold underline" onClick={() => custodians.refetch()} data-testid={`${testId}-retry`}>Дахин оролдох</button></div>
      : <>
        <select className={cls} aria-label="Хариуцагч" value={value} onChange={(event) => onChange(event.target.value)} data-testid={testId}>
          <option value="">{isNew ? 'Сонгох' : savedName ? `Өөрчлөхгүй (${savedName})` : 'Сонгоогүй'}</option>
          {savedMissing && <option value={String(savedId)}>{savedName}</option>}
          {list.map((c) => <option value={String(c.id)} key={c.id}>{c.id === savedActive ? savedName : c.name}</option>)}
        </select>
        {legacy && <span className="mt-1 block font-normal text-muted-foreground" data-testid={`${testId}-legacy`}>Хуучин бүртгэл: {savedName}. Хоосон орхивол өөрчлөгдөхгүй.</span>}
      </>}
    </label>
    {!custodians.isLoading && !custodians.isError && !list.length && !savedMissing && <p className="font-normal text-muted-foreground" data-testid={`${testId}-empty`}>Хариуцагч тохируулаагүй байна. Админ: Тохиргоо → Хэрэглэгч хэсэгт агуулахын хэрэглэгчид ажилтан сонгоно уу.</p>}
  </div>;
}

import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { useQueryClient } from '@tanstack/react-query';
import {
  getListFixedAssetsQueryKey, getListInventoryPurchasesQueryKey, getListJournalPayablesQueryKey, getListJournalReceivablesQueryKey,
  useCreateEmployeePayable, useCreateEmployeeReceivable, useListChartOfAccounts, useListEmployees, useListFixedAssets, useListInventoryPurchases,
  type FixedAssetDetailsInput, type JournalPayable, type JournalReceivable,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { LoadingBlock, Modal } from '@/components/ui-primitives';
import { FixedAssetDetailsFields } from '@/components/FixedAssetDetailsFields';
import { money } from '@/lib/app-shared';

export type ArApKind = 'receivables' | 'payables';
export type SavedArAp = JournalReceivable | JournalPayable;

const cls = 'h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary';
const labelCls = 'block space-y-1.5 text-xs font-semibold';

function serverMessage(error: unknown): string {
  const e = error as { data?: { error?: string } | null } | null;
  const detail = typeof e?.data?.error === 'string' ? e.data.error : '';
  return `Хадгалах боломжгүй байна.${detail ? ` ${detail}` : ''} Оруулсан утгууд хэвээр байна, дахин оролдож болно.`;
}

export function EmployeeArApForm({ kind, onClose, onSaved }: { kind: ArApKind; onClose: () => void; onSaved: (row: SavedArAp) => void }) {
  const receivable = kind === 'receivables';
  const qc = useQueryClient();
  const createReceivable = useCreateEmployeeReceivable();
  const createPayable = useCreateEmployeePayable();
  const employees = useListEmployees();
  const accounts = useListChartOfAccounts();
  const fixedAssets = useListFixedAssets({ query: { queryKey: getListFixedAssetsQueryKey(), enabled: !receivable } });
  const [search, setSearch] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [date, setDate] = useState(() => format(new Date(), 'yyyy-MM-dd'));
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [counterId, setCounterId] = useState('');
  const [assetMode, setAssetMode] = useState<'new' | 'existing'>('new');
  const [selectedAssetId, setSelectedAssetId] = useState('');
  const [assetName, setAssetName] = useState('');
  const [assetQuantity, setAssetQuantity] = useState('1');
  const [assetUnitPrice, setAssetUnitPrice] = useState('');
  const [assetDetails, setAssetDetails] = useState<FixedAssetDetailsInput>({ depreciationEnabled: false });
  const [selectedPurchaseIds, setSelectedPurchaseIds] = useState<number[]>([]);
  const [purchaseSearch, setPurchaseSearch] = useState('');
  const [touched, setTouched] = useState(false);

  const active = createReceivable.isPending || createPayable.isPending;
  const failed = receivable ? createReceivable.isError : createPayable.isError;
  const serverError = receivable ? createReceivable.error : createPayable.error;

  const q = search.trim().toLocaleLowerCase('mn-MN');
  const options = useMemo(() => (employees.data ?? [])
    .filter((e) => e.status === 'active' && (!q || e.name.toLocaleLowerCase('mn-MN').includes(q) || String(e.id) === employeeId))
    .sort((a, b) => a.name.localeCompare(b.name, 'mn')), [employees.data, q, employeeId]);
  const counters = useMemo(() => (accounts.data ?? [])
    .filter((a) => a.isActive && a.code !== '1200' && a.code !== '2000')
    .sort((a, b) => a.code.localeCompare(b.code)), [accounts.data]);
  const selectedCounter = useMemo(
    () => counters.find((a) => String(a.id) === counterId) ?? null,
    [counters, counterId],
  );
  const needsFixedAsset = !receivable && selectedCounter?.code === '1800';
  const inventoryMaterialType = !receivable && selectedCounter?.code === '1500'
    ? 'food' as const
    : !receivable && selectedCounter?.code === '1510'
      ? 'supply' as const
      : null;
  const needsInventoryPurchases = inventoryMaterialType !== null;
  const inventoryPurchases = useListInventoryPurchases(undefined, {
    query: {
      queryKey: getListInventoryPurchasesQueryKey(),
      enabled: needsInventoryPurchases,
    },
  });
  const linkablePurchases = useMemo(() => (inventoryPurchases.data ?? [])
    .filter((p) => p.materialType === inventoryMaterialType && !p.paid && (p.paymentAmount ?? 0) === 0 && (p.payableId ?? null) === null && p.paymentGroupBankTransactionId === null && !p.bankConnection && !(p.receivableSettlements?.length))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id), [inventoryPurchases.data, inventoryMaterialType]);
  const purchaseQuery = purchaseSearch.trim().toLocaleLowerCase('mn-MN');
  const filteredPurchases = useMemo(() => linkablePurchases.filter((p) => !purchaseQuery
    || p.supplierName.toLocaleLowerCase('mn-MN').includes(purchaseQuery)
    || p.documentNumber.toLocaleLowerCase('mn-MN').includes(purchaseQuery)
    || selectedPurchaseIds.includes(p.id)), [linkablePurchases, purchaseQuery, selectedPurchaseIds]);
  const selectedPurchases = useMemo(
    () => linkablePurchases.filter((p) => selectedPurchaseIds.includes(p.id)),
    [linkablePurchases, selectedPurchaseIds],
  );
  const selectedPurchasesTotal = useMemo(
    () => Math.round(selectedPurchases.reduce((sum, p) => sum + Math.round(p.totalAmount * 100), 0)) / 100,
    [selectedPurchases],
  );
  const latestSelectedPurchaseDate = useMemo(
    () => selectedPurchases.reduce((max, p) => (p.date > max ? p.date : max), ''),
    [selectedPurchases],
  );
  const linkableAssets = useMemo(() => (fixedAssets.data ?? [])
    .filter((a) => !a.purchased && a.bankTransactionId === null && (a.payableId ?? null) === null)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id), [fixedAssets.data]);
  const selectedAsset = useMemo(
    () => linkableAssets.find((a) => String(a.id) === selectedAssetId) ?? null,
    [linkableAssets, selectedAssetId],
  );
  const assetQtyNum = Number(assetQuantity);
  const assetUnitPriceOk = /^\d+(\.\d{1,2})?$/.test(assetUnitPrice.trim()) && Number(assetUnitPrice) >= 0.01 && Number(assetUnitPrice) <= 999999999999.99;
  const assetTotal = assetUnitPriceOk && Number.isInteger(assetQtyNum) && assetQtyNum >= 1
    ? Math.round(Number(assetUnitPrice) * assetQtyNum * 100) / 100
    : 0;

  const amountOk = /^\d+(\.\d{1,2})?$/.test(amount.trim()) && Number(amount) >= 0.01 && Number(amount) <= 999999999999.99;
  const assetError = !needsFixedAsset ? ''
    : assetMode === 'existing'
      ? !selectedAsset ? 'Холбох эд хөрөнгө сонгоно уу.'
        : amountOk && Math.round(selectedAsset.totalAmount * 100) !== Math.round(Number(amount) * 100)
          ? `Сонгосон хөрөнгийн нийт дүн (${money(selectedAsset.totalAmount)}) өглөгийн дүнтэй таарах ёстой.`
          : /^\d{4}-\d{2}-\d{2}$/.test(date) && selectedAsset.date > date
            ? `Өглөгийн огноо хөрөнгийн огнооноос (${selectedAsset.date}) өмнө байж болохгүй.`
            : ''
      : !assetName.trim() ? 'Хөрөнгийн нэр оруулна уу.'
        : !Number.isInteger(assetQtyNum) || assetQtyNum < 1 ? 'Тоо ширхэг 1-ээс дээш бүхэл тоо байна.'
          : !assetUnitPriceOk ? 'Нэгж үнэ зөв оруулна уу.'
            : amountOk && Math.round(assetTotal * 100) !== Math.round(Number(amount) * 100)
              ? `Хөрөнгийн нийт дүн (${money(assetTotal)}) өглөгийн дүнтэй таарах ёстой.`
              : '';
  const purchaseError = !needsInventoryPurchases ? ''
    : selectedPurchases.length === 0 ? 'Холбох 1 буюу түүнээс дээш бараа материалын худалдан авалт сонгоно уу.'
      : amountOk && Math.round(selectedPurchasesTotal * 100) !== Math.round(Number(amount) * 100)
        ? `Сонгосон худалдан авалтуудын нийт дүн (${money(selectedPurchasesTotal)}) өглөгийн дүнтэй таарах ёстой.`
        : /^\d{4}-\d{2}-\d{2}$/.test(date) && latestSelectedPurchaseDate > date
          ? `Өглөгийн огноо худалдан авалтын огнооноос (${latestSelectedPurchaseDate}) өмнө байж болохгүй.`
          : '';
  const errors = {
    employee: !employeeId ? 'Ажилтан сонгоно уу.' : '',
    date: !/^\d{4}-\d{2}-\d{2}$/.test(date) ? 'Огноо сонгоно уу.' : '',
    amount: !amount.trim() ? 'Дүн оруулна уу.' : amountOk ? '' : 'Дүн 0-ээс их, хамгийн ихдээ 2 орны бутархайтай, 999,999,999,999.99-аас хэтрэхгүй байх ёстой.',
    description: !description.trim() ? 'Тайлбар заавал бөглөнө.' : description.length > 500 ? 'Тайлбар 500 тэмдэгтээс хэтрэхгүй.' : '',
    counter: !counterId ? 'Харьцсан дансаа сонгоно уу.' : '',
    asset: assetError,
    purchases: purchaseError,
  };
  const valid = Object.values(errors).every((v) => !v);
  const loadFailed = employees.isError || accounts.isError;
  const loading = employees.isLoading || accounts.isLoading;

  const done = (row: SavedArAp) => {
    const key = kind === 'receivables' ? getListJournalReceivablesQueryKey({ status: 'all' }) : getListJournalPayablesQueryKey({ status: 'all' });
    qc.setQueryData<SavedArAp[]>(key, (cur) => cur ? [row, ...cur.filter((r) => r.id !== row.id)] : cur);
    void qc.invalidateQueries({ queryKey: [kind === 'receivables' ? '/api/journal/receivables' : '/api/journal/payables'] });
    void qc.invalidateQueries({ predicate: (query) => typeof query.queryKey[0] === 'string' && (query.queryKey[0] as string).startsWith('/api/journal') });
    if (needsFixedAsset) {
      void qc.invalidateQueries({ queryKey: getListFixedAssetsQueryKey() });
    }
    if (needsInventoryPurchases) {
      void qc.invalidateQueries({ predicate: (query) => typeof query.queryKey[0] === 'string' && (query.queryKey[0] as string).startsWith('/api/inventory/purchases') });
    }
    onSaved(row);
  };

  const togglePurchase = (purchaseId: number) => {
    const nextIds = selectedPurchaseIds.includes(purchaseId)
      ? selectedPurchaseIds.filter((id) => id !== purchaseId)
      : [...selectedPurchaseIds, purchaseId];
    setSelectedPurchaseIds(nextIds);
    const chosen = linkablePurchases.filter((p) => nextIds.includes(p.id));
    if (chosen.length > 0) {
      const nextTotal = Math.round(chosen.reduce((sum, p) => sum + Math.round(p.totalAmount * 100), 0)) / 100;
      setAmount(String(nextTotal));
      const maxDate = chosen.reduce((max, p) => (p.date > max ? p.date : max), '');
      if (date < maxDate) setDate(maxDate);
      if (!description.trim()) {
        setDescription(chosen.length === 1 ? `${chosen[0].supplierName} (${chosen[0].documentNumber})` : `${selectedCounter?.name ?? 'Бараа материал'} (${chosen.length} баримт)`);
      }
    }
  };

  const syncAmountFromNewAsset = (nextUnitPrice: string, nextQty: string) => {
    const u = Number(nextUnitPrice);
    const qNum = Number(nextQty);
    if (Number.isFinite(u) && u > 0 && Number.isInteger(qNum) && qNum >= 1) {
      setAmount(String(Math.round(u * qNum * 100) / 100));
    }
  };

  const save = () => {
    setTouched(true);
    if (!valid || active) return;
    const base = { employeeId: Number(employeeId), date, amount: Number(Number(amount).toFixed(2)), description: description.trim(), counterAccountId: Number(counterId) };
    if (receivable) {
      createReceivable.mutate({ data: base }, { onSuccess: done });
      return;
    }
    const payload = needsFixedAsset
      ? assetMode === 'existing'
        ? { ...base, fixedAssetId: Number(selectedAssetId) }
        : {
            ...base,
            fixedAsset: {
              name: assetName.trim(),
              unitPrice: Number(Number(assetUnitPrice).toFixed(2)),
              quantity: assetQtyNum,
              details: assetDetails,
            },
          }
      : needsInventoryPurchases
        ? { ...base, inventoryPurchaseIds: selectedPurchaseIds }
        : base;
    createPayable.mutate({ data: payload }, { onSuccess: done });
  };

  const err = (m: string) => touched && m ? <span className="block font-normal text-destructive">{m}</span> : null;
  const debit = receivable ? '1200 Авлага' : 'Сонгосон данс';
  const credit = receivable ? 'Сонгосон данс' : '2000 Өглөг';

  return (
    <Modal
      title={receivable ? 'Ажилтны авлага бүртгэх' : 'Ажилтны өглөг бүртгэх'}
      detail="Ажилтан тус бүрээр тусад нь бүртгэнэ. Журналын бичилт автоматаар үүснэ."
      onClose={() => { if (!active) onClose(); }}
    >
      <form className="space-y-4" noValidate onSubmit={(event) => { event.preventDefault(); save(); }}>
        {loading ? <LoadingBlock className="h-40" /> : loadFailed ? (
          <div className="flex items-center justify-between rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" data-testid="status-ar-ap-form-load-error">
            <span>Ажилтан, дансны жагсаалтыг ачаалж чадсангүй.</span>
            <button type="button" className="font-bold underline" onClick={() => { void employees.refetch(); void accounts.refetch(); }} data-testid="button-retry-ar-ap-form">Дахин оролдох</button>
          </div>
        ) : (
          <>
            <div className="space-y-1.5 text-xs font-semibold">
              <label htmlFor="ar-ap-employee-search">Ажилтан</label>
              <Input id="ar-ap-employee-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ажилтны нэрээр хайх" disabled={active} data-testid="input-ar-ap-employee-search" />
              <select aria-label="Ажилтан сонгох" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} disabled={active} className={cls} data-testid="select-ar-ap-employee">
                <option value="">Ажилтан сонгоно уу</option>
                {options.map((e) => <option key={e.id} value={e.id}>{e.name} - {e.role}</option>)}
              </select>
              {options.length === 0 && <span className="block font-normal text-muted-foreground" data-testid="text-ar-ap-employee-empty">Идэвхтэй ажилтан олдсонгүй.</span>}
              {err(errors.employee)}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={labelCls}>Огноо<Input type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={active} data-testid="input-ar-ap-date" />{err(errors.date)}</label>
              <label className={labelCls}>Дүн (₮)<Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" disabled={active} data-testid="input-ar-ap-amount" />{err(errors.amount)}</label>
            </div>
            <label className={labelCls}>Тайлбар<Input value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} disabled={active} data-testid="input-ar-ap-description" />{err(errors.description)}</label>
            <label className={labelCls}>Харьцсан данс
              <select value={counterId} onChange={(e) => {
                const nextId = e.target.value;
                setCounterId(nextId);
                setSelectedPurchaseIds([]);
                setPurchaseSearch('');
                const nextAcc = counters.find((a) => String(a.id) === nextId);
                if (!receivable && nextAcc?.code === '1800') {
                  if (!assetName && description.trim()) setAssetName(description.trim());
                  if (!assetUnitPrice && amountOk && assetQtyNum === 1) setAssetUnitPrice(amount.trim());
                }
              }} disabled={active} className={cls} data-testid="select-ar-ap-counter-account">
                <option value="">Данс сонгоно уу</option>
                {counters.map((a) => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}
              </select>
              {err(errors.counter)}
            </label>
            {needsFixedAsset && (
              <div className="space-y-3 rounded-xl border border-border bg-secondary/30 p-3" data-testid="section-payable-fixed-asset">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold">Холбох үндсэн хөрөнгө</span>
                  <div className="flex gap-1.5">
                    <Button type="button" size="sm" variant={assetMode === 'new' ? 'default' : 'outline'} disabled={active} onClick={() => setAssetMode('new')} data-testid="button-payable-asset-new">Шинээр бүртгэх</Button>
                    <Button type="button" size="sm" variant={assetMode === 'existing' ? 'default' : 'outline'} disabled={active} onClick={() => setAssetMode('existing')} data-testid="button-payable-asset-existing">Бүртгэлтэйгээс сонгох ({linkableAssets.length})</Button>
                  </div>
                </div>
                {assetMode === 'existing' ? (
                  <div className="space-y-1.5 text-xs">
                    {fixedAssets.isLoading ? <LoadingBlock className="h-10" /> : linkableAssets.length === 0 ? (
                      <p className="text-muted-foreground" data-testid="text-payable-asset-empty">Холбох боломжтой (худалдан аваагүй) эд хөрөнгө алга. Шинээр бүртгэх сонголтыг ашиглана уу.</p>
                    ) : (
                      <select aria-label="Холбох эд хөрөнгө сонгох" value={selectedAssetId} disabled={active} className={cls} data-testid="select-payable-fixed-asset" onChange={(e) => {
                        const nextId = e.target.value;
                        setSelectedAssetId(nextId);
                        const chosen = linkableAssets.find((a) => String(a.id) === nextId);
                        if (chosen) {
                          setAmount(String(chosen.totalAmount));
                          if (!description.trim()) setDescription(chosen.name);
                          if (date < chosen.date) setDate(chosen.date);
                        }
                      }}>
                        <option value="">Эд хөрөнгө сонгоно уу</option>
                        {linkableAssets.map((a) => (
                          <option key={a.id} value={a.id}>{a.date} · {a.name} ({a.quantity} ш × {money(a.unitPrice)} = {money(a.totalAmount)})</option>
                        ))}
                      </select>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <label className={labelCls}>Хөрөнгийн нэр<Input value={assetName} maxLength={200} onChange={(e) => setAssetName(e.target.value)} disabled={active} placeholder="Жишээ: Хөргөгч" data-testid="input-payable-asset-name" /></label>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className={labelCls}>Тоо ширхэг<Input inputMode="numeric" value={assetQuantity} disabled={active} data-testid="input-payable-asset-quantity" onChange={(e) => {
                        setAssetQuantity(e.target.value);
                        syncAmountFromNewAsset(assetUnitPrice, e.target.value);
                      }} /></label>
                      <label className={labelCls}>Нэгж үнэ (₮)<Input inputMode="decimal" value={assetUnitPrice} disabled={active} placeholder="0.00" data-testid="input-payable-asset-unit-price" onChange={(e) => {
                        setAssetUnitPrice(e.target.value);
                        syncAmountFromNewAsset(e.target.value, assetQuantity);
                      }} /></label>
                    </div>
                    {assetTotal > 0 && <p className="text-[11px] font-mono text-muted-foreground">Хөрөнгийн нийт дүн: {money(assetTotal)}</p>}
                    <FixedAssetDetailsFields value={assetDetails} onChange={setAssetDetails} totalAmount={assetTotal} />
                  </div>
                )}
                {err(errors.asset)}
              </div>
            )}
            {needsInventoryPurchases && (
              <div className="space-y-2.5 rounded-xl border border-border bg-secondary/30 p-3" data-testid="section-payable-inventory-purchases">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold">Холбох бараа материалын худалдан авалт ({selectedPurchases.length} сонгосон)</span>
                  {selectedPurchases.length > 0 && (
                    <span className="font-mono text-xs font-bold text-primary" data-testid="text-payable-purchases-total">
                      Нийт: {money(selectedPurchasesTotal)}
                    </span>
                  )}
                </div>
                <Input
                  value={purchaseSearch}
                  onChange={(e) => setPurchaseSearch(e.target.value)}
                  placeholder="Харилцагч эсвэл баримтын дугаараар хайх"
                  disabled={active}
                  data-testid="input-payable-purchase-search"
                />
                {inventoryPurchases.isLoading ? <LoadingBlock className="h-16" /> : linkablePurchases.length === 0 ? (
                  <p className="text-xs text-muted-foreground" data-testid="text-payable-purchases-empty">
                    Энэ дансанд холбох боломжтой (төлөгдөөгүй) бараа материалын худалдан авалт алга.
                  </p>
                ) : (
                  <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1" data-testid="list-payable-inventory-purchases">
                    {filteredPurchases.map((p) => {
                      const checked = selectedPurchaseIds.includes(p.id);
                      return (
                        <label
                          key={p.id}
                          className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${checked ? 'border-primary bg-primary/5' : 'border-border bg-background hover:bg-secondary/40'}`}
                          data-testid={`option-payable-purchase-${p.id}`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={active}
                              onChange={() => togglePurchase(p.id)}
                              className="size-4 accent-primary"
                              data-testid={`checkbox-payable-purchase-${p.id}`}
                            />
                            <span className="min-w-0">
                              <span className="block truncate font-semibold">{p.supplierName}</span>
                              <span className="block font-mono text-[11px] text-muted-foreground">{p.documentNumber} · {p.date} · {p.items.length} бараа</span>
                            </span>
                          </span>
                          <span className="shrink-0 font-mono font-bold text-primary">{money(p.totalAmount)}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
                {err(errors.purchases)}
              </div>
            )}
            <p className="rounded-lg bg-secondary px-3 py-2 text-xs text-muted-foreground" data-testid="text-ar-ap-posting-note">
              Журнал: Дебет {debit}, Кредит {credit}. Энэ нь цалин, кассын төлбөр, банкны тулгалтыг өөрчлөхгүй.
            </p>
          </>
        )}
        {failed && <p className="text-xs font-semibold text-destructive" role="alert" data-testid="text-ar-ap-form-error">{serverMessage(serverError)}</p>}
        <div className="flex justify-end gap-2 border-t border-border pt-5">
          <Button type="button" variant="outline" onClick={onClose} disabled={active} data-testid="button-cancel-employee-balance">Болих</Button>
          <Button type="submit" disabled={active || loading || loadFailed} data-testid="button-save-employee-balance">
            {active ? 'Хадгалж байна...' : failed ? 'Дахин оролдох' : 'Хадгалах'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

import { useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Link } from 'wouter';
import {
  getListBankTransactionJournalReviewQueryKey,
  getListBankTransactionsQueryKey,
  getListCashTransactionsQueryKey,
  getListChartOfAccountsQueryKey,
  getListFixedAssetsQueryKey,
  getListInventoryPurchasesQueryKey,
  getListJournalEntriesQueryKey,
  getListJournalPayablesQueryKey,
  getListJournalReceivablesQueryKey,
  getListOperatingExpensesQueryKey,
  useLinkBankTransactionExpense,
  useLinkBankTransactionFixedAsset,
  useLinkBankTransactionFixedAssets,
  useLinkBankTransactionPurchase,
  useLinkBankTransactionPurchases,
  useListChartOfAccounts,
  useListFixedAssets,
  useListInventoryPurchases,
  useListOperatingExpenses,
  type BankTransactionJournalReviewItem,
  type InventoryPurchaseItemInputUnit,
} from '@workspace/api-client-react';
import { money } from '@/lib/app-shared';
import { confirmPurchaseLinkDifference, evaluatePurchaseLinkDifference } from '@/lib/purchase-link-difference';
import { FixedAssetDetailsFields } from './FixedAssetDetailsFields';
import type { FixedAssetDetailsInput } from '@workspace/api-client-react';

type LinkType = 'expense' | 'purchase' | 'fixed-asset';
type BankDocumentLinkRow = Pick<BankTransactionJournalReviewItem, 'id' | 'date' | 'amount' | 'description' | 'counterparty'>;
type PurchaseItem = { name: string; category: string; unit: string; quantity: string; unitPrice: string };
const inventoryUnits: InventoryPurchaseItemInputUnit[] = ['ширхэг', 'кг', 'грамм', 'литр', 'мл', 'метр', 'багц', 'хайрцаг'];

export function BankDocumentLinkPanel({
  row,
  onClose,
  onLinked,
  initialExpenseAccountId,
  initialPurchaseMaterialType,
  initialFixedAsset,
  existingPurchasesOnly = false,
}: {
  row: BankDocumentLinkRow;
  onClose: () => void;
  onLinked?: () => void;
  initialExpenseAccountId?: number;
  initialPurchaseMaterialType?: 'food' | 'supply';
  initialFixedAsset?: boolean;
  existingPurchasesOnly?: boolean;
}) {
  const qc = useQueryClient();
  const [type, setType] = useState<LinkType>(initialFixedAsset ? 'fixed-asset' : initialPurchaseMaterialType ? 'purchase' : 'expense');
  const [existingId, setExistingId] = useState('');
  const [selectedPurchaseIds, setSelectedPurchaseIds] = useState<number[]>([]);
  const [selectedFixedAssetIds, setSelectedFixedAssetIds] = useState<number[]>([]);
  const [description, setDescription] = useState(row.description);
  const [accountId, setAccountId] = useState(initialExpenseAccountId ? String(initialExpenseAccountId) : '');
  const [materialType, setMaterialType] = useState<'food' | 'supply'>(initialPurchaseMaterialType ?? 'food');
  const [supplierName, setSupplierName] = useState(row.counterparty || '');
  const [hasReceipt, setHasReceipt] = useState(false);
  const [assetName, setAssetName] = useState(row.description);
  const [assetQuantity, setAssetQuantity] = useState('1');
  const [assetUnitPrice, setAssetUnitPrice] = useState(String(row.amount));
  const [assetDetails, setAssetDetails] = useState<FixedAssetDetailsInput>({ commissionedAt: row.date, depreciationEnabled: false });
  const [items, setItems] = useState<PurchaseItem[]>([
    { name: row.description, category: '', unit: 'ширхэг', quantity: '1', unitPrice: String(row.amount) },
  ]);
  const expenses = useListOperatingExpenses();
  const purchases = useListInventoryPurchases();
  const fixedAssets = useListFixedAssets();
  const accounts = useListChartOfAccounts();
  const linkExpense = useLinkBankTransactionExpense();
  const linkPurchase = useLinkBankTransactionPurchase();
  const linkPurchases = useLinkBankTransactionPurchases();
  const linkFixedAsset = useLinkBankTransactionFixedAsset();
  const linkFixedAssets = useLinkBankTransactionFixedAssets();

  const unpaidExpenses = useMemo(
    () => (expenses.data ?? []).filter((item) => !item.paymentDate && item.date === row.date && item.amount === row.amount),
    [expenses.data, row.date, row.amount],
  );
  const unpaidPurchases = useMemo(
    () => (purchases.data ?? []).filter((item) =>
      !item.paymentDate && item.date <= row.date
      && (!initialPurchaseMaterialType || item.materialType === initialPurchaseMaterialType)
      && Math.round(item.totalAmount * 100) > 0),
    [purchases.data, row.date, initialPurchaseMaterialType],
  );
  const selectedPurchases = unpaidPurchases.filter((item) => selectedPurchaseIds.includes(item.id));
  const selectedPurchaseMaterialTypes = new Set(selectedPurchases.map((item) => item.materialType));
  const bankAmountCents = Math.round(row.amount * 100);
  const purchaseDiff = evaluatePurchaseLinkDifference(
    row.amount,
    selectedPurchases.map((item) => ({ totalAmount: item.totalAmount, supplierName: item.supplierName || item.documentName || '' })),
  );
  const selectedPurchasesMatch = selectedPurchases.length > 0
    && selectedPurchaseMaterialTypes.size === 1
    && purchaseDiff.canLink;
  const unlinkedFixedAssets = useMemo(
    () => (fixedAssets.data ?? [])
      .filter((item) => item.bankTransactionId === null && (item.payableId ?? null) === null)
      .map((item) => {
        const itemCents = Math.round(item.totalAmount * 100);
        const dateOk = item.date <= row.date;
        const sameDate = item.date === row.date;
        const sameAmount = itemCents === bankAmountCents;
        const amountOk = itemCents > 0 && itemCents <= bankAmountCents;
        return { ...item, dateOk, sameDate, sameAmount, amountOk, selectable: dateOk && amountOk, linkable: dateOk && sameAmount };
      })
      .sort((a, b) => Number(b.linkable) - Number(a.linkable)
        || Number(b.selectable) - Number(a.selectable)
        || Number(b.sameAmount) - Number(a.sameAmount)
        || Number(b.sameDate) - Number(a.sameDate)
        || b.date.localeCompare(a.date)
        || b.id - a.id),
    [fixedAssets.data, row.date, bankAmountCents],
  );
  const selectedFixedAssetTotalCents = unlinkedFixedAssets
    .filter((item) => selectedFixedAssetIds.includes(item.id))
    .reduce((total, item) => total + Math.round(item.totalAmount * 100), 0);
  const selectedFixedAssetsMatch = selectedFixedAssetIds.length > 0 && selectedFixedAssetTotalCents === bankAmountCents;
  const purchaseTotal = useMemo(
    () => items.reduce((total, item) => total + Number(item.quantity || 0) * Number(item.unitPrice || 0), 0),
    [items],
  );
  const purchaseMatchesBank = Math.round(purchaseTotal * 100) === Math.round(row.amount * 100);
  const assetTotal = Number(assetQuantity || 0) * Number(assetUnitPrice || 0);
  const assetMatchesBank = Math.round(assetTotal * 100) === Math.round(row.amount * 100);
  const error = linkExpense.error ?? linkPurchase.error ?? linkPurchases.error ?? linkFixedAsset.error ?? linkFixedAssets.error;
  const linking = linkExpense.isPending || linkPurchase.isPending || linkPurchases.isPending || linkFixedAsset.isPending || linkFixedAssets.isPending;
  const documents = type === 'purchase' ? purchases : type === 'fixed-asset' ? fixedAssets : expenses;
  const loading = documents.isLoading || accounts.isLoading;
  const loadFailed = documents.isError || accounts.isError;
  const invalidate = () => {
    [getListBankTransactionJournalReviewQueryKey(), getListBankTransactionsQueryKey(), getListCashTransactionsQueryKey(),
      getListInventoryPurchasesQueryKey(), getListOperatingExpensesQueryKey(), getListFixedAssetsQueryKey(),
      getListJournalEntriesQueryKey(), getListJournalReceivablesQueryKey(), getListJournalPayablesQueryKey(),
      getListChartOfAccountsQueryKey()]
      .forEach((queryKey) => qc.invalidateQueries({ queryKey }));
  };
  const done = () => { invalidate(); onLinked?.(); onClose(); };
  const submitExisting = () => {
    if (!existingId) return;
    linkExpense.mutate({ id: row.id, data: { operatingExpenseId: Number(existingId) } }, { onSuccess: done });
  };
  const submitSelectedFixedAssets = () => {
    if (!selectedFixedAssetsMatch || linking) return;
    if (selectedFixedAssetIds.length === 1) {
      linkFixedAsset.mutate({ id: row.id, data: { fixedAssetId: selectedFixedAssetIds[0] } }, { onSuccess: done });
    } else {
      linkFixedAssets.mutate({ id: row.id, data: { fixedAssetIds: selectedFixedAssetIds } }, { onSuccess: done });
    }
  };
  const submitSelectedPurchases = () => {
    if (!selectedPurchasesMatch || linking) return;
    if (!confirmPurchaseLinkDifference(purchaseDiff)) return;
    const allowDifference = purchaseDiff.diffCents !== 0;
    if (selectedPurchaseIds.length === 1) {
      linkPurchase.mutate({ id: row.id, data: { inventoryPurchaseId: selectedPurchaseIds[0], allowDifference } }, { onSuccess: done });
    } else {
      linkPurchases.mutate({ id: row.id, data: { inventoryPurchaseIds: selectedPurchaseIds, allowDifference } }, { onSuccess: done });
    }
  };
  const submitExpense = (event: FormEvent) => {
    event.preventDefault();
    linkExpense.mutate({ id: row.id, data: { description, accountId: Number(accountId), date: row.date, amount: row.amount } }, { onSuccess: done });
  };
  const submitPurchase = (event: FormEvent) => {
    event.preventDefault();
    linkPurchase.mutate({
      id: row.id,
      data: {
        materialType, supplierName, hasReceipt, date: row.date,
        items: items.map((item) => ({ name: item.name, category: item.category, unit: item.unit as InventoryPurchaseItemInputUnit, quantity: Number(item.quantity), unitPrice: Number(item.unitPrice) })),
      },
    }, { onSuccess: done });
  };
  const submitFixedAsset = (event: FormEvent) => {
    event.preventDefault();
    if (linkFixedAsset.isPending) return;
    linkFixedAsset.mutate({
      id: row.id,
      data: {
        name: assetName,
        details: assetDetails,
        unitPrice: Number(assetUnitPrice),
        quantity: Number(assetQuantity),
        date: row.date,
      },
    }, { onSuccess: done });
  };
  const updateItem = (index: number, key: keyof PurchaseItem, value: string) =>
    setItems((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: value } : item));

  return (
    <div className="mt-3 rounded-xl border border-primary/25 bg-primary/5 p-4" data-testid={`bank-document-link-panel-${row.id}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div><p className="text-sm font-bold">Баримт холбох</p><p className="text-xs text-muted-foreground">{row.date} · {money(row.amount)}</p></div>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>Болих</Button>
      </div>
      {loading ? <p className="text-sm text-muted-foreground">Баримтуудыг уншиж байна...</p> : loadFailed ? (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>Баримтын жагсаалтыг ачаалж чадсангүй. Энэ нь баримт байхгүй гэсэн үг биш.</p>
          <Button type="button" size="sm" variant="outline" onClick={() => { void documents.refetch(); void accounts.refetch(); }}>Дахин оролдох</Button>
        </div>
      ) : (
        <>
          {initialFixedAsset ? (
            <div className="mb-3 rounded-lg border border-primary/20 bg-background p-3">
              <p className="text-sm font-semibold">1800 дансны зарлагад эд хөрөнгийн баримт заавал холбоно.</p>
              <p className="mt-1 text-xs text-muted-foreground">Энэ гүйлгээгээр шинэ хөрөнгө үүсгэх эсвэл ижил огноо, нийт дүнтэй бүртгэлтэй хөрөнгийг сонгоно. Урьдчилан бүртгэх бол <Link href="/fixed-assets" className="font-semibold text-primary underline">Эд хөрөнгө</Link> хэсэгт нэмээд энд буцаж холбоно. Холболт банк, касс, журналыг нэг үйлдлээр бичнэ.</p>
            </div>
          ) : !existingPurchasesOnly && (
            <div className="mb-3 flex gap-2">
              <Button type="button" size="sm" variant={type === 'expense' ? 'default' : 'outline'} disabled={!!initialPurchaseMaterialType} onClick={() => { setType('expense'); setExistingId(''); setSelectedPurchaseIds([]); }}>Зардал</Button>
              <Button type="button" size="sm" variant={type === 'purchase' ? 'default' : 'outline'} onClick={() => { setType('purchase'); setExistingId(''); setSelectedPurchaseIds([]); }}>Худалдан авалт</Button>
              <Button type="button" size="sm" variant={type === 'fixed-asset' ? 'default' : 'outline'} disabled={!!initialPurchaseMaterialType} onClick={() => { setType('fixed-asset'); setExistingId(''); setSelectedPurchaseIds([]); }}>Эд хөрөнгө</Button>
            </div>
          )}
          {type === 'expense' && unpaidExpenses.length > 0 && (
            <div className="mb-4 flex gap-2">
              <select value={existingId} onChange={(event) => setExistingId(event.target.value)} className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm" data-testid={`select-existing-document-${row.id}`}>
                <option value="">Таарсан төлөгдөөгүй баримт сонгох...</option>
                {unpaidExpenses.map((item) => <option key={item.id} value={item.id}>{item.description} · {money(item.amount)}</option>)}
              </select>
              <Button type="button" size="sm" disabled={!existingId || linking} onClick={submitExisting}>Холбох</Button>
            </div>
          )}
          {type === 'fixed-asset' && (
            <div className="mb-4 space-y-3 rounded-lg border border-border/70 bg-background p-3" data-testid={`unlinked-fixed-assets-list-${row.id}`}>
              <div>
                <p className="text-xs font-semibold">Төлбөр холбогдоогүй эд хөрөнгүүд ({unlinkedFixedAssets.length})</p>
                <p className="text-xs text-muted-foreground">Банкны өдрөөс өмнө эсвэл ижил өдөр бүртгэсэн нэг буюу хэд хэдэн хөрөнгийг сонгож, нийлбэр дүн нь банкны дүнтэй тэнцэхэд холбоно.</p>
              </div>
              {unlinkedFixedAssets.length === 0 ? (
                <p className="text-xs text-muted-foreground">Төлбөр холбогдоогүй эд хөрөнгө алга. Доорх маягтаар шинээр үүсгэж холбож болно.</p>
              ) : (
                <div className="max-h-52 space-y-1.5 overflow-y-auto">
                  {unlinkedFixedAssets.map((item) => (
                    <label
                      key={item.id}
                      className={`flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs ${item.selectable ? 'cursor-pointer border-emerald-200 bg-emerald-50/40 hover:bg-emerald-50' : 'border-border/60 opacity-65'}`}
                      data-testid={`unlinked-fixed-asset-item-${row.id}-${item.id}`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedFixedAssetIds.includes(item.id)}
                        disabled={!item.selectable || linking}
                        onChange={(event) => setSelectedFixedAssetIds((current) =>
                          event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))}
                        className="mt-0.5"
                        data-testid={`radio-link-fixed-asset-${row.id}-${item.id}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <strong className="truncate">{item.name}</strong>
                          <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">{item.purchased ? 'Худалдан авсан' : 'Бүртгэсэн'}</span>
                          {item.linkable ? (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">Таарсан</span>
                          ) : item.selectable ? (
                            <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">Нэгтгэх боломжтой</span>
                          ) : (
                            <span className="text-[10px] text-muted-foreground">
                              {!item.dateOk ? 'Огноо хойш' : 'Банкны дүнгээс их'}
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-[11px] text-muted-foreground">{item.date} · {item.quantity} ш</span>
                      </span>
                      <span className="shrink-0 font-mono font-semibold">{money(item.totalAmount)}</span>
                    </label>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2">
                <p className={selectedFixedAssetsMatch ? 'text-xs font-semibold text-emerald-700' : 'text-xs text-muted-foreground'}>
                  Сонгосон: {money(selectedFixedAssetTotalCents / 100)} · Зөрүү: {money((bankAmountCents - selectedFixedAssetTotalCents) / 100)}
                </p>
                <Button type="button" size="sm" disabled={!selectedFixedAssetsMatch || linking} onClick={submitSelectedFixedAssets} data-testid={`button-link-selected-fixed-asset-${row.id}`}>
                  {linking ? 'Холбож байна...' : selectedFixedAssetIds.length > 1 ? `${selectedFixedAssetIds.length} хөрөнгө холбох` : 'Сонгосон хөрөнгө холбох'}
                </Button>
              </div>
            </div>
          )}
          {type === 'purchase' && (
            <div className="mb-4 space-y-3 rounded-lg border border-border/70 bg-background p-3">
              <div>
                <p className="text-xs font-semibold">Төлөгдөөгүй худалдан авалтуудаас сонгох</p>
                  <p className="text-xs text-muted-foreground">Нэг төрлийн материалын нэг буюу хэд хэдэн баримтыг сонгож холбоно. Дүн зөрвөл зөрүүг тухайн харилцагчийн авлага (1200) эсвэл өглөг (2000) болгон бүртгэнэ.</p>
              </div>
              {unpaidPurchases.length === 0 ? (
                 <p className="text-xs text-muted-foreground">Энэ өдөр эсвэл өмнө нь бүртгэсэн тохирох төлөгдөөгүй худалдан авалт алга.</p>
              ) : (
                <div className="max-h-48 space-y-1 overflow-y-auto">
                  {unpaidPurchases.map((item) => (
                    <label key={item.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-secondary/60">
                      <input
                        type="checkbox"
                        checked={selectedPurchaseIds.includes(item.id)}
                        disabled={linking}
                        onChange={(event) => setSelectedPurchaseIds((current) =>
                          event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))}
                        data-testid={`checkbox-link-purchase-${row.id}-${item.id}`}
                      />
                       <span className="min-w-0 flex-1 truncate">{item.date} · #{item.id} · {item.materialType === 'supply' ? 'Хангамж' : 'Бараа'} · {item.documentName} · {item.supplierName}</span>
                      <span className="shrink-0 font-mono">{money(item.totalAmount)}</span>
                    </label>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2">
                <p className={purchaseDiff.exactMatch ? 'text-xs font-semibold text-emerald-700' : purchaseDiff.canLinkWithDiff ? 'text-xs font-semibold text-amber-800' : 'text-xs text-muted-foreground'}>
                  Сонгосон: {money(purchaseDiff.selectedTotal)} · Зөрүү: {purchaseDiff.diffCents > 0 ? '+' : purchaseDiff.diffCents < 0 ? '−' : ''}{money(purchaseDiff.absDiff)}
                </p>
                <Button type="button" size="sm" disabled={!selectedPurchasesMatch || linking} onClick={submitSelectedPurchases} data-testid={`button-link-selected-purchases-${row.id}`}>
                  {linking ? 'Хадгалж байна...' : purchaseDiff.diffCents !== 0
                    ? (purchaseDiff.diffCents > 0 ? 'Авлага үүсгэж холбох' : 'Өглөг үүсгэж холбох')
                    : existingPurchasesOnly ? 'Хадгалах' : `${selectedPurchaseIds.length} худалдан авалт холбох`}
                </Button>
              </div>
              {purchaseDiff.canLinkWithDiff && purchaseDiff.singleSupplierName && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950" role="status" data-testid={`bank-link-purchase-difference-warning-${row.id}`}>
                  <strong>Анхаар — Дүн зөрүүтэй байна:</strong>{' '}
                  {purchaseDiff.diffCents > 0
                    ? <>Банкнаас <strong className="font-mono">{money(purchaseDiff.absDiff)}</strong> илүү төлөгдсөн тул холбоход <strong>{purchaseDiff.singleSupplierName}</strong> харилцагчийн <strong>АВЛАГА (1200)</strong> болж бүртгэгдэнэ.</>
                    : <>Банкнаас <strong className="font-mono">{money(purchaseDiff.absDiff)}</strong> дутуу төлөгдсөн тул зөрүү нь <strong>{purchaseDiff.singleSupplierName}</strong> харилцагчийн <strong>ӨГЛӨГ (2000)</strong> болж бүртгэгдэнэ.</>}
                </div>
              )}
              {purchaseDiff.mixedSuppliers && (
                <p className="text-xs text-destructive" role="alert">Дүн зөрүүтэй үед өөр өөр харилцагчийн баримтыг хамт холбох боломжгүй. Ижил харилцагчийн баримтууд сонгоно уу.</p>
              )}
               {selectedPurchaseMaterialTypes.size > 1 && <p className="text-xs text-destructive">Бараа материал, хангамжийн баримтыг нэг төлбөрт холих боломжгүй.</p>}
            </div>
          )}
          {!existingPurchasesOnly && (type === 'expense' ? (
            <form onSubmit={submitExpense} className="space-y-3 border-t border-border/60 pt-3">
              <p className="text-xs font-semibold text-muted-foreground">Шинэ үйл ажиллагааны зардал</p>
              <input value={description} onChange={(event) => setDescription(event.target.value)} required className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" placeholder="Утга" data-testid={`input-link-expense-description-${row.id}`} />
              <select value={accountId} onChange={(event) => setAccountId(event.target.value)} required className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm" data-testid={`select-link-expense-account-${row.id}`}>
                <option value="">Идэвхтэй зардлын данс сонгох...</option>
                {(accounts.data ?? []).filter((account) => account.isActive && account.type === 'expense'
                  && !['6000', '6010'].includes(account.code)).map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
              </select>
              <div className="grid grid-cols-2 gap-2 text-xs"><label>Огноо<input value={row.date} readOnly className="mt-1 h-9 w-full rounded-md border border-input bg-muted px-2" /></label><label>Дүн<input value={row.amount} readOnly className="mt-1 h-9 w-full rounded-md border border-input bg-muted px-2" /></label></div>
              <Button type="submit" size="sm" disabled={!accountId || linkExpense.isPending}>Шинэ зардал үүсгэж холбох</Button>
            </form>
          ) : type === 'purchase' ? (
            <form onSubmit={submitPurchase} className="space-y-3 border-t border-border/60 pt-3">
              <p className="text-xs font-semibold text-muted-foreground">Шинэ бараа материалын худалдан авалт</p>
              <div className="grid grid-cols-2 gap-2"><label className="text-xs font-semibold">Материал<select value={materialType} onChange={(event) => setMaterialType(event.target.value as 'food' | 'supply')} className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"><option value="food">Хүнсний бараа материал</option><option value="supply">Хангамжийн материал</option></select></label><label className="text-xs font-semibold">Нийлүүлэгч<input value={supplierName} onChange={(event) => setSupplierName(event.target.value)} required className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm" /></label></div>
              <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" checked={hasReceipt} onChange={(event) => setHasReceipt(event.target.checked)} />Баримттай</label>
              {items.map((item, index) => <div key={index} className="grid grid-cols-2 gap-2 rounded-lg border border-border/70 p-2 sm:grid-cols-5">
                <input value={item.name} onChange={(event) => updateItem(index, 'name', event.target.value)} required placeholder="Нэр" className="h-8 min-w-0 rounded border border-input bg-background px-2 text-xs" />
                <input value={item.category} onChange={(event) => updateItem(index, 'category', event.target.value)} required placeholder="Ангилал" className="h-8 min-w-0 rounded border border-input bg-background px-2 text-xs" />
                <select value={item.unit} onChange={(event) => updateItem(index, 'unit', event.target.value)} required className="h-8 min-w-0 rounded border border-input bg-background px-2 text-xs">
                  {inventoryUnits.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
                </select>
                <input value={item.quantity} onChange={(event) => updateItem(index, 'quantity', event.target.value)} required placeholder="Тоо" type="number" min="0.01" step="any" className="h-8 min-w-0 rounded border border-input bg-background px-2 text-xs" />
                <input value={item.unitPrice} onChange={(event) => updateItem(index, 'unitPrice', event.target.value)} required placeholder="Нэгж үнэ" type="number" min="0" step="0.01" className="h-8 min-w-0 rounded border border-input bg-background px-2 text-xs" />
                {items.length > 1 && <Button type="button" size="sm" variant="ghost" onClick={() => setItems((current) => current.filter((_, itemIndex) => itemIndex !== index))}>Хасах</Button>}
              </div>)}
              <p className={purchaseMatchesBank ? 'text-xs text-muted-foreground' : 'text-xs font-semibold text-destructive'}>
                Нийт: {money(purchaseTotal)} / Банкны дүн: {money(row.amount)}
              </p>
              <div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" onClick={() => setItems((current) => [...current, { name: '', category: '', unit: 'ширхэг', quantity: '1', unitPrice: '' }])}>+ Мөр нэмэх</Button><Button type="submit" size="sm" disabled={linkPurchase.isPending || !purchaseMatchesBank}>Шинэ худалдан авалт үүсгэж холбох</Button></div>
            </form>
          ) : (
            <form onSubmit={submitFixedAsset} className="space-y-3 border-t border-border/60 pt-3">
              <p className="text-xs font-semibold text-muted-foreground">Шинэ эд хөрөнгө үүсгэж банкны гүйлгээтэй холбох</p>
              <input value={assetName} onChange={(event) => setAssetName(event.target.value)} required className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" placeholder="Хөрөнгийн нэр" data-testid={`input-link-fixed-asset-name-${row.id}`} />
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs font-semibold">Тоо ширхэг<input value={assetQuantity} onChange={(event) => setAssetQuantity(event.target.value)} required type="number" min="1" step="1" className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm" /></label>
                <label className="text-xs font-semibold">Нэгж үнэ<input value={assetUnitPrice} onChange={(event) => setAssetUnitPrice(event.target.value)} required type="number" min="0" step="0.01" className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm" /></label>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs"><label>Огноо<input value={row.date} readOnly className="mt-1 h-9 w-full rounded-md border border-input bg-muted px-2" /></label><label>Нийт дүн<input value={assetTotal} readOnly className="mt-1 h-9 w-full rounded-md border border-input bg-muted px-2" /></label></div>
              <FixedAssetDetailsFields value={assetDetails} onChange={setAssetDetails} totalAmount={assetTotal} requireBasics />
              <p className={assetMatchesBank ? 'text-xs text-muted-foreground' : 'text-xs font-semibold text-destructive'}>Нийт: {money(assetTotal)} / Банкны дүн: {money(row.amount)}</p>
              <Button type="submit" size="sm" disabled={linkFixedAsset.isPending || !assetMatchesBank || !assetName.trim()}>Шинэ эд хөрөнгө үүсгэж холбох</Button>
            </form>
          ))}
          {error && <p className="mt-3 rounded-md bg-destructive/10 p-2 text-xs text-destructive">{error instanceof Error ? error.message : 'Баримт холбох үед алдаа гарлаа.'}</p>}
        </>
      )}
    </div>
  );
}
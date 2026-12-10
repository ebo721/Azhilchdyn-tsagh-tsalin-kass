import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { PageHeading, LoadingBlock, ErrorBlock, EmptyState } from '@/components/ui-primitives';
import { Check, X, ArrowDownLeft, ArrowUpRight, ChevronLeft, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { money } from '@/lib/app-shared';
import { bankDateTimeLabel } from './Cash';
import { BankArApForm, BankArApOpenButton } from '@/components/BankArApForm';
import { BankDocumentLinkPanel } from '@/components/BankDocumentLinkPanel';
import { InternalTransferDialog, InternalTransferOpenButton } from '@/components/InternalTransfer';
import { BankPendingPurchaseButton } from '@/components/BankPendingPurchaseButton';
import { useCanEditMenu } from '@/hooks/useCanEditMenu';
import {
  useListBankTransactionJournalReview,
  usePostBankTransactionJournal,
  useRejectBankTransactionSuggestion,
  useLinkBankTransactionExpense,
  useLinkBankTransactionPurchase,
  useListChartOfAccounts,
  useGetAuthSession,
  getListChartOfAccountsQueryKey,
  getListBankTransactionJournalReviewQueryKey,
  getListBankTransactionsQueryKey,
  getListCashTransactionsQueryKey,
  getListInventoryPurchasesQueryKey,
  getListPendingInventoryPurchasesQueryKey,
  getListJournalEntriesQueryKey,
  getListOperatingExpensesQueryKey,
  BankTransactionJournalReviewItemType,
  BankTransactionJournalReviewItem
} from '@workspace/api-client-react';

export function BankTransactionJournalReview() {
  const qc = useQueryClient();
  const session = useGetAuthSession();
  const list = useListBankTransactionJournalReview();
  const canMutate = useCanEditMenu('/bank-transactions');
  const accounts = useListChartOfAccounts({
    query: {
      enabled: canMutate,
      queryKey: getListChartOfAccountsQueryKey(),
    },
  });

  const post = usePostBankTransactionJournal();
  const reject = useRejectBankTransactionSuggestion();
  const linkExpense = useLinkBankTransactionExpense();
  const linkPurchase = useLinkBankTransactionPurchase();

  const [selectedAccounts, setSelectedAccounts] = useState<Record<number, number>>({});
  const [transferRow, setTransferRow] = useState<BankTransactionJournalReviewItem | null>(null);
  const [debtRow, setDebtRow] = useState<BankTransactionJournalReviewItem | null>(null);
  const [debtMode, setDebtMode] = useState<'create' | 'settle'>('create');
  const [linkingRowId, setLinkingRowId] = useState<number | null>(null);
  const [linkingExpenseAccountId, setLinkingExpenseAccountId] = useState<number | undefined>();
  const [linkingPurchaseMaterialType, setLinkingPurchaseMaterialType] = useState<'food' | 'supply' | undefined>();
  const [linkingFixedAsset, setLinkingFixedAsset] = useState(false);
  const [purchasePickerRow, setPurchasePickerRow] = useState<BankTransactionJournalReviewItem | null>(null);
  const purchaseMaterialType = (accountId: number | null | undefined) => {
    const account = accounts.data?.find((item) => item.id === accountId && item.isActive);
    return account?.code === '1500' ? 'food' : account?.code === '1510' ? 'supply' : undefined;
  };
  const isFixedAssetAccount = (accountId: number | null | undefined) =>
    accounts.data?.some((account) => account.id === accountId && account.code === '1800') ?? false;
  const isOperatingExpenseAccount = (accountId: number | null | undefined) =>
    accounts.data?.some((account) => account.id === accountId && account.isActive
      && account.type === 'expense' && !['6000', '6010'].includes(account.code)) ?? false;
  const openExpenseLink = (rowId: number, accountId: number) => {
    setLinkingPurchaseMaterialType(undefined);
    setLinkingFixedAsset(false);
    setLinkingExpenseAccountId(accountId);
    setLinkingRowId(rowId);
  };
  const openPurchaseLink = (rowId: number, materialType: 'food' | 'supply') => {
    setLinkingExpenseAccountId(undefined);
    setLinkingFixedAsset(false);
    setLinkingPurchaseMaterialType(materialType);
    setLinkingRowId(rowId);
  };
  const openFixedAssetLink = (rowId: number) => {
    setLinkingExpenseAccountId(undefined);
    setLinkingPurchaseMaterialType(undefined);
    setLinkingFixedAsset(true);
    setLinkingRowId(rowId);
  };
  const invalidateLinkedDocumentViews = () => {
    [
      getListBankTransactionJournalReviewQueryKey(),
      getListBankTransactionsQueryKey(),
      getListCashTransactionsQueryKey(),
      getListInventoryPurchasesQueryKey(),
      getListPendingInventoryPurchasesQueryKey(),
      getListJournalEntriesQueryKey(),
      getListOperatingExpensesQueryKey(),
    ].forEach((queryKey) => qc.invalidateQueries({ queryKey }));
  };
  const mutationError = (error: unknown) => {
    window.alert(error instanceof Error ? error.message : 'Гүйлгээг журналд шивэхэд алдаа гарлаа.');
  };

  const handleApprove = (item: BankTransactionJournalReviewItem) => {
    if (!item.suggestedAccountId) return;
    if (item.type === BankTransactionJournalReviewItemType.expense && isFixedAssetAccount(item.suggestedAccountId)) {
      openFixedAssetLink(item.id);
      return;
    }
    if (item.existingPurchaseMatch?.type === 'inventory_purchase') {
      linkPurchase.mutate({ id: item.id, data: { inventoryPurchaseId: item.existingPurchaseMatch.id } }, {
        onSuccess: invalidateLinkedDocumentViews,
        onError: mutationError,
      });
      return;
    }
    if (item.existingPurchaseMatch?.type === 'operating_expense') {
      linkExpense.mutate({ id: item.id, data: { operatingExpenseId: item.existingPurchaseMatch.id } }, {
        onSuccess: invalidateLinkedDocumentViews,
        onError: mutationError,
      });
      return;
    }
    const suggestedPurchaseType = item.type === BankTransactionJournalReviewItemType.expense
      ? purchaseMaterialType(item.suggestedAccountId) : undefined;
    if (suggestedPurchaseType) {
      openPurchaseLink(item.id, suggestedPurchaseType);
      return;
    }
    if (item.type === BankTransactionJournalReviewItemType.expense && isOperatingExpenseAccount(item.suggestedAccountId)) {
      openExpenseLink(item.id, item.suggestedAccountId);
      return;
    }
    post.mutate({ id: item.id, data: { accountId: item.suggestedAccountId } }, {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListBankTransactionJournalReviewQueryKey() });
        qc.invalidateQueries({ queryKey: getListBankTransactionsQueryKey() });
        qc.invalidateQueries({ queryKey: getListJournalEntriesQueryKey() });
      },
      onError: mutationError,
    });
  };
  
  const handleCustomPost = (item: BankTransactionJournalReviewItem) => {
    const accountId = selectedAccounts[item.id];
    if (!accountId) return;
    const selectedPurchaseType = item.type === BankTransactionJournalReviewItemType.expense
      ? purchaseMaterialType(accountId) : undefined;
    if (item.type === BankTransactionJournalReviewItemType.expense && isFixedAssetAccount(accountId)) {
      openFixedAssetLink(item.id);
      return;
    }
    if (selectedPurchaseType) {
      openPurchaseLink(item.id, selectedPurchaseType);
      return;
    }
    if (item.type === BankTransactionJournalReviewItemType.expense && isOperatingExpenseAccount(accountId)) {
      openExpenseLink(item.id, accountId);
      return;
    }
    post.mutate({ id: item.id, data: { accountId } }, {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListBankTransactionJournalReviewQueryKey() });
        qc.invalidateQueries({ queryKey: getListBankTransactionsQueryKey() });
        qc.invalidateQueries({ queryKey: getListJournalEntriesQueryKey() });
      },
      onError: mutationError,
    });
  };
  
  const handleReject = (item: BankTransactionJournalReviewItem) => {
    reject.mutate({ id: item.id }, {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListBankTransactionJournalReviewQueryKey() });
        qc.invalidateQueries({ queryKey: getListBankTransactionsQueryKey() });
        qc.invalidateQueries({ queryKey: getListJournalEntriesQueryKey() });
      },
      onError: mutationError,
    });
  };

  const handleAccountSelect = (itemId: number, accountIdStr: string) => {
    setSelectedAccounts(prev => ({ ...prev, [itemId]: Number(accountIdStr) }));
  };

  return (
    <div className="page-enter">
      <div className="mb-6">
        <Link href="/bank-transactions" className="inline-flex items-center text-sm font-semibold text-muted-foreground hover:text-foreground" data-testid="link-back-to-bank-transactions">
          <ChevronLeft className="mr-1 size-4" /> Буцах
        </Link>
      </div>
      
      <PageHeading 
        eyebrow="Банкны гүйлгээ" 
        title="Журналд шивэх" 
        detail="Танигдсан гүйлгээнүүдийг баталгаажуулж журналд холбох." 
      />

      {list.isLoading || (canMutate && accounts.isLoading) ? (
        <div className="space-y-3 mt-6">
          <LoadingBlock className="h-16" />
          <LoadingBlock className="h-16" />
          <LoadingBlock className="h-16" />
        </div>
      ) : list.isError ? (
        <div className="mt-6"><ErrorBlock onRetry={() => list.refetch()} /></div>
      ) : canMutate && accounts.isError ? (
        <div className="mt-6"><ErrorBlock onRetry={() => accounts.refetch()} /></div>
      ) : !list.data?.length ? (
        <div className="mt-6">
          <EmptyState 
            title="Шивэх гүйлгээ алга" 
            detail="Журналд шивэх шаардлагатай гүйлгээ байхгүй байна." 
            icon={RefreshCw} 
          />
        </div>
      ) : (
        <div className="mt-6 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="divide-y divide-border">
            {list.data.filter((r) => !(r as { internalTransfer?: boolean }).internalTransfer).map(row => {
              const isIncome = row.type === BankTransactionJournalReviewItemType.income;
              const hasSuggestion = row.suggestedAccountId !== null;
              
               const isPending = post.isPending || reject.isPending || linkExpense.isPending || linkPurchase.isPending;
              
              return (
                <div key={row.id} className="flex flex-col gap-4 p-5 sm:flex-row sm:flex-wrap sm:items-center transition-colors hover:bg-secondary/35" data-testid={`journal-review-row-${row.id}`}>
                  <div className="flex flex-1 items-start gap-4">
                    <span className={cn('grid mt-0.5 size-10 shrink-0 place-items-center rounded-xl', isIncome ? 'bg-primary/10 text-primary' : 'bg-orange-100 text-orange-800')}>
                      {isIncome ? <ArrowDownLeft className="size-5" /> : <ArrowUpRight className="size-5" />}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-foreground">{row.description}</p>
                        <span className="rounded-md bg-secondary px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground border border-border">
                          {bankDateTimeLabel(row.transactionAt)}
                        </span>
                      </div>
                      <p className="text-sm text-muted-foreground">{row.counterparty}</p>
                      
                      <div className="mt-2 text-sm font-medium">
                        {hasSuggestion ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-muted-foreground">Санал болгосон данс:</span>
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-xs font-bold text-emerald-700 border border-emerald-200">
                              {row.suggestedAccountName}
                            </span>
                            {row.existingPurchaseMatch && (
                              <span className="rounded bg-blue-50 px-1.5 py-0.5 text-xs font-semibold text-blue-700 border border-blue-200">
                                {row.existingPurchaseMatch.type === 'inventory_purchase' ? 'Худалдан авалт' : 'Үйл ажиллагааны зардал'} #{row.existingPurchaseMatch.id}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-600 border border-slate-200">
                            Гараар ангилах
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  
                  <div className="flex flex-col items-end gap-3 sm:w-80 shrink-0">
                    <p className={cn('font-mono text-lg font-bold', isIncome ? 'text-primary' : 'text-orange-800')}>
                      {isIncome ? '+' : '−'}{money(row.amount)}
                    </p>
                    
                    {canMutate && (
                      <div className="flex flex-col w-full gap-2 mt-1">
                        {hasSuggestion && <div className="flex gap-2">
                          <Button 
                            size="sm" 
                            variant="outline" 
                             className="flex-1 border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 hover:text-emerald-800"
                            onClick={() => handleApprove(row)}
                            disabled={isPending}
                            data-testid={`button-approve-suggestion-${row.id}`}
                          >
                              <Check className="mr-1.5 size-3.5" /> {!isIncome && isFixedAssetAccount(row.suggestedAccountId) ? 'Эд хөрөнгө холбох' : !isIncome && !row.existingPurchaseMatch && purchaseMaterialType(row.suggestedAccountId) ? 'Худалдан авалт холбох' : !isIncome && !row.existingPurchaseMatch && isOperatingExpenseAccount(row.suggestedAccountId) ? 'Зардал холбох' : 'Зөвшөөрөх'}
                          </Button>
                          <Button 
                            size="sm" 
                            variant="outline"
                            className="flex-none text-destructive hover:bg-destructive hover:text-destructive-foreground"
                            onClick={() => handleReject(row)}
                            disabled={isPending}
                            data-testid={`button-reject-suggestion-${row.id}`}
                          >
                            <X className="size-4" />
                          </Button>
                        </div>}
                        
                        <div className="flex gap-2 items-center">
                          <select 
                            className="h-8 flex-1 rounded-md border border-input bg-background px-2 text-xs outline-none focus:border-primary disabled:opacity-50"
                            value={selectedAccounts[row.id] || ''}
                            onChange={(e) => handleAccountSelect(row.id, e.target.value)}
                            disabled={isPending}
                            data-testid={`select-custom-account-${row.id}`}
                          >
                            <option value="" disabled>Өөр данс сонгох...</option>
                            {accounts.data?.filter((account) =>
                              account.isActive
                              && (isIncome
                                ? account.type === 'revenue'
                                : account.type === 'expense' || account.type === 'asset' || account.type === 'liability')
                            ).map(a => (
                              <option key={a.id} value={a.id}>{a.code} - {a.name}</option>
                            ))}
                          </select>
                          <Button 
                            size="sm"
                            disabled={!selectedAccounts[row.id] || isPending}
                            onClick={() => handleCustomPost(row)}
                            data-testid={`button-post-custom-${row.id}`}
                          >
                              {!isIncome && isFixedAssetAccount(selectedAccounts[row.id]) ? 'Эд хөрөнгө холбох' : !isIncome && purchaseMaterialType(selectedAccounts[row.id]) ? 'Худалдан авалт холбох' : !isIncome && isOperatingExpenseAccount(selectedAccounts[row.id]) ? 'Зардал холбох' : 'Зөвхөн журналд'}
                          </Button>
                        </div>
                        {!isIncome && (
                          isFixedAssetAccount(selectedAccounts[row.id] || row.suggestedAccountId) ? (
                            <p className="text-xs text-muted-foreground">1800 дансны зарлагыг эд хөрөнгийн баримтаар холбох шаардлагатай. Энд хөрөнгө үүсгэх эсвэл Эд хөрөнгө хэсэгт урьдчилан бүртгэнэ; холбосноор банк, касс, журнал хамт бичигдэнэ.</p>
                          ) : <p className="text-xs text-muted-foreground">
                            Бараа материал, хангамжийн зарлагад худалдан авалтын баримт заавал холбох эсвэл шинээр үүсгэнэ. Ингэснээр касс, худалдан авалт, журнал хамт бүртгэгдэнэ. Бусад ангиллыг зөвхөн журналд шивэхэд эдгээр жагсаалтад мөр нэмэгдэхгүй.
                          </p>
                        )}
                        <InternalTransferOpenButton row={row} onOpen={() => setTransferRow(row)} disabled={isPending} />
                        <BankArApOpenButton row={row} onOpen={() => { setDebtMode('create'); setDebtRow(row); }} disabled={isPending} />
                        {!isIncome && purchaseMaterialType(selectedAccounts[row.id] || row.suggestedAccountId) && <BankPendingPurchaseButton id={row.id} accountId={(selectedAccounts[row.id] || row.suggestedAccountId)!} disabled={isPending} />}
                        {!isIncome && isFixedAssetAccount(selectedAccounts[row.id] || row.suggestedAccountId) && (
                          <BankPendingPurchaseButton
                            id={row.id}
                            accountId={(selectedAccounts[row.id] || row.suggestedAccountId)!}
                            disabled={isPending}
                            label="Эд хөрөнгийг дараа бүртгэх · Касс, журналд бичих"
                          />
                        )}
                        <BankArApOpenButton mode="settle" row={row} onOpen={() => { setDebtMode('settle'); setDebtRow(row); }} disabled={isPending} />
                        {isIncome === false && (
                          !isFixedAssetAccount(selectedAccounts[row.id] || row.suggestedAccountId) && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => setPurchasePickerRow(row)}
                              disabled={isPending}
                              data-testid={`button-select-bank-purchases-${row.id}`}
                            >
                              Худалдан авалт сонгох
                            </Button>
                          )
                        )}
                        {isIncome === false && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                             onClick={() => {
                                 const accountId = selectedAccounts[row.id] || row.suggestedAccountId;
                                 const purchaseType = purchaseMaterialType(accountId);
                                setLinkingPurchaseMaterialType(purchaseType);
                                 setLinkingFixedAsset(isFixedAssetAccount(accountId));
                                 setLinkingExpenseAccountId(!purchaseType && isOperatingExpenseAccount(accountId) ? accountId! : undefined);
                               setLinkingRowId(linkingRowId === row.id ? null : row.id);
                             }}
                            disabled={isPending}
                            data-testid={`button-link-bank-document-${row.id}`}
                          >
                            Баримт холбох
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                  {isIncome === false && linkingRowId === row.id && (
                    <div className="w-full basis-full">
                        <BankDocumentLinkPanel key={`${row.id}-${linkingExpenseAccountId ?? 'manual'}-${linkingPurchaseMaterialType ?? 'other'}-${linkingFixedAsset}`} row={row} initialExpenseAccountId={linkingExpenseAccountId} initialPurchaseMaterialType={linkingPurchaseMaterialType} initialFixedAsset={linkingFixedAsset} onClose={() => setLinkingRowId(null)} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {transferRow && <InternalTransferDialog row={transferRow} onClose={() => setTransferRow(null)} />}
      {purchasePickerRow && (
        <Dialog open onOpenChange={(open) => { if (!open) setPurchasePickerRow(null); }}>
          <DialogContent className="max-w-2xl">
            <DialogTitle>Төлөгдөөгүй худалдан авалт сонгох</DialogTitle>
            <DialogDescription>Баримтаа сонгоод хадгалж банкны гүйлгээтэй холбоно.</DialogDescription>
            <BankDocumentLinkPanel
              key={purchasePickerRow.id}
              row={purchasePickerRow}
              initialPurchaseMaterialType={purchaseMaterialType(selectedAccounts[purchasePickerRow.id] || purchasePickerRow.suggestedAccountId) ?? 'food'}
              existingPurchasesOnly
              onClose={() => setPurchasePickerRow(null)}
            />
          </DialogContent>
        </Dialog>
      )}
      {debtRow && <BankArApForm mode={debtMode} row={debtRow} onClose={() => setDebtRow(null)} />}
    </div>
  );
}

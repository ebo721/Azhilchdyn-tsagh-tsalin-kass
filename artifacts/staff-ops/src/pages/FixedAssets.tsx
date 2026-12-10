import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { BriefcaseBusiness, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { EmptyState, ErrorBlock, LoadingBlock, Modal } from '@/components/ui-primitives';
import {
  getGetCashSummaryQueryKey,
  getListBankTransactionJournalReviewQueryKey,
  getListBankTransactionsQueryKey,
  getListCashTransactionsQueryKey,
  getListFixedAssetsQueryKey,
  getListFixedAssetBankSuggestionsQueryKey,
  getListPendingFixedAssetsQueryKey,
  useCreateFixedAsset,
  useLinkBankTransactionFixedAsset,
  useListFixedAssetBankSuggestions,
  useListFixedAssets,
  useRegisterPendingFixedAsset,
  useUpdateFixedAsset,
  type FixedAsset,
  type PendingFixedAsset,
} from '@workspace/api-client-react';
import { dateLabel, money, today } from '@/lib/app-shared';
import { useCanEditMenu } from '@/hooks/useCanEditMenu';
import { useQueueDeletion } from '@/hooks/useQueueDeletion';
import { FixedAssetDetailsFields } from '@/components/FixedAssetDetailsFields';
import { FixedAssetTable } from '@/components/FixedAssetTable';
import { PendingFixedAssetsDrawer, PendingFixedAssetsLauncher, PendingFixedAssetSuggestions } from '@/components/PendingFixedAssets';
import type { FixedAssetDetailsInput } from '@workspace/api-client-react';

type FixedAssetForm = { name: string; unitPrice: string; quantity: string; date: string; purchased: boolean; details?: FixedAssetDetailsInput };

export function FixedAssets() {
  const canEdit = useCanEditMenu('/fixed-assets');
  const list = useListFixedAssets();
  const create = useCreateFixedAsset();
  const update = useUpdateFixedAsset();
  const linkBank = useLinkBankTransactionFixedAsset();
  const registerPending = useRegisterPendingFixedAsset();
  const deletion = useQueueDeletion();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<FixedAsset | null>(null);
  const [pendingAsset, setPendingAsset] = useState<PendingFixedAsset | null>(null);
  const [pendingDrawerOpen, setPendingDrawerOpen] = useState(false);
  const [linkingPendingAsset, setLinkingPendingAsset] = useState(false);
  const returnToPendingDrawer = useRef(false);
  const [selectedBankId, setSelectedBankId] = useState<number | null>(null);
  const form = useForm<FixedAssetForm>({ defaultValues: { name: '', unitPrice: '', quantity: '1', date: today(), purchased: false } });
  const values = form.watch();
  const name = values.name?.trim() ?? '';
  const date = values.date ?? '';
  const unitPrice = Number(values.unitPrice);
  const quantity = Number(values.quantity);
  const amount = Math.round(unitPrice * quantity * 100) / 100;
  const pendingMatches = !pendingAsset || (date === pendingAsset.date && Math.round(amount * 100) === Math.round(pendingAsset.amount * 100));
  const canSuggest = open && !pendingAsset && !editing?.bankTransactionId && name.length > 0
    && /^\d{4}-\d{2}-\d{2}$/.test(date) && unitPrice > 0 && Number.isInteger(quantity) && quantity > 0;
  const suggestions = useListFixedAssetBankSuggestions(
    { date, amount: canSuggest ? amount : 1, description: name || ' ' },
    { query: { queryKey: getListFixedAssetBankSuggestionsQueryKey({ date, amount: canSuggest ? amount : 1, description: name || ' ' }), enabled: canSuggest } },
  );
  useEffect(() => { setSelectedBankId(null); }, [name, date, amount]);
  useEffect(() => {
    if (!open && returnToPendingDrawer.current) {
      returnToPendingDrawer.current = false;
      qc.invalidateQueries({ queryKey: getListPendingFixedAssetsQueryKey() });
      setPendingDrawerOpen(true);
    }
  }, [open, qc]);
  const selectedBank = suggestions.data?.find((bank) => bank.id === selectedBankId);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: getListFixedAssetsQueryKey() });
    qc.invalidateQueries({ queryKey: getListPendingFixedAssetsQueryKey() });
    qc.invalidateQueries({ queryKey: getListCashTransactionsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetCashSummaryQueryKey() });
    qc.invalidateQueries({ queryKey: getListBankTransactionsQueryKey() });
    qc.invalidateQueries({ queryKey: getListBankTransactionJournalReviewQueryKey() });
    qc.invalidateQueries({ queryKey: getListFixedAssetBankSuggestionsQueryKey() });
  };
  const startCreate = () => {
    setPendingAsset(null);
    registerPending.reset();
    setEditing(null);
    setSelectedBankId(null);
    form.reset({ name: '', unitPrice: '', quantity: '1', date: today(), purchased: false });
    setOpen(true);
  };
  const startPendingRegister = (row: PendingFixedAsset) => {
    setPendingDrawerOpen(false);
    returnToPendingDrawer.current = true;
    setEditing(null);
    setSelectedBankId(null);
    registerPending.reset();
    setPendingAsset(row);
    form.reset({
      name: row.description || '',
      unitPrice: String(row.amount),
      quantity: '1',
      date: row.date,
      purchased: true,
      details: { commissionedAt: row.date, depreciationEnabled: false },
    });
    setOpen(true);
  };
  const startEdit = (asset: FixedAsset) => {
    setPendingAsset(null);
    registerPending.reset();
    setEditing(asset);
    setSelectedBankId(null);
    form.reset({
      name: asset.name,
      unitPrice: String(asset.unitPrice),
      quantity: String(asset.quantity),
      date: asset.date,
      purchased: asset.purchased,
      details: asset.details ?? {},
    });
    setOpen(true);
  };
  const submit = (values: FixedAssetForm) => {
    if (linkingPendingAsset) return;
    const data = {
      name: values.name,
      unitPrice: Number(values.unitPrice),
      quantity: Number(values.quantity),
      date: values.date,
      purchased: values.purchased,
      details: values.details,
    };
    const bankData = { name: data.name, unitPrice: data.unitPrice, quantity: data.quantity, date: data.date, details: data.details };
    if (pendingAsset) {
      if (!pendingMatches) return;
      registerPending.mutate({ id: pendingAsset.id, data: bankData }, {
        onSuccess: () => {
          refresh();
          setPendingAsset(null);
          form.reset({ name: '', unitPrice: '', quantity: '1', date: today(), purchased: false });
          setOpen(false);
        },
      });
      return;
    }
    if (selectedBankId !== null) {
      if (!selectedBank || !values.purchased) {
        form.setError('root', { message: 'Банкны саналаа дахин сонгоно уу.' });
        return;
      }
      linkBank.mutate({
        id: selectedBankId,
        data: editing
          ? { fixedAssetId: editing.id, assetUpdate: bankData }
          : bankData,
      }, {
        onSuccess: () => {
          refresh();
          setSelectedBankId(null);
          form.reset({ name: '', unitPrice: '', quantity: '1', date: today(), purchased: false });
          setEditing(null);
          setOpen(false);
        },
      });
      return;
    }
    const mutation = editing ? update : create;
    mutation.mutate({
      ...(editing ? { id: editing.id } : {}),
      data,
    } as never, {
      onSuccess: () => {
        refresh();
        form.reset({ name: '', unitPrice: '', quantity: '1', date: today(), purchased: false });
        setEditing(null);
        setOpen(false);
      },
    });
  };
  const deleteAsset = (asset: FixedAsset) => {
    if (!window.confirm(`"${asset.name}" хөрөнгийг устгах уу?${asset.purchased ? ' Холбоотой кассын зарлага мөн устна.' : ''}`)) return;
    deletion.request(`/fixed-assets/${asset.id}`, `${asset.name} эд хөрөнгө`);
  };
  return <div className="page-enter">
    <div className="mb-7 flex flex-wrap items-center justify-end gap-2">
      <PendingFixedAssetsLauncher onOpen={() => setPendingDrawerOpen(true)} />
      {canEdit && <Button onClick={startCreate} data-testid="button-add-fixed-asset"><Plus className="size-4" />Шинээр нэмэх</Button>}
    </div>
    <PendingFixedAssetsDrawer open={pendingDrawerOpen} onOpenChange={setPendingDrawerOpen} canRegister={canEdit} onRegister={startPendingRegister} />
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="border-b border-border px-5 py-4"><h2 className="text-base font-bold">Тоног төхөөрөмж, хөрөнгийн жагсаалт</h2><p className="mt-1 text-xs text-muted-foreground">“Худалдан авсан” нь кассын зарлагатай худалдан авалтыг, “Бүртгэсэн” нь кассын зарлага шинээр үүсгэхгүй хөрөнгийн бүртгэлийг тэмдэглэнэ. Банкны зарлагатай холбосон хөрөнгө банкны холбоосын төлөвтэй харагдана.</p></div>
      {list.isLoading ? <div className="space-y-3 p-5"><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /></div> : list.isError ? <ErrorBlock onRetry={() => list.refetch()} /> : !list.data?.length ? <EmptyState title="Эд хөрөнгө бүртгэгдээгүй" detail="Тоног төхөөрөмж эсвэл хөрөнгөө шинээр нэмнэ үү." icon={BriefcaseBusiness} /> : <FixedAssetTable assets={list.data} onEdit={startEdit} onDelete={deleteAsset} deleting={deletion.isPending} />}
    </section>
    {open && <Modal title={pendingAsset ? 'Бүртгэлгүй эд хөрөнгийг бүртгэх' : editing ? 'Эд хөрөнгө засах' : 'Эд хөрөнгө шинээр нэмэх'} detail="Тоног төхөөрөмж, хөрөнгийн мэдээллийг бүртгэнэ." onClose={() => { if (!registerPending.isPending && !linkingPendingAsset) setOpen(false); }}>
      {pendingAsset && (
        <div className="mb-4 space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950" data-testid="pending-fixed-asset-facts">
          <p>{dateLabel(pendingAsset.date)} · {pendingAsset.accountCode} {pendingAsset.accountName}</p>
          <p>{pendingAsset.description}</p>
          <p>Банкны дүн: {money(pendingAsset.amount)}. Огноо болон нийт дүн яг таарах ёстой. Касс, журнал дахин бичигдэхгүй.</p>
          {!pendingMatches && <p role="alert" className="font-semibold text-destructive">Огноо эсвэл нийт дүн ({money(amount)}) банкны гүйлгээтэй зөрж байна.</p>}
        </div>
      )}
      {pendingAsset && <PendingFixedAssetSuggestions key={pendingAsset.id} pending={pendingAsset} disabled={registerPending.isPending} onBusyChange={setLinkingPendingAsset} onLinked={() => { setOpen(false); setPendingAsset(null); }} />}
      <Form {...form}><form onSubmit={form.handleSubmit(submit)} className="space-y-5" data-testid="form-fixed-asset">
        <label className="block space-y-2 text-xs font-semibold">Нэр<input className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('name', { required: true })} data-testid="input-fixed-asset-name" /></label>
        <div className="grid gap-4 sm:grid-cols-2"><label className="space-y-2 text-xs font-semibold">Үнэ<input type="number" min="0" step="0.01" className="h-10 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm outline-none focus:border-primary" {...form.register('unitPrice', { required: true, min: 0 })} data-testid="input-fixed-asset-price" /></label><label className="space-y-2 text-xs font-semibold">Тоо ширхэг<input type="number" min="1" step="1" className="h-10 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm outline-none focus:border-primary" {...form.register('quantity', { required: true, min: 1 })} data-testid="input-fixed-asset-quantity" /></label></div>
        <label className="block space-y-2 text-xs font-semibold">Огноо<input type="date" readOnly={Boolean(pendingAsset)} className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary read-only:bg-muted" {...form.register('date', { required: true })} data-testid="input-fixed-asset-date" /></label>
         {!pendingAsset && <label className="flex items-start gap-3 rounded-xl border border-border bg-secondary/35 p-4 text-sm font-semibold"><input type="checkbox" className="mt-0.5 size-4 accent-primary" {...form.register('purchased')} data-testid="checkbox-fixed-asset-purchased" /><span>Худалдан авсан<p className="mt-1 font-normal text-muted-foreground">Сонговол худалдан авалтын кассын зарлага бүртгэнэ. Сонгоогүй бол хөрөнгийг бүртгэх бөгөөд кассын зарлага шинээр үүсгэхгүй. Банкны гүйлгээтэй холбохдоо банк, касс, журналыг холболтын үйлдэл хамтад нь бүртгэнэ.</p></span></label>}
         {!pendingAsset && (editing?.bankTransactionId ? <p className="rounded-xl border border-border p-3 text-xs text-muted-foreground">Банк #{editing.bankTransactionId}-тай холбогдсон. Холбоотой хөрөнгийн огноо, нийт дүн банкны гүйлгээтэй таарах ёстой.</p> : (
           <div className="space-y-2 rounded-xl border border-border p-4" data-testid="fixed-asset-bank-suggestions">
             <p className="text-sm font-semibold">Банкны гүйлгээний санал</p>
             <p className="text-xs text-muted-foreground">Зөвхөн огноо, нийт дүн яг таарсан, холбогдоогүй банкны зарлагыг харуулна. Гүйлгээ сонговол хөрөнгө, касс, журнал хамт холбогдоно.</p>
             {!canSuggest ? <p className="text-xs text-muted-foreground">Санал харахын тулд нэр, үнэ, тоо ширхэг, огноог бөглөнө үү.</p>
               : suggestions.isLoading ? <LoadingBlock className="h-10" />
               : suggestions.isError ? <ErrorBlock onRetry={() => suggestions.refetch()} />
               : <div className="space-y-2">
                   <label className="flex items-center gap-2 text-sm"><input type="radio" name="fixed-asset-bank" checked={selectedBankId === null} onChange={() => setSelectedBankId(null)} />Банкгүй хадгалах</label>
                   {suggestions.data?.length ? suggestions.data.map((bank) => <label key={bank.id} className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-2 text-sm">
                     <input type="radio" name="fixed-asset-bank" checked={selectedBankId === bank.id} onChange={() => { setSelectedBankId(bank.id); form.setValue('purchased', true); form.clearErrors('root'); }} data-testid={`select-fixed-asset-bank-${bank.id}`} />
                     <span><span className="font-semibold">{dateLabel(bank.transactionAt)} · {money(bank.amount)} · {bank.score}%</span><span className="block text-xs text-muted-foreground">{bank.description || `Банк #${bank.id}`}</span></span>
                   </label>) : <p className="text-xs text-muted-foreground">Тохирох банкны зарлага алга.</p>}
                 </div>}
           </div>
         ))}
         {form.formState.errors.root?.message && <p className="text-xs font-semibold text-destructive">{form.formState.errors.root.message}</p>}
         {(create.isError || update.isError || linkBank.isError || registerPending.isError) && <p className="text-xs font-semibold text-destructive">{(registerPending.error as { data?: { error?: string } })?.data?.error ?? 'Хадгалж чадсангүй. Банкны гүйлгээ өөр бичилтэд холбогдсон, дүн/огноо зөрсөн эсвэл кассын өдөр өндөрлөсөн байж болно.'}</p>}
        <FixedAssetDetailsFields value={values.details ?? {}} onChange={details => form.setValue('details', details, { shouldDirty: true })} totalAmount={amount} assetCode={editing?.assetCode} requireBasics={!editing} />
        <div className="flex justify-end gap-2 border-t border-border pt-5"><Button type="button" variant="outline" disabled={registerPending.isPending || linkingPendingAsset} onClick={() => setOpen(false)}>Болих</Button><Button type="submit" disabled={linkingPendingAsset || create.isPending || update.isPending || linkBank.isPending || registerPending.isPending || (selectedBankId !== null && !selectedBank) || (Boolean(pendingAsset) && !pendingMatches)} data-testid="button-save-fixed-asset">{create.isPending || update.isPending || linkBank.isPending || registerPending.isPending ? 'Хадгалж байна...' : pendingAsset ? 'Бүртгэх' : 'Хадгалах'}</Button></div>
      </form></Form>
    </Modal>}
  </div>;
}
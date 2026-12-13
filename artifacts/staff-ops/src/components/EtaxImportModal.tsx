import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileSpreadsheet, Link2, PlusCircle, SkipForward, Upload, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal, LoadingBlock } from '@/components/ui-primitives';
import { cn } from '@/lib/utils';
import { money, mongolianMonthLabel } from '@/lib/app-shared';
import {
  getListOperatingExpensesQueryKey,
  getListUnlinkedOperatingExpenseEtaxReceiptsQueryKey,
  useConfirmOperatingExpenseEtaxImport,
  usePreviewOperatingExpenseEtaxImport,
  type ChartOfAccount,
  type OperatingExpense,
  type OperatingExpenseEtaxPreviewResponse,
  type OperatingExpenseEtaxPreviewRow,
} from '@workspace/api-client-react';

type RowAction = 'link' | 'create' | 'skip';

type RowDecision = {
  action: RowAction;
  operatingExpenseId: string;
  accountId: string;
  description: string;
  wasAutoMatched: boolean;
};

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Файлыг уншиж чадсангүй.'));
    reader.readAsDataURL(file);
  });
}

export function EtaxImportModal({
  defaultMonth,
  expenses,
  expenseAccounts,
  onClose,
}: {
  defaultMonth: string;
  expenses: OperatingExpense[];
  expenseAccounts: ChartOfAccount[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const previewMutation = usePreviewOperatingExpenseEtaxImport();
  const confirmMutation = useConfirmOperatingExpenseEtaxImport();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [fileName, setFileName] = useState('');
  const [fileBase64, setFileBase64] = useState('');
  const [selectedMonth, setSelectedMonth] = useState<string>(defaultMonth);
  const [preview, setPreview] = useState<OperatingExpenseEtaxPreviewResponse | null>(null);
  const [decisions, setDecisions] = useState<Record<string, RowDecision>>({});
  const [saveUnmatched, setSaveUnmatched] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'matched' | 'unmatched' | 'already_confirmed'>('all');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const expenseById = useMemo(() => new Map(expenses.map((ex) => [ex.id, ex])), [expenses]);
  const sortedExpenses = useMemo(
    () => [...expenses].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id),
    [expenses],
  );
  const defaultAccountId = expenseAccounts[0] ? String(expenseAccounts[0].id) : '';

  const initDecisions = (rows: OperatingExpenseEtaxPreviewRow[]) => {
    const next: Record<string, RowDecision> = {};
    for (const row of rows) {
      if (row.matchStatus === 'matched' && row.matchedExpenseId !== null) {
        next[row.ddtd] = {
          action: 'link',
          operatingExpenseId: String(row.matchedExpenseId),
          accountId: defaultAccountId,
          description: row.vendorName,
          wasAutoMatched: true,
        };
      } else {
        next[row.ddtd] = {
          action: 'skip',
          operatingExpenseId: row.suggestedExpenseIds[0] ? String(row.suggestedExpenseIds[0]) : '',
          accountId: defaultAccountId,
          description: row.vendorName,
          wasAutoMatched: false,
        };
      }
    }
    setDecisions(next);
  };

  const runPreview = (name: string, base64: string, month: string) => {
    setErrorMessage(null);
    previewMutation.mutate(
      { data: { fileName: name, contentBase64: base64, month: month === 'all' ? null : month } },
      {
        onSuccess: (data) => {
          setPreview(data);
          initDecisions(data.receipts);
        },
        onError: (err) => {
          setErrorMessage(err instanceof Error ? err.message : 'eTax файлыг уншихад алдаа гарлаа.');
        },
      },
    );
  };

  const onFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const base64 = await fileToBase64(file);
      setFileName(file.name);
      setFileBase64(base64);
      runPreview(file.name, base64, selectedMonth);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Файлыг уншиж чадсангүй.');
    }
  };

  const onMonthChange = (nextMonth: string) => {
    setSelectedMonth(nextMonth);
    if (fileName && fileBase64) {
      runPreview(fileName, fileBase64, nextMonth);
    }
  };

  const updateDecision = (ddtd: string, patch: Partial<RowDecision>) => {
    setDecisions((prev) => ({
      ...prev,
      [ddtd]: { ...prev[ddtd], ...patch },
    }));
  };

  const counts = useMemo(() => {
    const rows = preview?.receipts ?? [];
    let matched = 0;
    let unmatched = 0;
    let alreadyConfirmed = 0;
    let selectedToConfirm = 0;
    let toSaveUnlinked = 0;
    for (const row of rows) {
      if (row.matchStatus === 'matched') matched += 1;
      else if (row.matchStatus === 'already_confirmed') alreadyConfirmed += 1;
      else unmatched += 1;
      if (row.matchStatus !== 'already_confirmed') {
        const dec = decisions[row.ddtd];
        if (dec && dec.action !== 'skip') selectedToConfirm += 1;
        else if (saveUnmatched && !row.isReturnOrCancelled) toSaveUnlinked += 1;
      }
    }
    return { matched, unmatched, alreadyConfirmed, selectedToConfirm, toSaveUnlinked };
  }, [preview, decisions, saveUnmatched]);

  const visibleReceipts = useMemo(() => {
    const rows = preview?.receipts ?? [];
    if (statusFilter === 'all') return rows;
    return rows.filter((row) => row.matchStatus === statusFilter);
  }, [preview, statusFilter]);

  const onConfirm = () => {
    if (!preview) return;
    const items = [];
    for (const row of preview.receipts) {
      if (row.matchStatus === 'already_confirmed') continue;
      const dec = decisions[row.ddtd];
      if (!dec || dec.action === 'skip') {
        if (saveUnmatched && !row.isReturnOrCancelled) {
          items.push({
            ddtd: row.ddtd,
            receiptDate: row.receiptDate,
            vendorName: row.vendorName,
            vendorTin: row.vendorTin,
            vatAmount: row.vatAmount,
            totalAmount: row.totalAmount,
            taxType: row.taxType,
            source: row.source,
            status: row.status,
            action: 'save_unlinked' as const,
            matchType: 'unlinked' as const,
          });
        }
        continue;
      }
      if (dec.action === 'link') {
        if (!dec.operatingExpenseId) {
          setErrorMessage(`"${row.vendorName}" (${row.receiptDate}) баримтын холбох зардлыг сонгоно уу.`);
          return;
        }
        const expenseId = Number(dec.operatingExpenseId);
        const matchType: 'auto' | 'manual' =
          dec.wasAutoMatched && row.matchedExpenseId === expenseId ? 'auto' : 'manual';
        items.push({
          ddtd: row.ddtd,
          receiptDate: row.receiptDate,
          vendorName: row.vendorName,
          vendorTin: row.vendorTin,
          vatAmount: row.vatAmount,
          totalAmount: row.totalAmount,
          taxType: row.taxType,
          source: row.source,
          status: row.status,
          action: 'link' as const,
          matchType,
          operatingExpenseId: expenseId,
        });
      } else {
        if (!dec.accountId) {
          setErrorMessage(`"${row.vendorName}" (${row.receiptDate}) шинэ зардлын дансыг сонгоно уу.`);
          return;
        }
        items.push({
          ddtd: row.ddtd,
          receiptDate: row.receiptDate,
          vendorName: row.vendorName,
          vendorTin: row.vendorTin,
          vatAmount: row.vatAmount,
          totalAmount: row.totalAmount,
          taxType: row.taxType,
          source: row.source,
          status: row.status,
          action: 'create' as const,
          matchType: 'created' as const,
          accountId: Number(dec.accountId),
          description: dec.description.trim() || row.vendorName,
        });
      }
    }

    if (items.length === 0) {
      setErrorMessage('Баталгаажуулах баримт сонгоогүй байна.');
      return;
    }

    setErrorMessage(null);
    confirmMutation.mutate(
      { data: { items } },
      {
        onSuccess: (res) => {
          qc.invalidateQueries({ queryKey: getListOperatingExpensesQueryKey() });
          qc.invalidateQueries({ queryKey: getListUnlinkedOperatingExpenseEtaxReceiptsQueryKey() });
          window.alert(
            `eTax хадгалалт амжилттай: ${res.confirmedCount} баримт зардалтай холбогдлоо`
            + (res.createdExpenseCount > 0 ? ` (${res.createdExpenseCount} шинэ зардал үүссэн)` : '')
            + (res.unlinkedCount > 0 ? `, ${res.unlinkedCount} холбогдоогүй баримт хадгалагдлаа` : '')
            + (res.skippedCount > 0 ? `, ${res.skippedCount} давхардсан алгассан` : '')
            + '.',
          );
          onClose();
        },
        onError: (err) => {
          setErrorMessage(err instanceof Error ? err.message : 'Баталгаажуулахад алдаа гарлаа.');
        },
      },
    );
  };

  return (
    <Modal
      title="eTax баримт уншуулах"
      detail="eTax-аас татсан худалдан авалтын Excel (.xlsx) файлыг уншиж, аль зардлууд татвараар баталгаажиж байгааг урьдчилан шалгаж тохируулна."
      onClose={onClose}
      wide
    >
      <div className="space-y-4">
        <div className="flex flex-col gap-3 rounded-xl border border-dashed border-border bg-secondary/25 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <FileSpreadsheet className="size-5" />
            </div>
            <div>
              <p className="text-sm font-semibold">{fileName || 'eTax Excel (.xlsx) файл сонгох'}</p>
              <p className="text-xs text-muted-foreground">
                {preview
                  ? `Нийт файлд ${preview.totalInFile} баримт · Одоо харагдаж буй ${preview.filteredCount}`
                  : 'ДДТД, Огноо, Харилцагчийн нэр, ТТД, НӨАТ, Нийт дүн баганатай файл'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {preview && preview.monthsInFile.length > 0 && (
              <select
                value={selectedMonth}
                onChange={(e) => onMonthChange(e.target.value)}
                className="h-9 rounded-lg border border-input bg-background px-3 text-xs font-semibold outline-none focus:border-primary"
                data-testid="select-etax-preview-month"
              >
                <option value="all">Бүх сар ({preview.totalInFile})</option>
                {preview.monthsInFile.map((m) => (
                  <option key={m} value={m}>{mongolianMonthLabel(m)}</option>
                ))}
              </select>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              onChange={onFileChange}
              className="hidden"
              data-testid="input-etax-file"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={previewMutation.isPending}
              data-testid="button-pick-etax-file"
            >
              <Upload className="mr-1.5 size-4" />
              {fileName ? 'Өөр файл сонгох' : 'Файл сонгох'}
            </Button>
          </div>
        </div>

        {errorMessage && (
          <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs font-medium text-destructive" data-testid="etax-error-banner">
            <AlertTriangle className="size-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {previewMutation.isPending && (
          <div className="space-y-2 py-4">
            <LoadingBlock className="h-12" />
            <LoadingBlock className="h-12" />
          </div>
        )}

        {preview && !previewMutation.isPending && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {([
                  ['all', `Бүгд (${preview.receipts.length})`],
                  ['matched', `Автомат таарсан (${counts.matched})`],
                  ['unmatched', `Таараагүй (${counts.unmatched})`],
                  ['already_confirmed', `Өмнө баталгаажсан (${counts.alreadyConfirmed})`],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStatusFilter(key)}
                    className={cn(
                      'rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors',
                      statusFilter === key
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:bg-secondary',
                    )}
                    data-testid={`button-etax-filter-${key}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-xs font-semibold text-primary" data-testid="text-etax-selected-count">
                Баталгаажуулахаар сонгосон: {counts.selectedToConfirm}
              </span>
            </div>

            {visibleReceipts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
                Энэ шүүлтэд тохирох eTax баримт алга.
              </div>
            ) : (
              <div className="max-h-[420px] overflow-auto rounded-xl border border-border">
                <table className="w-full text-left text-xs" data-testid="table-etax-preview">
                  <thead className="sticky top-0 z-10 border-b border-border bg-secondary text-[11px] text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">Баримт</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Дүн / НӨАТ</th>
                      <th className="px-3 py-2.5 font-semibold">Төлөв</th>
                      <th className="px-3 py-2.5 font-semibold">Тохируулга</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-card">
                    {visibleReceipts.map((row) => {
                      const dec = decisions[row.ddtd];
                      const suggestedSet = new Set(row.suggestedExpenseIds);
                      const suggestedExpenses = row.suggestedExpenseIds
                        .map((id) => expenseById.get(id))
                        .filter((ex): ex is OperatingExpense => Boolean(ex));
                      const otherExpenses = sortedExpenses.filter((ex) => !suggestedSet.has(ex.id));

                      return (
                        <tr key={row.ddtd} className={cn(row.isReturnOrCancelled && 'bg-amber-50/40')} data-testid={`row-etax-preview-${row.ddtd}`}>
                          <td className="px-3 py-2.5 align-top">
                            <p className="font-semibold text-foreground">{row.vendorName}</p>
                            <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                              {row.receiptDate}{row.vendorTin ? ` · ТТД ${row.vendorTin}` : ''}
                            </p>
                            <p className="mt-0.5 font-mono text-[10px] text-muted-foreground/80">ДДТД: {row.ddtd}</p>
                            {row.isReturnOrCancelled && (
                              <span className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                                {row.status || 'Буцаалт/Цуцлагдсан'}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right align-top font-mono">
                            <p className="font-bold text-foreground">{money(row.totalAmount)}</p>
                            <p className="mt-0.5 text-[10px] text-muted-foreground">НӨАТ: {money(row.vatAmount)}</p>
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            {row.matchStatus === 'already_confirmed' ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-800">
                                <CheckCircle2 className="size-3" />
                                Өмнө баталгаажсан
                              </span>
                            ) : row.matchStatus === 'matched' ? (
                              <div className="space-y-0.5">
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                  <CheckCircle2 className="size-3" />
                                  Таарсан
                                </span>
                                {row.matchReason && <p className="text-[10px] text-muted-foreground">{row.matchReason}</p>}
                              </div>
                            ) : (
                              <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                                Таараагүй
                              </span>
                            )}
                          </td>
                          <td className="min-w-[260px] px-3 py-2.5 align-top">
                            {row.matchStatus === 'already_confirmed' ? (
                              <p className="text-[11px] text-muted-foreground">
                                {row.matchedExpenseId && expenseById.get(row.matchedExpenseId)
                                  ? `Зардал #${row.matchedExpenseId}: ${expenseById.get(row.matchedExpenseId)!.description}`
                                  : `Зардал #${row.matchedExpenseId}`}
                              </p>
                            ) : dec ? (
                              <div className="space-y-2">
                                <div className="flex flex-wrap gap-1">
                                  {([
                                    ['link', 'Холбох', Link2],
                                    ['create', 'Шинэ зардал', PlusCircle],
                                    ['skip', 'Алгасах', SkipForward],
                                  ] as const).map(([actionKey, label, Icon]) => (
                                    <button
                                      key={actionKey}
                                      type="button"
                                      onClick={() => updateDecision(row.ddtd, { action: actionKey })}
                                      className={cn(
                                        'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-semibold transition-colors',
                                        dec.action === actionKey
                                          ? actionKey === 'skip'
                                            ? 'border-muted-foreground/40 bg-secondary text-foreground'
                                            : 'border-primary bg-primary/10 text-primary'
                                          : 'border-border bg-background text-muted-foreground hover:bg-secondary/60',
                                      )}
                                      data-testid={`button-etax-action-${actionKey}-${row.ddtd}`}
                                    >
                                      <Icon className="size-3" />
                                      {label}
                                    </button>
                                  ))}
                                </div>

                                {dec.action === 'link' && (
                                  <select
                                    value={dec.operatingExpenseId}
                                    onChange={(e) => updateDecision(row.ddtd, { operatingExpenseId: e.target.value })}
                                    className="h-8 w-full rounded-md border border-input bg-background px-2 text-[11px] outline-none focus:border-primary"
                                    data-testid={`select-etax-expense-${row.ddtd}`}
                                  >
                                    <option value="">Холбох зардал сонгох...</option>
                                    {suggestedExpenses.length > 0 && (
                                      <optgroup label="Санал болгосон зардлууд">
                                        {suggestedExpenses.map((ex) => (
                                          <option key={ex.id} value={ex.id}>
                                            ★ {ex.date} · {money(ex.amount)} · {ex.description}
                                          </option>
                                        ))}
                                      </optgroup>
                                    )}
                                    <optgroup label="Бүх зардал">
                                      {otherExpenses.map((ex) => (
                                        <option key={ex.id} value={ex.id}>
                                          {ex.date} · {money(ex.amount)} · {ex.description}
                                        </option>
                                      ))}
                                    </optgroup>
                                  </select>
                                )}

                                {dec.action === 'create' && (
                                  <div className="space-y-1.5">
                                    <select
                                      value={dec.accountId}
                                      onChange={(e) => updateDecision(row.ddtd, { accountId: e.target.value })}
                                      className="h-8 w-full rounded-md border border-input bg-background px-2 text-[11px] outline-none focus:border-primary"
                                      data-testid={`select-etax-account-${row.ddtd}`}
                                    >
                                      <option value="">Зардлын данс сонгох...</option>
                                      {expenseAccounts.map((acc) => (
                                        <option key={acc.id} value={acc.id}>
                                          {acc.code} · {acc.name}
                                        </option>
                                      ))}
                                    </select>
                                    <input
                                      type="text"
                                      value={dec.description}
                                      onChange={(e) => updateDecision(row.ddtd, { description: e.target.value })}
                                      placeholder="Зардлын утга"
                                      className="h-8 w-full rounded-md border border-input bg-background px-2 text-[11px] outline-none focus:border-primary"
                                      data-testid={`input-etax-description-${row.ddtd}`}
                                    />
                                  </div>
                                )}
                              </div>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          {preview ? (
            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground">
              <input
                type="checkbox"
                checked={saveUnmatched}
                onChange={(e) => setSaveUnmatched(e.target.checked)}
                className="size-4 accent-primary"
                data-testid="checkbox-etax-save-unmatched"
              />
              <span>Үлдсэн таараагүй баримтуудыг &quot;Холбогдоогүй eTax баримт&quot; таб-д хадгалах ({counts.toSaveUnlinked})</span>
            </label>
          ) : <div />}
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Хаах
            </Button>
            {preview && (
              <Button
                type="button"
                onClick={onConfirm}
                disabled={confirmMutation.isPending || (counts.selectedToConfirm === 0 && counts.toSaveUnlinked === 0)}
                data-testid="button-confirm-etax-import"
              >
                {confirmMutation.isPending
                  ? 'Хадгалж байна...'
                  : `Хадгалах (${counts.selectedToConfirm + counts.toSaveUnlinked})`}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

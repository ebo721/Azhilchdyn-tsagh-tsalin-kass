import { type ChangeEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { useFieldArray, useForm } from 'react-hook-form';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { PendingInventoryPurchasesDrawer, PendingPurchasesLauncher } from '@/components/PendingInventoryPurchases';
import {
  InventoryIssueToolbar,
  InventoryMaterialToggle,
  InventoryPurchaseToolbar,
  defaultIssueFilters,
  defaultPurchaseFilters,
  type IssueFilters,
  type PurchaseFilters,
} from '@/components/InventoryPurchaseToolbar';
import { InventoryPurchaseList, type PurchaseSort, type PurchaseSortField } from '@/components/InventoryPurchaseList';
import { InventoryPurchasePayment, invalidateInventoryPayments } from '@/components/InventoryPurchasePayment';
import { InventorySectionSelect } from '@/components/InventorySectionSelect';
import { inventorySectionHref, inventorySections, parseInventorySection, type InventorySection } from '@/lib/inventory-sections';
import { INVENTORY_PURCHASE_PAYMENT_PERMISSION, hasMenuSection, type MenuStaffRole } from '@workspace/api-zod/staff-menu-policy';
import { useCanEditMenu, useCanUseMenuAction } from '@/hooks/useCanEditMenu';
import { PendingPurchaseSuggestions } from '@/components/PendingPurchaseSuggestions';
import { PurchaseBankConnection } from '@/components/PurchaseBankConnection';
import { SupplierCombobox } from '@/components/SupplierCombobox';
import { useRegisterPendingInventoryPurchase, useMergeInventorySupplier, getListPendingInventoryPurchasesQueryKey, type PendingInventoryPurchase } from '@workspace/api-client-react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  Activity,
  ArrowDownLeft,
  ArrowRightLeft,
  ArrowUpRight,
  Banknote,
  BookOpen,
  BriefcaseBusiness,
  Copy,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  Coins,
  EyeOff,
  LayoutDashboard,
  Landmark,
  LockKeyhole,
  LogOut,
  Menu,
  Pencil,
  PackageOpen,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Timer,
  Trash2,
  TrendingUp,
  Upload,
  UserRound,
  UsersRound,
  WalletCards,
  X,
} from 'lucide-react';
import {
  CashTransactionType,
  getGetCashSummaryQueryKey,
  getGetDashboardQueryKey,
  getGetAuthSessionQueryKey,
  getGetPayrollAdvanceQueryKey,
  getGetPayrollQueryKey,
  getGetPayrollScheduleQueryKey,
  getListCashTransactionsQueryKey,
  getListBankTransactionsQueryKey,
  getListBankAccountsQueryKey,
  getListBankTransactionCashSuggestionsQueryKey,
  getListCashClosuresQueryKey,
  getListEmployeesQueryKey,
  getListEmployeeSalaryHistoryQueryKey,
  getListInventoryPurchasesQueryKey,
  getListInventoryItemsQueryKey,
  getListInventorySuppliersQueryKey,
  getListInventoryIssuesQueryKey,
  getListFixedAssetsQueryKey,
  getListDeletionRequestsQueryKey,
  getListUsersQueryKey,
  getListChartOfAccountsQueryKey,
  getListUnclearTransactionsQueryKey,
  useCreateCashTransaction,
  useUpdateCashTransaction,
  useUpdateBankCashTransactionIncomeMonth,
  useDeleteCashTransaction,
  useCloseCashDay,
  useCreateEmployee,
  useDeleteAttendance,
  useDeleteEmployee,
  useDeleteShift,
  useGetCashSummary,
  useGetAuthSession,
  useGetDashboard,
  useGetHourBalance,
  useGetPayroll,
  useGetPayrollSchedule,
  useUpdatePayrollSchedule,
  useGetPayrollAdvance,
  useListCashTransactions,
  useListBankTransactions,
  useListBankAccounts,
  useCreateBankAccount,
  useUpdateBankTransactionAccount,
  useListCashClosures,
  useListEmployees,
  useListEmployeeSalaryHistory,
  useListInventoryPurchases,
  useListInventorySuppliers,
  useUpdateInventorySupplier,
  useCreateInventoryPurchase,
  useListInventoryItems,
  useUpdateInventoryItem,
  useUpdateInventoryPurchase,
  useCancelInventoryPurchasePayment,
  useCancelBankTransactionPurchaseGroup,
  useDeleteInventoryPurchase,
  useReclassifyInventoryPurchaseAsExpense,
  useListInventoryIssues,
  useConfirmInventoryClosingIssue,
  getListInventoryClosingBalancesQueryKey,
  useCreateInventoryIssue,
  useUpdateInventoryIssue,
  useDeleteInventoryIssue,
  useListInventoryMaterialRequests,
  useUpdateInventoryMaterialRequestStatus,
  getListInventoryMaterialRequestsQueryKey,
  useListFixedAssets,
  useCreateFixedAsset,
  useUpdateFixedAsset,
  useDeleteFixedAsset,
  useCreateDeletionRequest,
  useListDeletionRequests,
  useApproveDeletionRequest,
  useCancelDeletionRequest,
  useListShifts,
  useListUsers,
  useListChartOfAccounts,
  useCreateChartOfAccount,
  useUpdateChartOfAccount,
  useDeleteChartOfAccount,
  useListUnclearTransactions,
  getListOperatingExpensesQueryKey,
  getListOperatingExpensePaymentBankSuggestionsQueryKey,
  useListOperatingExpenses,
  useCreateOperatingExpense,
  useUpdateOperatingExpense,
  useListOperatingExpensePaymentBankSuggestions,
  useConfirmOperatingExpensePayment,
  useCancelOperatingExpensePayment,
  useLoginHrManager,
  useLogoutHrManager,
  useRevertPayrollAdvanceApproval,
  useUpsertPayrollAdjustment,
  useApprovePayrollAdvance,
  useUpdateEmployee,
  useUpdateEmployeeSalaryHistory,
  useUpdatePayrollAdvancePayment,
  useUpdateUser,
  useDeleteUser,
  useImportKapitronBankTransactions,
  useLinkBankTransactionToCash,
  useListBankTransactionCashSuggestions,
  useTransferBankTransactionToCash,
  useMarkTransactionUnclear,
  type Employee,
  type EmployeeSalaryHistory,
  type CashTransaction,
  type InventoryPurchase,
  type InventorySupplier,
  type InventoryItem,
  type InventoryIssue,
  type InventoryMaterialRequest,
  InventoryMaterialRequestStatus,
  type FixedAsset,
  type PayrollLine,
  type PayrollScheduleInput,
  type User,
  type ChartOfAccount,
  type ChartOfAccountInput,
  type BankTransaction,
  type BankAccount,
  type CashTransactionSuggestion,
  type UnclearTransaction,
  type OperatingExpense,
  type OperatingExpenseBankSuggestion,
} from '@workspace/api-client-react';
import { Link, Route, Switch, useLocation, useSearch, Router as WouterRouter } from 'wouter';
import NotFound from '@/pages/not-found';
import { EmptyState, ErrorBlock, LoadingBlock, Modal, PageHeading, StatCard, StatusPill } from '@/components/ui-primitives';
import { AppShell } from '@/components/AppShell';
import { HourBalance } from '@/pages/HourBalance';
import { InventoryCustodianSelect } from '@/pages/InventoryCustodianSelect';
import { InventoryClosingBalances } from '@/pages/InventoryClosingBalances';
import { InventoryOpeningBalances } from '@/pages/InventoryOpeningBalances';
import { InventoryItemHistory } from '@/pages/InventoryItemHistory';
import { InventoryStockTable } from '@/pages/InventoryStockTable';
import { issueCatalogOptions } from '@/pages/inventoryIssueOptions';
import { Dashboard } from '@/pages/Dashboard';
import { Employees } from '@/pages/Employees';
import { AttendancePage } from '@/pages/Attendance';
import { Payroll } from '@/pages/Payroll';
import { Cash, CashLegacy, CashDayCloseControls, AccountLabel, BankTransactions, bankDateTimeLabel } from '@/pages/Cash';
import { FixedAssets } from '@/pages/FixedAssets';
import { money, exactMoney, dateLabel, today, currentMonth, shiftMonth } from '@/lib/app-shared';
import { useQueueDeletion } from '@/hooks/useQueueDeletion';
const mongolianMonthLabel = (value: string) => { const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value); return match ? `${match[1]} он ${Number(match[2])} сар` : value; };


export const inventoryUnits = ['ширхэг', 'кг', 'грамм', 'литр', 'мл', 'метр', 'багц', 'хайрцаг'] as const;
const inventoryMaterialTypes = [
  { value: 'food', label: 'Хүнсний бараа материал' },
  { value: 'supply', label: 'Хангамжийн материал' },
] as const;
type InventoryMaterialType = typeof inventoryMaterialTypes[number]['value'];
const inventoryIssuePurposes = ['Түлш', 'УБ гал тогоо', 'Бусад'] as const;
const inventoryPurchasesPerPage = 20;
type InventoryForm = {
  materialType: InventoryMaterialType;
  supplierName: string;
  hasReceipt: boolean;
  date: string;
  discountAmount: string;
  responsibleEmployeeId: string;
  items: Array<{ inventoryItemId?: number; name: string; category: string; unit: typeof inventoryUnits[number]; quantity: string; unitPrice: string; totalAmount: string }>;
};
type PurchaseAmountField = 'quantity' | 'unitPrice' | 'totalAmount';
const formatCalcNumber = (value: number, maxDecimals: number) => {
  if (!Number.isFinite(value) || value < 0) return '';
  const rounded = Number(value.toFixed(maxDecimals));
  return Object.is(rounded, -0) ? '0' : String(rounded);
};

export function Inventory() {
  const session = useGetAuthSession();
  const canReadSection = (key: string) => hasMenuSection((session.data?.role ?? 'viewer') as MenuStaffRole, session.data?.menuPaths, '/inventory', key);
  const canManageMaterialRequests = useCanEditMenu('/inventory', 'requests');
  const canEditPurchases = useCanEditMenu('/inventory', 'purchases');
  const canPayPurchases = useCanUseMenuAction(INVENTORY_PURCHASE_PAYMENT_PERMISSION);
  const search = useSearch();
  const [, navigate] = useLocation();
  const inventoryTab = parseInventorySection(search);
  const setInventoryTab = (section: InventorySection) => navigate(inventorySectionHref(section));
  const [purchaseMonth, setPurchaseMonth] = useState(currentMonth());
  const [issueMonth, setIssueMonth] = useState(currentMonth());
  const [selectedSupplier, setSelectedSupplier] = useState<InventorySupplier | null>(null);
  const purchaseQueryParams = /^\d{4}-(0[1-9]|1[0-2])$/.test(purchaseMonth) ? { month: purchaseMonth } : undefined;
  const issueQueryParams = /^\d{4}-(0[1-9]|1[0-2])$/.test(issueMonth) ? { month: issueMonth } : undefined;
  const purchasesQuery = useListInventoryPurchases(purchaseQueryParams, {
    query: {
      queryKey: getListInventoryPurchasesQueryKey(purchaseQueryParams),
      enabled: canReadSection('purchases') && inventoryTab === 'purchases',
      staleTime: 15000,
      refetchOnMount: 'always',
    },
  });
  const supplierPurchaseParams = selectedSupplier ? { supplierName: selectedSupplier.name } : undefined;
  const supplierPurchasesQuery = useListInventoryPurchases(supplierPurchaseParams, {
    query: {
      queryKey: getListInventoryPurchasesQueryKey(supplierPurchaseParams),
      enabled: Boolean(selectedSupplier),
      staleTime: 15000,
    },
  });
  const suppliers = useListInventorySuppliers({ query: { queryKey: getListInventorySuppliersQueryKey(), enabled: canReadSection('suppliers') || canReadSection('purchases') } });
  const updateSupplier = useUpdateInventorySupplier();
  const catalog = useListInventoryItems({ query: { queryKey: getListInventoryItemsQueryKey(), staleTime: 15000, refetchOnMount: 'always' } });
  const updateCatalogItem = useUpdateInventoryItem();
  const issues = useListInventoryIssues(issueQueryParams, {
    query: {
      queryKey: getListInventoryIssuesQueryKey(issueQueryParams),
      enabled: canReadSection('issues') && inventoryTab === 'issues',
      staleTime: 15000,
      refetchOnMount: 'always',
    },
  });
  const create = useCreateInventoryPurchase();
  const update = useUpdateInventoryPurchase();
  const reclassify = useReclassifyInventoryPurchaseAsExpense();
  const chartOfAccounts = useListChartOfAccounts();
  const cancelPurchasePayment = useCancelInventoryPurchasePayment();
  const cancelPurchaseGroup = useCancelBankTransactionPurchaseGroup();
  const deletion = useQueueDeletion();
  const remove = deletion;
  const removeIssue = deletion;
  const createIssue = useCreateInventoryIssue();
  const updateIssue = useUpdateInventoryIssue();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [pendingPurchase, setPendingPurchase] = useState<PendingInventoryPurchase | null>(null);
  const [linkingPendingPurchase, setLinkingPendingPurchase] = useState(false);
  const [purchaseFilters, setPurchaseFilters] = useState<PurchaseFilters>(defaultPurchaseFilters);
  const [issueFilters, setIssueFilters] = useState<IssueFilters>(defaultIssueFilters);
  const [pendingDrawerOpen, setPendingDrawerOpen] = useState(false);
  const returnToPendingDrawer = useRef(false);
  const registerPending = useRegisterPendingInventoryPurchase();
  const [editing, setEditing] = useState<InventoryPurchase | null>(null);
  const [selectedPurchase, setSelectedPurchase] = useState<InventoryPurchase | null>(null);
  const [paymentPurchase, setPaymentPurchase] = useState<InventoryPurchase | null>(null);
  const [editingSupplier, setEditingSupplier] = useState<InventorySupplier | null>(null);
  const [mergeTargetName, setMergeTargetName] = useState('');
  const [mergeTargetId, setMergeTargetId] = useState<number | null>(null);
  const mergeSupplier = useMergeInventorySupplier();
  const [stockSearch, setStockSearch] = useState('');
  const [materialTypeTab, setMaterialTypeTab] = useState<InventoryMaterialType>('food');
  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null);
  const [categoryItem, setCategoryItem] = useState<InventoryItem | null>(null);
  const [openingSignal, setOpeningSignal] = useState(0);
  const [closingSignal, setClosingSignal] = useState(0);
  const [closingEdit, setClosingEdit] = useState<{ id: number | null; n: number }>({ id: null, n: 0 });
  const confirmClosingIssue = useConfirmInventoryClosingIssue();
  const confirmIssue = async (issue: InventoryIssue) => {
    if (!window.confirm(`${issue.itemName} барааны ${issue.quantity} ${issue.unit} зарлагыг баталгаажуулах уу? Үлдэгдэл FIFO өртгөөр хасагдана.`)) return;
    try {
      await confirmClosingIssue.mutateAsync({ id: issue.id });
      await Promise.all([getListInventoryIssuesQueryKey(), getListInventoryItemsQueryKey(), getListInventoryClosingBalancesQueryKey()].map((queryKey) => qc.invalidateQueries({ queryKey })));
    } catch (e) {
      const d = (e as { data?: { error?: string } } | null)?.data;
      window.alert(d?.error || (e instanceof Error ? e.message : 'Баталгаажуулж чадсангүй.'));
    }
  };
  const editClosingFromIssue = (issue: InventoryIssue) => { setClosingEdit((p) => ({ id: issue.closingBalanceId ?? null, n: p.n + 1 })); setInventoryTab('stock'); };
  const [issueOpen, setIssueOpen] = useState(false);
  const [editingIssue, setEditingIssue] = useState<InventoryIssue | null>(null);
  const [purchasePage, setPurchasePage] = useState(1);
  const [purchaseSort, setPurchaseSort] = useState<PurchaseSort>({ field: 'date', dir: 'desc' });
  const togglePurchaseSort = (field: PurchaseSortField) => {
    setPurchaseSort((prev) => prev.field === field
      ? { field, dir: prev.dir === 'desc' ? 'asc' : 'desc' }
      : { field, dir: 'desc' });
  };
  const [reclassifyPurchase, setReclassifyPurchase] = useState<InventoryPurchase | null>(null);
  const rowEditHistoryRef = useRef<Record<string, PurchaseAmountField[]>>({});
  const form = useForm<InventoryForm>({
    defaultValues: { materialType: 'food', supplierName: '', hasReceipt: false, date: today(), discountAmount: '', responsibleEmployeeId: '', items: [{ name: '', category: '', unit: 'ширхэг', quantity: '1', unitPrice: '', totalAmount: '' }] },
  });
  const rows = useFieldArray({ control: form.control, name: 'items' });
  const handleItemAmountChange = (index: number, rowId: string, field: PurchaseAmountField, rawValue: string) => {
    form.setValue(`items.${index}.${field}`, rawValue, { shouldDirty: true });
    const history = rowEditHistoryRef.current[rowId] ?? [];
    const prev = history.find((entry) => entry !== field);
    rowEditHistoryRef.current[rowId] = [field, ...history.filter((entry) => entry !== field)].slice(0, 2);
    if (rawValue.trim() === '') return;
    const val = Number(rawValue);
    if (!Number.isFinite(val) || val < 0) return;
    const current = form.getValues(`items.${index}`);
    const q = field === 'quantity' ? val : Number(current?.quantity);
    const p = field === 'unitPrice' ? val : Number(current?.unitPrice);
    const t = field === 'totalAmount' ? val : Number(current?.totalAmount);
    const hasQ = (field === 'quantity' ? rawValue.trim() !== '' : (current?.quantity ?? '').trim() !== '') && Number.isFinite(q) && q > 0;
    const hasP = (field === 'unitPrice' ? rawValue.trim() !== '' : (current?.unitPrice ?? '').trim() !== '') && Number.isFinite(p) && p >= 0;
    const hasT = (field === 'totalAmount' ? rawValue.trim() !== '' : (current?.totalAmount ?? '').trim() !== '') && Number.isFinite(t) && t >= 0;
    if (field === 'quantity') {
      if (!hasQ) return;
      if (prev === 'totalAmount' && hasT) {
        form.setValue(`items.${index}.unitPrice`, formatCalcNumber(t / q, 4), { shouldDirty: true });
      } else if (hasP) {
        form.setValue(`items.${index}.totalAmount`, formatCalcNumber(q * p, 2), { shouldDirty: true });
      } else if (hasT) {
        form.setValue(`items.${index}.unitPrice`, formatCalcNumber(t / q, 4), { shouldDirty: true });
      }
    } else if (field === 'unitPrice') {
      if (prev === 'totalAmount' && hasT && p > 0) {
        form.setValue(`items.${index}.quantity`, formatCalcNumber(t / p, 3), { shouldDirty: true });
      } else if (hasQ) {
        form.setValue(`items.${index}.totalAmount`, formatCalcNumber(q * p, 2), { shouldDirty: true });
      } else if (hasT && p > 0) {
        form.setValue(`items.${index}.quantity`, formatCalcNumber(t / p, 3), { shouldDirty: true });
      }
    } else if (field === 'totalAmount') {
      if (prev === 'unitPrice' && hasP && p > 0) {
        form.setValue(`items.${index}.quantity`, formatCalcNumber(t / p, 3), { shouldDirty: true });
      } else if (hasQ) {
        form.setValue(`items.${index}.unitPrice`, formatCalcNumber(t / q, 4), { shouldDirty: true });
      } else if (hasP && p > 0) {
        form.setValue(`items.${index}.quantity`, formatCalcNumber(t / p, 3), { shouldDirty: true });
      }
    }
  };
  const issueForm = useForm<{ inventoryItemId: string; date: string; quantity: string; purpose: string; responsibleEmployeeId: string }>({
    defaultValues: { inventoryItemId: '', date: today(), quantity: '', purpose: '', responsibleEmployeeId: '' },
  });
  const categoryForm = useForm<{ name: string; category: string }>({ defaultValues: { name: '', category: '' } });
  const reclassifyForm = useForm<{ accountId: string }>({ defaultValues: { accountId: '' } });
  const supplierForm = useForm<{ name: string }>({ defaultValues: { name: '' } });
  const watchedItems = form.watch('items');
  const watchedDiscount = form.watch('discountAmount');
  const itemsSubtotal = watchedItems.reduce((total, item) => {
    const parsedTotal = item.totalAmount !== '' ? Number(item.totalAmount) : Number.NaN;
    const lineAmount = Number.isFinite(parsedTotal) && parsedTotal >= 0
      ? parsedTotal
      : (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0);
    return total + Math.round(lineAmount * 100);
  }, 0) / 100;
  const rawDiscount = Number(watchedDiscount) || 0;
  const discountValue = Number.isFinite(rawDiscount) ? Math.round(rawDiscount * 100) / 100 : 0;
  const grandTotal = Math.max(0, Math.round((itemsSubtotal - Math.max(0, discountValue)) * 100) / 100);
  const discountInvalid = discountValue < 0 || discountValue > itemsSubtotal || (itemsSubtotal > 0 && grandTotal <= 0);
  const purchaseSearch = purchaseFilters.search.trim().toLocaleLowerCase('mn-MN');
  const minPurchaseAmount = purchaseFilters.minAmount.trim() !== '' ? Number(purchaseFilters.minAmount) : Number.NaN;
  const maxPurchaseAmount = purchaseFilters.maxAmount.trim() !== '' ? Number(purchaseFilters.maxAmount) : Number.NaN;
  const filteredPurchases = useMemo(() => {
    const filtered = (purchasesQuery.data ?? []).filter((purchase) => {
      if (purchase.materialType !== materialTypeTab || !purchase.date.startsWith(purchaseMonth)) return false;
      if (purchaseFilters.bank !== 'all' && (purchaseFilters.bank === 'linked') !== Boolean(purchase.bankConnection)) return false;
      if (purchaseFilters.payment !== 'all' && (purchaseFilters.payment === 'paid') !== purchase.paid) return false;
      if (purchaseFilters.receipt !== 'all' && (purchaseFilters.receipt === 'with') !== purchase.hasReceipt) return false;
      if (Number.isFinite(minPurchaseAmount) && purchase.totalAmount < minPurchaseAmount) return false;
      if (Number.isFinite(maxPurchaseAmount) && purchase.totalAmount > maxPurchaseAmount) return false;
      if (!purchaseSearch) return true;
      return [purchase.supplierName, purchase.documentNumber, ...purchase.items.map((item) => item.name)].join(' ').toLocaleLowerCase('mn-MN').includes(purchaseSearch);
    });
    const mult = purchaseSort.dir === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => {
      if (purchaseSort.field === 'amount') {
        const diff = (a.totalAmount - b.totalAmount) * mult;
        if (diff !== 0) return diff;
        const dateDiff = b.date.localeCompare(a.date);
        return dateDiff !== 0 ? dateDiff : b.id - a.id;
      }
      const dateDiff = a.date.localeCompare(b.date) * mult;
      return dateDiff !== 0 ? dateDiff : (a.id - b.id) * mult;
    });
  }, [purchasesQuery.data, materialTypeTab, purchaseMonth, purchaseFilters.bank, purchaseFilters.payment, purchaseFilters.receipt, minPurchaseAmount, maxPurchaseAmount, purchaseSearch, purchaseSort]);
  const filteredPurchaseTotal = filteredPurchases.reduce((total, purchase) => total + purchase.totalAmount, 0);
  const filteredPurchaseAccounts = [...new Map(filteredPurchases
    .filter((purchase) => purchase.accountCode && purchase.accountName)
    .map((purchase) => [purchase.accountId, { code: purchase.accountCode, name: purchase.accountName }])).values()];
  const purchasePageCount = Math.max(1, Math.ceil(filteredPurchases.length / inventoryPurchasesPerPage));
  const safePurchasePage = Math.min(purchasePage, purchasePageCount);
  const paginatedPurchases = filteredPurchases.slice((safePurchasePage - 1) * inventoryPurchasesPerPage, safePurchasePage * inventoryPurchasesPerPage);
  useEffect(() => {
    if (purchasePage > purchasePageCount) setPurchasePage(purchasePageCount);
  }, [purchasePage, purchasePageCount]);
  useEffect(() => setPurchasePage(1), [materialTypeTab, purchaseMonth, purchaseFilters, purchaseSort]);
  useEffect(() => {
    // Return to the pending drawer once the registration modal closes (saved or cancelled).
    if (!open && returnToPendingDrawer.current) {
      returnToPendingDrawer.current = false;
      qc.invalidateQueries({ queryKey: getListPendingInventoryPurchasesQueryKey() });
      setPendingDrawerOpen(true);
    }
  }, [open, qc]);
  const openForm = () => {
    setPendingPurchase(null);
    registerPending.reset();
    setEditing(null);
    rowEditHistoryRef.current = {};
    form.reset({ materialType: materialTypeTab, supplierName: '', hasReceipt: false, date: today(), discountAmount: '', responsibleEmployeeId: '', items: [{ name: '', category: '', unit: 'ширхэг', quantity: '1', unitPrice: '', totalAmount: '' }] });
    setOpen(true);
  };
  const openPendingPurchase = (row: PendingInventoryPurchase) => {
    setPendingDrawerOpen(false);
    returnToPendingDrawer.current = true;
    openForm();
    setPendingPurchase(row);
    form.setValue('materialType', row.materialType);
    form.setValue('date', row.date);
  };
  const editPurchase = (purchase: InventoryPurchase) => {
    setPendingPurchase(null);
    registerPending.reset();
    setEditing(purchase);
    rowEditHistoryRef.current = {};
    form.reset({
      materialType: purchase.materialType,
      supplierName: purchase.supplierName,
      hasReceipt: purchase.hasReceipt,
      date: purchase.date,
      discountAmount: purchase.discountAmount ? String(purchase.discountAmount) : '',
      responsibleEmployeeId: purchase.responsibleEmployeeId != null ? String(purchase.responsibleEmployeeId) : '',
      items: purchase.items.map((item) => ({
        inventoryItemId: item.inventoryItemId,
        name: item.name,
        category: item.category,
        unit: item.unit as typeof inventoryUnits[number],
        quantity: String(item.quantity),
        unitPrice: String(item.unitPrice),
        totalAmount: formatCalcNumber(item.totalAmount, 2),
      })),
    });
    setOpen(true);
  };
  const submit = (values: InventoryForm) => {
    if (linkingPendingPurchase || discountInvalid) return;
    if (!editing && !values.responsibleEmployeeId) return;
    if (pendingPurchase && Math.round(grandTotal * 100) !== Math.round(pendingPurchase.amount * 100)) return;
    const data = {
      responsibleEmployeeId: values.responsibleEmployeeId ? Number(values.responsibleEmployeeId) : undefined,
      materialType: values.materialType,
      supplierName: values.supplierName,
      hasReceipt: values.hasReceipt,
      date: values.date,
      discountAmount: Math.max(0, Math.round((Number(values.discountAmount) || 0) * 100) / 100),
      items: values.items.map((item) => {
        const parsedTotal = item.totalAmount !== '' ? Number(item.totalAmount) : Number.NaN;
        return {
          inventoryItemId: item.inventoryItemId,
          name: item.name,
          category: item.category,
          unit: item.unit,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unitPrice),
          ...(Number.isFinite(parsedTotal) && parsedTotal >= 0 ? { totalAmount: Math.round(parsedTotal * 100) / 100 } : {}),
        };
      }),
    };
    const options = {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListInventoryPurchasesQueryKey() });
        qc.invalidateQueries({ queryKey: getListInventorySuppliersQueryKey() });
        qc.invalidateQueries({ queryKey: getListCashTransactionsQueryKey() });
        qc.invalidateQueries({ queryKey: getGetCashSummaryQueryKey() });
        catalog.refetch();
        setOpen(false);
        setEditing(null);
        setPendingPurchase(null);
        qc.invalidateQueries({ queryKey: getListPendingInventoryPurchasesQueryKey() });
        qc.invalidateQueries({ queryKey: getListBankTransactionsQueryKey() });
        qc.invalidateQueries({ predicate: q => typeof q.queryKey[0] === 'string' && q.queryKey[0].startsWith('/api/journal') });
      },
    };
    if (pendingPurchase) registerPending.mutate({ id: pendingPurchase.id, data }, options);
    else if (editing) update.mutate({ id: editing.id, data }, options);
    else create.mutate({ data }, options);
  };
  const editCategory = (item: InventoryItem) => {
    setCategoryItem(item);
    categoryForm.reset({ name: item.name, category: item.category });
  };
  const submitCategory = (values: { name: string; category: string }) => {
    if (!categoryItem) return;
    updateCatalogItem.mutate({ id: categoryItem.id, data: values }, {
      onSuccess: () => {
        catalog.refetch();
        qc.invalidateQueries({ queryKey: getListInventoryPurchasesQueryKey() });
        qc.invalidateQueries({ queryKey: getListInventorySuppliersQueryKey() });
        setCategoryItem(null);
      },
    });
  };
  const filteredCatalog = catalog.data?.filter((item) => item.quantity > 0 && item.materialType === materialTypeTab && `${item.name} ${item.category}`.toLocaleLowerCase('mn-MN').includes(stockSearch.toLocaleLowerCase('mn-MN'))) ?? [];
  const deletePurchase = (purchase: InventoryPurchase) => {
    if (!window.confirm(`"${purchase.supplierName}" худалдан авалтыг устгах уу?`)) return;
    deletion.request(`/inventory/purchases/${purchase.id}`, `${purchase.supplierName} · ${money(purchase.totalAmount)}`);
  };
  const openReclassify = (purchase: InventoryPurchase) => {
    setReclassifyPurchase(purchase);
    reclassifyForm.reset({ accountId: '' });
  };
  const submitReclassify = (values: { accountId: string }) => {
    if (!reclassifyPurchase) return;
    reclassify.mutate({ id: reclassifyPurchase.id, data: { accountId: Number(values.accountId) } }, {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListInventoryPurchasesQueryKey() });
        qc.invalidateQueries({ queryKey: getListInventoryItemsQueryKey() });
        qc.invalidateQueries({ queryKey: getListOperatingExpensesQueryKey() });
        qc.invalidateQueries({ queryKey: getGetCashSummaryQueryKey() });
        qc.invalidateQueries({ queryKey: getListCashTransactionsQueryKey() });
        setReclassifyPurchase(null);
      },
    });
  };
  const togglePurchasePayment = (purchase: InventoryPurchase, checked: boolean) => {
    if (cancelPurchaseGroup.isPending) return;
    if (checked) {
      setPaymentPurchase(purchase);
      return;
    }
    if (purchase.paymentGroupBankTransactionId !== null) {
      const bankId = purchase.paymentGroupBankTransactionId;
      const count = purchasesQuery.data?.filter((item) => item.paymentGroupBankTransactionId === bankId).length ?? 0;
      if (!window.confirm(`Банкны #${bankId} гүйлгээгээр хамт төлөгдсөн ${count} худалдан авалтын БҮХ төлбөрийг цуцлах уу? Кассын бүртгэл ба журналын бичилт хамт буцаагдана.`)) return;
      cancelPurchaseGroup.mutate({ id: bankId }, {
        onSuccess: () => {
          [getListInventoryPurchasesQueryKey(), getListCashTransactionsQueryKey(),
            getListBankTransactionsQueryKey(), getGetCashSummaryQueryKey()]
            .forEach((queryKey) => qc.invalidateQueries({ queryKey }));
        },
        onError: (error) => window.alert(error instanceof Error ? error.message : 'Багц төлбөрийг цуцалж чадсангүй.'),
      });
      return;
    }
    if (!window.confirm(`"${purchase.supplierName}" худалдан авалтын БҮХ төлбөрийг цуцлах уу? Авлагаас хаасан дүн авлагад буцаж нэмэгдэж, банкны холбоос ба холбогдох кассын зарлага хамт цуцлагдана.`)) return;
    cancelPurchasePayment.mutate({ id: purchase.id }, {
      onSuccess: async () => {
        await invalidateInventoryPayments(qc);
        setPaymentPurchase(null);
      },
      onError: error => window.alert((error as { data?: { error?: string } })?.data?.error ?? 'Төлбөрийг цуцалж чадсангүй.'),
    });
  };
  const openSupplierEdit = (supplier: InventorySupplier) => {
    setEditingSupplier(supplier);
    supplierForm.reset({ name: supplier.name });
    updateSupplier.reset();
    mergeSupplier.reset();
    setMergeTargetName('');
    setMergeTargetId(null);
  };
  const submitSupplier = (values: { name: string }) => {
    if (!editingSupplier) return;
    updateSupplier.mutate({ id: editingSupplier.id, data: values }, {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListInventorySuppliersQueryKey() });
        qc.invalidateQueries({ queryKey: getListInventoryPurchasesQueryKey() });
        qc.invalidateQueries({ queryKey: getListCashTransactionsQueryKey() });
        setEditingSupplier(null);
      },
    });
  };
  const submitSupplierMerge = () => {
    if (!editingSupplier || !mergeTargetId) return;
    const target = suppliers.data?.find((s) => s.id === mergeTargetId);
    if (!target) return;
    if (!window.confirm(`"${editingSupplier.name}" харилцагчийн бүх худалдан авалтыг "${target.name}" руу нэгтгэж, хуучин нэрийг устгах уу?`)) return;
    mergeSupplier.mutate({ id: editingSupplier.id, data: { targetSupplierId: target.id } }, {
      onSuccess: () => {
        void qc.invalidateQueries();
        setEditingSupplier(null);
      },
    });
  };
  const deleteSupplier = (supplier: InventorySupplier) => {
    if (!window.confirm(`"${supplier.name}" харилцагчийг сангаас устгах уу? Худалдан авалтын түүх устахгүй.`)) return;
    deletion.request(`/inventory/suppliers/${supplier.id}`, `${supplier.name} харилцагч`);
  };
  const selectedSupplierPurchases = selectedSupplier ? (supplierPurchasesQuery.data ?? []) : [];
  const issueSearch = issueFilters.search.trim().toLocaleLowerCase('mn-MN');
  const issuePurposes = [...new Set(['Түлш', 'УБ гал тогоо', 'Бусад', ...(issues.data ?? []).map((row) => row.purpose).filter(Boolean)])];
  const filteredIssues = (issues.data ?? []).filter((issue) => {
    if (issue.materialType !== materialTypeTab) return false;
    const effectiveStatus = issue.status === 'pending' ? 'pending' : 'confirmed';
    if (issueFilters.status !== 'all' && effectiveStatus !== issueFilters.status) return false;
    if (issueFilters.purpose !== 'all' && issue.purpose !== issueFilters.purpose) return false;
    if (!issueSearch) return true;
    return [issue.itemName, issue.purpose, issue.responsibleName ?? '', issue.unit, issue.date].join(' ').toLocaleLowerCase('mn-MN').includes(issueSearch);
  });
  const filteredIssueTotal = filteredIssues.reduce((total, issue) => total + Number(issue.totalCost ?? 0), 0);
  const hasIssueFilters = Boolean(issueSearch) || issueFilters.status !== 'all' || issueFilters.purpose !== 'all';
  const openIssueForm = () => {
    setEditingIssue(null);
    issueForm.reset({ inventoryItemId: '', date: today(), quantity: '', purpose: '', responsibleEmployeeId: '' });
    catalog.refetch();
    setIssueOpen(true);
  };
  const editIssue = (issue: InventoryIssue) => {
    setEditingIssue(issue);
    issueForm.reset({
      inventoryItemId: String(issue.inventoryItemId),
      date: issue.date,
      quantity: String(issue.quantity),
      purpose: issue.purpose,
      responsibleEmployeeId: issue.responsibleEmployeeId != null ? String(issue.responsibleEmployeeId) : '',
    });
    catalog.refetch();
    setIssueOpen(true);
  };
  const submitIssue = (values: { inventoryItemId: string; date: string; quantity: string; purpose: string; responsibleEmployeeId: string }) => {
    if (!editingIssue && !values.responsibleEmployeeId) return;
    const data = {
      responsibleEmployeeId: values.responsibleEmployeeId ? Number(values.responsibleEmployeeId) : undefined,
      inventoryItemId: Number(values.inventoryItemId),
      date: values.date,
      quantity: Number(values.quantity),
      purpose: values.purpose,
    };
    const options = {
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: getListInventoryIssuesQueryKey() });
        catalog.refetch();
        setIssueOpen(false);
        setEditingIssue(null);
      },
    };
    if (editingIssue) updateIssue.mutate({ id: editingIssue.id, data }, options);
    else createIssue.mutate({ data }, options);
  };
  const issueOptions = issueCatalogOptions(catalog.data, editingIssue);
  const issueSelectedId = Number(issueForm.watch('inventoryItemId'));
  const issueMax = issueOptions.find((item) => item.id === issueSelectedId)?.available;
  const deleteIssue = (issue: InventoryIssue) => {
    if (!window.confirm(`${issue.itemName} барааны ${issue.quantity} ${issue.unit} зарлагыг устгах уу?`)) return;
    deletion.request(`/inventory/issues/${issue.id}`, `${issue.itemName} · ${issue.quantity} ${issue.unit} зарлага`);
  };
  const requestsQuery = useListInventoryMaterialRequests({ query: { enabled: inventoryTab === 'requests', queryKey: getListInventoryMaterialRequestsQueryKey() } });
  const updateRequestStatus = useUpdateInventoryMaterialRequestStatus();

  const handleRequestStatusChange = (request: InventoryMaterialRequest, status: 'approved' | 'rejected' | 'fulfilled') => {
    updateRequestStatus.mutate(
      { id: request.id, data: { status } },
      {
        onSuccess: () => {
          qc.invalidateQueries({ queryKey: getListInventoryMaterialRequestsQueryKey() });
        }
      }
    );
  };

  return <div className={cn('page-enter', inventoryTab === 'purchases' && 'flex h-[calc(100dvh-7rem)] min-h-[28rem] flex-col lg:h-[calc(100dvh-8.5rem)]')}>
    <div className="mb-4 flex shrink-0 flex-wrap items-center justify-between gap-3">
      <InventorySectionSelect value={inventoryTab} onChange={setInventoryTab} />
      <h1 className="hidden text-lg font-bold tracking-tight lg:block" data-testid="text-inventory-section-title">{inventorySections.find((section) => section.value === inventoryTab)?.label}</h1>
      {inventoryTab === 'purchases' ? <Button onClick={openForm} aria-label="Худалдан авалт бүртгэх" data-testid="button-add-inventory-purchase"><Plus className="size-4" /><span className="sm:hidden">Бүртгэх</span><span className="hidden sm:inline">Худалдан авалт бүртгэх</span></Button>
        : inventoryTab === 'stock' ? <div className="flex flex-wrap gap-2"><Button onClick={() => setOpeningSignal((n) => n + 1)} data-testid="button-inventory-opening"><Plus className="size-4" />Эхний үлдэгдэл оруулах</Button>{canManageMaterialRequests && <Button variant="outline" onClick={() => setClosingSignal((n) => n + 1)} data-testid="button-inventory-closing"><Plus className="size-4" />Эцсийн үлдэгдэл оруулах</Button>}</div>
        : inventoryTab === 'issues' ? <Button onClick={openIssueForm} data-testid="button-add-inventory-issue"><Plus className="size-4" />Зарлага гаргах</Button> : null}
    </div>
    {inventoryTab === 'stock' && <div className="mb-5 inline-flex rounded-xl border border-border bg-card p-1" role="tablist" aria-label="Бараа материалын төрөл">{inventoryMaterialTypes.map((type) => <button key={type.value} role="tab" aria-selected={materialTypeTab === type.value} className={cn('rounded-lg px-4 py-2 text-sm font-bold transition-colors', materialTypeTab === type.value ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-secondary')} onClick={() => setMaterialTypeTab(type.value)} data-testid={`tab-inventory-material-${type.value}`}>{type.label}</button>)}</div>}
    {inventoryTab === 'stock' && <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between"><h2 className="text-base font-bold">Барааны үлдэгдэл</h2><div className="relative w-full sm:w-72"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={stockSearch} onChange={(event) => setStockSearch(event.target.value)} className="pl-9" placeholder="Нэр эсвэл ангиллаар хайх" data-testid="input-search-inventory-stock" /></div></div>
      {catalog.isLoading ? <div className="space-y-3 p-5"><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /></div> : catalog.isError ? <ErrorBlock onRetry={() => catalog.refetch()} /> : !filteredCatalog.length ? <EmptyState title="Бараа материал олдсонгүй" detail={stockSearch ? 'Хайлтын үгээ өөрчлөөд үзнэ үү.' : 'Худалдан авалт бүртгэхэд барааны үлдэгдэл автоматаар үүснэ.'} icon={PackageOpen} /> : <InventoryStockTable items={filteredCatalog} onOpen={setSelectedItem} onEdit={editCategory} />}
    </section>}
    {inventoryTab === 'stock' && <InventoryOpeningBalances catalog={catalog.data ?? []} materialType={materialTypeTab} openSignal={openingSignal} />}
    {inventoryTab === 'stock' && <InventoryClosingBalances catalog={catalog.data ?? []} materialType={materialTypeTab} openSignal={closingSignal} editId={closingEdit.id} editSignal={closingEdit.n} canManage={canManageMaterialRequests} />}
    {inventoryTab === 'purchases' && <>
      <InventoryPurchaseToolbar month={purchaseMonth} monthLabel={mongolianMonthLabel(purchaseMonth)} onMonthChange={setPurchaseMonth} onShiftMonth={(delta) => setPurchaseMonth((value) => shiftMonth(value, delta))} filters={purchaseFilters} onFiltersChange={setPurchaseFilters}
        materialSelector={<InventoryMaterialToggle value={materialTypeTab} onChange={setMaterialTypeTab} />}
        pendingLauncher={<PendingPurchasesLauncher month={purchaseMonth} materialType={materialTypeTab} onOpen={() => setPendingDrawerOpen(true)} />} />
      <InventoryPurchaseList rows={paginatedPurchases} totalCount={filteredPurchases.length} totalAmount={filteredPurchaseTotal} accounts={filteredPurchaseAccounts}
        isLoading={purchasesQuery.isLoading} isError={purchasesQuery.isError} onRetry={() => purchasesQuery.refetch()}
        page={safePurchasePage} pageCount={purchasePageCount} pageSize={inventoryPurchasesPerPage} onPage={setPurchasePage}
        hasFilters={Boolean(purchaseSearch) || purchaseFilters.bank !== 'all' || purchaseFilters.payment !== 'all' || purchaseFilters.receipt !== 'all' || purchaseFilters.minAmount.trim() !== '' || purchaseFilters.maxAmount.trim() !== ''}
        sort={purchaseSort} onSort={togglePurchaseSort}
        onOpen={setSelectedPurchase} onEdit={editPurchase} onReclassify={openReclassify} onDelete={deletePurchase} onPayment={togglePurchasePayment}
        paymentBusy={cancelPurchasePayment.isPending || cancelPurchaseGroup.isPending} deleteBusy={remove.isPending} readOnly={!canEditPurchases} canPay={canPayPurchases} />
      <PendingInventoryPurchasesDrawer open={pendingDrawerOpen} onOpenChange={setPendingDrawerOpen} month={purchaseMonth} materialType={materialTypeTab} monthLabel={`${mongolianMonthLabel(purchaseMonth)} · ${inventoryMaterialTypes.find((t) => t.value === materialTypeTab)?.label}`} canRegister={canEditPurchases} onRegister={openPendingPurchase} />
    </>}
    {inventoryTab === 'suppliers' && <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-4"><h2 className="text-base font-bold">Харилцагчид</h2><span className="rounded-full bg-secondary px-3 py-1 font-mono text-[10px] font-bold">{suppliers.data?.length ?? 0} харилцагч</span></div>
      {suppliers.isLoading ? <div className="space-y-3 p-5"><LoadingBlock className="h-20" /><LoadingBlock className="h-20" /></div> : suppliers.isError ? <ErrorBlock onRetry={() => suppliers.refetch()} /> : !suppliers.data?.length ? <EmptyState title="Харилцагч бүртгэгдээгүй" detail="Худалдан авалт бүртгэхэд харилцагч автоматаар нэмэгдэнэ." icon={PackageOpen} /> : <>
        <div className="divide-y divide-border md:hidden">{suppliers.data.map((supplier: InventorySupplier) => <article key={supplier.id} className="p-4" data-testid={`inventory-supplier-mobile-${supplier.id}`}><h3 className="text-sm font-bold">{supplier.name}</h3><div className="mt-3 grid grid-cols-3 gap-3"><div><p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Нийт худалдан авалт</p><p className="mt-1 font-mono text-sm font-bold text-primary">{money(supplier.totalAmount)}</p></div><div><p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Үлдэгдэл төлбөр</p><p className={cn('mt-1 font-mono text-sm font-bold', supplier.unpaidAmount > 0 ? 'text-orange-800' : 'text-muted-foreground')}>{money(supplier.unpaidAmount)}</p></div><div><p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Баримт</p><p className="mt-1 font-mono text-sm font-bold">{supplier.purchaseCount}</p></div></div><div className="mt-3 flex justify-end gap-1"><Button variant="outline" size="sm" onClick={() => setSelectedSupplier(supplier)} data-testid={`button-view-supplier-${supplier.id}`}>Дэлгэрэнгүй<ChevronRight className="size-4" /></Button><Button size="icon" variant="ghost" onClick={() => openSupplierEdit(supplier)} data-testid={`button-edit-supplier-${supplier.id}`}><Pencil className="size-4" /></Button><Button size="icon" variant="ghost" disabled={deletion.isPending} onClick={() => deleteSupplier(supplier)} data-testid={`button-delete-supplier-${supplier.id}`}><Trash2 className="size-4" /></Button></div></article>)}</div>
        <div className="hidden overflow-x-auto md:block"><table className="w-full min-w-[760px] text-left"><thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground"><tr><th className="px-5 py-3">Харилцагч</th><th className="px-5 py-3 text-right">Нийт худалдан авалт</th><th className="px-5 py-3 text-right">Үлдэгдэл төлбөр</th><th className="px-5 py-3 text-right">Худалдан авалтын баримт</th><th className="px-5 py-3 text-right">Үйлдэл</th></tr></thead><tbody className="divide-y divide-border">{suppliers.data.map((supplier: InventorySupplier) => <tr key={supplier.id} data-testid={`inventory-supplier-${supplier.id}`}><td className="px-5 py-4 text-sm font-semibold">{supplier.name}</td><td className="px-5 py-4 text-right font-mono text-sm font-bold text-primary">{money(supplier.totalAmount)}</td><td className={cn('px-5 py-4 text-right font-mono text-sm font-bold', supplier.unpaidAmount > 0 ? 'text-orange-800' : 'text-muted-foreground')}>{money(supplier.unpaidAmount)}</td><td className="px-5 py-4 text-right font-mono text-sm font-bold">{supplier.purchaseCount}</td><td className="px-5 py-4"><div className="flex justify-end gap-1"><Button variant="outline" size="sm" onClick={() => setSelectedSupplier(supplier)} data-testid={`button-view-supplier-${supplier.id}`}>Дэлгэрэнгүй<ChevronRight className="size-4" /></Button><Button size="icon" variant="ghost" onClick={() => openSupplierEdit(supplier)} data-testid={`button-edit-supplier-${supplier.id}`}><Pencil className="size-4" /></Button><Button size="icon" variant="ghost" disabled={deletion.isPending} onClick={() => deleteSupplier(supplier)} data-testid={`button-delete-supplier-${supplier.id}`}><Trash2 className="size-4" /></Button></div></td></tr>)}</tbody></table></div>
      </>}
    </section>}
    {editingSupplier && <Modal title="Харилцагчийн нэр засах" detail="Холбоотой худалдан авалт болон кассын тайлбар шинэ нэртэй хамт шинэчлэгдэнэ." onClose={() => setEditingSupplier(null)}>
      <Form {...supplierForm}><form onSubmit={supplierForm.handleSubmit(submitSupplier)} className="space-y-5" data-testid="form-inventory-supplier-edit">
        <label className="block space-y-2 text-xs font-semibold">Харилцагчийн нэр<input className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...supplierForm.register('name', { required: true })} data-testid="input-inventory-supplier-edit-name" /></label>
        {updateSupplier.isError && <p className="text-xs font-semibold text-destructive">Нэрийг хадгалахад алдаа гарлаа. Ижил нэртэй харилцагч байгаа бол доорх нэгтгэх хэсгийг ашиглана уу.</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setEditingSupplier(null)}>Болих</Button>
          <Button type="submit" disabled={updateSupplier.isPending || mergeSupplier.isPending}>{updateSupplier.isPending ? 'Хадгалж байна...' : 'Нэр хадгалах'}</Button>
        </div>
      </form></Form>
      <div className="mt-5 space-y-3 border-t border-border pt-5" data-testid="section-inventory-supplier-merge">
        <div>
          <h3 className="text-sm font-bold">Ижил харилцагчтай нэгтгэх</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">"{editingSupplier.name}" харилцагчийн бүх худалдан авалт сонгосон харилцагч руу шилжиж, хуучин нэр устгагдана.</p>
        </div>
        <div className="space-y-1.5 text-xs font-semibold">
          <span>Нэгтгэх харилцагч сонгох</span>
          <SupplierCombobox
            suppliers={suppliers.data ?? []}
            excludeId={editingSupplier.id}
            existingOnly
            value={mergeTargetName}
            onChange={(text, matched) => {
              setMergeTargetName(text);
              setMergeTargetId(matched?.id ?? null);
              mergeSupplier.reset();
            }}
            placeholder="Үлдэх харилцагчийн нэрээр хайх..."
            disabled={mergeSupplier.isPending}
            testId="input-inventory-supplier-merge-target"
            ariaLabel="Нэгтгэх харилцагч сонгох"
            className="h-10"
          />
        </div>
        {mergeSupplier.isError && <p role="alert" className="text-xs font-semibold text-destructive">{(mergeSupplier.error as { data?: { error?: string } })?.data?.error ?? 'Нэгтгэж чадсангүй. Дахин оролдоно уу.'}</p>}
        <div className="flex justify-end">
          <Button type="button" variant="destructive" disabled={!mergeTargetId || mergeSupplier.isPending || updateSupplier.isPending} onClick={submitSupplierMerge} data-testid="button-merge-inventory-supplier">
            {mergeSupplier.isPending ? 'Нэгтгэж байна...' : 'Нэгтгээд хуучныг устгах'}
          </Button>
        </div>
      </div>
    </Modal>}
    {selectedSupplier && <Modal title={selectedSupplier.name} detail={supplierPurchasesQuery.isLoading ? 'Ачаалж байна...' : `${selectedSupplierPurchases.length} худалдан авалт · ${money(selectedSupplierPurchases.reduce((total, purchase) => total + purchase.totalAmount, 0))}`} onClose={() => setSelectedSupplier(null)} wide>
      {supplierPurchasesQuery.isLoading ? <div className="space-y-3 py-4"><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /></div> : supplierPurchasesQuery.isError ? <ErrorBlock onRetry={() => supplierPurchasesQuery.refetch()} /> : !selectedSupplierPurchases.length ? <EmptyState title="Худалдан авалтын түүх алга" detail="Энэ харилцагчтай холбоотой худалдан авалт олдсонгүй." icon={PackageOpen} /> : <div className="max-h-[62vh] overflow-y-auto"><div className="overflow-x-auto"><table className="w-full min-w-[740px] text-left"><thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground"><tr><th className="px-3 py-2">Огноо</th><th className="px-3 py-2">Төрөл</th><th className="px-3 py-2">Баримт</th><th className="px-3 py-2 text-right">Барааны төрөл</th><th className="px-3 py-2 text-right">Нийт дүн</th><th className="px-3 py-2 text-right">Үйлдэл</th></tr></thead><tbody className="divide-y divide-border">{selectedSupplierPurchases.map((purchase) => <tr key={purchase.id}><td className="px-3 py-3 text-sm font-semibold">{dateLabel(purchase.date)}</td><td className="px-3 py-3 text-xs font-semibold">{purchase.materialType === 'supply' ? 'Хангамж' : 'Хүнс'}</td><td className="px-3 py-3 text-sm">{purchase.hasReceipt ? 'Баримттай' : 'Баримтгүй'}</td><td className="px-3 py-3 text-right font-mono text-sm">{purchase.items.length}</td><td className="px-3 py-3 text-right font-mono text-sm font-bold text-primary">{money(purchase.totalAmount)}</td><td className="px-3 py-3 text-right"><Button size="sm" variant="outline" onClick={() => { setSelectedSupplier(null); setSelectedPurchase(purchase); }}>Худалдан авалт үзэх</Button></td></tr>)}</tbody></table></div></div>}
    </Modal>}
    {paymentPurchase && <InventoryPurchasePayment
      key={paymentPurchase.id}
      purchase={purchasesQuery.data?.find(row => row.id === paymentPurchase.id) ?? paymentPurchase}
      cancelling={cancelPurchasePayment.isPending}
      onClose={() => setPaymentPurchase(null)}
      onCancel={() => togglePurchasePayment(purchasesQuery.data?.find(row => row.id === paymentPurchase.id) ?? paymentPurchase, false)}
    />}
    {selectedPurchase && <Modal title={selectedPurchase.supplierName} detail={`${dateLabel(selectedPurchase.date)} · ${selectedPurchase.hasReceipt ? 'Баримттай' : 'Баримтгүй'} · ${exactMoney(selectedPurchase.totalAmount)}`} onClose={() => setSelectedPurchase(null)} wide>
      <PurchaseBankConnection purchase={purchasesQuery.data?.find(row => row.id === selectedPurchase.id) ?? selectedPurchase} detail />
      <p className="mb-4 font-mono text-sm font-bold" data-testid="text-inventory-selected-purchase-document">Баримтын дугаар: {selectedPurchase.documentNumber}</p>
      <div className="mb-4 rounded-xl border border-border bg-secondary/35 px-4 py-3"><AccountLabel code={selectedPurchase.accountCode} name={selectedPurchase.accountName} /></div>
      <p className="mb-4 text-sm" data-testid="text-purchase-detail-custodian"><span className="text-xs font-semibold text-muted-foreground">Хариуцагч: </span><span className="font-semibold">{selectedPurchase.responsibleName ?? '—'}</span></p>
      {(selectedPurchase.discountAmount ?? 0) > 0 && <p className="mb-4 text-sm" data-testid="text-purchase-detail-discount"><span className="text-xs font-semibold text-muted-foreground">Хөнгөлөлт / хямдрал: </span><strong className="font-mono text-emerald-700">-{exactMoney(selectedPurchase.discountAmount ?? 0)}</strong></p>}
      <div className="max-h-[62vh] overflow-y-auto"><div className="overflow-x-auto"><table className="w-full text-left"><thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground"><tr><th className="px-3 py-2">Барааны нэр</th><th className="px-3 py-2">Ангилал</th><th className="px-3 py-2">Нэгж</th><th className="px-3 py-2 text-right">Тоо</th><th className="px-3 py-2 text-right">Нэгж үнэ</th><th className="px-3 py-2 text-right">Нийт дүн</th></tr></thead><tbody className="divide-y divide-border">{selectedPurchase.items.map((item) => <tr key={item.id}><td className="px-3 py-3 text-sm font-semibold">{item.name}</td><td className="px-3 py-3 text-sm text-muted-foreground">{item.category}</td><td className="px-3 py-3 text-sm text-muted-foreground">{item.unit}</td><td className="px-3 py-3 text-right font-mono text-sm">{item.quantity}</td><td className="px-3 py-3 text-right font-mono text-sm">{exactMoney(item.unitPrice)}</td><td className="px-3 py-3 text-right font-mono text-sm font-bold">{exactMoney(item.totalAmount)}</td></tr>)}</tbody></table></div></div>
    </Modal>}
    {inventoryTab === 'issues' && <>
      <InventoryIssueToolbar month={issueMonth} monthLabel={mongolianMonthLabel(issueMonth)} onMonthChange={setIssueMonth} onShiftMonth={(delta) => setIssueMonth((value) => shiftMonth(value, delta))} filters={issueFilters} onFiltersChange={setIssueFilters} purposes={issuePurposes}
        materialSelector={<InventoryMaterialToggle value={materialTypeTab} onChange={setMaterialTypeTab} />} />
      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5"><h2 className="text-base font-bold">Зарлагын жагсаалт</h2><div className="flex items-center gap-2"><span className="rounded-full bg-secondary px-3 py-1 font-mono text-[10px] font-bold" data-testid="value-inventory-issue-count">{filteredIssues.length} бүртгэл</span><span className="rounded-full bg-primary/10 px-3 py-1 font-mono text-[10px] font-bold text-primary" data-testid="value-inventory-issue-total">Нийт өртөг: {money(filteredIssueTotal)}</span></div></div>
        {issues.isLoading ? <div className="space-y-3 p-5"><LoadingBlock className="h-12" /><LoadingBlock className="h-12" /></div> : issues.isError ? <ErrorBlock onRetry={() => issues.refetch()} /> : !filteredIssues.length ? <EmptyState title={hasIssueFilters ? 'Хайлтад тохирох зарлага алга' : 'Зарлага бүртгэгдээгүй'} detail={hasIssueFilters ? 'Хайлт эсвэл шүүлтүүрээ өөрчлөөд дахин шалгана уу.' : 'Сонгосон сар болон төрөлд бүртгэгдсэн зарлага алга байна.'} icon={PackageOpen} /> : <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-left"><thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground"><tr><th className="px-5 py-3">Огноо</th><th className="px-5 py-3">Бараа материал</th><th className="px-5 py-3 text-right">Тоо хэмжээ</th><th className="px-5 py-3">Нэгж</th><th className="px-5 py-3">Төлөв</th><th className="px-5 py-3 text-right">Өртөг</th><th className="px-5 py-3">Зориулалт</th><th className="px-5 py-3">Хариуцагч</th><th className="px-5 py-3 text-right">Үйлдэл</th></tr></thead><tbody className="divide-y divide-border">{filteredIssues.map((issue) => <tr key={issue.id} data-testid={`row-inventory-issue-${issue.id}`}><td className="px-5 py-3 text-sm font-semibold">{dateLabel(issue.date)}</td><td className="px-5 py-3 text-sm font-semibold">{issue.itemName}</td><td className="px-5 py-3 text-right font-mono text-sm font-bold">{issue.quantity}</td><td className="px-5 py-3 text-sm text-muted-foreground">{issue.unit}</td><td className="px-5 py-3 text-sm" data-testid={`text-inventory-issue-status-${issue.id}`}>{issue.status === 'pending' ? 'Баталгаажаагүй' : issue.closingBalanceId != null ? 'Баталгаажсан' : issue.status === 'confirmed' ? 'Баталгаажсан' : ''}</td><td className="px-5 py-3 text-right font-mono text-sm font-bold text-primary">{money(issue.totalCost)}{issue.closingBalanceId != null && <div className="font-sans text-[10px] font-normal text-muted-foreground">{issue.status === 'pending' ? 'Тооцоолсон (сүүлийн үнэ)' : 'FIFO өртөг'}</div>}</td><td className="px-5 py-3 text-sm">{issue.purpose}{issue.closingBalanceId != null && <div className="text-[10px] text-muted-foreground">Эцсийн үлдэгдлийн зөрүүгээс үүссэн</div>}</td><td className="px-5 py-3 text-sm" data-testid={`text-issue-custodian-${issue.id}`}>{issue.responsibleName ?? '—'}</td><td className="px-5 py-3"><div className="flex justify-end gap-1">{issue.closingBalanceId != null ? (issue.status === 'pending' && canManageMaterialRequests ? <><Button size="sm" disabled={confirmClosingIssue.isPending} onClick={() => confirmIssue(issue)} data-testid={`button-confirm-inventory-issue-${issue.id}`}><Check className="size-4" />Баталгаажуулах</Button><Button size="icon" variant="ghost" title="Тооллого засах" onClick={() => editClosingFromIssue(issue)} data-testid={`button-edit-closing-issue-${issue.id}`}><Pencil className="size-4" /></Button></> : null) : <><Button size="icon" variant="ghost" onClick={() => editIssue(issue)} data-testid={`button-edit-inventory-issue-${issue.id}`}><Pencil className="size-4" /></Button><Button size="icon" variant="ghost" disabled={removeIssue.isPending} onClick={() => deleteIssue(issue)} data-testid={`button-delete-inventory-issue-${issue.id}`}><Trash2 className="size-4" /></Button></>}</div></td></tr>)}</tbody></table></div>}
      </section>
    </>}
    {inventoryTab === 'requests' && <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex items-center justify-between border-b border-border px-5 py-4"><h2 className="text-base font-bold">Захиалгын жагсаалт</h2></div>
      {updateRequestStatus.isError && <p className="border-b border-border bg-destructive/10 px-5 py-3 text-sm font-semibold text-destructive">Захиалгын төлөвийг өөрчилж чадсангүй. Мэдээллийг шинэчлээд дахин оролдоно уу.</p>}
      {requestsQuery.isLoading ? <div className="space-y-3 p-5"><LoadingBlock className="h-14" /><LoadingBlock className="h-14" /></div> : requestsQuery.isError ? <ErrorBlock onRetry={() => requestsQuery.refetch()} /> : !requestsQuery.data?.length ? <EmptyState title="Захиалга олдсонгүй" detail="Одоогоор бүртгэгдсэн материалын захиалга алга байна." icon={PackageOpen} /> : <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-left">
          <thead className="bg-secondary/50 text-[10px] uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="px-5 py-3">Огноо</th>
              <th className="px-5 py-3">Захиалагч</th>
              <th className="px-5 py-3">Жагсаалт</th>
              <th className="px-5 py-3">Тэмдэглэл</th>
              <th className="px-5 py-3">Төлөв</th>
              <th className="px-5 py-3 text-right">Үйлдэл</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {requestsQuery.data.map((req) => (
              <tr key={req.id} className="transition-colors hover:bg-secondary/40" data-testid={`row-inventory-request-${req.id}`}>
                <td className="px-5 py-3 text-sm font-semibold">{dateLabel(req.requestedDate)}</td>
                <td className="px-5 py-3 text-sm font-semibold">{req.requesterName}</td>
                <td className="px-5 py-3 text-sm">
                  <div className="flex flex-col gap-1">
                    {req.lines.map(line => (
                      <div key={line.id} className="flex items-center gap-2">
                        <span className="font-medium text-foreground">{line.itemName}</span>
                        <span className="text-xs text-muted-foreground font-mono bg-secondary/50 px-1.5 py-0.5 rounded">{line.quantity} {line.unit}</span>
                      </div>
                    ))}
                  </div>
                </td>
                <td className="px-5 py-3 text-sm text-muted-foreground">{req.note || '-'}</td>
                <td className="px-5 py-3">
                  {req.status === 'pending' && <span className="inline-flex items-center rounded-full bg-orange-100 dark:bg-orange-900/30 px-2 py-1 text-[10px] font-bold text-orange-700 dark:text-orange-400">Хүлээгдэж буй</span>}
                  {req.status === 'approved' && <span className="inline-flex items-center rounded-full bg-blue-100 dark:bg-blue-900/30 px-2 py-1 text-[10px] font-bold text-blue-700 dark:text-blue-400">Зөвшөөрсөн</span>}
                  {req.status === 'rejected' && <span className="inline-flex items-center rounded-full bg-destructive/10 px-2 py-1 text-[10px] font-bold text-destructive">Татгалзсан</span>}
                  {req.status === 'fulfilled' && <span className="inline-flex items-center rounded-full bg-primary/10 px-2 py-1 text-[10px] font-bold text-primary">Олгосон</span>}
                </td>
                <td className="px-5 py-3 text-right">
                  <div className="flex flex-wrap items-center justify-end gap-1">
                    {canManageMaterialRequests && req.status === 'pending' && (
                      <>
                        <Button size="sm" variant="outline" className="h-8 border-blue-200 hover:bg-blue-50 hover:text-blue-700 dark:border-blue-900 dark:hover:bg-blue-900/30 dark:hover:text-blue-300" onClick={() => handleRequestStatusChange(req, 'approved')} disabled={updateRequestStatus.isPending} data-testid={`button-approve-request-${req.id}`}>
                          <Check className="mr-1 size-3.5" /> Зөвшөөрөх
                        </Button>
                        <Button size="sm" variant="outline" className="h-8 border-destructive/20 hover:bg-destructive/10 hover:text-destructive" onClick={() => { if (window.confirm('Энэхүү захиалгад татгалзах уу?')) handleRequestStatusChange(req, 'rejected'); }} disabled={updateRequestStatus.isPending} data-testid={`button-reject-request-${req.id}`}>
                          <X className="mr-1 size-3.5" /> Татгалзах
                        </Button>
                      </>
                    )}
                    {canManageMaterialRequests && req.status === 'approved' && (
                      <Button size="sm" variant="default" className="h-8" onClick={() => handleRequestStatusChange(req, 'fulfilled')} disabled={updateRequestStatus.isPending} data-testid={`button-fulfill-request-${req.id}`}>
                        <Check className="mr-1 size-3.5" /> Олгох
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}
    </section>}
    {selectedItem && <Modal title={selectedItem.name} detail={`${selectedItem.category} · Үлдэгдэл ${selectedItem.quantity} ${selectedItem.unit}`} onClose={() => setSelectedItem(null)}>
      <InventoryItemHistory itemId={selectedItem.id} />
    </Modal>}
    {categoryItem && <Modal title="Бараа материал засах" detail={`${categoryItem.quantity} ${categoryItem.unit} үлдэгдэлтэй`} onClose={() => setCategoryItem(null)}>
      <Form {...categoryForm}><form onSubmit={categoryForm.handleSubmit(submitCategory)} className="space-y-5" data-testid="form-inventory-category">
        <label className="block space-y-2 text-xs font-semibold">Бараа материалын нэр<input className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...categoryForm.register('name', { required: true })} data-testid="input-inventory-name-edit" /></label>
        <label className="block space-y-2 text-xs font-semibold">Ангилал<input className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...categoryForm.register('category', { required: true })} data-testid="input-inventory-category-edit" /></label>
        {updateCatalogItem.isError && <p className="text-xs font-semibold text-destructive">Мэдээллийг хадгалахад алдаа гарлаа. Ижил нэртэй бараа байгаа эсэхийг шалгана уу.</p>}
        <div className="flex justify-end gap-2 border-t border-border pt-5"><Button type="button" variant="outline" onClick={() => setCategoryItem(null)}>Болих</Button><Button type="submit" disabled={updateCatalogItem.isPending} data-testid="button-save-inventory-category">{updateCatalogItem.isPending ? 'Хадгалж байна...' : 'Хадгалах'}</Button></div>
      </form></Form>
    </Modal>}
    {reclassifyPurchase && <Modal title="Үйл ажиллагааны зардал руу шилжүүлэх" detail={`${reclassifyPurchase.supplierName} · ${money(reclassifyPurchase.totalAmount)} — энэ худалдан авалт бараа материалаас хасагдаж, зардал болно.`} onClose={() => setReclassifyPurchase(null)}>
      <Form {...reclassifyForm}><form onSubmit={reclassifyForm.handleSubmit(submitReclassify)} className="space-y-5" data-testid="form-inventory-reclassify">
        <label className="block space-y-2 text-xs font-semibold">Зардлын данс<select className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...reclassifyForm.register('accountId', { required: true })} data-testid="select-reclassify-account"><option value="">Данс сонгоно уу</option>{chartOfAccounts.data?.filter((account) => account.type === 'expense').map((account) => <option value={account.id} key={account.id}>{account.code} · {account.name}</option>)}</select></label>
        {reclassify.isError && <p className="text-xs font-semibold text-destructive">Шилжүүлэхэд алдаа гарлаа. Барааны үлдэгдэл аль хэдийн зарлагдсан эсэхийг шалгана уу.</p>}
        <div className="flex justify-end gap-2 border-t border-border pt-5"><Button type="button" variant="outline" onClick={() => setReclassifyPurchase(null)}>Болих</Button><Button type="submit" disabled={reclassify.isPending} data-testid="button-save-reclassify">{reclassify.isPending ? 'Шилжүүлж байна...' : 'Шилжүүлэх'}</Button></div>
      </form></Form>
    </Modal>}
    {issueOpen && <Modal title={editingIssue ? 'Бараа материалын зарлага засах' : 'Бараа материалын зарлага'} detail="Үлдэгдлээс бараа сонгож, зарлагын мэдээллийг оруулна." onClose={() => setIssueOpen(false)}>
      <Form {...issueForm}><form onSubmit={issueForm.handleSubmit(submitIssue)} className="space-y-5">
        <label className="block space-y-2 text-xs font-semibold">Бараа материал<select className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...issueForm.register('inventoryItemId', { required: true })} data-testid="select-inventory-issue-item"><option value="">Сонгох</option>{issueOptions.map((item) => <option value={item.id} key={item.id}>{item.name} · {item.available} {item.unit}</option>)}</select>{catalog.isFetching && !catalog.data ? <span className="text-xs text-muted-foreground">Үлдэгдэл шинэчилж байна...</span> : catalog.isError ? <span className="flex items-center gap-2 text-xs font-semibold text-destructive">Үлдэгдлийг ачаалж чадсангүй.<button type="button" className="underline" onClick={() => catalog.refetch()}>Дахин оролдох</button></span> : !issueOptions.length ? <span className="text-xs text-muted-foreground" data-testid="text-inventory-issue-no-stock">Зарлагадах үлдэгдэлтэй бараа алга.</span> : null}</label>
        <div className="grid gap-4 sm:grid-cols-2"><label className="space-y-2 text-xs font-semibold">Огноо<input type="date" className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...issueForm.register('date', { required: true })} data-testid="input-inventory-issue-date" /></label><label className="space-y-2 text-xs font-semibold">Тоо хэмжээ<input type="number" min="0.001" max={issueMax} step="0.001" className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 font-mono text-sm outline-none focus:border-primary" {...issueForm.register('quantity', { required: true, min: 0.001, ...(issueMax !== undefined ? { max: issueMax } : {}) })} data-testid="input-inventory-issue-quantity" /></label></div>
        <InventoryCustodianSelect testId="select-inventory-issue-custodian" isNew={!editingIssue} value={issueForm.watch('responsibleEmployeeId')} onChange={(v) => issueForm.setValue('responsibleEmployeeId', v)} savedId={editingIssue?.responsibleEmployeeId} savedName={editingIssue?.responsibleName} />
        <label className="block space-y-2 text-xs font-semibold">Зориулалт<select className="mt-1 h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...issueForm.register('purpose', { required: true })} data-testid="select-inventory-issue-purpose"><option value="">Сонгох</option>{editingIssue?.purpose && !inventoryIssuePurposes.includes(editingIssue.purpose as typeof inventoryIssuePurposes[number]) && <option value={editingIssue.purpose}>{editingIssue.purpose}</option>}{inventoryIssuePurposes.map((purpose) => <option value={purpose} key={purpose}>{purpose}</option>)}</select></label>
        {(createIssue.isError || updateIssue.isError) && <p className="text-xs font-semibold text-destructive">Үлдэгдэл хүрэлцэхгүй эсвэл мэдээлэл буруу байна.</p>}
        <div className="flex justify-end gap-2 border-t border-border pt-5"><Button type="button" variant="outline" onClick={() => setIssueOpen(false)}>Болих</Button><Button type="submit" disabled={createIssue.isPending || updateIssue.isPending || (!editingIssue && !issueForm.watch('responsibleEmployeeId'))} data-testid="button-save-inventory-issue">{createIssue.isPending || updateIssue.isPending ? 'Хадгалж байна...' : editingIssue ? 'Засварыг хадгалах' : 'Зарлага хадгалах'}</Button></div>
      </form></Form>
    </Modal>}
    {open && <Modal wide fullScreen title={pendingPurchase ? 'Бүртгэлгүй худалдан авалтыг бүртгэх' : editing ? 'Худалдан авалт засах' : 'Бараа материалын худалдан авалт'} detail="Сангаас хайж сонгох эсвэл шинэ бараа бүртгэнэ." onClose={() => { if (!registerPending.isPending && !linkingPendingPurchase) setOpen(false); }}>
      {pendingPurchase && <div className="mb-3 space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950" data-testid="pending-purchase-facts">
        <p>{dateLabel(pendingPurchase.date)} · {pendingPurchase.accountCode} {pendingPurchase.accountName}</p>
        <p>{pendingPurchase.description}</p>
        <p>Банкны дүн: {new Intl.NumberFormat('mn-MN', { maximumFractionDigits: 2 }).format(pendingPurchase.amount)} ₮. Нийлбэр яг таарах ёстой. Касс, журнал дахин бичигдэхгүй.</p>
        {Math.round(grandTotal * 100) !== Math.round(pendingPurchase.amount * 100) && <p role="alert" data-testid="pending-purchase-mismatch">Дүнгийн зөрүү: {new Intl.NumberFormat('mn-MN', { maximumFractionDigits: 2 }).format(pendingPurchase.amount - grandTotal)} ₮</p>}
      </div>}
      {pendingPurchase && <PendingPurchaseSuggestions key={pendingPurchase.id} pending={pendingPurchase} disabled={registerPending.isPending} onBusyChange={setLinkingPendingPurchase} onLinked={() => { setOpen(false); setPendingPurchase(null); }} />}
      {editing && <div className="mb-3 rounded-xl border border-border bg-secondary/35 px-4 py-3"><AccountLabel code={editing.accountCode} name={editing.accountName} /></div>}
      <Form {...form}><form onSubmit={form.handleSubmit(submit)} className="space-y-4">
        <div className="rounded-xl border border-border bg-secondary/20 p-3.5 space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-xs font-semibold">Бараа материалын төрөл<select className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('materialType', { required: true })} data-testid="select-inventory-material-type">{inventoryMaterialTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}</select></label>
            <div className="space-y-1 text-xs font-semibold">
              <span>Харилцагч</span>
              <SupplierCombobox
                suppliers={suppliers.data ?? []}
                value={form.watch('supplierName') ?? ''}
                onChange={(val) => form.setValue('supplierName', val, { shouldDirty: true, shouldValidate: true })}
                placeholder="Жишээ: Номин"
                testId="input-inventory-supplier-name"
                ariaLabel="Харилцагч"
              />
            </div>
            <label className="space-y-1 text-xs font-semibold">Худалдан авалтын огноо<input type="date" className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-primary" {...form.register('date', { required: true })} data-testid="input-inventory-purchase-date" /></label>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <InventoryCustodianSelect testId="select-inventory-purchase-custodian" isNew={!editing} value={form.watch('responsibleEmployeeId')} onChange={(v) => form.setValue('responsibleEmployeeId', v)} savedId={editing?.responsibleEmployeeId} savedName={editing?.responsibleName} />
            <label className="inline-flex h-9 cursor-pointer items-center gap-2.5 rounded-lg border border-border bg-background px-3.5 text-sm font-semibold hover:bg-secondary/40"><input type="checkbox" className="size-4 accent-primary" {...form.register('hasReceipt')} data-testid="checkbox-inventory-has-receipt" /><span>Баримттай</span></label>
          </div>
        </div>
        <datalist id="inventory-catalog-options">{catalog.data?.filter((item) => item.materialType === form.watch('materialType')).map((item) => <option value={item.name} key={item.id}>{item.category} · {item.unit}</option>)}</datalist>
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="hidden items-center gap-2 border-b border-border bg-secondary/45 px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground lg:grid lg:grid-cols-[minmax(0,2.1fr)_minmax(0,1.25fr)_94px_84px_112px_122px_32px]">
            <span>Барааны нэр</span>
            <span>Ангилал</span>
            <span>Хэмжих нэгж</span>
            <span className="text-right">Тоо</span>
            <span className="text-right">Нэгжийн үнэ</span>
            <span className="text-right">Нийт үнэ</span>
            <span />
          </div>
          <div className="divide-y divide-border">{rows.fields.map((field, index) => {
            const selectCatalogItem = (name: string) => {
              const match = catalog.data?.find((candidate) => candidate.name.toLocaleLowerCase('mn-MN') === name.trim().toLocaleLowerCase('mn-MN'));
              form.setValue(`items.${index}.inventoryItemId`, match?.id);
              if (match) {
                form.setValue(`items.${index}.name`, match.name);
                form.setValue(`items.${index}.category`, match.category);
                form.setValue(`items.${index}.unit`, match.unit as typeof inventoryUnits[number]);
              }
            };
            const qtyField = form.register(`items.${index}.quantity`, { required: true, min: 0.001 });
            const priceField = form.register(`items.${index}.unitPrice`, { required: true, min: 0 });
            const totalField = form.register(`items.${index}.totalAmount`);
            return <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2.1fr)_minmax(0,1.25fr)_94px_84px_112px_122px_32px] lg:items-center lg:py-2" key={field.id}>
              <label className="space-y-1 text-xs font-semibold lg:space-y-0">
                <span className="lg:hidden">Барааны нэр</span>
                <input list="inventory-catalog-options" className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus:border-primary" {...form.register(`items.${index}.name`, { required: true, onChange: (event) => selectCatalogItem(event.target.value) })} placeholder="Барааны нэр..." data-testid={`input-inventory-name-${index}`} />
              </label>
              <label className="space-y-1 text-xs font-semibold lg:space-y-0">
                <span className="lg:hidden">Ангилал</span>
                <input className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus:border-primary" {...form.register(`items.${index}.category`, { required: true })} placeholder="Ангилал..." data-testid={`input-inventory-category-${index}`} />
              </label>
              <label className="space-y-1 text-xs font-semibold lg:space-y-0">
                <span className="lg:hidden">Хэмжих нэгж</span>
                <select className="h-9 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus:border-primary" {...form.register(`items.${index}.unit`, { required: true })} data-testid={`select-inventory-unit-${index}`}>{inventoryUnits.map((unit) => <option value={unit} key={unit}>{unit}</option>)}</select>
              </label>
              <label className="space-y-1 text-xs font-semibold lg:space-y-0">
                <span className="lg:hidden">Тоо</span>
                <input type="number" min="0.001" step="any" className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-right font-mono text-sm outline-none focus:border-primary" {...qtyField} onChange={(event) => { qtyField.onChange(event); handleItemAmountChange(index, field.id, 'quantity', event.target.value); }} placeholder="0" data-testid={`input-inventory-quantity-${index}`} />
              </label>
              <label className="space-y-1 text-xs font-semibold lg:space-y-0">
                <span className="lg:hidden">Нэгжийн үнэ</span>
                <input type="number" min="0" step="any" className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-right font-mono text-sm outline-none focus:border-primary" {...priceField} onChange={(event) => { priceField.onChange(event); handleItemAmountChange(index, field.id, 'unitPrice', event.target.value); }} placeholder="0" data-testid={`input-inventory-price-${index}`} />
              </label>
              <label className="space-y-1 text-xs font-semibold lg:space-y-0">
                <span className="lg:hidden">Нийт үнэ</span>
                <input type="number" min="0" step="any" className="h-9 w-full rounded-lg border border-input bg-secondary/25 px-2.5 text-right font-mono text-sm font-semibold outline-none focus:border-primary focus:bg-background" {...totalField} onChange={(event) => { totalField.onChange(event); handleItemAmountChange(index, field.id, 'totalAmount', event.target.value); }} placeholder="0" data-testid={`input-inventory-total-${index}`} />
              </label>
              <div className="flex justify-end sm:col-span-2 lg:col-span-1">
                {rows.fields.length > 1
                  ? <Button type="button" size="icon" variant="ghost" className="size-8 text-muted-foreground hover:text-destructive" onClick={() => { delete rowEditHistoryRef.current[field.id]; rows.remove(index); }} aria-label={`${index + 1}-р барааг устгах`}><Trash2 className="size-4" /></Button>
                  : <span className="hidden size-8 lg:inline-block" />}
              </div>
            </div>;
          })}</div>
          <div className="border-t border-border bg-secondary/20 px-3 py-2">
            <Button type="button" variant="ghost" size="sm" className="h-8 text-xs font-semibold text-primary hover:bg-primary/10" onClick={() => rows.append({ name: '', category: '', unit: 'ширхэг', quantity: '1', unitPrice: '', totalAmount: '' })} data-testid="button-add-inventory-row"><Plus className="size-3.5" />Бараа нэмэх</Button>
          </div>
        </div>
        <div className="flex flex-col gap-3 rounded-xl border border-border bg-primary/5 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-xs font-semibold">
              <span className="whitespace-nowrap">Хөнгөлөлт / хямдрал (₮)</span>
              <input type="number" min="0" step="0.01" placeholder="0" className="h-9 w-36 rounded-lg border border-input bg-background px-2.5 text-right font-mono text-sm outline-none focus:border-primary" {...form.register('discountAmount')} data-testid="input-inventory-discount-amount" />
            </label>
            {discountInvalid && <p role="alert" className="text-xs font-semibold text-destructive" data-testid="text-inventory-discount-error">Хөнгөлөлтийн дүн 0-ээс бага эсвэл барааны нийлбэртэй тэнцүү/их байж болохгүй.</p>}
          </div>
          <div className="space-y-0.5 text-right">
            {discountValue > 0 && <div className="flex items-center justify-end gap-3 text-xs text-muted-foreground"><span>Барааны дүн: <span className="font-mono">{exactMoney(itemsSubtotal)}</span></span><span className="font-semibold text-emerald-700">Хөнгөлөлт: <span className="font-mono">-{exactMoney(discountValue)}</span></span></div>}
            <div className="flex items-baseline justify-end gap-2"><span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Нийт дүн</span><strong className="font-mono text-lg text-primary" data-testid="value-inventory-grand-total">{exactMoney(grandTotal)}</strong></div>
          </div>
        </div>
        {registerPending.isError && <p role="alert" className="text-xs text-destructive" data-testid="pending-purchase-error">{(registerPending.error as { data?: { error?: string } })?.data?.error ?? 'Бүртгэж чадсангүй. Оруулсан мэдээлэл хэвээр байна, дахин оролдоно уу.'}</p>}
        <div className="flex justify-end gap-2 border-t border-border pt-4"><Button type="button" variant="outline" disabled={registerPending.isPending || linkingPendingPurchase} onClick={() => setOpen(false)}>Болих</Button><Button type="submit" disabled={discountInvalid || linkingPendingPurchase || create.isPending || update.isPending || registerPending.isPending || (!editing && !form.watch('responsibleEmployeeId')) || Boolean(pendingPurchase && Math.round(grandTotal * 100) !== Math.round(pendingPurchase.amount * 100))} data-testid="button-save-inventory-purchase">{create.isPending || update.isPending || registerPending.isPending ? 'Хадгалж байна...' : editing ? 'Засварыг хадгалах' : 'Бүртгэх'}</Button></div>
      </form></Form>
    </Modal>}
  </div>;
}

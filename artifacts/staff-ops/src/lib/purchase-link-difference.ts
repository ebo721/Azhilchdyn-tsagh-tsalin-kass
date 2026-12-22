const formatMoney = (value: number) => `${new Intl.NumberFormat('mn-MN', { maximumFractionDigits: 2 }).format(value)} ₮`;

const normalizeSupplier = (name: string) =>
  name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('mn-MN');

export interface PurchaseLinkDifferenceSummary {
  bankAmount: number;
  selectedTotal: number;
  diffCents: number;
  absDiff: number;
  exactMatch: boolean;
  singleSupplierName: string | null;
  canLinkWithDiff: boolean;
  canLink: boolean;
  mixedSuppliers: boolean;
}

export function evaluatePurchaseLinkDifference(
  bankAmount: number,
  selected: Array<{ totalAmount: number; supplierName: string }>,
): PurchaseLinkDifferenceSummary {
  const selectedTotalCents = selected.reduce((sum, item) => sum + Math.round(item.totalAmount * 100), 0);
  const bankAmountCents = Math.round(bankAmount * 100);
  const diffCents = bankAmountCents - selectedTotalCents;
  const absDiff = Math.abs(diffCents) / 100;
  const exactMatch = selected.length > 0 && diffCents === 0;
  const normalizedSuppliers = [...new Set(selected.map((item) => normalizeSupplier(item.supplierName)).filter(Boolean))];
  const allNamed = selected.every((item) => normalizeSupplier(item.supplierName).length > 0);
  const singleSupplierName = selected.length > 0 && allNamed && normalizedSuppliers.length === 1
    ? selected[0].supplierName.trim()
    : null;
  const canLinkWithDiff = selected.length > 0 && diffCents !== 0 && singleSupplierName !== null;
  const mixedSuppliers = selected.length > 0 && diffCents !== 0 && singleSupplierName === null;
  return {
    bankAmount,
    selectedTotal: selectedTotalCents / 100,
    diffCents,
    absDiff,
    exactMatch,
    singleSupplierName,
    canLinkWithDiff,
    canLink: exactMatch || canLinkWithDiff,
    mixedSuppliers,
  };
}

export function confirmPurchaseLinkDifference(summary: PurchaseLinkDifferenceSummary): boolean {
  if (summary.diffCents === 0 || !summary.singleSupplierName) return true;
  const kindLabel = summary.diffCents > 0
    ? 'АВЛАГА (1200 — илүү төлөлт)'
    : 'ӨГЛӨГ (2000 — дутуу төлөлт)';
  return window.confirm(
    `Дүн зөрүүтэй холболт баталгаажуулах:\n\n`
    + `• Банкны дүн: ${formatMoney(summary.bankAmount)}\n`
    + `• Падааны нийлбэр: ${formatMoney(summary.selectedTotal)}\n`
    + `• Зөрүү: ${formatMoney(summary.absDiff)}\n`
    + `• Харилцагч: ${summary.singleSupplierName}\n\n`
    + `Зөрүүг "${summary.singleSupplierName}" харилцагчийн ${kindLabel} болгон хадгалж холбох уу?`,
  );
}

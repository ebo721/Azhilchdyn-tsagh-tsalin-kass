export type PayableFifoCandidate = {
  id: number;
  date?: string | null;
  remainingBalance: number;
};

export type PayableFifoSettlement = {
  payableId: number;
  amount: number;
};

export type PayableFifoAllocation = {
  settlements: PayableFifoSettlement[];
  allocatedAmount: number;
  unallocatedAmount: number;
};

const cents = (amount: number) => Math.round(amount * 100);

/** Allocate one bank payment to the oldest eligible payables, then partially to the next. */
export function allocateBankPaymentFifo(
  payables: PayableFifoCandidate[],
  amount: number,
  paymentDate: string,
): PayableFifoAllocation {
  const totalCents = cents(amount);
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0 || Math.abs(amount * 100 - totalCents) > 0.000001 || !paymentDate) {
    return { settlements: [], allocatedAmount: 0, unallocatedAmount: amount };
  }

  const ordered = payables
    .filter((payable) => payable.date && payable.date <= paymentDate
      && Number.isSafeInteger(cents(payable.remainingBalance)) && cents(payable.remainingBalance) > 0)
    .slice()
    .sort((a, b) => a.date!.localeCompare(b.date!) || a.id - b.id);

  let remainingCents = totalCents;
  const settlements: PayableFifoSettlement[] = [];
  for (const payable of ordered) {
    if (remainingCents === 0) break;
    const balanceCents = cents(payable.remainingBalance);
    const allocatedCents = Math.min(balanceCents, remainingCents);
    settlements.push({ payableId: payable.id, amount: allocatedCents / 100 });
    remainingCents -= allocatedCents;
  }

  return {
    settlements,
    allocatedAmount: (totalCents - remainingCents) / 100,
    unallocatedAmount: remainingCents / 100,
  };
}

export function matchesPayableFifoSettlements(
  actual: PayableFifoSettlement[],
  expected: PayableFifoSettlement[],
) {
  return actual.length === expected.length
    && actual.every((line, index) => line.payableId === expected[index].payableId
      && cents(line.amount) === cents(expected[index].amount));
}

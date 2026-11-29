import { createHash } from "node:crypto";
import type {
  bankTransactionsTable, cashTransactionsTable, journalEntriesTable, journalLinesTable,
  chartOfAccountsTable, inventoryPurchasesTable, fixedAssetsTable, operatingExpensesTable,
  payrollAdjustmentsTable, payrollAdvanceApprovalsTable,
} from "@workspace/db";
import { payrollPayments, payrollPaymentSourceKey } from "./payroll-payments.js";
import { advancePayments } from "./payroll-advance-installments.js";
import { isSystemOwnedCash } from "./cash-source-ownership.js";

export type FinancialEvidence = {
  banks: (typeof bankTransactionsTable.$inferSelect)[];
  cash: (typeof cashTransactionsTable.$inferSelect)[];
  journals: (typeof journalEntriesTable.$inferSelect)[];
  lines: (typeof journalLinesTable.$inferSelect)[];
  accounts: (typeof chartOfAccountsTable.$inferSelect)[];
  purchases: (typeof inventoryPurchasesTable.$inferSelect)[];
  assets: (typeof fixedAssetsTable.$inferSelect)[];
  expenses: (typeof operatingExpensesTable.$inferSelect)[];
  payroll: (typeof payrollAdjustmentsTable.$inferSelect)[];
  advances: (typeof payrollAdvanceApprovalsTable.$inferSelect)[];
  closedDates: string[];
  closedMonths: string[];
  dependencies: { journalId: number; owner: string }[];
};
export type RepairPatch = {
  table: "bank" | "purchase" | "journal"; id: number;
  before: Record<string, number | string | null>; after: Record<string, number | string | null>;
};
export type RepairAction = {
  id: string; bankId: number; cashId: number | null;
  kind: "link" | "clear_void" | "reverse_duplicate";
  keepJournalId: number | null; reverseJournalId: number | null;
  amount: number; evidenceHash: string; patches: RepairPatch[];
  financialEffect: string;
};
export type RepairReview = {
  id: string; bankId?: number; expenseId?: number; cashId?: number; amount?: number;
  reason: string; options?: string[]; facts?: Record<string,unknown>;
};
export type FinancialPlan = {
  version: 1; environment: "development" | "production"; generatedAt: string;
  actions: RepairAction[]; review: RepairReview[]; digest: string;
};
// Parsing a manifest must not change its approval merely by ordering object keys.
export const fingerprint = (value: unknown): string => createHash("sha256").update(JSON.stringify(value,(_key,v:unknown)=>
  v && typeof v==="object" && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))) : v)).digest("hex");
const cents = (v: number | null) => Math.round(Number(v) * 100);
const date = (v: Date | string) => typeof v === "string" ? v.slice(0, 10) : v.toISOString().slice(0, 10);
const sourceId = (key: string | null, prefix: string) =>
  new RegExp(`^${prefix}:[1-9]\\d*$`).test(key ?? "") ? Number(key!.split(":")[1]) : null;

export function planDigest(plan: Omit<FinancialPlan, "digest"> | FinancialPlan) {
  return fingerprint({ version: plan.version, environment: plan.environment, actions: plan.actions, review: plan.review });
}

/** Pure classifier: null pointers, amount matches or historic import order alone are never evidence. */
export function buildFinancialPlan(s: FinancialEvidence, environment: FinancialPlan["environment"]): FinancialPlan {
  const actions: RepairAction[] = [], review: RepairReview[] = [];
  const cashById = new Map(s.cash.map(c => [c.id, c]));
  const journalById = new Map(s.journals.map(j => [j.id, j]));
  const accountById = new Map(s.accounts.map(a => [a.id, a]));
  const linesFor = (id: number) => s.lines.filter(l => l.journalEntryId === id).sort((a,b) => a.id-b.id);
  const deps = (id: number) => s.dependencies.filter(d => d.journalId === id).map(d => d.owner).sort();
  const shape = (id: number, reverse = false) => linesFor(id).map(l => ({
    account: l.accountId, debit: cents(reverse ? l.credit : l.debit),
    credit: cents(reverse ? l.debit : l.credit), allocation: l.allocation,
  })).sort((a,b) => a.account-b.account || a.debit-b.debit || a.credit-b.credit);
  const matchesShape = (a: number, b: number, reverse = false) =>
    fingerprint(shape(a, reverse)) === fingerprint(shape(b));
  for (const bank of [...s.banks].sort((a,b) => a.id-b.id)) {
    const cash = bank.cashTransactionId === null ? undefined : cashById.get(bank.cashTransactionId);
    const old = bank.journalEntryId === null ? undefined : journalById.get(bank.journalEntryId);
    const kept = cash?.journalEntryId == null ? undefined : journalById.get(cash.journalEntryId);
    const candidate = !!cash && kept && bank.journalEntryId !== kept.id;
    const stale = !cash && old?.status === "void";
    if (!candidate && !stale) continue;
    const fail = (reason: string, facts?: Record<string,unknown>) => review.push({ id:`bank:${bank.id}`,bankId:bank.id,cashId:cash?.id,amount:Number(bank.amount),reason,...(facts?{facts}:{}) });
    const dates = [date(bank.transactionAt), ...(cash ? [date(cash.date)] : []), ...(old ? [old.date] : []), ...(kept ? [kept.date] : [])];
    if (dates.some(d => s.closedDates.includes(d))) { fail("closed_cash_date"); continue; }
    if (bank.unclearAt || cash?.unclearAt) { fail("unclear_transaction"); continue; }
    if (stale) {
      const reversals = s.journals.filter(j => j.sourceType === "reversal" && j.sourceId === old.id && j.status === "posted");
      if (bank.cashTransactionId !== null || bank.transferredAt !== null
        || !["bank","bank_transaction"].includes(old.sourceType) || old.sourceId !== bank.id
        || reversals.length !== 1 || !matchesShape(old.id, reversals[0].id, true)
        || deps(old.id).some(owner => owner !== `bank:${bank.id}`)) {
        fail("void_reversal_or_ownership_not_proven"); continue;
      }
      actions.push({ id:`void:${bank.id}`,bankId:bank.id,cashId:null,kind:"clear_void",
        keepJournalId:null,reverseJournalId:null,amount:Number(bank.amount),
        evidenceHash:fingerprint({bank,old,lines:linesFor(old.id),reversal:reversals[0],reversalLines:linesFor(reversals[0].id),deps:deps(old.id)}),
        patches:[{table:"bank",id:bank.id,before:{journalEntryId:old.id},after:{journalEntryId:null}}],
        financialEffect:"Clear stale pointer only; preserve original void entry and its existing reversal." });
      continue;
    }
    if (!cash || !kept || cash.bankTransactionId !== bank.id || !cash.bankVerifiedAt || !bank.transferredAt
      || cash.type !== bank.type || cents(cash.amount) !== cents(bank.amount)
      || kept.status !== "posted" || kept.date !== date(cash.date) || kept.date !== date(bank.transactionAt)) {
      fail("pair_date_amount_status_or_reciprocity_mismatch"); continue;
    }
    const lines = linesFor(kept.id);
    const funding = lines.filter(l => accountById.get(l.accountId)?.code === "1010");
    const counter = lines.filter(l => accountById.get(l.accountId)?.code !== "1010");
    if (lines.length !== 2 || funding.length !== 1 || counter.length !== 1
      || accountById.get(funding[0]?.accountId ?? -1)?.type!=="asset"
      || ["1200","2000"].includes(accountById.get(counter[0]?.accountId ?? -1)?.code ?? "")
      || lines.some(l => l.allocation !== null || !accountById.get(l.accountId)?.isActive
        || accountById.get(l.accountId)?.code === "1000")
      || (cash.type === "expense"
        ? cents(funding[0].credit) !== cents(bank.amount) || cents(funding[0].debit)!==0
          || cents(counter[0].debit)!==cents(bank.amount) || cents(counter[0].credit)!==0
        : cents(funding[0].debit) !== cents(bank.amount) || cents(funding[0].credit)!==0
          || cents(counter[0].credit)!==cents(bank.amount) || cents(counter[0].debit)!==0)) {
      fail("simple_balanced_bank_posting_not_proven"); continue;
    }
    const patches: RepairPatch[] = [{ table:"bank",id:bank.id,before:{journalEntryId:bank.journalEntryId},after:{journalEntryId:kept.id} }];
    const allowed = new Set([`bank:${bank.id}`,`cash:${cash.id}`]);
    const owned: unknown[] = [];
    let ownerValid = false;
    if (cash.sourceType === "inventory_purchase") {
      const purchase = s.purchases.find(p => p.id === sourceId(cash.sourceKey, "purchase"));
      ownerValid = !!purchase && purchase.date <= kept.date && purchase.paymentDate === kept.date
        && cents(purchase.paymentAmount) === cents(bank.amount) && cents(purchase.totalAmount) === cents(bank.amount)
        && purchase.accountId === counter[0].accountId && kept.sourceType === "inventory_purchase" && kept.sourceId === purchase.id;
      if (purchase) {
        owned.push(purchase); allowed.add(`purchase:${purchase.id}`);
        if (purchase.journalEntryId !== null && purchase.journalEntryId !== kept.id) ownerValid = false;
        if (purchase.journalEntryId === null) patches.push({ table:"purchase",id:purchase.id,
          before:{journalEntryId:null},after:{journalEntryId:kept.id} });
      }
    } else if (cash.sourceType === "fixed_asset_purchase") {
      const asset = s.assets.find(a => a.id === sourceId(cash.sourceKey, "fixed-asset"));
      ownerValid = !!asset && asset.purchased && asset.date === kept.date && cents(asset.unitPrice*asset.quantity)===cents(bank.amount)
        && kept.sourceType==="fixed_asset" && kept.sourceId===asset.id && accountById.get(counter[0].accountId)?.code==="1800";
      if (asset) owned.push(asset);
    } else if (cash.sourceType === "operating_expense") {
      const expense = s.expenses.find(e => e.id === sourceId(cash.sourceKey, "expense"));
      ownerValid = !!expense && expense.cashTransactionId===cash.id && expense.bankTransactionId===bank.id
        && expense.paymentDate===kept.date && cents(expense.paymentAmount)===cents(bank.amount)
        && cents(expense.amount)===cents(bank.amount) && expense.accountId===counter[0].accountId
        && kept.sourceType==="cash" && kept.sourceId===cash.id;
      if (expense) owned.push(expense);
    } else if (cash.sourceType === "payroll" || cash.sourceType === "payroll_advance" || cash.sourceType === "bank_transaction") {
      ownerValid = (kept.sourceType==="cash" && kept.sourceId===cash.id)
        || (["bank","bank_transaction"].includes(kept.sourceType) && kept.sourceId===bank.id);
      if (cash.sourceType==="bank_transaction") {
        ownerValid &&= [String(bank.id),`bank:${bank.id}`].includes(cash.sourceKey ?? "");
      } else {
        const [month, employee] = cash.sourceKey?.split(":") ?? [];
        if (s.closedMonths.includes(month!)) { fail("closed_payroll_month"); continue; }
        let payments: {sequence:number;amount:number;date:string|null}[] = [];
        if (cash.sourceType==="payroll") {
          const adjustment = s.payroll.find(p => p.month===month && p.employeeId===Number(employee));
          payments = payrollPayments(adjustment);
          if (adjustment) owned.push(adjustment);
        } else {
          const approval = s.advances.find(a => a.month===month);
          const line = (approval?.lines as Array<{employeeId:number;payments?:unknown;paymentDate?:string}> | undefined)?.find(l=>l.employeeId===Number(employee));
          if (line) payments = advancePayments(line);
          if (approval) owned.push(approval);
        }
        ownerValid &&= payments.some(p => payrollPaymentSourceKey(month!,Number(employee),p.sequence)===cash.sourceKey
          && p.date===date(cash.date) && cents(p.amount)===cents(cash.amount));
      }
      // Generic bank lifecycle expects a bank-owned journal, not legacy cash provenance.
      if (ownerValid && (kept.sourceType!=="bank_transaction" || kept.sourceId!==bank.id)) patches.push({
        table:"journal",id:kept.id,before:{sourceType:kept.sourceType,sourceId:kept.sourceId},
        after:{sourceType:"bank_transaction",sourceId:bank.id},
      });
    }
    if (!ownerValid || deps(kept.id).some(owner=>!allowed.has(owner))
      || s.banks.some(b=>b.id!==bank.id && b.cashTransactionId===cash.id)
      || s.cash.some(c=>c.id!==cash.id && c.bankTransactionId===bank.id)) {
      fail("source_ownership_or_exclusive_use_not_proven",{
        sourceType:cash.sourceType,sourceKey:cash.sourceKey,journalId:kept.id,journalSource:kept.sourceType,
        journalSourceId:kept.sourceId,journalCounterAccountId:counter[0].accountId,
        dependencies:deps(kept.id),
        sourceRecords:owned.map(o=>Object.fromEntries(Object.entries(o as Record<string,unknown>)
          .filter(([k])=>["id","date","paymentDate","paymentAmount","totalAmount","accountId","journalEntryId","purchased","unitPrice","quantity","month"].includes(k)))),
      }); continue;
    }
    let reverseJournalId: number | null = null;
    if (bank.journalEntryId !== null) {
      if (cash.sourceType!=="inventory_purchase" || !old || old.status!=="posted"
        || !["bank","bank_transaction"].includes(old.sourceType) || old.sourceId!==bank.id
        || old.date!==kept.date || !matchesShape(old.id,kept.id)
        || deps(old.id).some(owner=>owner!==`bank:${bank.id}`)
        || s.journals.some(j=>j.sourceType==="reversal" && j.sourceId===old.id)) {
        fail("duplicate_journal_not_proven"); continue;
      }
      reverseJournalId = old.id;
    }
    actions.push({ id:`${reverseJournalId===null?"link":"duplicate"}:${bank.id}`,bankId:bank.id,cashId:cash.id,
      kind:reverseJournalId===null?"link":"reverse_duplicate",keepJournalId:kept.id,reverseJournalId,amount:Number(bank.amount),
      evidenceHash:fingerprint({bank,cash,kept,old,lines,oldLines:old?linesFor(old.id):[],owned,
        dependencies:[...deps(kept.id),...(old?deps(old.id):[])],accounts:lines.map(l=>accountById.get(l.accountId))}),
      patches,financialEffect:reverseJournalId===null
        ? "Metadata only; do not create or change cash, journal lines, payments, balances or bank source account."
        : `Preserve document journal ${kept.id}; canonically reverse redundant bank journal ${reverseJournalId}; preserve payment. Reversal: ${
          linesFor(reverseJournalId).map(l=>`${accountById.get(l.accountId)?.code}: debit ${Number(l.credit)}, credit ${Number(l.debit)}`).join("; ")}` });
  }
  for (const expense of s.expenses) {
    const cash = expense.cashTransactionId===null ? undefined : cashById.get(expense.cashTransactionId);
    if (cash && isSystemOwnedCash(cash.sourceType)) {
      review.push({ id:`expense:${expense.id}`,expenseId:expense.id,cashId:cash.id,amount:Number(expense.amount),
        reason: `Business ownership conflict with ${cash.sourceType}; description matches cash: ${expense.description===cash.description}. No automatic expense mutation.`,
        options:[
          "If independently confirmed to be an accidental mirror: delete only this expense; preserve salary, cash, bank, journals and receivable. Requires separate approval.",
          "If a genuine separate expense: detach the wrong payment only after confirming the document; this makes the expense unpaid. Requires separate approval.",
          "Keep unchanged until source-document evidence is available.",
        ] });
    }
  }
  const plan = {version:1 as const,environment,generatedAt:new Date().toISOString(),actions,review};
  return {...plan,digest:planDigest(plan)};
}

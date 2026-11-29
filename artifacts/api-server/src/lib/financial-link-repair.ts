import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import {
  db, bankTransactionsTable, cashTransactionsTable, journalEntriesTable, journalLinesTable,
  chartOfAccountsTable, inventoryPurchasesTable, fixedAssetsTable, operatingExpensesTable,
  payrollAdjustmentsTable, payrollAdvanceApprovalsTable, payrollMonthClosuresTable, cashClosuresTable, usersTable,
} from "@workspace/db";
import type { Tx } from "./route-shared.js";
import { buildFinancialPlan, fingerprint, planDigest, type FinancialEvidence, type FinancialPlan, type RepairAction } from "./financial-link-plan.js";
import { voidJournalEntry } from "./journal-posting.js";

let repairTestHook: (()=>Promise<void>) | undefined;
export function setFinancialRepairTestHook(hook: typeof repairTestHook) { repairTestHook=hook; }

/** No business GET/reconciliation helper: these queries never create mirrors or payments. */
export async function loadFinancialEvidence(tx: Tx, includeBankIds: number[]=[]): Promise<FinancialEvidence> {
  const banks = await tx.select().from(bankTransactionsTable)
    .where(or(isNotNull(bankTransactionsTable.cashTransactionId),isNotNull(bankTransactionsTable.journalEntryId),
      includeBankIds.length?inArray(bankTransactionsTable.id,includeBankIds):undefined))
    .orderBy(asc(bankTransactionsTable.id));
  const cash = await tx.select().from(cashTransactionsTable).orderBy(asc(cashTransactionsTable.id));
  const journals = await tx.select().from(journalEntriesTable).orderBy(asc(journalEntriesTable.id));
  const lines = await tx.select().from(journalLinesTable).orderBy(asc(journalLinesTable.id));
  const accounts = await tx.select().from(chartOfAccountsTable).orderBy(asc(chartOfAccountsTable.id));
  const purchases = await tx.select().from(inventoryPurchasesTable).orderBy(asc(inventoryPurchasesTable.id));
  const assets = await tx.select().from(fixedAssetsTable).orderBy(asc(fixedAssetsTable.id));
  const expenses = await tx.select().from(operatingExpensesTable).orderBy(asc(operatingExpensesTable.id));
  const payroll = await tx.select().from(payrollAdjustmentsTable).orderBy(asc(payrollAdjustmentsTable.id));
  const advances = await tx.select().from(payrollAdvanceApprovalsTable).orderBy(asc(payrollAdvanceApprovalsTable.id));
  const closedDates = (await tx.select({date:cashClosuresTable.date}).from(cashClosuresTable)).map(r=>r.date).sort();
  const closedMonths = (await tx.select({month:payrollMonthClosuresTable.month}).from(payrollMonthClosuresTable)).map(r=>r.month).sort();
  const extra = await tx.execute<{journalId:number;owner:string}>(sql`
    SELECT origin_journal_entry_id AS "journalId",'receivable:'||id AS owner FROM receivables
    UNION ALL SELECT settlement_journal_entry_id,'receivable_allocation:'||id FROM receivable_allocations
    UNION ALL SELECT journal_entry_id,'payable:'||id FROM payables
    UNION ALL SELECT settlement_journal_entry_id,'payable_allocation:'||id FROM payable_allocations
    UNION ALL SELECT journal_entry_id,'purchase_group:'||id FROM inventory_purchase_payment_groups
    UNION ALL SELECT journal_entry_id,'payroll_adjustment:'||id FROM payroll_adjustments WHERE journal_entry_id IS NOT NULL
    UNION ALL SELECT (line->>'journalEntryId')::int,'advance:'||a.id
      FROM payroll_advance_approvals a CROSS JOIN LATERAL jsonb_array_elements(a.lines) line
      WHERE line->>'journalEntryId' ~ '^[1-9][0-9]{0,8}$'
  `);
  const dependencies = [
    ...banks.flatMap(b=>b.journalEntryId===null?[]:[{journalId:b.journalEntryId,owner:`bank:${b.id}`}]),
    ...cash.flatMap(c=>c.journalEntryId===null?[]:[{journalId:c.journalEntryId,owner:`cash:${c.id}`}]),
    ...purchases.flatMap(p=>p.journalEntryId===null?[]:[{journalId:p.journalEntryId,owner:`purchase:${p.id}`}]),
    ...extra.rows,
  ];
  return {banks,cash,journals,lines,accounts,purchases,assets,expenses,payroll,advances,closedDates,closedMonths,dependencies};
}

export async function inspectFinancialLinks(environment: FinancialPlan["environment"]) {
  return db.transaction(async tx=>{
    await tx.execute(sql`SET LOCAL search_path TO public`);
    await tx.execute(sql`SET LOCAL statement_timeout TO '20s'`);
    return buildFinancialPlan(await loadFinancialEvidence(tx),environment);
  },{isolationLevel:"repeatable read",accessMode:"read only"});
}

function alreadyApplied(s: FinancialEvidence, a: RepairAction) {
  const bank = s.banks.find(b=>b.id===a.bankId);
  if (!bank || Number(bank.amount)!==a.amount) return false;
  if (a.cashId !== null) {
    const cash = s.cash.find(c=>c.id===a.cashId);
    if (!cash || bank.cashTransactionId!==cash.id || cash.bankTransactionId!==bank.id
      || cash.journalEntryId!==a.keepJournalId || Number(cash.amount)!==a.amount
      || s.journals.find(j=>j.id===a.keepJournalId)?.status!=="posted") return false;
  } else if (bank.cashTransactionId!==null || bank.transferredAt!==null) return false;
  for (const patch of a.patches) {
    const row = patch.table==="bank" ? bank : patch.table==="purchase"
      ? s.purchases.find(p=>p.id===patch.id) : s.journals.find(j=>j.id===patch.id);
    if (!row || Object.entries(patch.after).some(([key,value])=>(row as unknown as Record<string,unknown>)[key]!==value)) return false;
  }
  if (a.reverseJournalId!==null) {
    if (s.journals.find(j=>j.id===a.reverseJournalId)?.status!=="void") return false;
    const reversals=s.journals.filter(j=>j.sourceType==="reversal" && j.sourceId===a.reverseJournalId && j.status==="posted");
    if (reversals.length!==1) return false;
  }
  return true;
}

/** Explicit operator-only batch. Never called by HTTP, startup, publish or migrations. */
export async function applyFinancialPlan(input: {
  manifest: FinancialPlan; approvedDigest: string; actionIds: string[]; operatorId: number;
  recoveryConfirmed: boolean; productionWritesConfirmed: boolean;
}) {
  const {manifest,actionIds}=input;
  if (manifest.version!==1 || manifest.digest!==planDigest(manifest) || input.approvedDigest!==manifest.digest) {
    throw new Error("Manifest approval digest is missing or invalid");
  }
  if (!input.recoveryConfirmed || (manifest.environment==="production" && !input.productionWritesConfirmed)) {
    throw new Error("Recovery confirmation and separate production-write approval are required");
  }
  if (!actionIds.length || new Set(actionIds).size!==actionIds.length
    || actionIds.some(id=>!manifest.actions.some(a=>a.id===id))) throw new Error("Use an explicit nonempty action allowlist");
  return db.transaction(async tx=>{
    await tx.execute(sql`SET LOCAL search_path TO public`);
    await tx.execute(sql`SET LOCAL lock_timeout TO '3s'`);
    await tx.execute(sql`SET LOCAL statement_timeout TO '20s'`);
    // Deliberate maintenance operation: no partial plan may race another writer.
    // Short acquisition timeout aborts the whole transaction rather than waiting.
    await tx.execute(sql`LOCK TABLE bank_transactions,cash_transactions,journal_entries,journal_lines,
      inventory_purchases,fixed_assets,operating_expenses,chart_of_accounts,cash_closures,
      payroll_month_closures,payroll_adjustments,payroll_advance_approvals,
      receivables,receivable_allocations,payables,payable_allocations,
      inventory_purchase_payment_groups,inventory_purchase_payment_group_members IN SHARE ROW EXCLUSIVE MODE`);
    const [operator] = await tx.select({role:usersTable.role}).from(usersTable).where(eq(usersTable.id,input.operatorId)).for("share");
    if (operator?.role!=="admin") throw new Error("An existing administrator operator is required");
    const snapshot = await loadFinancialEvidence(tx,manifest.actions.filter(a=>actionIds.includes(a.id)).map(a=>a.bankId));
    const current = buildFinancialPlan(snapshot,manifest.environment);
    const chosen: RepairAction[]=[], skipped: string[]=[];
    for (const id of actionIds) {
      const expected=manifest.actions.find(a=>a.id===id)!;
      const actual=current.actions.find(a=>a.id===id);
      if (!actual) {
        if (alreadyApplied(snapshot,expected)) { skipped.push(id); continue; }
        throw new Error(`Evidence changed or action is blocked: ${id}`);
      }
      if (fingerprint(actual)!==fingerprint(expected)) throw new Error(`Evidence changed: ${id}; generate and approve a new manifest`);
      chosen.push(actual);
    }
    const audit: {actionId:string;reversalEntryId:number}[]=[];
    for (const action of chosen) {
      if (action.reverseJournalId!==null) {
        const reversal=await voidJournalEntry(tx,{journalEntryId:action.reverseJournalId,voidedBy:input.operatorId});
        audit.push({actionId:action.id,reversalEntryId:reversal.reversalEntryId});
      }
    }
    if(process.env.FINANCIAL_REPAIR_TEST_HOOK==="1" && repairTestHook) await repairTestHook();
    // Batch pointer updates to avoid hundreds of remote database round-trips.
    for (const table of ["bank","purchase"] as const) {
      const changes=chosen.flatMap(a=>a.patches).filter(p=>p.table===table);
      if (!changes.length) continue;
      const name=table==="bank"?sql`bank_transactions`:sql`inventory_purchases`;
      const rows=changes.map(p=>({id:p.id,before:p.before.journalEntryId,after:p.after.journalEntryId}));
      const updated=await tx.execute<{id:number}>(sql`UPDATE ${name} t SET journal_entry_id=v.after
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS v(id integer,before integer,after integer)
        WHERE t.id=v.id AND t.journal_entry_id IS NOT DISTINCT FROM v.before RETURNING t.id`);
      if (updated.rows.length!==rows.length) throw new Error("Pointer compare-and-set failed");
    }
    for (const patch of chosen.flatMap(a=>a.patches).filter(p=>p.table==="journal")) {
      const changed=await tx.update(journalEntriesTable).set({
        sourceType:String(patch.after.sourceType),sourceId:Number(patch.after.sourceId),
      }).where(and(eq(journalEntriesTable.id,patch.id),eq(journalEntriesTable.sourceType,String(patch.before.sourceType)),
        sql`${journalEntriesTable.sourceId} IS NOT DISTINCT FROM ${patch.before.sourceId}`,
        eq(journalEntriesTable.status,"posted"))).returning({id:journalEntriesTable.id});
      if(changed.length!==1)throw new Error("Journal provenance compare-and-set failed");
    }
    return {digest:manifest.digest,operatorId:input.operatorId,applied:chosen.map(a=>a.id),alreadyApplied:skipped,
      changes:chosen.map(a=>({actionId:a.id,patches:a.patches})),reversals:audit};
  },{isolationLevel:"serializable"});
}

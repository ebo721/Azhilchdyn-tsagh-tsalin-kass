import assert from "node:assert/strict";
import { before,after,describe,it } from "node:test";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { writeFile,readFile,unlink,mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { and,eq,inArray,sql } from "drizzle-orm";
import {
  db,pool,bankTransactionsTable,cashTransactionsTable,journalEntriesTable,journalLinesTable,
  chartOfAccountsTable,inventoryPurchasesTable,cashClosuresTable,usersTable,operatingExpensesTable,
} from "@workspace/db";
import { postJournalEntry,voidJournalEntry } from "./journal-posting.js";
import { inspectFinancialLinks,applyFinancialPlan,setFinancialRepairTestHook } from "./financial-link-repair.js";
import type { FinancialPlan } from "./financial-link-plan.js";
import { linkSettlementJournal } from "./settlement-journal-link.js";

describe("explicit financial link repair",()=>{
  const banks:number[]=[],cashIds:number[]=[],purchaseIds:number[]=[],journals:number[]=[],closures:number[]=[],expenses:number[]=[];
  let operatorId:number,inventory:number,bankAccount:number,physicalCash:number,revenue:number;
  let sequence=0;
  before(async()=>{
    assert.notEqual(process.env.DATABASE_URL,process.env.PRODUCTION_DATABASE_URL,"Never run fixtures against production");
    const username=`financial-repair-${randomUUID()}`;
    const [user]=await db.insert(usersTable).values({username,normalizedUsername:username,role:"admin",passwordHash:"test"}).returning();
    operatorId=user!.id;
    const accounts=await db.select().from(chartOfAccountsTable);
    const id=(code:string)=>{const a=accounts.find(a=>a.code===code);assert.ok(a?.isActive,code);return a.id;};
    inventory=id("1500");bankAccount=id("1010");physicalCash=id("1000");revenue=id("4000");
  });
  after(async()=>{
    setFinancialRepairTestHook(undefined);
    delete process.env.FINANCIAL_REPAIR_TEST_HOOK;
    if(closures.length)await db.delete(cashClosuresTable).where(inArray(cashClosuresTable.id,closures));
    if(expenses.length)await db.delete(operatingExpensesTable).where(inArray(operatingExpensesTable.id,expenses));
    if(banks.length)await db.update(bankTransactionsTable).set({cashTransactionId:null,journalEntryId:null}).where(inArray(bankTransactionsTable.id,banks));
    if(cashIds.length)await db.delete(cashTransactionsTable).where(inArray(cashTransactionsTable.id,cashIds));
    if(purchaseIds.length)await db.delete(inventoryPurchasesTable).where(inArray(inventoryPurchasesTable.id,purchaseIds));
    if(banks.length)await db.delete(bankTransactionsTable).where(inArray(bankTransactionsTable.id,banks));
    if(journals.length){
      await db.delete(journalEntriesTable).where(and(eq(journalEntriesTable.sourceType,"reversal"),inArray(journalEntriesTable.sourceId,journals)));
      await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id,journals));
    }
    if(operatorId)await db.delete(usersTable).where(eq(usersTable.id,operatorId));
    await pool.end();
  });
  async function pair(duplicate=false,income=false){
    const date=`2097-04-${String(++sequence).padStart(2,"0")}`;
    const amount=1000;
    return db.transaction(async tx=>{
      const [bank]=await tx.insert(bankTransactionsTable).values({transactionAt:new Date(`${date}T00:00:00Z`),
        type:income?"income":"expense",amount,accountId:income?revenue:inventory,fingerprint:randomUUID(),description:"Repair fixture"}).returning();
      banks.push(bank!.id);
      const [purchase]=await tx.insert(inventoryPurchasesTable).values({materialType:"food",accountId:inventory,
        documentName:"Repair fixture",date,totalAmount:amount,paymentDate:date,paymentAmount:amount}).returning();
      purchaseIds.push(purchase!.id);
      const [cash]=await tx.insert(cashTransactionsTable).values({type:bank!.type,category:"Fixture",description:"Repair fixture",
        amount,date,incomeMonth:income?"2097-03":null,sourceType:income?"bank_transaction":"inventory_purchase",
        sourceKey:income?String(bank!.id):`purchase:${purchase!.id}`,bankTransactionId:bank!.id,bankVerifiedAt:new Date()}).returning();
      cashIds.push(cash!.id);
      const lines=income?[{accountId:bankAccount,debit:amount,credit:0},{accountId:revenue,debit:0,credit:amount}]
        :[{accountId:inventory,debit:amount,credit:0},{accountId:bankAccount,debit:0,credit:amount}];
      const kept=await postJournalEntry(tx,{date,description:"Repair fixture",sourceType:income?"cash":"inventory_purchase",
        sourceId:income?cash!.id:purchase!.id,createdBy:operatorId,lines});
      journals.push(kept.journalEntryId);
      await tx.update(cashTransactionsTable).set({journalEntryId:kept.journalEntryId}).where(eq(cashTransactionsTable.id,cash!.id));
      let redundant:number|null=null;
      if(duplicate){
        redundant=(await postJournalEntry(tx,{date,description:"Repair fixture duplicate",sourceType:"bank",sourceId:bank!.id,createdBy:operatorId,lines})).journalEntryId;
        journals.push(redundant);
      }
      await tx.update(bankTransactionsTable).set({cashTransactionId:cash!.id,transferredAt:new Date(),journalEntryId:redundant}).where(eq(bankTransactionsTable.id,bank!.id));
      return {bank:bank!,cash:cash!,purchase:purchase!,kept:kept.journalEntryId,redundant,date};
    });
  }
  const plan=()=>inspectFinancialLinks("development");
  const apply=(manifest:FinancialPlan,ids:string[])=>applyFinancialPlan({manifest,approvedDigest:manifest.digest,
    actionIds:ids,operatorId,recoveryConfirmed:true,productionWritesConfirmed:false});
  const current=async(id:number)=>(await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id,id)))[0]!;
  const count=async()=>Number((await db.execute(sql`SELECT count(*)::int n FROM journal_entries`)).rows[0]!.n);
  it("dry-run changes nothing and repairs only the explicit pointer allowlist without posting",async()=>{
    const a=await pair(), b=await pair();
    const before=await count(), manifest=await plan();
    const action=manifest.actions.find(x=>x.id===`link:${a.bank.id}`);
    assert.ok(action);
    assert.equal((await current(a.bank.id)).journalEntryId,null);
    assert.equal(await count(),before);
    const receipt=await apply(manifest,[action.id]);
    assert.deepEqual(receipt.applied,[action.id]);
    assert.equal(await count(),before);
    assert.equal((await current(a.bank.id)).journalEntryId,a.kept);
    assert.equal((await current(b.bank.id)).journalEntryId,null);
    const [purchase]=await db.select().from(inventoryPurchasesTable).where(eq(inventoryPurchasesTable.id,a.purchase.id));
    assert.equal(purchase!.journalEntryId,a.kept);
    assert.equal(purchase!.paymentAmount,1000);
    assert.deepEqual((await apply(manifest,[action.id])).alreadyApplied,[action.id]);
    assert.equal(await count(),before);
  });
  it("preserves income dates/month and normalizes proven legacy cash provenance without new lines",async()=>{
    const a=await pair(false,true),manifest=await plan(),before=await count();
    await apply(manifest,[`link:${a.bank.id}`]);
    const [cash]=await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id,a.cash.id));
    const [j]=await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id,a.kept));
    assert.equal(cash!.incomeMonth,"2097-03");
    assert.equal(cash!.date,a.date);
    assert.equal(j!.sourceType,"bank_transaction");
    assert.equal(j!.sourceId,a.bank.id);
    assert.equal(await count(),before);
  });
  it("reverses only a proven duplicate and never duplicates that reversal on retry",async()=>{
    const a=await pair(true),manifest=await plan(),id=`duplicate:${a.bank.id}`;
    assert.ok(manifest.actions.find(x=>x.id===id));
    const receipt=await apply(manifest,[id]);
    assert.equal(receipt.reversals.length,1);
    const [old]=await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id,a.redundant!));
    assert.equal(old!.status,"void");
    assert.equal((await current(a.bank.id)).journalEntryId,a.kept);
    const [cash]=await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id,a.cash.id));
    assert.equal(cash!.journalEntryId,a.kept);assert.equal(cash!.amount,1000);
    assert.deepEqual((await apply(manifest,[id])).alreadyApplied,[id]);
    const reversals=await db.select().from(journalEntriesTable).where(and(eq(journalEntriesTable.sourceType,"reversal"),eq(journalEntriesTable.sourceId,a.redundant!)));
    assert.equal(reversals.length,1);
  });
  it("clears an already reversed stale pointer without another reversal",async()=>{
    const a=await pair(true);
    await db.transaction(async tx=>{
      await voidJournalEntry(tx,{journalEntryId:a.redundant!,voidedBy:operatorId});
      await tx.update(bankTransactionsTable).set({cashTransactionId:null,transferredAt:null}).where(eq(bankTransactionsTable.id,a.bank.id));
      await tx.update(cashTransactionsTable).set({bankTransactionId:null,bankVerifiedAt:null}).where(eq(cashTransactionsTable.id,a.cash.id));
    });
    const manifest=await plan(),before=await count();
    await apply(manifest,[`void:${a.bank.id}`]);
    assert.equal((await current(a.bank.id)).journalEntryId,null);
    assert.equal(await count(),before);
    assert.deepEqual((await apply(manifest,[`void:${a.bank.id}`])).alreadyApplied,[`void:${a.bank.id}`]);
  });
  it("rejects stale approved evidence atomically",async()=>{
    const a=await pair(),b=await pair(),manifest=await plan();
    await db.update(bankTransactionsTable).set({amount:1001}).where(eq(bankTransactionsTable.id,b.bank.id));
    await assert.rejects(apply(manifest,[`link:${a.bank.id}`,`link:${b.bank.id}`]),/Evidence changed/);
    assert.equal((await current(a.bank.id)).journalEntryId,null);
  });
  it("rolls back a canonical reversal if a later batch step fails",async()=>{
    const a=await pair(true),manifest=await plan(),before=await count();
    process.env.FINANCIAL_REPAIR_TEST_HOOK="1";
    setFinancialRepairTestHook(async()=>{throw new Error("injected after reversal");});
    try{await assert.rejects(apply(manifest,[`duplicate:${a.bank.id}`]),/injected/);}
    finally{setFinancialRepairTestHook(undefined);delete process.env.FINANCIAL_REPAIR_TEST_HOOK;}
    assert.equal(await count(),before);
    const [entry]=await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id,a.redundant!));
    assert.equal(entry!.status,"posted");
    assert.equal((await current(a.bank.id)).journalEntryId,a.redundant);
  });
  it("blocks closed dates, wrong source totals and physical cash funding",async()=>{
    const a=await pair(),b=await pair(),c=await pair();
    const [closed]=await db.insert(cashClosuresTable).values({date:a.date}).returning();
    closures.push(closed!.id);
    await db.update(inventoryPurchasesTable).set({totalAmount:1100}).where(eq(inventoryPurchasesTable.id,b.purchase.id));
    await db.update(journalLinesTable).set({accountId:physicalCash}).where(and(eq(journalLinesTable.journalEntryId,c.kept),eq(journalLinesTable.accountId,bankAccount)));
    const manifest=await plan();
    assert.equal(manifest.review.find(x=>x.bankId===a.bank.id)?.reason,"closed_cash_date");
    assert.equal(manifest.review.find(x=>x.bankId===b.bank.id)?.reason,"source_ownership_or_exclusive_use_not_proven");
    assert.equal(manifest.review.find(x=>x.bankId===c.bank.id)?.reason,"simple_balanced_bank_posting_not_proven");
  });
  it("fails closed on missing approval, invalid allowlist and recovery confirmation",async()=>{
    const a=await pair(),manifest=await plan();
    const input={manifest,approvedDigest:manifest.digest,actionIds:[`link:${a.bank.id}`],operatorId,recoveryConfirmed:true,productionWritesConfirmed:false};
    await assert.rejects(applyFinancialPlan({...input,approvedDigest:"bad"}),/digest/);
    await assert.rejects(applyFinancialPlan({...input,recoveryConfirmed:false}),/Recovery/);
    await assert.rejects(applyFinancialPlan({...input,actionIds:[]}),/allowlist/);
    await assert.rejects(applyFinancialPlan({...input,actionIds:["expense:320"]}),/allowlist/);
    assert.equal((await current(a.bank.id)).journalEntryId,null);
  });
  it("serializes concurrent attempts without duplicate financial activity",async()=>{
    const a=await pair(true),manifest=await plan(),id=`duplicate:${a.bank.id}`;
    const results=await Promise.allSettled([apply(manifest,[id]),apply(manifest,[id])]);
    assert.ok(results.some(x=>x.status==="fulfilled"));
    // Serializable conflicts are retryable, never a reason to weaken the guard.
    for(const result of results)if(result.status==="rejected")assert.match(String(result.reason),/serializ|deadlock|timeout/i);
    const rows=await db.select().from(journalEntriesTable).where(and(eq(journalEntriesTable.sourceType,"reversal"),eq(journalEntriesTable.sourceId,a.redundant!)));
    assert.equal(rows.length,1);
  });
  it("shares new postings across bank, cash and purchase and rejects incomplete claims",async()=>{
    const a=await pair();
    await db.transaction(tx=>linkSettlementJournal(tx,a.cash.id,a.kept));
    assert.equal((await current(a.bank.id)).journalEntryId,a.kept);
    const b=await pair();
    await db.update(bankTransactionsTable).set({cashTransactionId:null,transferredAt:null}).where(eq(bankTransactionsTable.id,b.bank.id));
    await assert.rejects(db.transaction(tx=>linkSettlementJournal(tx,b.cash.id,b.kept)),/claim is incomplete/);
    assert.equal((await current(b.bank.id)).journalEntryId,null);
  });
  it("applies a parsed CLI manifest and writes a committed audit receipt",async()=>{
    const a=await pair(),manifest=await plan();
    const root=resolve(import.meta.dirname,"../../../..","generated-artifacts");
    const input=resolve(root,`repair-cli-manifest-${randomUUID()}.json`);
    const output=resolve(root,`repair-cli-receipt-${randomUUID()}.json`);
    await mkdir(root,{recursive:true});
    await writeFile(input,JSON.stringify(manifest),{mode:0o600});
    try{
      const child=spawnSync("pnpm",["--filter","@workspace/api-server","run","repair:financial-links","--env=development",
        "--apply",`--manifest=${input}`,`--approve=${manifest.digest}`,`--ids=link:${a.bank.id}`,
        `--operator-id=${operatorId}`,"--recovery-confirmed",`--out=${output}`],
        {cwd:resolve(import.meta.dirname,"../../../.."),encoding:"utf8",timeout:45000});
      assert.equal(child.status,0,child.stderr || child.stdout);
      const receipt=JSON.parse(await readFile(output,"utf8"));
      assert.deepEqual(receipt.applied,[`link:${a.bank.id}`]);
      assert.equal((await current(a.bank.id)).journalEntryId,a.kept);
    }finally{await unlink(input).catch(()=>{});await unlink(output).catch(()=>{});}
  });
  it("never deletes payroll cash or reverses its journal through a wrongly linked expense",async()=>{
    const a=await pair();
    await db.update(cashTransactionsTable).set({sourceType:"payroll",sourceKey:"2097-04:999999"}).where(eq(cashTransactionsTable.id,a.cash.id));
    const [expenseAccount]=await db.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.type,"expense")).limit(1);
    const [expense]=await db.insert(operatingExpensesTable).values({description:"Ownership conflict fixture",
      accountId:expenseAccount!.id,date:a.date,amount:1000,paymentDate:a.date,paymentAmount:1000,cashTransactionId:a.cash.id}).returning();
    expenses.push(expense!.id);
    assert.ok((await plan()).review.find(x=>x.expenseId===expense!.id));
    const {default:app}=await import("../app.js");
    const {createStaffSession,hrCookie}=await import("./hr-session.js");
    const [user]=await db.select().from(usersTable).where(eq(usersTable.id,operatorId));
    const server=app.listen(0);
    try{
      const {port}=server.address() as {port:number};
      for(const suffix of ["/payment",""]){
        const response=await fetch(`http://127.0.0.1:${port}/api/operating-expenses/${expense!.id}${suffix}`,
          {method:"DELETE",headers:{cookie:`${hrCookie.name}=${createStaffSession(user!)}`}});
        assert.equal(response.status,409,await response.text());
      }
      assert.equal((await db.select().from(cashTransactionsTable).where(eq(cashTransactionsTable.id,a.cash.id)))[0]!.amount,1000);
      assert.equal((await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id,a.kept)))[0]!.status,"posted");
      assert.equal((await db.select().from(operatingExpensesTable).where(eq(operatingExpensesTable.id,expense!.id)))[0]!.paymentAmount,1000);
    }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
  });
});

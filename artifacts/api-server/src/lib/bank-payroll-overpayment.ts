import { and, eq } from "drizzle-orm";
import { bankTransactionsTable, cashTransactionsTable, cashClosuresTable, chartOfAccountsTable, employeesTable, payrollAdjustmentsTable } from "@workspace/db";
import { money, type Tx } from "./route-shared.js";
import { payrollPayments, payrollPaymentSourceKey } from "./payroll-payments.js";
import { lockCashDate } from "./cash-date-lock.js";

type Bank = typeof bankTransactionsTable.$inferSelect;
type Cash = typeof cashTransactionsTable.$inferSelect;
const conflict = (message: string) => Object.assign(new Error(message), { status: 409 });
export const payrollOverpaymentSource = "payroll_overpayment";

export function payrollOverpaymentBankId(cash: Pick<Cash, "sourceType" | "sourceKey">) {
  if (cash.sourceType !== payrollOverpaymentSource || !/^bank:[1-9]\d*$/.test(cash.sourceKey ?? "")) return null;
  return Number(cash.sourceKey!.slice(5));
}

export function payrollOverpaymentAmount(bank: Pick<Bank, "type" | "amount">, cash: Pick<Cash, "sourceType" | "type" | "amount" | "sourceKey">) {
  if (bank.type !== "expense" || cash.type !== "expense" || cash.sourceType !== "payroll"
    || !/^\d{4}-(0[1-9]|1[0-2]):[1-9]\d*(?::[1-9]\d*)?$/.test(cash.sourceKey ?? "")) return 0;
  const excess = money(Number(bank.amount) - Number(cash.amount));
  return Number(cash.amount) > 0 && excess >= 1 ? excess : 0;
}

export async function preparePayrollOverpayment(tx: Tx, bank: Bank, cash: Cash) {
  if (cash.unclearAt || cash.bankVerifiedAt) throw conflict("Тодорхойгүй эсвэл банканд баталгаажсан кассыг дахин холбохгүй.");
  for (const date of [...new Set([String(cash.date), bank.transactionAt.toISOString().slice(0, 10)])].sort()) {
    await lockCashDate(tx, date);
    if ((await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable)
      .where(eq(cashClosuresTable.date, date)).limit(1)).length) {
      throw conflict("Өндөрлөсөн өдрийн цалин, илүү төлөлтийг холбох боломжгүй.");
    }
  }
  const amount = payrollOverpaymentAmount(bank, cash);
  if (!amount) throw conflict("Авлага болгох илүү төлөлттэй цалингийн бичлэг сонгоно уу.");
  const [salaryAccount] = bank.accountId === null ? [] : await tx.select().from(chartOfAccountsTable)
    .where(eq(chartOfAccountsTable.id, bank.accountId));
  if (!salaryAccount?.isActive || salaryAccount.code !== "6000" || salaryAccount.type !== "expense") {
    throw conflict("Цалингийн 6000 дансыг сонгож байж илүү төлөлтийг авлага болгоно.");
  }
  const [month, employeeKey] = cash.sourceKey!.split(":");
  const employeeId = Number(employeeKey);
  if (!Number.isSafeInteger(employeeId) || employeeId > 2147483647) throw conflict("Цалингийн ажилтны холбоос буруу байна.");
  const [employee] = await tx.select().from(employeesTable).where(eq(employeesTable.id, employeeId)).for("share");
  if (!employee || employee.status !== "active") throw conflict("Авлага үүсгэх идэвхтэй ажилтан олдсонгүй.");
  const [adjustment] = await tx.select().from(payrollAdjustmentsTable)
    .where(and(eq(payrollAdjustmentsTable.employeeId, employeeId), eq(payrollAdjustmentsTable.month, month))).for("share");
  const payment = payrollPayments(adjustment).find(p => payrollPaymentSourceKey(month, employeeId, p.sequence) === cash.sourceKey);
  if (!payment?.date || payment.date !== String(cash.date) || money(payment.amount) !== money(Number(cash.amount))) {
    throw conflict("Цалингийн хадгалсан төлөлт кассын бичлэгтэй зөрсөн байна. Эхлээд цалингийн бүртгэлийг шалгана уу.");
  }
  const [account] = await tx.select().from(chartOfAccountsTable)
    .where(and(eq(chartOfAccountsTable.code, "1200"), eq(chartOfAccountsTable.isActive, true)));
  if (!account || account.type !== "asset") throw conflict("Авлагын 1200 данс идэвхгүй эсвэл олдсонгүй.");
  return { amount, employeeId, employeeName: employee.name, accountId: account.id };
}
export type PayrollOverpayment = Awaited<ReturnType<typeof preparePayrollOverpayment>>;

/** Ancillary cash is owned by the bank journal, not a second payroll payment.
 * The primary cash link remains one-to-one; its salary amount stays unchanged. */
export async function recordPayrollOverpayment(tx: Tx, bank: Bank, journalEntryId: number, detail: PayrollOverpayment) {
  await tx.insert(cashTransactionsTable).values({
    type: "expense", category: "Авлага", accountId: detail.accountId,
    description: `${detail.employeeName} · Цалингийн илүү шилжүүлэлт · банк #${bank.id}`,
    amount: detail.amount, date: bank.transactionAt.toISOString().slice(0, 10),
    sourceType: payrollOverpaymentSource, sourceKey: `bank:${bank.id}`,
    bankVerifiedAt: new Date(), journalEntryId,
  });
}

export async function loadPayrollOverpayment(tx: Tx, bank: Bank, cash: Cash) {
  const [extra] = await tx.select().from(cashTransactionsTable).where(and(
    eq(cashTransactionsTable.sourceType, payrollOverpaymentSource),
    eq(cashTransactionsTable.sourceKey, `bank:${bank.id}`),
  )).for("update");
  if (extra && (extra.journalEntryId !== bank.journalEntryId || extra.bankTransactionId !== null
    || !extra.bankVerifiedAt || extra.unclearAt || extra.type !== "expense"
    || String(extra.date) !== bank.transactionAt.toISOString().slice(0, 10)
    || money(Number(extra.amount)) !== payrollOverpaymentAmount(bank, cash))) {
    throw conflict("Цалингийн илүү төлөлтийн холбоос зөрсөн байна. Бүртгэлийг шалгана уу.");
  }
  return extra;
}

import { Router, raw, type IRouter, type Response, type NextFunction } from "express";
import { ListBankAdvanceTargetsParams, ListBankAdvanceTargetsResponse, ListBankPayrollTargetsParams, ListBankPayrollTargetsResponse, LinkBankPayrollParams, LinkBankPayrollBody, LinkBankPayrollResponse } from "@workspace/api-zod";
import { allocateBankPaymentFifo, matchesPayableFifoSettlements } from "@workspace/api-zod/bank-payable-fifo";
import { canEditMenuApi, canUseMenuApi, hasEditAccess } from "../lib/staff-menu-access.js";
import { listBankPayrollTargets, linkBankPayroll } from "../lib/bank-payroll.js";
import { payrollOverpaymentAmount, payrollOverpaymentSource } from "../lib/bank-payroll-overpayment.js";
import { PayrollSnapshotMissingError } from "../lib/payroll-attendance-snapshot.js";
import { PayrollBalancesNotReadyError } from "../lib/payroll-balance-store.js";
import { bankTransactionResponse as response } from "../lib/bank-transaction-response.js";
import { loadBankTransactionLinkSummaries } from "../lib/bank-transaction-links.js";
import { BankPayableCashConflictError, createBankPayableCash, lockBankPayableCashDate } from "../lib/bank-payable-cash.js";
import {
  assertNotInternalTransfer, notInternalTransfer, transferFor, transferSuggestions, countTransferSuggestions, pairTransfer, unpairTransfer,
} from "../lib/bank-internal-transfer.js";
import {
  ListBankTransferSuggestionsParams, ListBankTransferSuggestionsResponse,
  PairBankTransferParams, PairBankTransferBody, PairBankTransferResponse, UnpairBankTransferParams,
} from "@workspace/api-zod";
import { createHash } from "node:crypto";
import { assertStatementAccountMatches } from "../lib/bank-statement-account.js";
import { inflateRawSync } from "node:zlib";
import {
  UnlinkBankTransactionCashParams,
  UnlinkBankTransactionCashResponse,
  RestoreBankCashJournalParams,
  RestoreBankCashJournalBody,
  RestoreBankCashJournalResponse,
  DeleteBankTransactionParams,
  DeleteBankTransactionJournalParams,
  DeleteBankTransactionJournalResponse,
  CreateBankAccountBody,
  CreateBankAccountResponse,
  ImportKapitronBankTransactionsResponse,
  ImportKapitronBankTransactionsQueryParams,
  ListBankTransactionJournalReviewResponse,
  LinkBankTransactionToCashBody,
  LinkBankTransactionToCashParams,
  LinkBankTransactionToCashResponse,
  ListBankTransactionCashSuggestionsParams,
  ListBankTransactionCashSuggestionsResponse,
  ListBankTransactionsQueryParams,
  ListBankTransactionsResponse,
  ListBankAccountsResponse,
  ListUnclearTransactionsResponse,
  MarkTransactionUnclearParams,
  PostBankTransactionJournalBody,
  PostBankTransactionJournalParams,
  PostBankTransactionJournalResponse,
  RejectBankTransactionSuggestionParams,
  LinkBankTransactionPurchaseBody,
  LinkBankTransactionPurchaseParams,
  LinkBankTransactionPurchaseResponse,
  LinkBankTransactionPurchasesBody,
  LinkBankTransactionPurchasesParams,
  LinkBankTransactionPurchasesResponse,
  CancelBankTransactionPurchaseGroupParams,
  CancelBankTransactionPurchaseGroupResponse,
  LinkBankTransactionExpenseBody,
  LinkBankTransactionExpenseParams,
  LinkBankTransactionExpenseResponse,
  LinkBankTransactionFixedAssetBody,
  LinkBankTransactionFixedAssetParams,
  LinkBankTransactionFixedAssetResponse,
  LinkBankTransactionFixedAssetsBody,
  LinkBankTransactionFixedAssetsParams,
  LinkBankTransactionFixedAssetsResponse,
  TransferBankTransactionToCashBody,
  TransferBankTransactionToCashParams,
  TransferBankTransactionToCashResponse,
  UpdateBankTransactionAccountBody,
  UpdateBankTransactionAccountParams,
  UpdateBankTransactionAccountResponse,
} from "@workspace/api-zod";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { bankInternalTransfersTable, bankAccountsTable, bankTransactionsTable, cashClosuresTable, cashTransactionsTable, chartOfAccountsTable, db, deletionRequestsTable, employeesTable, inventorySuppliersTable, journalEntriesTable, journalLinesTable, operatingExpensesTable, payablesTable, receivablesTable } from "@workspace/db";
import { getStaffSession } from "../lib/hr-session.js";
import { syncOperatingExpenseForBankCash } from "../lib/operating-expense-sync.js";
import { cashAccountForCategory } from "../lib/cash-account.js";
import { JournalValidationError, postJournalEntry, voidJournalEntry } from "../lib/journal-posting.js";
import { bankRepayments, matchesBankRepayments, validateBankSettlements } from "../lib/bank-debt-settlement.js";
import { loadBankRecognitionContext, recognizeBankTransaction } from "../lib/bank-recognition.js";
import { inventoryPurchaseAccountCodes } from "../lib/route-shared.js";
import { bankSuggestionScore } from "../lib/bank-suggestion-score.js";
import { postPendingInventoryPurchase } from "../lib/pending-inventory-purchases.js";
import { postPendingFixedAsset } from "../lib/pending-fixed-assets.js";
import { checkBankLinkEligibility } from "../lib/bank-link-eligibility.js";
import { accountByCode, postBankCashJournal, unlinkBankCash, restoreBankCashJournal, attachBankCash, BankCashLinkConflictError } from "../lib/bank-cash-lifecycle.js";
import {
  cancelBankPurchaseGroup,
  linkBankPurchase,
  linkBankPurchases,
  linkBankExpense,
  linkBankFixedAsset,
  linkBankFixedAssets,
} from "../lib/bank-document-linking.js";

const router: IRouter = Router();
const isInventoryPurchaseAccount = (code: string | null | undefined) =>
  inventoryPurchaseAccountCodes.some((purchaseCode) => purchaseCode === code);
const inventoryCashCategories = ["Бараа материал", "Хүнсний бараа материал", "Хангамжийн материал"];
const fixedAssetDocumentMessage = "Үндсэн хөрөнгийн банкны зарлагыг эд хөрөнгийн бүртгэлтэй холбох эсвэл шинээр хөрөнгө үүсгэнэ үү. Өөр төрлийн гүйлгээ бол GL дансыг эхлээд өөрчилнө үү";
const maxUploadBytes = 10 * 1024 * 1024;
const maxXmlBytes = 8 * 1024 * 1024;
const maxRows = 20_000;
const requiredHeaders = ["Огноо", "Зарлага", "Орлого", "Exchange", "Харьцсан данс / Нэр", "Үлдэгдэл", "Гүйлгээний утга", "Гүйлгээ хийсэн огноо"];
const payrollBankRoundingTolerance = 1;

function lifecycleFailure(error: unknown, res: Response, next: NextFunction) {
  if (error && typeof error === "object" && "status" in error) {
    res.status(Number(error.status)).json({ error: error instanceof Error ? error.message : "Холбоос өөрчилж чадсангүй." });
    return;
  }
  next(error);
}

router.use(async (req, res, next) => {
  const isBankRoute = ["/bank-accounts", "/bank-transactions", "/unclear-transactions"]
    .some((prefix) => req.path === prefix || req.path.startsWith(`${prefix}/`));
  if (!isBankRoute) return next();
  const session = await getStaffSession(req);
  if (!session) return res.status(401).json({ error: "Нэвтрэх шаардлагатай" });
  if (req.method === "GET" && session.menuPaths !== null && canUseMenuApi(session, req.path, req.method)) return next();
  if (req.method !== "GET" && session.role !== "admin" && session.editableMenuPaths !== null) {
    if (canEditMenuApi(session, req.path, req.method)) return next();
    return res.status(403).json({ error: "Энэ хэсэгт засварлах эрх олгоогүй байна" });
  }
  if (session.role === "admin" || session.role === "accountant" || (session.role === "viewer" && req.method === "GET")) return next();
  return res.status(403).json({ error: "Энэ хэсэгт хандах эрхгүй" });
});

function decodeXml(value: string) {
  return value.replace(/&(?:amp|lt|gt|quot|apos);|&#(\d+);|&#x([0-9a-f]+);/gi, (entity, decimal, hex) => {
    if (entity === "&amp;") return "&";
    if (entity === "&lt;") return "<";
    if (entity === "&gt;") return ">";
    if (entity === "&quot;") return "\"";
    if (entity === "&apos;") return "'";
    const code = Number.parseInt(decimal || hex, hex ? 16 : 10);
    return Number.isSafeInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

function cellsFromRow(rowXml: string, sharedStrings: string[]) {
  const cells = new Map<number, string>();
  for (const match of rowXml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
    const reference = /\br="([A-Z]+)\d+"/.exec(match[1])?.[1];
    if (!reference) continue;
    const column = [...reference].reduce((result, letter) => result * 26 + letter.charCodeAt(0) - 64, 0) - 1;
    const type = /\bt="([^"]+)"/.exec(match[1])?.[1];
    const text = [...match[2].matchAll(/<t[^>]*>([\s\S]*?)<\/t>|<v[^>]*>([\s\S]*?)<\/v>/g)].map((part) => decodeXml(part[1] ?? part[2] ?? "")).join("");
    cells.set(column, type === "s" ? (sharedStrings[Number(text)] ?? "") : text);
  }
  return cells;
}

export function findKapitronHeaderRow(rows: Map<number, string>[]) {
  return rows.findIndex((cells) => requiredHeaders.every((name) =>
    [...cells.values()].some((value) => value.trim() === name)));
}

function readZipEntries(buffer: Buffer) {
  const endRecordStart = Math.max(0, buffer.length - 65_557);
  let endRecordOffset = -1;
  for (let offset = buffer.length - 22; offset >= endRecordStart; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) {
      endRecordOffset = offset;
      break;
    }
  }
  if (endRecordOffset < 0 || endRecordOffset + 22 > buffer.length) throw new Error("Kapitron XLSX бүтэц буруу байна");

  const entryCount = buffer.readUInt16LE(endRecordOffset + 10);
  const directorySize = buffer.readUInt32LE(endRecordOffset + 12);
  const directoryOffset = buffer.readUInt32LE(endRecordOffset + 16);
  if (entryCount > 1_000 || directorySize > 1024 * 1024 || directoryOffset + directorySize > buffer.length) {
    throw new Error("Kapitron XLSX бүтэц буруу байна");
  }

  const entries = new Map<string, { compression: number; compressedSize: number; size: number; offset: number }>();
  let offset = directoryOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error("Kapitron XLSX бүтэц буруу байна");
    const flags = buffer.readUInt16LE(offset + 8);
    const compression = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const size = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const nextOffset = offset + 46 + nameLength + extraLength + commentLength;
    if ((flags & 1) !== 0 || nextOffset > buffer.length) throw new Error("Kapitron XLSX бүтэц буруу байна");
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    entries.set(name, { compression, compressedSize, size, offset: buffer.readUInt32LE(offset + 42) });
    offset = nextOffset;
  }

  const read = (name: string) => {
    const entry = entries.get(name);
    if (!entry || entry.size > maxXmlBytes || entry.offset + 30 > buffer.length || buffer.readUInt32LE(entry.offset) !== 0x04034b50) {
      throw new Error("Kapitron XLSX бүтэц буруу байна");
    }
    const nameLength = buffer.readUInt16LE(entry.offset + 26);
    const extraLength = buffer.readUInt16LE(entry.offset + 28);
    const dataOffset = entry.offset + 30 + nameLength + extraLength;
    if (dataOffset + entry.compressedSize > buffer.length) throw new Error("Kapitron XLSX бүтэц буруу байна");
    const compressed = buffer.subarray(dataOffset, dataOffset + entry.compressedSize);
    const value = entry.compression === 0
      ? compressed
      : entry.compression === 8
        ? inflateRawSync(compressed, { maxOutputLength: maxXmlBytes })
        : null;
    if (!value || value.length !== entry.size) throw new Error("Kapitron XLSX бүтэц буруу байна");
    return value.toString("utf8");
  };
  return { names: [...entries.keys()], read };
}

function parseDate(value: string): Date | null {
  const text = value.trim();
  const serial = Number(text);
  if (Number.isFinite(serial) && serial > 1 && serial < 100000) {
    return new Date(Math.floor((serial - 25569) * 86400) * 1000);
  }
  const normalized = /^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d(?::\d\d)?)?$/.test(text)
    ? text.replace(" ", "T")
    : (() => {
      const match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:\s+(\d\d):(\d\d)(?::(\d\d))?)?$/.exec(text);
      return match ? `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}T${match[4] ?? "00"}:${match[5] ?? "00"}:${match[6] ?? "00"}` : "";
    })();
  const date = new Date(normalized);
  return normalized && !Number.isNaN(date.valueOf()) ? new Date(Math.floor(date.valueOf() / 1000) * 1000) : null;
}

function parseAmount(value: string) {
  const amount = Number(value.replace(/[\s,]/g, ""));
  return Number.isFinite(amount) ? Math.abs(amount) : 0;
}

function calendarDateOffset(date: string, offset: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
}

function bankAndCashAmountsMatch(
  bank: typeof bankTransactionsTable.$inferSelect,
  cash: typeof cashTransactionsTable.$inferSelect,
) {
  const difference = Math.abs(Number(bank.amount) - Number(cash.amount));
  if (difference === 0) return true;
  return ["payroll", "payroll_advance"].includes(cash.sourceType ?? "")
    && difference < payrollBankRoundingTolerance;
}

function cashSuggestionResponse(row: typeof cashTransactionsTable.$inferSelect, score: number) {
  const isOperatingExpense = row.type === "expense"
    && !["payroll", "payroll_advance", "inventory_purchase", "inventory_purchase_group", "fixed_asset_purchase", "fixed_asset_group", "bank_payable"].includes(row.sourceType ?? "");
  const category = row.sourceType === "bank_payable" ? "Өглөг" : row.type === "expense"
    ? row.sourceType === "payroll" || row.sourceType === "payroll_advance"
      ? "Цалин"
          : row.sourceType === "inventory_purchase" || row.sourceType === "inventory_purchase_group"
        ? "Бараа материал"
        : row.sourceType === "fixed_asset_purchase" || row.sourceType === "fixed_asset_group"
          ? "Эд хөрөнгө"
          : "Үйл ажиллагааны зардал"
    : row.category;
  return {
    id: row.id,
    type: row.type as "income" | "expense",
    category,
    subcategory: isOperatingExpense && row.category !== "Үйл ажиллагааны зардал" ? row.category : null,
    description: row.description,
    amount: Number(row.amount),
    date: String(row.date),
    bankTransactionId: row.bankTransactionId,
    bankVerifiedAt: row.bankVerifiedAt?.toISOString() ?? null,
    journalEntryId: row.journalEntryId,
    createdAt: row.createdAt.toISOString(),
    editable: row.sourceType === null,
    transactionKind: (row.sourceType ?? "manual") as "manual" | "payroll" | "payroll_advance" | "inventory_purchase" | "inventory_purchase_group" | "fixed_asset_purchase" | "fixed_asset_group" | "bank_transaction" | "bank_payable",
    score,
  };
}

export async function readKapitronXlsx(buffer: Buffer, expectedAccountNumber: string) {
  const zip = readZipEntries(buffer);
  const sheet = zip.names.find((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name));
  if (!sheet) throw new Error("Kapitron XLSX бүтэц буруу байна");
  const strings = zip.read("xl/sharedStrings.xml");
  const worksheet = zip.read(sheet);
  const shared = [...strings.matchAll(/<si[^>]*>([\s\S]*?)<\/si>/g)].map((match) =>
    [...match[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((part) => decodeXml(part[1])).join(""));
  const rows = [...worksheet.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)];
  if (rows.length > maxRows + 1) throw new Error("XLSX мөрийн тоо хэт их байна");
  const parsedRows = rows.map((row) => cellsFromRow(row[1], shared));
  const headerRowIndex = findKapitronHeaderRow(parsedRows);
  if (headerRowIndex < 0) throw new Error("Kapitron баганын толгой буруу байна");
  assertStatementAccountMatches(parsedRows.slice(0, headerRowIndex), expectedAccountNumber);
  const header = parsedRows[headerRowIndex];
  const indexes = new Map(requiredHeaders.map((name) => [name, [...header].find(([, value]) => value.trim() === name)?.[0]]));
  if ([...indexes.values()].some((index) => index === undefined)) throw new Error("Kapitron баганын толгой буруу байна");
  return parsedRows.slice(headerRowIndex + 1).map((cells) => Object.fromEntries(
    requiredHeaders.map((name) => [name, cells.get(indexes.get(name)!)?.trim() ?? ""]),
  ));
}

async function responseWithAccount(row: typeof bankTransactionsTable.$inferSelect) {
  const pair = await transferFor(db, row.id);
  const peerId = pair ? (pair.outBankTransactionId === row.id ? pair.inBankTransactionId : pair.outBankTransactionId) : null;
  if (row.accountId === null) return response(row, null, null, peerId);
  const [account] = await db.select({
    code: chartOfAccountsTable.code,
    name: chartOfAccountsTable.name,
  }).from(chartOfAccountsTable).where(eq(chartOfAccountsTable.id, row.accountId));
  return response(row, account?.code ?? null, account?.name ?? null, peerId);
}

export const isExcludedBankFee = (amount: number, description: string) => {
  const normalizedDescription = description.toLocaleUpperCase("mn-MN");
  return (amount === 200 && normalizedDescription.includes("ШИМТГЭЛ"))
    || (amount === 50
      && (normalizedDescription.includes("МЕССЭЖ") || normalizedDescription.includes("МЭССЭЖ"))
      && normalizedDescription.includes("МЭДЭГД")
      && normalizedDescription.includes("ШИМТГЭЛ"));
};

router.get("/bank-accounts", async (_req, res, next) => {
  try {
    const rows = await db.select().from(bankAccountsTable).orderBy(bankAccountsTable.bankName, bankAccountsTable.accountNumber);
    res.json(ListBankAccountsResponse.parse(rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }))));
  } catch (error) { next(error); }
});

router.post("/bank-accounts", async (req, res, next) => {
  try {
    const input = CreateBankAccountBody.parse(req.body);
    const [created] = await db.insert(bankAccountsTable).values({
      bankName: input.bankName.trim(),
      accountNumber: input.accountNumber.trim(),
    }).onConflictDoNothing().returning();
    if (!created) {
      res.status(409).json({ error: "Энэ банкны данс аль хэдийн бүртгэгдсэн байна" });
      return;
    }
    res.status(201).json(CreateBankAccountResponse.parse({ ...created, createdAt: created.createdAt.toISOString() }));
  } catch (error) { next(error); }
});

router.get("/bank-transactions/:id/transfer-suggestions", async (req, res, next) => {
  try {
    const session = await getStaffSession(req);
    if (!session || (!["admin", "accountant"].includes(session.role) && !(session.menuPaths !== null && canUseMenuApi(session, req.path, "GET")))) {
      return void res.status(403).json({ error: "Зөвхөн админ, нягтлан хослуулах санал харна" });
    }
    const { id } = ListBankTransferSuggestionsParams.parse(req.params);
    const suggestions = await transferSuggestions(id);
    if (suggestions === null) return void res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" });
    res.json(ListBankTransferSuggestionsResponse.parse(suggestions));
  } catch (error) { next(error); }
});
router.post("/bank-transactions/:id/pair-transfer", async (req, res, next) => {
  try {
    const { id } = PairBankTransferParams.parse(req.params);
    const { peerId } = PairBankTransferBody.parse(req.body);
    const session = await getStaffSession(req);
    if (!hasEditAccess(session, "/bank-transactions", ["admin", "accountant"])) return void res.status(403).json({ error: "Хослуулах эрхгүй" });
    const pair = await pairTransfer(id, peerId, session!.id);
    if (!pair) return void res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" });
    res.json(PairBankTransferResponse.parse(pair));
  } catch (error) { next(error); }
});
router.delete("/bank-transactions/:id/pair-transfer", async (req, res, next) => {
  try {
    const { id } = UnpairBankTransferParams.parse(req.params);
    const session = await getStaffSession(req);
    if (!hasEditAccess(session, "/bank-transactions", ["admin", "accountant"])) return void res.status(403).json({ error: "Хос салгах эрхгүй" });
    await unpairTransfer(id);
    res.status(204).send();
  } catch (error) { next(error); }
});
router.get("/bank-transactions", async (req, res, next) => {
  try {
    const parsedQuery = ListBankTransactionsQueryParams.safeParse(req.query);
    if (!parsedQuery.success) {
      res.status(400).json({ error: "Сарын формат YYYY-MM байна" });
      return;
    }
    const { month } = parsedQuery.data;
    const whereClause = month
      ? (() => {
          const [year, monthNum] = month.split("-").map(Number);
          const start = new Date(Date.UTC(year, monthNum - 1, 1, 0, 0, 0, 0));
          const nextStart = new Date(Date.UTC(year, monthNum, 1, 0, 0, 0, 0));
          return and(
            isNull(bankTransactionsTable.unclearAt),
            gte(bankTransactionsTable.transactionAt, start),
            lt(bankTransactionsTable.transactionAt, nextStart),
          );
        })()
      : isNull(bankTransactionsTable.unclearAt);
    const rows = await db.select({
      transaction: bankTransactionsTable,
      accountCode: chartOfAccountsTable.code,
      accountName: chartOfAccountsTable.name,
    }).from(bankTransactionsTable)
      .leftJoin(chartOfAccountsTable, eq(bankTransactionsTable.accountId, chartOfAccountsTable.id))
      .where(whereClause)
      .orderBy(desc(bankTransactionsTable.transactionAt), desc(bankTransactionsTable.id));
    const rowIds = rows.map((row) => row.transaction.id);
    const [pairs, linkSummaries] = await Promise.all([
      month
        ? (rowIds.length > 0
            ? db.select().from(bankInternalTransfersTable).where(or(
                inArray(bankInternalTransfersTable.outBankTransactionId, rowIds),
                inArray(bankInternalTransfersTable.inBankTransactionId, rowIds),
              ))
            : Promise.resolve([]))
        : db.select().from(bankInternalTransfersTable),
      loadBankTransactionLinkSummaries(rows.map((row) => row.transaction)),
    ]);
    const peers = new Map(pairs.flatMap(pair => [
      [pair.outBankTransactionId, pair.inBankTransactionId] as const,
      [pair.inBankTransactionId, pair.outBankTransactionId] as const,
    ]));
    res.json(ListBankTransactionsResponse.parse(rows.map((row) =>
      response(
        row.transaction,
        row.accountCode,
        row.accountName,
        peers.get(row.transaction.id) ?? null,
        linkSummaries.get(row.transaction.id) ?? null,
      ))));
  } catch (error) { next(error); }
});

router.get("/bank-transactions/journal-review", async (_req, res, next) => {
  try {
    const [rows, recognitionContext] = await Promise.all([
      db.select({
        transaction: bankTransactionsTable,
        suggestedAccountName: chartOfAccountsTable.name,
      }).from(bankTransactionsTable)
      .leftJoin(chartOfAccountsTable, eq(bankTransactionsTable.accountId, chartOfAccountsTable.id))
      .where(and(
        notInternalTransfer,
        isNull(bankTransactionsTable.cashTransactionId),
        isNull(bankTransactionsTable.transferredAt),
        isNull(bankTransactionsTable.unclearAt),
        isNull(bankTransactionsTable.journalEntryId),
      ))
      .orderBy(desc(bankTransactionsTable.transactionAt), desc(bankTransactionsTable.id)),
      loadBankRecognitionContext(),
    ]);
    res.json(ListBankTransactionJournalReviewResponse.parse(rows.map(({ transaction, suggestedAccountName }) => {
      const recognition = recognizeBankTransaction(transaction, recognitionContext);
      const existingPurchaseMatch = transaction.accountId !== null
        && recognition.accountId === transaction.accountId
        ? recognition.existingPurchaseMatch
        : null;
      return {
        id: transaction.id,
        date: transaction.transactionAt.toISOString().slice(0, 10),
        transactionAt: transaction.transactionAt.toISOString(),
        type: transaction.type,
        description: transaction.description,
        amount: Number(transaction.amount),
        counterparty: transaction.counterparty,
        suggestedAccountId: transaction.accountId,
        suggestedAccountName,
        ...(existingPurchaseMatch ? { existingPurchaseMatch } : {}),
      };
    })));
  } catch (error) { next(error); }
});

router.post("/bank-transactions/:id/link-purchase", async (req, res, next) => {
  try {
    const { id } = LinkBankTransactionPurchaseParams.parse(req.params);
    const session = await getStaffSession(req);
    const result = await linkBankPurchase(id, LinkBankTransactionPurchaseBody.parse(req.body), false, session?.id ?? null);
    if (typeof result === "string") {
      const status = result === "missing_bank" || result === "missing_purchase" ? 404
        : result === "bank_resolved" || result === "purchase_conflict" || result === "purchase_mixed_suppliers" || result === "fixed_asset_document_required" || result === "closed" ? 409 : 400;
      const errorMessage = result === "fixed_asset_document_required"
        ? fixedAssetDocumentMessage
        : result === "purchase_mixed_suppliers"
          ? "Дүн зөрүүтэй холболтод харилцагчийн нэр тодорхой бөгөөд нэг харилцагчийн баримтууд байх ёстой"
          : result;
      return res.status(status).json({ error: errorMessage });
    }
    return res.json(LinkBankTransactionPurchaseResponse.parse(result));
  } catch (error) {
    const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
    if (code === "23505" || (error instanceof Error && error.message.includes("claimed concurrently"))) return res.status(409).json({ error: "Банкны гүйлгээ аль хэдийн холбогдсон байна" });
    return next(error);
  }
});

router.post("/bank-transactions/:id/link-purchases", async (req, res, next) => {
  try {
    const { id } = LinkBankTransactionPurchasesParams.parse(req.params);
    const { inventoryPurchaseIds, allowDifference } = LinkBankTransactionPurchasesBody.parse(req.body);
    if (new Set(inventoryPurchaseIds).size !== inventoryPurchaseIds.length) {
      res.status(400).json({ error: "Худалдан авалтын давхардсан дугаар байна" });
      return;
    }
    const session = await getStaffSession(req);
    const result = await linkBankPurchases(id, inventoryPurchaseIds, false, session?.id ?? null, Boolean(allowDifference));
    if (typeof result === "string") {
      const status = result === "missing_bank" || result === "missing_purchase"
        ? 404
        : result === "bank_resolved" || result === "purchase_conflict" || result === "purchase_mixed_material_types" || result === "purchase_mixed_suppliers" || result === "fixed_asset_document_required" || result === "closed"
          ? 409
          : 400;
      res.status(status).json({ error: result === "fixed_asset_document_required" ? fixedAssetDocumentMessage : result === "purchase_mixed_material_types"
        ? "Нэг банкны төлбөрт зөвхөн ижил төрлийн бараа материал эсвэл хангамжийн баримтуудыг нэгтгэнэ үү"
        : result === "purchase_mixed_suppliers"
          ? "Дүн зөрүүтэй холболтод зөвхөн нэг харилцагчийн баримтуудыг нэгтгэнэ үү"
          : result });
      return;
    }
    res.json(LinkBankTransactionPurchasesResponse.parse(result));
  } catch (error) {
    const code = (error as { code?: string; cause?: { code?: string } }).code
      ?? (error as { cause?: { code?: string } }).cause?.code;
    if (code === "23505" || (error instanceof Error && error.message.includes("claimed concurrently"))) {
      res.status(409).json({ error: "Банкны гүйлгээ эсвэл худалдан авалт аль хэдийн холбогдсон байна" });
      return;
    }
    next(error);
  }
});

router.delete("/bank-transactions/:id/purchase-group", async (req, res, next) => {
  try {
    const { id } = CancelBankTransactionPurchaseGroupParams.parse(req.params);
    const session = await getStaffSession(req);
    const result = await cancelBankPurchaseGroup(id, session?.id ?? null);
    if (typeof result === "string") {
      const status = result === "missing_bank" || result === "missing_group" ? 404 : 409;
      const message = result === "closed"
        ? "Өндөрлөсөн өдрийн бүлэг төлбөрийг цуцлах боломжгүй"
        : "Бүлэг төлбөрийг цуцлах боломжгүй эсвэл аль хэдийн цуцлагдсан байна";
      res.status(status).json({ error: message });
      return;
    }
    res.json(CancelBankTransactionPurchaseGroupResponse.parse(result));
  } catch (error) {
    next(error);
  }
});

router.post("/bank-transactions/:id/link-expense", async (req, res, next) => {
  try {
    const { id } = LinkBankTransactionExpenseParams.parse(req.params);
    const result = await linkBankExpense(id, LinkBankTransactionExpenseBody.parse(req.body));
    if (typeof result === "string") {
      const status = result === "missing_bank" || result === "missing_expense" ? 404 : result === "bank_resolved" || result === "expense_conflict" || result === "purchase_document_required" || result === "fixed_asset_document_required" || result === "closed" ? 409 : 400;
      return res.status(status).json({ error: result === "fixed_asset_document_required" ? fixedAssetDocumentMessage : result === "purchase_document_required"
        ? "Бараа материал, хангамжийн банкны зарлагыг худалдан авалтын баримтаар холбоно уу. Өөр төрлийн гүйлгээ бол GL дансыг эхлээд өөрчилнө үү"
        : result });
    }
    return res.json(LinkBankTransactionExpenseResponse.parse(result));
  } catch (error) {
    const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
    if (code === "23505" || (error instanceof Error && error.message.includes("claimed concurrently"))) return res.status(409).json({ error: "Банкны гүйлгээ аль хэдийн холбогдсон байна" });
    return next(error);
  }
});

router.post("/bank-transactions/:id/link-fixed-asset", async (req, res, next) => {
  try {
    const { id } = LinkBankTransactionFixedAssetParams.parse(req.params);
    const body = req.body as Record<string, unknown> | null;
    if (body && typeof body === "object" && (
      ("fixedAssetId" in body && ["name", "unitPrice", "quantity", "date", "details"].some((key) => key in body))
      || (!("fixedAssetId" in body) && "assetUpdate" in body)
    )) {
      return res.status(400).json({ error: "Хөрөнгө үүсгэх ба засварлах мэдээллийг нэг хүсэлтэд хольж болохгүй" });
    }
    const result = await linkBankFixedAsset(id, LinkBankTransactionFixedAssetBody.parse(req.body));
    if (typeof result === "string") {
      const status = result === "missing_bank" || result === "missing_fixed_asset"
        ? 404
        : result === "bank_resolved" || result === "fixed_asset_conflict" || result === "purchase_document_required" || result === "closed"
          ? 409
          : 400;
      return res.status(status).json({ error: result === "invalid_unit_price"
        ? "Хөрөнгийн нэгж үнэ 2 орны нарийвчлалтай байх ёстой"
        : result === "purchase_document_required"
        ? "Бараа материал, хангамжийн банкны зарлагыг худалдан авалтын баримтаар холбоно уу. Өөр төрлийн гүйлгээ бол GL дансыг эхлээд өөрчилнө үү"
        : result });
    }
    return res.json(LinkBankTransactionFixedAssetResponse.parse(result));
  } catch (error) {
    const code = (error as { code?: string; cause?: { code?: string } }).code
      ?? (error as { cause?: { code?: string } }).cause?.code;
    if (code === "23505" || (error instanceof Error && error.message.includes("claimed concurrently"))) {
      return res.status(409).json({ error: "Банкны гүйлгээ аль хэдийн холбогдсон байна" });
    }
    return next(error);
  }
});

router.post("/bank-transactions/:id/link-fixed-assets", async (req, res, next) => {
  try {
    const { id } = LinkBankTransactionFixedAssetsParams.parse(req.params);
    const { fixedAssetIds } = LinkBankTransactionFixedAssetsBody.parse(req.body);
    const result = await linkBankFixedAssets(id, fixedAssetIds);
    if (typeof result === "string") {
      const status = result === "missing_bank" || result === "missing_fixed_asset"
        ? 404
        : result === "bank_resolved" || result === "fixed_asset_conflict" || result === "purchase_document_required" || result === "closed"
          ? 409
          : 400;
      return res.status(status).json({ error: result === "purchase_document_required"
        ? "Бараа материал, хангамжийн банкны зарлагыг худалдан авалтын баримтаар холбоно уу. Өөр төрлийн гүйлгээ бол GL дансыг эхлээд өөрчилнө үү"
        : result });
    }
    return res.json(LinkBankTransactionFixedAssetsResponse.parse(result));
  } catch (error) {
    const code = (error as { code?: string; cause?: { code?: string } }).code
      ?? (error as { cause?: { code?: string } }).cause?.code;
    if (code === "23505" || (error instanceof Error && error.message.includes("claimed concurrently"))) {
      return res.status(409).json({ error: "Банкны гүйлгээ эсвэл эд хөрөнгө аль хэдийн холбогдсон байна" });
    }
    return next(error);
  }
});

router.post("/bank-transactions/:id/post-journal", async (req, res, next) => {
  try {
    const { id } = PostBankTransactionJournalParams.parse(req.params);
    const { accountId, allocation, settlements } = PostBankTransactionJournalBody.parse(req.body);
    validateBankSettlements(settlements, allocation, req.body.settlements);
    if (id > 2147483647 || accountId > 2147483647) {
      res.status(400).json({ error: "Гүйлгээ болон дансны дугаар буруу байна" });
      return;
    }
    const session = await getStaffSession(req);
    if (!session || !["admin", "accountant"].includes(session.role)) {
      res.status(403).json({ error: "Зөвхөн админ, нягтлан банкны журнал бүртгэнэ" });
      return;
    }
    if (allocation?.kind === "create") {
      const partyId = allocation.partyType === "employee" ? allocation.employeeId : allocation.supplierId;
      const otherId = allocation.partyType === "employee" ? allocation.supplierId : allocation.employeeId;
      if (!partyId || !Number.isInteger(partyId) || partyId > 2147483647 || otherId !== undefined) {
        res.status(400).json({ error: "Нэг ажилтан эсвэл харилцагч зөв сонгоно уу" });
        return;
      }
    } else if (allocation?.kind === "settle") {
      const raw = req.body.allocation;
      const targetId = "receivableId" in allocation ? allocation.receivableId : allocation.payableId;
      if (targetId > 2147483647 || (raw.receivableId !== undefined && raw.payableId !== undefined)
        || raw.partyType !== undefined || raw.employeeId !== undefined || raw.supplierId !== undefined) {
        res.status(400).json({ error: "Төлөлтөд нэг авлага эсвэл нэг өглөг зөв сонгоно уу" });
        return;
      }
    }
    const result = await db.transaction(async (tx) => {
      const mirrorPayable = allocation?.kind === "create"
        || settlements?.some(item => item.payableId !== undefined) || allocation?.kind === "settle" && "payableId" in allocation;
      const payableCashDate = mirrorPayable ? await lockBankPayableCashDate(tx, id) : null;
      const [bank] = await tx.select().from(bankTransactionsTable)
        .where(eq(bankTransactionsTable.id, id))
        .for("update");
      if (!bank) return "missing" as const;
      if ((payableCashDate !== null && bank.transactionAt.toISOString().slice(0, 10) !== payableCashDate)
        || (allocation?.kind === "create" && bank.type === "income" && payableCashDate === null)) {
        throw new BankPayableCashConflictError("Банкны гүйлгээ өөрчлөгдсөн байна. Дахин ачаална уу.");
      }
      await assertNotInternalTransfer(tx, bank.id);
      const repayments = bankRepayments(settlements, allocation, Number(bank.amount), bank.type);
      if (bank.journalEntryId !== null) {
        if (bank.cashTransactionId !== null && bank.accountId !== accountId) return "balance-conflict" as const;
        if (allocation || settlements) {
          const existingLines = await tx.select({ allocation: journalLinesTable.allocation, status: journalEntriesTable.status, debit: journalLinesTable.debit, credit: journalLinesTable.credit })
            .from(journalLinesTable)
            .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, journalLinesTable.journalEntryId))
            .where(and(
              eq(journalLinesTable.journalEntryId, bank.journalEntryId),
              eq(journalLinesTable.accountId, accountId),
              eq(journalEntriesTable.sourceType, "bank"),
              eq(journalEntriesTable.sourceId, bank.id),
            ));
          const existing = existingLines[0];
          const prior = existing?.allocation as {
            kind?: string; partyType?: string; employeeId?: number; supplierId?: number; receivableId?: number; payableId?: number;
          } | null;
          const matches = repayments.length ? matchesBankRepayments(repayments, existingLines, bank.type)
            : allocation?.kind === "create" && existingLines.length === 1 && prior?.kind === allocation.kind
              && prior.partyType === allocation.partyType && prior.employeeId === allocation.employeeId && prior.supplierId === allocation.supplierId;
          if (existing?.status !== "posted" || !matches) {
            return "balance-conflict" as const;
          }
        }
        return { id: bank.id, journalEntryId: bank.journalEntryId };
      }
      if (bank.type === "expense" && settlements?.some(item => item.payableId !== undefined)) {
        const selectedPayableIds = settlements.flatMap(item => item.payableId === undefined ? [] : [item.payableId]);
        const selectedPayables = await tx.select({
          id: payablesTable.id,
          partyType: payablesTable.partyType,
          partyId: payablesTable.partyId,
        }).from(payablesTable).where(inArray(payablesTable.id, selectedPayableIds));
        const employeeSeed = selectedPayables.find(payable => payable.partyType === "employee");
        if (employeeSeed) {
          if (selectedPayables.length !== selectedPayableIds.length || selectedPayables.some(payable =>
            payable.partyType !== "employee" || payable.partyId !== employeeSeed.partyId)) {
            return "payable-fifo-conflict" as const;
          }
          const openPayables = await tx.select({
            id: payablesTable.id,
            date: journalEntriesTable.date,
            remainingBalance: payablesTable.remainingBalance,
          }).from(payablesTable)
            .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, payablesTable.journalEntryId))
            .where(and(
              eq(payablesTable.partyType, "employee"),
              eq(payablesTable.partyId, employeeSeed.partyId),
              eq(payablesTable.status, "open"),
            ))
            .orderBy(asc(payablesTable.id))
            .for("update");
          const expected = allocateBankPaymentFifo(openPayables.map(payable => ({
            id: payable.id,
            date: payable.date,
            remainingBalance: Number(payable.remainingBalance),
          })), Number(bank.amount), bank.transactionAt.toISOString().slice(0, 10));
          const actual = settlements.flatMap(item => item.payableId === undefined
            ? [] : [{ payableId: item.payableId, amount: item.amount }]);
          if (expected.unallocatedAmount !== 0 || !matchesPayableFifoSettlements(actual, expected.settlements)) {
            return "payable-fifo-conflict" as const;
          }
        }
      }
      if (bank.cashTransactionId !== null || bank.transferredAt !== null || bank.unclearAt !== null) {
        return "resolved" as const;
      }
      const [account] = await tx.select().from(chartOfAccountsTable).where(and(
        eq(chartOfAccountsTable.id, accountId),
        eq(chartOfAccountsTable.isActive, true),
      ));
      if (allocation || settlements) {
        const requiredCode = allocation?.kind === "create"
          ? bank.type === "expense" ? "1200" : bank.type === "income" ? "2000" : null
          : bank.type === "income" ? "1200" : bank.type === "expense" ? "2000" : null;
        if (!requiredCode || account?.code !== requiredCode) {
          throw new JournalValidationError(allocation?.kind === "create"
            ? "Банкны зарлагаар 1200 авлага, орлогоор 2000 өглөг шинээр үүсгэнэ"
            : "Банкны орлогоор 1200 авлагын төлөлт, зарлагаар 2000 өглөгийн төлбөр бүртгэнэ");
        }
      }
      if (allocation?.kind === "create") {
        // Share the employee deletion lock, including polymorphic payable origins.
        const [party] = allocation.partyType === "employee"
          ? await tx.select({ id: employeesTable.id }).from(employeesTable)
            .where(and(eq(employeesTable.id, allocation.employeeId!),
              bank.type === "expense" ? eq(employeesTable.status, "active") : undefined)).for("share")
          : await tx.select({ id: inventorySuppliersTable.id }).from(inventorySuppliersTable)
            .where(eq(inventorySuppliersTable.id, allocation.supplierId!)).for("share");
        if (!party) throw new JournalValidationError(bank.type === "expense"
          ? "Идэвхтэй ажилтан эсвэл бүртгэлтэй харилцагч сонгоно уу"
          : "Бүртгэлтэй ажилтан эсвэл харилцагч сонгоно уу");
      }
      for (const { allocation } of repayments) {
        const [origin] = "receivableId" in allocation
          ? await tx.select({ date: journalEntriesTable.date }).from(receivablesTable)
            .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, receivablesTable.originJournalEntryId))
            .where(eq(receivablesTable.id, allocation.receivableId))
          : await tx.select({ date: journalEntriesTable.date }).from(payablesTable)
            .innerJoin(journalEntriesTable, eq(journalEntriesTable.id, payablesTable.journalEntryId))
            .where(eq(payablesTable.id, allocation.payableId));
        if (!origin) throw Object.assign(new Error("Сонгосон авлага/өглөг олдсонгүй"), { status: 404 });
        if (bank.transactionAt.toISOString().slice(0, 10) < origin.date) {
          throw new JournalValidationError("Банкны төлөлтийн огноо авлага/өглөг үүссэн огнооноос өмнө байж болохгүй");
        }
      }
      if (bank.type === "expense" && !allocation && !settlements) {
        const [assignedAccount] = bank.accountId === null || bank.accountId === accountId
          ? [] : await tx.select({ code: chartOfAccountsTable.code })
            .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.id, bank.accountId));
        if (isInventoryPurchaseAccount(account?.code) || isInventoryPurchaseAccount(assignedAccount?.code)) {
          if (!account || !isInventoryPurchaseAccount(account.code)) {
            return "purchase-document-required" as const;
          }
          return postPendingInventoryPurchase(tx, bank, account);
        }
        if (account?.code === "1800" || assignedAccount?.code === "1800") {
          if (!account || account.code !== "1800") {
            return "fixed-asset-document-required" as const;
          }
          return postPendingFixedAsset(tx, bank, account);
        }
      }
      const allowed = bank.type === "income"
        ? account?.type === "revenue" || ((allocation !== undefined || settlements !== undefined) && ["1200", "2000"].includes(account?.code ?? ""))
        : account !== undefined && ["expense", "asset", "liability"].includes(account.type);
      if (!allowed) return "invalid_account" as const;
      const bankAccount = await accountByCode(tx, "1010", "asset");
      const amount = Number(bank.amount);
      const debtLines = repayments.length
        ? repayments.map(item => ({ accountId: account!.id, debit: bank.type === "expense" ? item.amount : 0, credit: bank.type === "income" ? item.amount : 0, allocation: item.allocation }))
        : [{ accountId: account!.id, debit: bank.type === "expense" ? amount : 0, credit: bank.type === "income" ? amount : 0, allocation }];
      const posting = await postJournalEntry(tx, {
        date: bank.transactionAt.toISOString().slice(0, 10),
        description: bank.description.trim() || bank.counterparty.trim() || "Банкны гүйлгээ",
        sourceType: "bank",
        sourceId: bank.id,
        createdBy: session.id,
        lines: bank.type === "income"
          ? [{ accountId: bankAccount.id, debit: amount, credit: 0 }, ...debtLines]
          : [...debtLines, { accountId: bankAccount.id, debit: 0, credit: amount }],
      });
      if (posting.status !== "posted") throw new Error("Bank journal entry must be balanced");
      const payableCash = (allocation?.kind === "create" && bank.type === "income")
        || (bank.type === "expense" && repayments.some(item => "payableId" in item.allocation))
        ? await createBankPayableCash(tx, bank, account.id, posting.journalEntryId)
        : {};
      await tx.update(bankTransactionsTable).set({
        accountId: account.id,
        journalEntryId: posting.journalEntryId,
        ...payableCash,
      }).where(eq(bankTransactionsTable.id, bank.id));
      return { id: bank.id, journalEntryId: posting.journalEntryId };
    });
    if (result === "missing") {
      res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" });
      return;
    }
    if (result === "resolved") {
      res.status(409).json({ error: "Банкны гүйлгээ аль хэдийн шийдвэрлэгдсэн байна" });
      return;
    }
    if (result === "balance-conflict") {
      res.status(409).json({ error: "Гүйлгээ өөр журнал, авлага/өглөг эсвэл төлөлтөд бүртгэгдсэн байна" });
      return;
    }
    if (result === "payable-fifo-conflict") {
      res.status(409).json({ error: "Сонгосон ажилтны хамгийн хуучин өглөгүүдийн үлдэгдлийг шинэчилж дахин оролдоно уу. Банкны дүн нийт үлдэгдлээс их байж болохгүй." });
      return;
    }
    if (result === "invalid_account") {
      res.status(400).json({ error: "Гүйлгээний төрөлд тохирох идэвхтэй GL данс сонгоно уу" });
      return;
    }
    if (result === "purchase-document-required") {
      res.status(409).json({ error: "Бараа материал, хангамжийн зарлагыг худалдан авалтын баримттай холбох эсвэл шинэ худалдан авалт үүсгэж бүртгэнэ үү" });
      return;
    }
    if (result === "fixed-asset-document-required") {
      res.status(409).json({ error: fixedAssetDocumentMessage });
      return;
    }
    res.json(PostBankTransactionJournalResponse.parse(result));
  } catch (error) {
    if (error instanceof BankPayableCashConflictError) {
      res.status(409).json({ error: error.message });
      return;
    }
    if (error instanceof Error && "status" in error && (error.status === 404 || error.status === 409)) {
      res.status(error.status).json({ error: error.status === 404
        ? "Сонгосон авлага/өглөг олдсонгүй"
        : "Авлага/өглөгийн үлдэгдэл хүрэлцэхгүй эсвэл аль хэдийн хаагдсан байна. Үлдэгдлийг шинэчилж дахин сонгоно уу." });
      return;
    }
    if (error instanceof JournalValidationError) {
      res.status(400).json({ error: error.message });
      return;
    }
    next(error);
  }
});

router.post("/bank-transactions/:id/unlink-cash", async (req, res, next): Promise<void> => {
  try {
    const { id } = UnlinkBankTransactionCashParams.parse(req.params);
    const session = await getStaffSession(req);
    const result = await db.transaction((tx) => unlinkBankCash(tx, id, session?.id ?? null));
    res.json(UnlinkBankTransactionCashResponse.parse(result));
  } catch (error) { lifecycleFailure(error, res, next); }
});

router.post("/bank-transactions/:id/restore-cash-journal", async (req, res, next): Promise<void> => {
  try {
    const { id } = RestoreBankCashJournalParams.parse(req.params);
    const { accountId } = RestoreBankCashJournalBody.parse(req.body);
    const result = await db.transaction((tx) => restoreBankCashJournal(tx, id, accountId));
    res.json(RestoreBankCashJournalResponse.parse(result));
  } catch (error) { lifecycleFailure(error, res, next); }
});

router.delete("/bank-transactions/:id/journal", async (req, res, next) => {
  try {
    const { id } = DeleteBankTransactionJournalParams.parse(req.params);
    const session = await getStaffSession(req);
    const result = await db.transaction(async (tx) => {
      const [snapshot] = await tx.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, id));
      if (snapshot?.cashTransactionId !== null && snapshot?.cashTransactionId !== undefined) {
        return unlinkBankCash(tx, id, session?.id ?? null, true);
      }
      const [bank] = await tx.select().from(bankTransactionsTable)
        .where(eq(bankTransactionsTable.id, id))
        .for("update");
      if (!bank) return "missing" as const;
      if (bank.journalEntryId === null) return "not_posted" as const;

      const [entry] = await tx.select().from(journalEntriesTable)
        .where(eq(journalEntriesTable.id, bank.journalEntryId))
        .for("update");
      if (!entry || entry.sourceId !== bank.id || entry.status !== "posted") {
        return "source_managed" as const;
      }
      if (entry.sourceType === "inventory_purchase_group") return "grouped_purchase_group" as const;
      if (entry.sourceType !== "bank" || bank.cashTransactionId !== null || bank.transferredAt !== null) return "source_managed" as const;

      const { reversalEntryId } = await voidJournalEntry(tx, {
        journalEntryId: entry.id,
        voidedBy: session?.id ?? null,
      });
      const rejectedAccountIds = bank.accountId === null
        ? bank.rejectedAccountIds
        : [...new Set([...bank.rejectedAccountIds, bank.accountId])];
      await tx.update(bankTransactionsTable).set({
        accountId: null, journalEntryId: null, rejectedAccountIds,
      }).where(eq(bankTransactionsTable.id, bank.id));
      return {
        bankTransactionId: bank.id,
        voidedJournalEntryId: entry.id,
        reversalJournalEntryId: reversalEntryId,
      };
    });
    if (result === "missing") {
      res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" });
      return;
    }
    if (result === "not_posted") {
      res.status(409).json({ error: "Устгах батлагдсан банкны журнал алга" });
      return;
    }
    if (result === "source_managed") {
      res.status(409).json({ error: "Энэ журнал баримт эсвэл өөр эх үүсвэртэй холбоотой тул эх үүсвэр цэснээс цуцална уу" });
      return;
    }
    if (result === "grouped_purchase_group") {
      res.status(409).json({ error: "Энэ банкны гүйлгээ бүлэг худалдан авалтын төлбөрт холбогдсон байна. Бүлгийн төлбөрийг бүхэлд нь цуцална уу" });
      return;
    }
    res.json(DeleteBankTransactionJournalResponse.parse(result));
  } catch (error) { lifecycleFailure(error, res, next); }
});

router.post("/bank-transactions/:id/reject-suggestion", async (req, res, next) => {
  try {
    const { id } = RejectBankTransactionSuggestionParams.parse(req.params);
    const result = await db.transaction(async (tx) => {
      const [bank] = await tx.select().from(bankTransactionsTable)
        .where(eq(bankTransactionsTable.id, id))
        .for("update");
      if (!bank) return "missing" as const;
      await assertNotInternalTransfer(tx, bank.id);
      if (bank.cashTransactionId !== null || bank.transferredAt !== null || bank.unclearAt !== null || bank.journalEntryId !== null) {
        return "resolved" as const;
      }
      const rejectedAccountIds = bank.accountId === null
        ? bank.rejectedAccountIds
        : [...new Set([...bank.rejectedAccountIds, bank.accountId])];
      await tx.update(bankTransactionsTable).set({
        accountId: null,
        rejectedAccountIds,
      }).where(eq(bankTransactionsTable.id, id));
      return "rejected" as const;
    });
    if (result === "missing") {
      res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" });
      return;
    }
    if (result === "resolved") {
      res.status(409).json({ error: "Банкны гүйлгээ аль хэдийн шийдвэрлэгдсэн байна" });
      return;
    }
    res.status(204).end();
  } catch (error) { next(error); }
});

router.patch("/bank-transactions/:id/account", async (req, res, next) => {
  try {
    const { id } = UpdateBankTransactionAccountParams.parse(req.params);
    const { accountId } = UpdateBankTransactionAccountBody.parse(req.body);
    const result = await db.transaction(async (tx) => {
      const [bank] = await tx.select().from(bankTransactionsTable)
        .where(eq(bankTransactionsTable.id, id))
        .for("update");
      if (!bank) return "missing" as const;
      await assertNotInternalTransfer(tx, bank.id);
      if (bank.cashTransactionId !== null || bank.transferredAt !== null || bank.unclearAt !== null || bank.journalEntryId !== null) {
        return "resolved" as const;
      }
      const account = accountId === null
        ? null
        : (await tx.select().from(chartOfAccountsTable).where(eq(chartOfAccountsTable.id, accountId)))[0] ?? null;
      if (accountId !== null && !account) return "invalid_account" as const;
      const [updated] = await tx.update(bankTransactionsTable)
        .set({
          accountId,
          rejectedAccountIds: accountId === null
            ? bank.rejectedAccountIds
            : bank.rejectedAccountIds.filter((rejectedId) => rejectedId !== accountId),
        })
        .where(eq(bankTransactionsTable.id, id))
        .returning();
      return { updated, account };
    });
    if (result === "missing") {
      res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" });
      return;
    }
    if (result === "resolved") {
      res.status(409).json({ error: "Банкны гүйлгээ аль хэдийн шийдвэрлэгдсэн байна" });
      return;
    }
    if (result === "invalid_account") {
      res.status(400).json({ error: "Хүчинтэй данс сонгоно уу" });
      return;
    }
    res.json(UpdateBankTransactionAccountResponse.parse(
      response(result.updated, result.account?.code ?? null, result.account?.name ?? null),
    ));
  } catch (error) { next(error); }
});

router.post("/bank-transactions/import", raw({ type: "application/octet-stream", limit: maxUploadBytes }), async (req, res, next) => {
  try {
    const { bankAccountId } = ImportKapitronBankTransactionsQueryParams.parse(req.query);
    const [selectedAccount] = await db.select().from(bankAccountsTable).where(eq(bankAccountsTable.id, bankAccountId));
    if (!selectedAccount) {
      res.status(404).json({ error: "Сонгосон банкны данс олдсонгүй" });
      return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: "Kapitron XLSX файл шаардлагатай" });
      return;
    }
    let rows: Awaited<ReturnType<typeof readKapitronXlsx>>;
    try {
      rows = await readKapitronXlsx(req.body, selectedAccount.accountNumber);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : "Банкны хуулгыг уншиж чадсангүй. Гүйлгээ хадгалаагүй." });
      return;
    }
    let skippedZero = 0;
    const values = rows.flatMap((row) => {
      const expense = parseAmount(row["Зарлага"]);
      const income = parseAmount(row["Орлого"]);
      if (!expense && !income) {
        skippedZero += 1;
        return [];
      }
      if (row["Огноо"] === "Нийт төлбөр" && !row["Гүйлгээ хийсэн огноо"]) return [];
      const transactionAt = parseDate(row["Гүйлгээ хийсэн огноо"]);
      if (!transactionAt) throw new Error("Гүйлгээ хийсэн огноо буруу байна");
      const type = income ? "income" : "expense";
      const amount = income || expense;
      const account = row["Харьцсан данс / Нэр"];
      const description = row["Гүйлгээний утга"];
      if (isExcludedBankFee(amount, description)) return [];
      const legacyFingerprint = createHash("sha256").update(JSON.stringify([
        transactionAt.toISOString(),
        amount,
        account,
        description,
      ])).digest("hex");
      const fingerprint = createHash("sha256").update(JSON.stringify([
        bankAccountId,
        transactionAt.toISOString(),
        amount,
        account,
        description,
      ])).digest("hex");
      return [{ transactionAt, type, amount, account, counterparty: account, balance: row["Үлдэгдэл"] ? parseAmount(row["Үлдэгдэл"]) : null, description, executedAt: transactionAt, fingerprint, legacyFingerprint, bankAccountId, bankName: selectedAccount.bankName, bankAccountNumber: selectedAccount.accountNumber }];
    });
    const legacyRows = await db.select({ id: bankTransactionsTable.id, fingerprint: bankTransactionsTable.fingerprint })
      .from(bankTransactionsTable)
      .where(isNull(bankTransactionsTable.bankAccountId));
    const legacyByFingerprint = new Map(legacyRows.map((row) => [row.fingerprint, row.id]));
    const recognitionContext = await loadBankRecognitionContext();
    const inserted = await db.transaction(async (tx) => {
      const pending = [];
      for (const { legacyFingerprint, ...value } of values) {
        const legacyId = legacyByFingerprint.get(legacyFingerprint);
        if (legacyId) {
          await tx.update(bankTransactionsTable).set({
            bankAccountId,
            bankName: selectedAccount.bankName,
            bankAccountNumber: selectedAccount.accountNumber,
            fingerprint: value.fingerprint,
          }).where(eq(bankTransactionsTable.id, legacyId));
          legacyByFingerprint.delete(legacyFingerprint);
        } else {
          pending.push({
            ...value,
            accountId: recognizeBankTransaction(value, recognitionContext).accountId,
          });
        }
      }
      return pending.length
        ? await tx.insert(bankTransactionsTable).values(pending).onConflictDoNothing().returning({
          id: bankTransactionsTable.id,
          accountId: bankTransactionsTable.accountId,
        })
        : [];
    });
    const transferSuggestionCount = await countTransferSuggestions(inserted.map(row => row.id));
    res.status(201).json(ImportKapitronBankTransactionsResponse.parse({
      transferSuggestionCount,
      imported: inserted.length,
      skippedDuplicate: values.length - inserted.length,
      skippedZero,
      totalRead: inserted.length,
      recognized: inserted.filter((row) => row.accountId !== null).length,
      unrecognized: inserted.filter((row) => row.accountId === null).length,
      transactionIds: inserted.map((row) => row.id),
    }));
  } catch (error) { next(error); }
});

router.post("/bank-transactions/:id/transfer-to-cash", async (req, res, next) => {
  try {
    const { id } = TransferBankTransactionToCashParams.parse(req.params);
    const { incomeMonth } = TransferBankTransactionToCashBody.parse(req.body);
    const result = await db.transaction(async (tx) => {
      const [bank] = await tx.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, id)).for("update");
      if (!bank) return null;
      await assertNotInternalTransfer(tx, bank.id);
      if (bank.cashTransactionId !== null || bank.transferredAt !== null) {
        if (bank.cashTransactionId !== null && bank.journalEntryId !== null) {
          const [linkedCash] = await tx.select({
            journalEntryId: cashTransactionsTable.journalEntryId,
          }).from(cashTransactionsTable).where(eq(cashTransactionsTable.id, bank.cashTransactionId));
          if (linkedCash?.journalEntryId === bank.journalEntryId) return bank;
        }
        return "resolved" as const;
      }
      if (bank.journalEntryId !== null || bank.unclearAt !== null) return "resolved" as const;
      if (bank.type === "income" && incomeMonth === null) return "income_month_required" as const;
      const [account] = bank.accountId === null ? [] : await tx.select().from(chartOfAccountsTable)
        .where(eq(chartOfAccountsTable.id, bank.accountId));
      if (!account?.isActive || (bank.type === "income"
        ? account.type !== "revenue"
        : account.type !== "expense" && !(account.type === "asset" && ["1500", "1510", "1800"].includes(account.code)))) {
        return "account-required" as const;
      }
      if (bank.type === "expense" && isInventoryPurchaseAccount(account.code)) {
        return "purchase-document-required" as const;
      }
      if (bank.type === "expense" && account.code === "1800") {
        return "fixed-asset-document-required" as const;
      }
      const category = bank.type === "income" ? account.name
        : account.code === "1500" ? "Бараа материал"
        : account.code === "1510" ? "Хангамжийн материал"
        : account.code === "1800" ? "Эд хөрөнгө"
        : account.code === "6000" ? "Цалин"
        : "Үйл ажиллагааны зардал";
      const managedPayrollSource = bank.type === "expense" && account.code === "6000";
      if (managedPayrollSource) await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
      const date = bank.transactionAt.toISOString().slice(0, 10);
      const [managedCash] = managedPayrollSource
        ? await tx.select({ id: cashTransactionsTable.id })
          .from(cashTransactionsTable)
          .where(and(
            eq(cashTransactionsTable.type, bank.type),
            eq(cashTransactionsTable.amount, bank.amount),
            eq(cashTransactionsTable.date, date),
            inArray(cashTransactionsTable.sourceType, ["payroll", "payroll_advance"]),
            isNull(cashTransactionsTable.bankTransactionId),
            isNull(cashTransactionsTable.unclearAt),
          ))
          .limit(1)
        : [];
      if (managedCash) return "managed-cash-exists" as const;
      const [closed] = await tx.select({ id: cashClosuresTable.id }).from(cashClosuresTable).where(eq(cashClosuresTable.date, date));
      if (closed) return "closed" as const;
      const verifiedAt = new Date();
      const [cash] = await tx.insert(cashTransactionsTable).values({
        type: bank.type,
        category,
        accountId: account.id,
        description: bank.description,
        amount: bank.amount,
        date,
        incomeMonth: bank.type === "income" ? incomeMonth : null,
        sourceType: "bank_transaction",
        sourceKey: `bank:${id}`,
        bankTransactionId: id,
        bankVerifiedAt: verifiedAt,
      }).onConflictDoNothing().returning();
      if (!cash) throw new BankCashLinkConflictError();
      const [updated] = await tx.update(bankTransactionsTable)
        .set({ transferredAt: verifiedAt, cashTransactionId: cash.id })
        .where(and(eq(bankTransactionsTable.id, id), isNull(bankTransactionsTable.cashTransactionId), isNull(bankTransactionsTable.transferredAt)))
        .returning();
      if (!updated) throw new BankCashLinkConflictError();
      const journalEntryId = await postBankCashJournal(tx, bank, cash, account);
      await tx.update(cashTransactionsTable).set({ journalEntryId }).where(eq(cashTransactionsTable.id, cash.id));
      const [postedBank] = await tx.update(bankTransactionsTable)
        .set({ journalEntryId })
        .where(eq(bankTransactionsTable.id, id))
        .returning();
      await syncOperatingExpenseForBankCash(tx, id, cash.id);
      return postedBank;
    });
    if (result === null) {
      res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" });
      return;
    }
    if (result === "closed") {
      res.status(409).json({ error: "Өндөрлөсөн өдрийн касс руу шилжүүлэх боломжгүй" });
      return;
    }
    if (result === "income_month_required") {
      res.status(400).json({ error: "Орлогын хамаарах сар шаардлагатай" });
      return;
    }
    if (result === "account-required") {
      res.status(400).json({ error: "Энэ банкны гүйлгээнд тохирох идэвхтэй GL данс онооно уу" });
      return;
    }
    if (result === "purchase-document-required") {
      res.status(409).json({ error: "Бараа материал, хангамжийн зарлагыг касс руу шууд шилжүүлэхгүй. Худалдан авалтын баримттай холбох эсвэл шинээр үүсгэнэ үү" });
      return;
    }
    if (result === "fixed-asset-document-required") {
      res.status(409).json({ error: fixedAssetDocumentMessage });
      return;
    }
    if (result === "managed-cash-exists") {
      res.status(409).json({ error: "Ижил огноо, дүнтэй цалингийн кассын гүйлгээ байна. Шинэ мөр үүсгэхийн оронд одоо байгаа гүйлгээтэй холбоно уу" });
      return;
    }
    if (result === "resolved") {
      res.status(409).json({ error: "Банкны гүйлгээ аль хэдийн шийдвэрлэгдсэн эсвэл холбоос нь бүрэн бус байна" });
      return;
    }
    res.json(TransferBankTransactionToCashResponse.parse(await responseWithAccount(result)));
  } catch (error) {
    const databaseCode = (error as { code?: string; cause?: { code?: string } }).code
      ?? (error as { cause?: { code?: string } }).cause?.code;
    if (error instanceof BankCashLinkConflictError || databaseCode === "23505") {
      const { id } = TransferBankTransactionToCashParams.parse(req.params);
      const [bank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, id));
      if (bank && (bank.cashTransactionId !== null || bank.transferredAt !== null)) {
        res.json(TransferBankTransactionToCashResponse.parse(await responseWithAccount(bank)));
        return;
      }
      res.status(409).json({ error: "Банк эсвэл кассын гүйлгээ аль хэдийн холбогдсон байна" });
      return;
    }
    next(error);
  }
});

router.get("/bank-transactions/:id/payroll-targets/:month", async (req, res, next) => {
  try {
    const { id, month } = ListBankPayrollTargetsParams.parse(req.params);
    res.json(ListBankPayrollTargetsResponse.parse(await listBankPayrollTargets(id, month)));
  } catch (error) {
    if (error instanceof PayrollSnapshotMissingError || error instanceof PayrollBalancesNotReadyError) return void res.status(409).json({ error: error.message });
    lifecycleFailure(error, res, next);
  }
});
router.get("/bank-transactions/:id/advance-targets/:month", async (req, res, next) => {
  try {
    const { id, month } = ListBankAdvanceTargetsParams.parse(req.params);
    res.json(ListBankAdvanceTargetsResponse.parse(await listBankPayrollTargets(id, month, "advance")));
  } catch (error) { lifecycleFailure(error, res, next); }
});
router.post("/bank-transactions/:id/link-payroll", async (req, res, next) => {
  try {
    const { id } = LinkBankPayrollParams.parse(req.params);
    const { month, employeeId, paymentKind } = LinkBankPayrollBody.parse(req.body);
    res.json(LinkBankPayrollResponse.parse(await linkBankPayroll(id, employeeId, month, paymentKind)));
  } catch (error) {
    if (error instanceof PayrollSnapshotMissingError || error instanceof PayrollBalancesNotReadyError) return void res.status(409).json({ error: error.message });
    lifecycleFailure(error, res, next);
  }
});

router.get("/bank-transactions/:id/cash-suggestions", async (req, res, next) => {
  try {
    const { id } = ListBankTransactionCashSuggestionsParams.parse(req.params);
    const [bank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, id));
    if (!bank) {
      res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" });
      return;
    }
    if (await transferFor(db, bank.id)) {
      res.json(ListBankTransactionCashSuggestionsResponse.parse([]));
      return;
    }
    const bankDate = bank.transactionAt.toISOString().slice(0, 10);
    const [suggestionAccount] = bank.accountId === null ? [] : await db.select({ code: chartOfAccountsTable.code })
      .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.id, bank.accountId));
    const allowSalaryOverpayment = bank.type === "expense" && suggestionAccount?.code === "6000";
    const candidates = await db.select().from(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.type, bank.type),
      isNull(cashTransactionsTable.bankTransactionId),
      or(
        isNull(cashTransactionsTable.sourceType),
        inArray(cashTransactionsTable.sourceType, ["payroll", "payroll_advance"]),
      ),
      isNull(cashTransactionsTable.unclearAt),
      gte(cashTransactionsTable.date, calendarDateOffset(bankDate, -7)),
      lte(cashTransactionsTable.date, calendarDateOffset(bankDate, 7)),
    ));
    const suggestions = candidates
      .filter((cash) => bankAndCashAmountsMatch(bank, cash)
        || (allowSalaryOverpayment && payrollOverpaymentAmount(bank, cash) > 0))
      .map((cash) => ({ cash, score: bankSuggestionScore(bank, cash) }))
      .sort((left, right) => right.score - left.score || left.cash.id - right.cash.id)
      .slice(0, 10)
      .map(({ cash, score }) => ({
        ...cashSuggestionResponse(cash, score),
        overpaymentAmount: allowSalaryOverpayment ? payrollOverpaymentAmount(bank, cash) : 0,
      }));
    res.json(ListBankTransactionCashSuggestionsResponse.parse(suggestions));
  } catch (error) { next(error); }
});

router.post("/bank-transactions/:id/link-cash", async (req, res, next) => {
  try {
    const { id } = LinkBankTransactionToCashParams.parse(req.params);
    const { cashTransactionId, overpaymentToReceivable } = LinkBankTransactionToCashBody.parse(req.body);
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
      const [bank] = await tx.select().from(bankTransactionsTable)
        .where(eq(bankTransactionsTable.id, id))
        .for("update");
      if (!bank) return "missing-bank" as const;
      await assertNotInternalTransfer(tx, bank.id);
      const [cash] = await tx.select().from(cashTransactionsTable)
        .where(eq(cashTransactionsTable.id, cashTransactionId))
        .for("update");
      if (!cash) return "missing-cash" as const;
      const eligibility = await checkBankLinkEligibility(tx, bank, "cash", String(cash.date));
      if (eligibility.issue === "bank_resolved") {
        return bank.cashTransactionId === cashTransactionId
          && bank.journalEntryId !== null
          && cash.journalEntryId === bank.journalEntryId
          ? bank
          : "resolved" as const;
      }
      if (cash.type !== bank.type) return "type-mismatch" as const;
      if (cash.sourceType !== null && !["payroll", "payroll_advance"].includes(cash.sourceType)) {
        return "cash-source-managed" as const;
      }
      if (eligibility.issue === "purchase_document_required") return "purchase-document-required" as const;
      if (bank.type === "expense") {
        const [cashAccount] = cash.sourceType !== null || cash.accountId === null
          ? [] : await tx.select({ code: chartOfAccountsTable.code })
          .from(chartOfAccountsTable).where(eq(chartOfAccountsTable.id, cash.accountId));
        if (cash.sourceType === null
          && (isInventoryPurchaseAccount(cashAccount?.code) || inventoryCashCategories.includes(cash.category))) {
          return "purchase-document-required" as const;
        }
        if (eligibility.issue === "fixed_asset_document_required"
          || (cash.sourceType === null && (cashAccount?.code === "1800" || cash.category === "Эд хөрөнгө"))) {
          return "fixed-asset-document-required" as const;
        }
      }
      if (!bankAndCashAmountsMatch(bank, cash) && !overpaymentToReceivable) return "amount-mismatch" as const;
      if (cash.bankTransactionId !== null) return "cash-linked" as const;
      if (eligibility.closed) return "closed" as const;
      return attachBankCash(tx, bank, cash, overpaymentToReceivable);
    });
    if (result === "missing-bank" || result === "missing-cash") {
      res.status(404).json({ error: result === "missing-bank" ? "Банкны гүйлгээ олдсонгүй" : "Кассын гүйлгээ олдсонгүй" });
      return;
    }
    if (typeof result === "string") {
      const errors = {
        resolved: "Банкны гүйлгээ аль хэдийн холбогдсон байна",
        "type-mismatch": "Банк болон кассын гүйлгээний төрөл таарахгүй байна",
         "amount-mismatch": "Банк болон кассын гүйлгээний дүн таарахгүй байна",
         "cash-source-managed": "Энэ автомат кассын гүйлгээг банкны гүйлгээтэй шууд холбох боломжгүй",
          "purchase-document-required": "Бараа материал, хангамжийн кассын гүйлгээг шууд холбохгүй. Худалдан авалтын баримттай холбох эсвэл шинээр үүсгэнэ үү",
          "fixed-asset-document-required": fixedAssetDocumentMessage,
        "cash-linked": "Кассын гүйлгээ аль хэдийн банкны гүйлгээнд холбогдсон байна",
        closed: "Өндөрлөсөн өдрийн кассын гүйлгээг холбох боломжгүй",
      };
      res.status(409).json({ error: errors[result] });
      return;
    }
    res.json(LinkBankTransactionToCashResponse.parse(await responseWithAccount(result)));
  } catch (error) {
    if (error && typeof error === "object" && "status" in error && Number(error.status) === 409) {
      res.status(409).json({ error: error instanceof Error ? error.message : "Холболтын нөхцөл хангагдаагүй байна." });
      return;
    }
    const databaseCode = (error as { code?: string; cause?: { code?: string } }).code
      ?? (error as { cause?: { code?: string } }).cause?.code;
    if (error instanceof BankCashLinkConflictError || databaseCode === "23505") {
      const { id } = LinkBankTransactionToCashParams.parse(req.params);
      const { cashTransactionId } = LinkBankTransactionToCashBody.parse(req.body);
      const [bank] = await db.select().from(bankTransactionsTable).where(eq(bankTransactionsTable.id, id));
      if (bank?.cashTransactionId === cashTransactionId && bank.transferredAt !== null) {
        res.json(LinkBankTransactionToCashResponse.parse(await responseWithAccount(bank)));
        return;
      }
      res.status(409).json({ error: "Банк эсвэл кассын гүйлгээ аль хэдийн холбогдсон байна" });
      return;
    }
    next(error);
  }
});

router.delete("/bank-transactions/:id", async (req, res, next) => {
  try {
    const { id } = DeleteBankTransactionParams.parse(req.params);
    // Return the pair conflict before the accountant deletion-approval gate too.
    await assertNotInternalTransfer(db, id);
    const session = await getStaffSession(req);
    if (session?.role !== "admin") {
      const requestId = Number(req.header("x-deletion-request-id"));
      const [request] = Number.isInteger(requestId) ? await db.select().from(deletionRequestsTable).where(eq(deletionRequestsTable.id, requestId)) : [];
      if (!request || request.status !== "executing" || request.targetPath !== req.url) {
        res.status(403).json({ error: "Устгах үйлдэлд админы баталсан хүсэлт шаардлагатай" });
        return;
      }
    }
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(bankTransactionsTable)
        .where(eq(bankTransactionsTable.id, id))
        .for("update");
      if (!existing) return "missing" as const;
      await assertNotInternalTransfer(tx, existing.id);
      if (existing.transferredAt || existing.cashTransactionId || existing.journalEntryId) {
        return "resolved" as const;
      }
      await tx.delete(bankTransactionsTable).where(eq(bankTransactionsTable.id, id));
      return "deleted" as const;
    });
    if (result === "missing") {
      res.status(404).json({ error: "Банкны гүйлгээ олдсонгүй" });
      return;
    }
    if (result === "resolved") {
      res.status(409).json({ error: "Касс эсвэл журналтай холбогдсон банкны гүйлгээг устгах боломжгүй" });
      return;
    }
    res.status(204).send();
  } catch (error) { next(error); }
});

router.get("/unclear-transactions", async (req, res, next) => {
  try {
    const session = await getStaffSession(req);
    if (!session || (session.role !== "admin" && !(session.menuPaths !== null && canUseMenuApi(session, req.path, "GET")))) {
      res.status(403).json({ error: "Зөвхөн админ тодорхойгүй гүйлгээг харах эрхтэй" });
      return;
    }
    const [banks, cash] = await Promise.all([
      db.select().from(bankTransactionsTable).where(and(notInternalTransfer, isNotNull(bankTransactionsTable.unclearAt))).orderBy(desc(bankTransactionsTable.unclearAt)),
      db.select().from(cashTransactionsTable).where(isNotNull(cashTransactionsTable.unclearAt)).orderBy(desc(cashTransactionsTable.unclearAt)),
    ]);
    const rows = [
      ...banks.map((row) => ({
        id: row.id, source: "bank" as const, type: row.type as "income" | "expense",
        description: row.description, amount: Number(row.amount), occurredAt: row.transactionAt.toISOString(),
        account: row.account, category: null, unclearAt: row.unclearAt!.toISOString(),
      })),
      ...cash.map((row) => ({
        id: row.id, source: "cash" as const, type: row.type as "income" | "expense",
        description: row.description, amount: Number(row.amount), occurredAt: String(row.date),
        account: null, category: row.category, unclearAt: row.unclearAt!.toISOString(),
      })),
    ].sort((left, right) => right.unclearAt.localeCompare(left.unclearAt));
    res.json(ListUnclearTransactionsResponse.parse(rows));
  } catch (error) { next(error); }
});

router.post("/unclear-transactions/:source/:id", async (req, res, next) => {
  try {
    const session = await getStaffSession(req);
    if (session?.role !== "admin") {
      res.status(403).json({ error: "Зөвхөн админ гүйлгээг тодорхойгүй болгох эрхтэй" });
      return;
    }
    const { source, id } = MarkTransactionUnclearParams.parse(req.params);
    const table = source === "bank" ? bankTransactionsTable : cashTransactionsTable;
    const updated = await db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(20260919)`);
      const [row] = await tx.select().from(table).where(eq(table.id, id)).for("update");
      if (!row) return null;
      if ("sourceType" in row && row.sourceType === payrollOverpaymentSource) return "source-owned" as const;
      const relatedBankId = source === "bank" ? id : "bankTransactionId" in row ? Number(row.bankTransactionId) || null : null;
      if (relatedBankId !== null) {
        const [excess] = await tx.select({ id: cashTransactionsTable.id }).from(cashTransactionsTable).where(and(
          eq(cashTransactionsTable.sourceType, payrollOverpaymentSource),
          eq(cashTransactionsTable.sourceKey, `bank:${relatedBankId}`),
        )).limit(1);
        if (excess) return "source-owned" as const;
      }
      if (source === "bank") await assertNotInternalTransfer(tx, id);
      const [changed] = await tx.update(table).set({ unclearAt: new Date() }).where(eq(table.id, id)).returning({ id: table.id });
      return changed;
    });
    if (updated === "source-owned") {
      res.status(409).json({ error: "Цалингийн илүү төлөлттэй холбоотой гүйлгээг дангаар нуухгүй. Банкны холбоосыг шалгана уу." });
      return;
    }
    if (!updated) {
      res.status(404).json({ error: "Гүйлгээ олдсонгүй" });
      return;
    }
    res.status(204).send();
  } catch (error) { next(error); }
});

export default router;
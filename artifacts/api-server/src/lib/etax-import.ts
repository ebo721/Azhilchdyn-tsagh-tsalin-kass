import ExcelJS from "exceljs";

export class EtaxImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EtaxImportError";
  }
}

export type ParsedEtaxReceipt = {
  ddtd: string;
  receiptDate: string;
  vendorName: string;
  vendorTin: string;
  vatAmount: number;
  totalAmount: number;
  taxType: string;
  source: string;
  status: string;
  isReturnOrCancelled: boolean;
};

export type EtaxExpenseCandidate = {
  id: number;
  date: string;
  amount: number;
  description: string;
  bankCounterparty: string;
  bankDescription: string;
};

export type EtaxPreviewRow = ParsedEtaxReceipt & {
  matchStatus: "matched" | "unmatched" | "already_confirmed";
  matchedExpenseId: number | null;
  matchScore: number | null;
  matchReason: string | null;
  suggestedExpenseIds: number[];
};

function normalizeHeader(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function cellToString(cell: ExcelJS.Cell): string {
  const value = cell.value;
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, "0");
    const d = String(value.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  if (typeof value === "object" && "result" in value && value.result !== undefined) {
    return String(value.result ?? "").trim();
  }
  if (typeof value === "object" && "richText" in value && Array.isArray(value.richText)) {
    return value.richText.map((part) => part.text).join("").trim();
  }
  return String(cell.text ?? value ?? "").trim();
}

function parseReceiptDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isoMatch = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  const dmyMatch = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getUTCFullYear();
    const m = String(parsed.getUTCMonth() + 1).padStart(2, "0");
    const d = String(parsed.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return null;
}

function parseNumber(raw: string): number {
  const cleaned = raw.replace(/[\s,₮]/g, "").trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100) / 100;
}

type ColumnMap = {
  ddtd: number;
  date: number;
  vendorName: number;
  vendorTin: number;
  vat: number;
  total: number;
  taxType: number;
  source: number;
  status: number;
};

function detectColumns(ws: ExcelJS.Worksheet): { headerRow: number; cols: ColumnMap } {
  const maxScan = Math.min(20, ws.rowCount);
  for (let r = 1; r <= maxScan; r++) {
    const headers = new Map<string, number>();
    ws.getRow(r).eachCell({ includeEmpty: false }, (cell, col) => {
      const text = normalizeHeader(cellToString(cell));
      if (text) headers.set(text, col);
    });
    const find = (candidates: string[]) => {
      for (const candidate of candidates) {
        if (headers.has(candidate)) return headers.get(candidate)!;
      }
      for (const [key, col] of headers.entries()) {
        if (candidates.some((candidate) => key.includes(candidate))) return col;
      }
      return -1;
    };
    const ddtd = find(["ддтд", "баримтын дугаар", "ddtd"]);
    const date = find(["огноо", "баримтын огноо", "date"]);
    const total = find(["нийт дүн", "нийт төлбөр", "дүн", "total"]);
    if (ddtd > 0 && date > 0 && total > 0) {
      return {
        headerRow: r,
        cols: {
          ddtd,
          date,
          vendorName: find(["харилцагчийн нэр", "худалдагчийн нэр", "борлуулагчийн нэр", "нэр"]),
          vendorTin: find(["харилцагчийн ттд", "худалдагчийн ттд", "борлуулагчийн ттд", "ттд", "регистр"]),
          vat: find(["нөат", "vat"]),
          total,
          taxType: find(["татварын төрөл"]),
          source: find(["хаанаас үүссэн", "эх сурвалж"]),
          status: find(["төлөв", "status"]),
        },
      };
    }
  }
  throw new EtaxImportError("eTax Excel файлын толгой мөр олдсонгүй. (ДДТД, Огноо, Нийт дүн баганууд шаардлагатай)");
}

export async function parseEtaxWorkbook(buffer: Buffer): Promise<ParsedEtaxReceipt[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as never);
  } catch {
    throw new EtaxImportError("Excel (.xlsx) файлыг уншиж чадсангүй. eTax-аас татсан хүчинтэй .xlsx файл сонгоно уу.");
  }
  const ws = workbook.worksheets[0];
  if (!ws || ws.rowCount < 2) {
    throw new EtaxImportError("Excel файл хоосон байна.");
  }
  const { headerRow, cols } = detectColumns(ws);
  const seen = new Set<string>();
  const receipts: ParsedEtaxReceipt[] = [];

  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const ddtd = cellToString(row.getCell(cols.ddtd));
    if (!ddtd) continue;
    if (seen.has(ddtd)) continue;
    const receiptDate = parseReceiptDate(cellToString(row.getCell(cols.date)));
    const totalAmount = parseNumber(cellToString(row.getCell(cols.total)));
    if (!receiptDate || totalAmount <= 0) continue;

    seen.add(ddtd);
    const vendorName = cols.vendorName > 0 ? cellToString(row.getCell(cols.vendorName)) : "";
    const vendorTin = cols.vendorTin > 0 ? cellToString(row.getCell(cols.vendorTin)) : "";
    const vatAmount = cols.vat > 0 ? Math.max(0, parseNumber(cellToString(row.getCell(cols.vat)))) : 0;
    const taxType = cols.taxType > 0 ? cellToString(row.getCell(cols.taxType)) : "";
    const source = cols.source > 0 ? cellToString(row.getCell(cols.source)) : "";
    const status = cols.status > 0 ? cellToString(row.getCell(cols.status)) : "";
    const isReturnOrCancelled = /буцаалт|цуц|хүчингүй/i.test(status);

    receipts.push({
      ddtd,
      receiptDate,
      vendorName: vendorName || vendorTin || "Харилцагч",
      vendorTin,
      vatAmount,
      totalAmount,
      taxType,
      source,
      status,
      isReturnOrCancelled,
    });
  }

  if (receipts.length === 0) {
    throw new EtaxImportError("Файлаас хүчинтэй eTax баримтын мөр олдсонгүй.");
  }
  return receipts;
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .split(" ")
      .map((t) => t.trim())
      .filter((t) => t.length >= 2 && !["ххк", "llc", "төг", "баримт", "төлбөр", "зардал"].includes(t)),
  );
}

function vendorOverlapRatio(vendorName: string, haystack: string): number {
  const vendorTokens = tokenize(vendorName);
  if (vendorTokens.size === 0) return 0;
  const targetTokens = tokenize(haystack);
  if (targetTokens.size === 0) return 0;
  let hits = 0;
  for (const token of vendorTokens) {
    for (const target of targetTokens) {
      if (target === token || (token.length >= 4 && (target.includes(token) || token.includes(target)))) {
        hits += 1;
        break;
      }
    }
  }
  return hits / vendorTokens.size;
}

function daysBetween(dateA: string, dateB: string): number {
  const msA = Date.parse(`${dateA}T00:00:00Z`);
  const msB = Date.parse(`${dateB}T00:00:00Z`);
  if (Number.isNaN(msA) || Number.isNaN(msB)) return 9999;
  return Math.round(Math.abs(msA - msB) / 86_400_000);
}

export function matchEtaxReceiptsToExpenses(
  receipts: ParsedEtaxReceipt[],
  expenses: EtaxExpenseCandidate[],
  existingByDdtd: Map<string, number>,
): EtaxPreviewRow[] {
  const results: EtaxPreviewRow[] = receipts.map((receipt) => {
    const existingExpenseId = existingByDdtd.get(receipt.ddtd);
    if (existingExpenseId !== undefined) {
      return {
        ...receipt,
        matchStatus: "already_confirmed",
        matchedExpenseId: existingExpenseId,
        matchScore: 100,
        matchReason: "Өмнө баталгаажсан",
        suggestedExpenseIds: [],
      };
    }
    return {
      ...receipt,
      matchStatus: "unmatched",
      matchedExpenseId: null,
      matchScore: null,
      matchReason: null,
      suggestedExpenseIds: [],
    };
  });

  type PairScore = {
    receiptIndex: number;
    expenseId: number;
    score: number;
    reason: string;
  };
  const autoCandidates: PairScore[] = [];

  for (let i = 0; i < results.length; i++) {
    const receipt = results[i];
    if (receipt.matchStatus === "already_confirmed") continue;

    const suggestions: Array<{ expenseId: number; score: number }> = [];

    for (const expense of expenses) {
      const diffAmount = Math.abs(expense.amount - receipt.totalAmount);
      const diffDays = daysBetween(expense.date, receipt.receiptDate);
      const haystack = `${expense.description} ${expense.bankCounterparty} ${expense.bankDescription}`;
      const overlap = vendorOverlapRatio(receipt.vendorName, haystack);

      const exactAmount = diffAmount <= 1;
      const closeAmount = receipt.totalAmount > 0 && diffAmount / receipt.totalAmount <= 0.1;

      if (!receipt.isReturnOrCancelled && exactAmount && (diffDays <= 3 || (diffDays <= 7 && overlap > 0))) {
        const score = Math.round(
          75
          + Math.max(0, 15 - diffDays * 3)
          + overlap * 10
          - Math.min(2, diffAmount * 2),
        );
        const reason = overlap > 0
          ? "Дүн + огноо + харилцагч таарсан"
          : diffDays === 0
            ? "Дүн + огноо яг таарсан"
            : `Дүн таарсан (±${diffDays} хоног)`;
        autoCandidates.push({ receiptIndex: i, expenseId: expense.id, score, reason });
      }

      if ((exactAmount && diffDays <= 31) || (closeAmount && diffDays <= 7) || (overlap > 0 && diffDays <= 14)) {
        const suggestionScore = (exactAmount ? 50 : closeAmount ? 20 : 0) + overlap * 30 + Math.max(0, 20 - diffDays);
        suggestions.push({ expenseId: expense.id, score: suggestionScore });
      }
    }

    suggestions.sort((a, b) => b.score - a.score || a.expenseId - b.expenseId);
    receipt.suggestedExpenseIds = suggestions.slice(0, 5).map((s) => s.expenseId);
  }

  autoCandidates.sort((a, b) => b.score - a.score || a.receiptIndex - b.receiptIndex || a.expenseId - b.expenseId);
  const claimedReceipts = new Set<number>();
  const claimedExpenses = new Set<number>();

  for (const candidate of autoCandidates) {
    if (claimedReceipts.has(candidate.receiptIndex) || claimedExpenses.has(candidate.expenseId)) continue;
    claimedReceipts.add(candidate.receiptIndex);
    claimedExpenses.add(candidate.expenseId);
    const target = results[candidate.receiptIndex];
    target.matchStatus = "matched";
    target.matchedExpenseId = candidate.expenseId;
    target.matchScore = candidate.score;
    target.matchReason = candidate.reason;
  }

  return results;
}

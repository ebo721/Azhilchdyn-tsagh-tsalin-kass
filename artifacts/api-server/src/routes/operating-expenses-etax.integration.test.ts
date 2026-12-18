import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import ExcelJS from "exceljs";
import { eq, inArray } from "drizzle-orm";
import {
  chartOfAccountsTable,
  db,
  operatingExpenseEtaxReceiptsTable,
  operatingExpensesTable,
  usersTable,
} from "@workspace/db";
import app from "../app.js";
import { createStaffSession, hrCookie } from "../lib/hr-session.js";

async function buildEtaxXlsxBase64(rows: Array<Array<string | number>>) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("data");
  ws.addRow(["ДДТД", "Огноо", "Харилцагчийн нэр", "Харилцагчийн ТТД", "НӨАТ", "Нийт дүн", "Татварын төрөл", "Хаанаас үүссэн", "Төлөв"]);
  for (const row of rows) ws.addRow(row);
  return Buffer.from(await wb.xlsx.writeBuffer()).toString("base64");
}

describe("operating expenses eTax Excel preview, confirm, and unlink", () => {
  const prefix = `etax-test-${randomUUID().slice(0, 8)}`;
  const createdUserIds: number[] = [];
  const createdExpenseIds: number[] = [];
  let server: Server;
  let baseUrl: string;
  let adminCookie: string;
  let expenseAccountId: number;

  before(async () => {
    process.env.SESSION_SECRET = "etax-integration-test-secret";
    const [admin] = await db.insert(usersTable).values({
      username: `${prefix}-admin`,
      normalizedUsername: `${prefix}-admin`,
      passwordHash: "not-used",
      role: "admin",
    }).returning();
    createdUserIds.push(admin.id);
    adminCookie = `${hrCookie.name}=${createStaffSession(admin)}`;

    const [account] = await db
      .select()
      .from(chartOfAccountsTable)
      .where(eq(chartOfAccountsTable.type, "expense"))
      .limit(1);
    assert.ok(account, "Expected at least one expense account in chart_of_accounts");
    expenseAccountId = account.id;

    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    if (createdExpenseIds.length) {
      await db.delete(operatingExpenseEtaxReceiptsTable).where(inArray(operatingExpenseEtaxReceiptsTable.operatingExpenseId, createdExpenseIds));
      await db.delete(operatingExpensesTable).where(inArray(operatingExpensesTable.id, createdExpenseIds));
    }
    if (createdUserIds.length) {
      await db.delete(usersTable).where(inArray(usersTable.id, createdUserIds));
    }
    if (server) {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it("previews eTax Excel matches, confirms link/manual/create, exposes etaxReceipts, and supports unlinking", async () => {
    const [exAuto, exManual] = await db.insert(operatingExpensesTable).values([
      { description: `${prefix} Скайхайпермаркет худалдан авалт`, accountId: expenseAccountId, date: "2098-12-11", amount: 214200 },
      { description: `${prefix} Оффисын бусад зардал`, accountId: expenseAccountId, date: "2098-12-03", amount: 95000 },
    ]).returning();
    createdExpenseIds.push(exAuto.id, exManual.id);

    const ddtdAuto = `${prefix}-001`;
    const ddtdManual = `${prefix}-002`;
    const ddtdCreate = `${prefix}-003`;
    const ddtdReturn = `${prefix}-004`;
    const ddtdOtherMonth = `${prefix}-005`;

    const contentBase64 = await buildEtaxXlsxBase64([
      [ddtdAuto, "2098-12-11", "Скайхайпермаркет", "5811651", "19472.727273", "214200", "Энгийн", "ПОС", "Илгээгдсэн баримт"],
      [ddtdManual, "2098-12-09", "Содмонгол групп", "2577739", "8636.36", "95000", "Энгийн", "ПОС", "Илгээгдсэн баримт"],
      [ddtdCreate, "2098-12-12", "БСБ сервис", "2090457", "48968.18", "538650", "Энгийн", "ПОС", "Илгээгдсэн баримт"],
      [ddtdReturn, "2098-12-11", "Скайхайпермаркет", "5811651", "19472.73", "214200", "Энгийн", "ПОС", "Баталгаажаагүй буцаалт"],
      [ddtdOtherMonth, "2098-11-20", "Капитронбанк", "2677377", "0", "2000", "Чөлөөлөгдөх", "ПОС", "Илгээгдсэн баримт"],
    ]);

    // 1. Preview filtered to 2098-12
    const previewRes = await fetch(`${baseUrl}/api/operating-expenses/etax/preview`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ fileName: "etax.xlsx", contentBase64, month: "2098-12" }),
    });
    assert.equal(previewRes.status, 200);
    const preview = await previewRes.json() as {
      totalInFile: number;
      filteredCount: number;
      monthsInFile: string[];
      receipts: Array<{
        ddtd: string;
        matchStatus: string;
        matchedExpenseId: number | null;
        isReturnOrCancelled: boolean;
        suggestedExpenseIds: number[];
        vatAmount: number;
      }>;
    };
    assert.equal(preview.totalInFile, 5);
    assert.equal(preview.filteredCount, 4);
    assert.deepEqual(preview.monthsInFile, ["2098-12", "2098-11"]);

    const rowAuto = preview.receipts.find((r) => r.ddtd === ddtdAuto)!;
    assert.equal(rowAuto.matchStatus, "matched");
    assert.equal(rowAuto.matchedExpenseId, exAuto.id);
    assert.equal(rowAuto.vatAmount, 19472.73);

    const rowManual = preview.receipts.find((r) => r.ddtd === ddtdManual)!;
    assert.equal(rowManual.matchStatus, "unmatched");
    assert.ok(rowManual.suggestedExpenseIds.includes(exManual.id));

    const rowReturn = preview.receipts.find((r) => r.ddtd === ddtdReturn)!;
    assert.equal(rowReturn.isReturnOrCancelled, true);
    assert.equal(rowReturn.matchStatus, "unmatched");

    // 2. Confirm auto link + manual link + create new expense
    const confirmRes = await fetch(`${baseUrl}/api/operating-expenses/etax/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({
        items: [
          {
            ddtd: ddtdAuto, receiptDate: "2098-12-11", vendorName: "Скайхайпермаркет", vendorTin: "5811651",
            vatAmount: 19472.73, totalAmount: 214200, taxType: "Энгийн", source: "ПОС", status: "Илгээгдсэн баримт",
            action: "link", matchType: "auto", operatingExpenseId: exAuto.id,
          },
          {
            ddtd: ddtdManual, receiptDate: "2098-12-09", vendorName: "Содмонгол групп", vendorTin: "2577739",
            vatAmount: 8636.36, totalAmount: 95000, taxType: "Энгийн", source: "ПОС", status: "Илгээгдсэн баримт",
            action: "link", matchType: "manual", operatingExpenseId: exManual.id,
          },
          {
            ddtd: ddtdCreate, receiptDate: "2098-12-12", vendorName: "БСБ сервис", vendorTin: "2090457",
            vatAmount: 48968.18, totalAmount: 538650, taxType: "Энгийн", source: "ПОС", status: "Илгээгдсэн баримт",
            action: "create", matchType: "created", accountId: expenseAccountId, description: `${prefix} БСБ сервис тоног төхөөрөмж`,
          },
        ],
      }),
    });
    assert.equal(confirmRes.status, 200);
    const confirmBody = await confirmRes.json();
    assert.deepEqual(confirmBody, { confirmedCount: 3, createdExpenseCount: 1, unlinkedCount: 0, skippedCount: 0 });

    // 3. Verify GET /api/operating-expenses exposes etaxReceipts
    const listRes = await fetch(`${baseUrl}/api/operating-expenses`, { headers: { cookie: adminCookie } });
    assert.equal(listRes.status, 200);
    const expenses = await listRes.json() as Array<{
      id: number;
      description: string;
      etaxReceipts?: Array<{ id: number; ddtd: string; matchType: string; vatAmount: number }>;
    }>;
    const autoExpense = expenses.find((e) => e.id === exAuto.id)!;
    assert.equal(autoExpense.etaxReceipts?.length, 1);
    assert.equal(autoExpense.etaxReceipts?.[0].ddtd, ddtdAuto);
    assert.equal(autoExpense.etaxReceipts?.[0].matchType, "auto");

    const createdExpense = expenses.find((e) => e.description === `${prefix} БСБ сервис тоног төхөөрөмж`)!;
    assert.ok(createdExpense);
    createdExpenseIds.push(createdExpense.id);
    assert.equal(createdExpense.etaxReceipts?.length, 1);
    assert.equal(createdExpense.etaxReceipts?.[0].matchType, "created");

    // 4. Re-preview shows already_confirmed, and re-confirm skips duplicates idempotently
    const preview2Res = await fetch(`${baseUrl}/api/operating-expenses/etax/preview`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ fileName: "etax.xlsx", contentBase64, month: "2098-12" }),
    });
    const preview2 = await preview2Res.json() as { receipts: Array<{ ddtd: string; matchStatus: string }> };
    assert.equal(preview2.receipts.find((r) => r.ddtd === ddtdAuto)?.matchStatus, "already_confirmed");

    const dupConfirmRes = await fetch(`${baseUrl}/api/operating-expenses/etax/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({
        items: [{
          ddtd: ddtdAuto, receiptDate: "2098-12-11", vendorName: "Скайхайпермаркет", vendorTin: "5811651",
          vatAmount: 19472.73, totalAmount: 214200, taxType: "Энгийн", source: "ПОС", status: "Илгээгдсэн баримт",
          action: "link", matchType: "auto", operatingExpenseId: exAuto.id,
        }],
      }),
    });
    assert.equal(dupConfirmRes.status, 200);
    assert.deepEqual(await dupConfirmRes.json(), { confirmedCount: 0, createdExpenseCount: 0, unlinkedCount: 0, skippedCount: 1 });

    // 4b. Save an unmatched receipt as unlinked, list it, then resolve it to an existing expense
    const ddtdUnlinked = `${prefix}-unlinked-006`;
    const saveUnlinkedRes = await fetch(`${baseUrl}/api/operating-expenses/etax/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({
        items: [{
          ddtd: ddtdUnlinked, receiptDate: "2098-12-15", vendorName: "Холбогдоогүй ХХК", vendorTin: "9999999",
          vatAmount: 1000, totalAmount: 11000, taxType: "Энгийн", source: "ПОС", status: "Илгээгдсэн баримт",
          action: "save_unlinked", matchType: "unlinked",
        }],
      }),
    });
    assert.equal(saveUnlinkedRes.status, 200);
    assert.deepEqual(await saveUnlinkedRes.json(), { confirmedCount: 0, createdExpenseCount: 0, unlinkedCount: 1, skippedCount: 0 });

    const unlinkedListRes = await fetch(`${baseUrl}/api/operating-expenses/etax/unlinked`, { headers: { cookie: adminCookie } });
    assert.equal(unlinkedListRes.status, 200);
    const unlinkedList = await unlinkedListRes.json() as Array<{ id: number; ddtd: string; operatingExpenseId: number | null }>;
    const savedUnlinked = unlinkedList.find((r) => r.ddtd === ddtdUnlinked);
    assert.ok(savedUnlinked);
    assert.equal(savedUnlinked.operatingExpenseId, null);

    const resolveRes = await fetch(`${baseUrl}/api/operating-expenses/etax/${savedUnlinked.id}/resolve`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ action: "link", operatingExpenseId: exManual.id }),
    });
    assert.equal(resolveRes.status, 200);
    const resolved = await resolveRes.json() as { operatingExpenseId: number | null; matchType: string };
    assert.equal(resolved.operatingExpenseId, exManual.id);
    assert.equal(resolved.matchType, "manual");

    const unlinkedAfterResolve = await (await fetch(`${baseUrl}/api/operating-expenses/etax/unlinked`, { headers: { cookie: adminCookie } })).json() as typeof unlinkedList;
    assert.equal(unlinkedAfterResolve.some((r) => r.ddtd === ddtdUnlinked), false);

    // 5. Unlink receipt keeps operating expense intact
    const receiptId = autoExpense.etaxReceipts![0].id;
    const delRes = await fetch(`${baseUrl}/api/operating-expenses/etax/${receiptId}`, {
      method: "DELETE",
      headers: { cookie: adminCookie },
    });
    assert.equal(delRes.status, 204);

    const listAfterDel = await (await fetch(`${baseUrl}/api/operating-expenses`, { headers: { cookie: adminCookie } })).json() as typeof expenses;
    const autoAfterDel = listAfterDel.find((e) => e.id === exAuto.id)!;
    assert.equal(autoAfterDel.etaxReceipts?.length, 0);

    // 6. Invalid xlsx returns 400
    const badRes = await fetch(`${baseUrl}/api/operating-expenses/etax/preview`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ fileName: "bad.xlsx", contentBase64: Buffer.from("not-an-xlsx").toString("base64") }),
    });
    assert.equal(badRes.status, 400);
  });
});

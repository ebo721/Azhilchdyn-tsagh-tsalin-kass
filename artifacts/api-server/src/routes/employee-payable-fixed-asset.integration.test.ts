import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { and, eq, inArray } from "drizzle-orm";
import {
  cashTransactionsTable,
  chartOfAccountsTable,
  db,
  employeesTable,
  fixedAssetsTable,
  journalEntriesTable,
  journalLinesTable,
  payablesTable,
  usersTable,
} from "@workspace/db";
import app from "../app";
import { createStaffSession, hrCookie } from "../lib/hr-session";

describe("employee payable linked to fixed asset (1800)", () => {
  let server: Server;
  let baseUrl: string;
  let cookie: string;
  let fixedAssetAccountId: number;
  let payableAccountId: number;
  let employeeId: number;
  const assetIds: number[] = [];
  const journalIds: number[] = [];

  before(async () => {
    process.env.SESSION_SECRET = "employee-payable-fixed-asset-test";
    const [admin] = await db.select().from(usersTable).where(eq(usersTable.role, "admin")).limit(1);
    assert.ok(admin);
    cookie = `${hrCookie.name}=${createStaffSession(admin)}`;
    const [fa] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable)
      .where(eq(chartOfAccountsTable.code, "1800"));
    const [ap] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable)
      .where(eq(chartOfAccountsTable.code, "2000"));
    const [emp] = await db.select({ id: employeesTable.id }).from(employeesTable)
      .where(eq(employeesTable.status, "active")).limit(1);
    assert.ok(fa && ap && emp);
    fixedAssetAccountId = fa.id;
    payableAccountId = ap.id;
    employeeId = emp.id;
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    if (journalIds.length) {
      await db.delete(payablesTable).where(inArray(payablesTable.journalEntryId, journalIds));
      const reversals = await db.select({ id: journalEntriesTable.id }).from(journalEntriesTable).where(and(
        eq(journalEntriesTable.sourceType, "reversal"),
        inArray(journalEntriesTable.sourceId, journalIds),
      ));
      if (reversals.length) {
        await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, reversals.map((r) => r.id)));
      }
      await db.delete(journalEntriesTable).where(inArray(journalEntriesTable.id, journalIds));
    }
    if (assetIds.length) {
      await db.delete(cashTransactionsTable).where(and(
        eq(cashTransactionsTable.sourceType, "fixed_asset_purchase"),
        inArray(cashTransactionsTable.sourceKey, assetIds.map((id) => `fixed-asset:${id}`)),
      ));
      await db.delete(fixedAssetsTable).where(inArray(fixedAssetsTable.id, assetIds));
    }
    server.close();
  });

  async function request(path: string, init?: RequestInit) {
    return fetch(`${baseUrl}/api${path}`, {
      ...init,
      headers: {
        cookie,
        "content-type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
  }

  it("rejects 1800 employee payable without fixedAssetId or fixedAsset", async () => {
    const res = await request("/journal/payables", {
      method: "POST",
      body: JSON.stringify({
        employeeId,
        date: "2026-12-10",
        amount: 250000,
        description: "Хөрөнгө холбоогүй өглөг",
        counterAccountId: fixedAssetAccountId,
      }),
    });
    assert.equal(res.status, 400);
  });

  it("creates a new fixed asset inline when registering a 1800 employee payable and protects edit/delete", async () => {
    const tag = randomUUID().slice(0, 8);
    const assetName = `Тест өглөгийн хөрөнгө ${tag}`;
    const res = await request("/journal/payables", {
      method: "POST",
      body: JSON.stringify({
        employeeId,
        date: "2026-12-10",
        amount: 300000,
        description: `Ажилтан авсан ${tag}`,
        counterAccountId: fixedAssetAccountId,
        fixedAsset: {
          name: assetName,
          unitPrice: 150000,
          quantity: 2,
        },
      }),
    });
    assert.equal(res.status, 201);
    const payable = await res.json() as { id: number; journalEntryId: number; originalAmount: number };
    journalIds.push(payable.journalEntryId);

    const [entry] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, payable.journalEntryId));
    assert.equal(entry.sourceType, "fixed_asset_payable");
    assert.ok(entry.sourceId !== null);
    assetIds.push(entry.sourceId);

    const [asset] = await db.select().from(fixedAssetsTable).where(eq(fixedAssetsTable.id, entry.sourceId));
    assert.equal(asset.name, assetName);
    assert.equal(asset.purchased, true);

    const cashRows = await db.select().from(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.sourceType, "fixed_asset_purchase"),
      eq(cashTransactionsTable.sourceKey, `fixed-asset:${asset.id}`),
    ));
    assert.equal(cashRows.length, 0);

    const lines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, payable.journalEntryId));
    const debitLine = lines.find((l) => l.accountId === fixedAssetAccountId);
    const creditLine = lines.find((l) => l.accountId === payableAccountId);
    assert.equal(Number(debitLine?.debit), 300000);
    assert.equal(Number(creditLine?.credit), 300000);

    const listRes = await request("/fixed-assets");
    assert.equal(listRes.status, 200);
    const listed = (await listRes.json() as Array<{ id: number; payableId: number | null }>).find((a) => a.id === asset.id);
    assert.equal(listed?.payableId, payable.id);

    // Non-financial edit succeeds without creating cash
    const renameRes = await request(`/fixed-assets/${asset.id}`, {
      method: "PUT",
      body: JSON.stringify({
        name: `${assetName} шинэчилсэн`,
        unitPrice: 150000,
        quantity: 2,
        date: "2026-12-10",
        purchased: true,
      }),
    });
    assert.equal(renameRes.status, 200);
    const cashAfterEdit = await db.select().from(cashTransactionsTable).where(and(
      eq(cashTransactionsTable.sourceType, "fixed_asset_purchase"),
      eq(cashTransactionsTable.sourceKey, `fixed-asset:${asset.id}`),
    ));
    assert.equal(cashAfterEdit.length, 0);

    // Changing amount or unchecking purchased is blocked with 409
    const badEditRes = await request(`/fixed-assets/${asset.id}`, {
      method: "PUT",
      body: JSON.stringify({
        name: assetName,
        unitPrice: 100000,
        quantity: 2,
        date: "2026-12-10",
        purchased: true,
      }),
    });
    assert.equal(badEditRes.status, 409);

    // Direct deletion is blocked with 409
    const delRes = await request(`/fixed-assets/${asset.id}`, { method: "DELETE" });
    assert.equal(delRes.status, 409);
  });

  it("links an existing unpurchased fixed asset, rejects duplicate link, and reverts purchased on void", async () => {
    const tag = randomUUID().slice(0, 8);
    const createAssetRes = await request("/fixed-assets", {
      method: "POST",
      body: JSON.stringify({
        name: `Бүртгэлтэй хөрөнгө ${tag}`,
        unitPrice: 450000,
        quantity: 1,
        date: "2026-12-09",
        purchased: false,
      }),
    });
    assert.equal(createAssetRes.status, 201);
    const createdAsset = await createAssetRes.json() as { id: number };
    assetIds.push(createdAsset.id);

    const res = await request("/journal/payables", {
      method: "POST",
      body: JSON.stringify({
        employeeId,
        date: "2026-12-10",
        amount: 450000,
        description: `Бүртгэлтэй хөрөнгө холбох ${tag}`,
        counterAccountId: fixedAssetAccountId,
        fixedAssetId: createdAsset.id,
      }),
    });
    assert.equal(res.status, 201);
    const payable = await res.json() as { id: number; journalEntryId: number };
    journalIds.push(payable.journalEntryId);

    const [afterLink] = await db.select().from(fixedAssetsTable).where(eq(fixedAssetsTable.id, createdAsset.id));
    assert.equal(afterLink.purchased, true);

    // Duplicate payable link returns 409
    const dupRes = await request("/journal/payables", {
      method: "POST",
      body: JSON.stringify({
        employeeId,
        date: "2026-12-10",
        amount: 450000,
        description: `Давхар холболт ${tag}`,
        counterAccountId: fixedAssetAccountId,
        fixedAssetId: createdAsset.id,
      }),
    });
    assert.equal(dupRes.status, 409);

    // Voiding the open payable journal reverts fixed_assets.purchased back to false
    const voidRes = await request(`/journal/entries/${payable.journalEntryId}/void`, { method: "POST" });
    assert.equal(voidRes.status, 200);
    const [afterVoid] = await db.select().from(fixedAssetsTable).where(eq(fixedAssetsTable.id, createdAsset.id));
    assert.equal(afterVoid.purchased, false);
  });
});

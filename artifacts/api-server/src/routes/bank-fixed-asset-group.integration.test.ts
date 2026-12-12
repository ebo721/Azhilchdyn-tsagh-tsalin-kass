import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { and, eq, inArray } from "drizzle-orm";
import {
  bankTransactionsTable,
  cashTransactionsTable,
  chartOfAccountsTable,
  db,
  fixedAssetsTable,
  journalEntriesTable,
  journalLinesTable,
  usersTable,
} from "@workspace/db";
import app from "../app";
import { createStaffSession, hrCookie } from "../lib/hr-session";

describe("bank fixed asset earlier-date and multi-asset group linking", () => {
  let server: Server;
  let baseUrl: string;
  let cookie: string;
  let fixedAssetAccountId: number;
  let bankAccountId: number;
  const bankIds: number[] = [];
  const assetIds: number[] = [];
  const cashIds: number[] = [];
  const journalIds: number[] = [];

  before(async () => {
    process.env.SESSION_SECRET = "bank-fixed-asset-group-test";
    const [admin] = await db.select().from(usersTable).where(eq(usersTable.role, "admin")).limit(1);
    assert.ok(admin);
    cookie = `${hrCookie.name}=${createStaffSession(admin)}`;
    const [fa] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable)
      .where(eq(chartOfAccountsTable.code, "1800"));
    const [ba] = await db.select({ id: chartOfAccountsTable.id }).from(chartOfAccountsTable)
      .where(eq(chartOfAccountsTable.code, "1010"));
    assert.ok(fa && ba);
    fixedAssetAccountId = fa.id;
    bankAccountId = ba.id;
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    if (bankIds.length) {
      await db.update(bankTransactionsTable)
        .set({ cashTransactionId: null, journalEntryId: null, transferredAt: null })
        .where(inArray(bankTransactionsTable.id, bankIds));
    }
    if (assetIds.length) {
      await db.update(fixedAssetsTable)
        .set({ bankTransactionId: null })
        .where(inArray(fixedAssetsTable.id, assetIds));
    }
    if (cashIds.length) {
      await db.delete(cashTransactionsTable).where(inArray(cashTransactionsTable.id, cashIds));
    }
    if (journalIds.length) {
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
      await db.delete(fixedAssetsTable).where(inArray(fixedAssetsTable.id, assetIds));
    }
    if (bankIds.length) {
      await db.delete(bankTransactionsTable).where(inArray(bankTransactionsTable.id, bankIds));
    }
    server.close();
  });

  async function request(path: string, init?: RequestInit) {
    return fetch(`${baseUrl}/api${path}`, {
      ...init,
      headers: { cookie, "content-type": "application/json", ...(init?.headers ?? {}) },
    });
  }

  async function createBank(date: string, amount: number, label: string) {
    const [row] = await db.insert(bankTransactionsTable).values({
      transactionAt: new Date(`${date}T10:00:00Z`),
      type: "expense",
      amount,
      description: `${label}-${randomUUID().slice(0, 6)}`,
      account: "9999000011",
      fingerprint: randomUUID(),
      accountId: fixedAssetAccountId,
    }).returning({ id: bankTransactionsTable.id });
    bankIds.push(row.id);
    return row.id;
  }

  async function createAsset(date: string, unitPrice: number, quantity: number, label: string) {
    const [row] = await db.insert(fixedAssetsTable).values({
      name: `${label}-${randomUUID().slice(0, 6)}`,
      unitPrice,
      quantity,
      date,
      purchased: false,
      details: {},
    }).returning({ id: fixedAssetsTable.id });
    assetIds.push(row.id);
    return row.id;
  }

  it("links a single fixed asset registered earlier than the bank payment date", async () => {
    const assetId = await createAsset("2099-09-01", 200_000, 1, "Earlier asset");
    const bankId = await createBank("2099-09-05", 200_000, "later-bank");
    const res = await request(`/bank-transactions/${bankId}/link-fixed-asset`, {
      method: "POST",
      body: JSON.stringify({ fixedAssetId: assetId }),
    });
    const body = await res.text();
    assert.equal(res.status, 200, body);
    const data = JSON.parse(body) as { cashTransactionId: number; journalEntryId: number };
    cashIds.push(data.cashTransactionId);
    journalIds.push(data.journalEntryId);

    const [asset] = await db.select().from(fixedAssetsTable).where(eq(fixedAssetsTable.id, assetId));
    assert.equal(asset.purchased, true);
    assert.equal(asset.bankTransactionId, bankId);
    assert.equal(asset.date, "2099-09-01");

    const [journal] = await db.select().from(journalEntriesTable).where(eq(journalEntriesTable.id, data.journalEntryId));
    assert.equal(journal.date, "2099-09-05");
  });

  it("links multiple fixed assets to one bank transaction and protects edit/delete", async () => {
    const a1 = await createAsset("2099-09-02", 120_000, 1, "Group asset A");
    const a2 = await createAsset("2099-09-04", 90_000, 2, "Group asset B");
    const bankId = await createBank("2099-09-05", 300_000, "group-bank");

    const res = await request(`/bank-transactions/${bankId}/link-fixed-assets`, {
      method: "POST",
      body: JSON.stringify({ fixedAssetIds: [a1, a2] }),
    });
    const body = await res.text();
    assert.equal(res.status, 200, body);
    const data = JSON.parse(body) as { cashTransactionId: number; journalEntryId: number; fixedAssetIds: number[] };
    cashIds.push(data.cashTransactionId);
    journalIds.push(data.journalEntryId);
    assert.equal(data.fixedAssetIds.length, 2);

    const listRes = await request("/bank-transactions");
    assert.equal(listRes.status, 200);
    const listRows = JSON.parse(await listRes.text()) as Array<{
      id: number;
      linked?: boolean;
      linkSummary?: { kind: string; label: string; detail: string; journalEntryId: number | null } | null;
    }>;
    const linkedRow = listRows.find((r) => r.id === bankId);
    assert.ok(linkedRow, "linked bank transaction should remain visible in GET /bank-transactions");
    assert.equal(linkedRow.linked, true);
    assert.equal(linkedRow.linkSummary?.kind, "fixed_asset");
    assert.equal(linkedRow.linkSummary?.journalEntryId, data.journalEntryId);
    assert.match(linkedRow.linkSummary?.detail ?? "", /Group asset A/);
    assert.match(linkedRow.linkSummary?.detail ?? "", /Group asset B/);

    const lines = await db.select().from(journalLinesTable).where(eq(journalLinesTable.journalEntryId, data.journalEntryId));
    const debits = lines.filter((l) => l.accountId === fixedAssetAccountId).map((l) => Number(l.debit)).sort((x, y) => x - y);
    const credit = lines.find((l) => l.accountId === bankAccountId);
    assert.deepEqual(debits, [120_000, 180_000]);
    assert.equal(Number(credit?.credit), 300_000);

    // Delete is blocked with 409
    const delRes = await request(`/fixed-assets/${a1}`, { method: "DELETE" });
    assert.equal(delRes.status, 409);

    // Amount change is blocked with 409
    const badEditRes = await request(`/fixed-assets/${a1}`, {
      method: "PUT",
      body: JSON.stringify({ name: "Renamed", unitPrice: 100_000, quantity: 1, date: "2099-09-02", purchased: true }),
    });
    assert.equal(badEditRes.status, 409);

    // Non-financial rename succeeds
    const okEditRes = await request(`/fixed-assets/${a1}`, {
      method: "PUT",
      body: JSON.stringify({ name: "Renamed OK", unitPrice: 120_000, quantity: 1, date: "2099-09-02", purchased: true }),
    });
    assert.equal(okEditRes.status, 200);
  });

  it("rejects linking a fixed asset dated after the bank transaction", async () => {
    const futureAsset = await createAsset("2099-09-10", 50_000, 1, "Future asset");
    const bankId = await createBank("2099-09-05", 50_000, "earlier-bank");
    const res = await request(`/bank-transactions/${bankId}/link-fixed-asset`, {
      method: "POST",
      body: JSON.stringify({ fixedAssetId: futureAsset }),
    });
    assert.equal(res.status, 409);
  });
});

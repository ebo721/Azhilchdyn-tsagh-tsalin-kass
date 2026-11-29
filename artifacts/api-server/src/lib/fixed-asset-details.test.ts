import assert from "node:assert/strict";
import { test } from "node:test";
import { fixedAssetDetails, fixedAssetView, validateFixedAssetDetails } from "./fixed-asset-details.js";
import type { Tx } from "./route-shared.js";
import type { fixedAssetsTable } from "@workspace/db";

const details = {
  category: "Тоног төхөөрөмж", commissionedAt: "2026-11-01", location: "Оффис",
  depreciationEnabled: true, usefulLifeMonths: 60, depreciationStartMonth: "2026-11", salvageValue: 60000,
};
const noQuery = {} as Tx;

test("depreciation rules reject impossible dates, missing months and invalid salvage values", () => {
  validateFixedAssetDetails(details, 360000);
  for (const changed of [
    { commissionedAt: "2026-02-30" }, { commissionedAt: null }, { usefulLifeMonths: null },
    { usefulLifeMonths: 1.5 }, { usefulLifeMonths: 0 }, { usefulLifeMonths: 1201 },
    { depreciationStartMonth: "2026-10" }, { depreciationStartMonth: "2026-13" },
    { salvageValue: 360000 }, { salvageValue: -1 }, { salvageValue: 1.001 },
  ]) assert.throws(() => validateFixedAssetDetails({ ...details, ...changed }, 360000));
});

test("turning depreciation off clears dependent settings; old clients retain existing metadata", async () => {
  const off = await fixedAssetDetails(noQuery, { depreciationEnabled: false }, 360000, details);
  assert.equal(off.depreciationEnabled, false);
  assert.equal(off.usefulLifeMonths, null);
  assert.equal(off.depreciationStartMonth, null);
  assert.equal(off.salvageValue, 0);
  assert.deepEqual(await fixedAssetDetails(noQuery, undefined, 360000, details), details);
  await assert.rejects(fixedAssetDetails(noQuery, undefined, 50000, details));
  await assert.rejects(fixedAssetDetails(noQuery, {}, 360000));
});

test("custodian names are resolved on assignment and preserved on unrelated edits", async () => {
  let calls = 0;
  const tx = { select: () => ({ from: () => ({ where: async () => {
    calls += 1; return [{ name: "Selected employee" }];
  } }) }) } as unknown as Tx;
  const first = await fixedAssetDetails(tx, { ...details, responsibleEmployeeId: 7, responsibleName: "Untrusted name" }, 360000);
  assert.equal(first.responsibleName, "Selected employee");
  const second = await fixedAssetDetails(noQuery, { responsibleEmployeeId: 7, location: "Warehouse", responsibleName: "Renamed" }, 360000, first);
  assert.equal(second.responsibleName, "Selected employee");
  assert.equal(calls, 1);
  const cleared = await fixedAssetDetails(noQuery, { responsibleEmployeeId: null }, 360000, second);
  assert.equal(cleared.responsibleName, null);
});

test("the asset code is stable and only a planned monthly amount is calculated, not elapsed depreciation", () => {
  const asset = { id: 25, name: "Asset", quantity: 3, unitPrice: 120000, purchased: true,
    date: "2026-11-01", createdAt: new Date("2026-11-01"), details } as typeof fixedAssetsTable.$inferSelect;
  const view = fixedAssetView(asset);
  assert.equal(view.assetCode, "FA-000025");
  assert.equal(view.monthlyDepreciation, 5000);
  assert.equal(view.bookValue, 360000);
  assert.equal(fixedAssetView({ ...asset, details: {} }).monthlyDepreciation, null);
});

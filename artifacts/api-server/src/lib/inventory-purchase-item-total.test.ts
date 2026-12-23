import assert from "node:assert/strict";
import test from "node:test";
import { resolvePurchaseItemTotal } from "./inventory-fifo-helpers.js";

test("resolvePurchaseItemTotal preserves user-entered exact total when unitPrice was rounded from total / qty", () => {
  // Real production case: 14 kg for 150,000 MNT -> unitPrice rounded to 10714.29 -> 14 * 10714.29 = 150000.06
  assert.equal(resolvePurchaseItemTotal(14, 10714.29, 150000), 150000);
  // Real production case: 24 kg for 116,000 MNT -> unitPrice rounded to 4833.33 -> 24 * 4833.33 = 115999.92
  assert.equal(resolvePurchaseItemTotal(24, 4833.33, 116000), 116000);
  // Without supplied totalAmount, falls back to quantity * unitPrice
  assert.equal(resolvePurchaseItemTotal(10, 2500), 25000);
  // Rejects mismatched totalAmount outside rounding tolerance
  assert.equal(resolvePurchaseItemTotal(10, 2500, 999999), 25000);
});

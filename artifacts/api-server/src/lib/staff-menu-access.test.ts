import assert from "node:assert/strict";
import { it } from "node:test";
import { canUseMenuApi } from "./staff-menu-access.js";
import { ALL_MENU_PATHS, STAFF_MENUS, canOpenMenuPage, accessibleMenuPaths, hasMenuSection, menuLandingHref, validMenuSelection, type MenuStaffRole } from "@workspace/api-zod/staff-menu-policy";

it("bank-only accountants can read source lists without gaining source mutation or detail access", () => {
  const session = { role: "accountant" as const, menuPaths: ["/bank-transactions"] };
  for (const path of ["/inventory/purchases", "/operating-expenses", "/fixed-assets"]) {
    assert.equal(canUseMenuApi(session, path, "GET"), true);
    assert.equal(canUseMenuApi(session, path + "/", "GET"), true);
    for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
      assert.equal(canUseMenuApi(session, path, method), false);
      assert.equal(canUseMenuApi(session, path + "/123", method), false);
    }
    assert.equal(canUseMenuApi(session, path + "/123", "GET"), false);
  }
  assert.equal(canUseMenuApi(session, "/inventory/items", "GET"), false);
  assert.equal(canUseMenuApi({ role: "accountant", menuPaths: ["/ar-ap"] }, "/inventory/purchases", "GET"), false);
});
it("all roles share the full catalog while defaults remain role-specific", () => {
  for (const role of ["admin", "hr", "accountant", "warehouse", "viewer", "technologist"] as MenuStaffRole[]) {
    assert.equal(validMenuSelection(role, [...ALL_MENU_PATHS]), true);
    assert.deepEqual(accessibleMenuPaths(role, ALL_MENU_PATHS), STAFF_MENUS.map(m => m.path));
  }
  assert.equal(accessibleMenuPaths("technologist", null).includes("/cash"), false);
  assert.equal(accessibleMenuPaths("hr", null).includes("/inventory"), false);
});
it("child grants select real navigation destinations without opening sibling pages", () => {
  const selected = ["/inventory?section=purchases", "/payroll?section=advance"];
  assert.equal(canOpenMenuPage("accountant", selected, "/inventory", "?section=purchases"), true);
  assert.equal(canOpenMenuPage("accountant", selected, "/inventory", "?section=issues"), false);
  assert.equal(canOpenMenuPage("accountant", selected, "/payroll", "?section=advance"), true);
  assert.equal(canOpenMenuPage("accountant", selected, "/payroll", "?section=final"), false);
  assert.equal(hasMenuSection("hr", selected, "/inventory", "purchases"), true);
  assert.equal(menuLandingHref("/inventory", selected), selected[0]);
  assert.equal(menuLandingHref("/payroll", selected), selected[1]);
  const session = { role: "accountant" as const, menuPaths: selected };
  assert.equal(canUseMenuApi(session, "/inventory/issues", "GET"), false);
  assert.equal(canUseMenuApi(session, "/inventory/suppliers", "GET"), true);
  assert.equal(canUseMenuApi(session, "/inventory/issues/1", "PUT"), false);
  assert.equal(canUseMenuApi(session, "/payroll-advance", "GET"), true);
  assert.equal(canUseMenuApi(session, "/payroll/2026-11/employees/1/refresh", "POST"), false);
});

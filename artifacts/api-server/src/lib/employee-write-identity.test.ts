import assert from "node:assert/strict";
import { test } from "node:test";
import { CreateEmployeeBody, UpdateEmployeeBody, employeeIdentityDefaults, employeeIdentityNeedsReview, normalizeEmployeeIdentityProfile } from "@workspace/api-zod";
import { employeeIdentityWrite, EmployeeIdentityError } from "./employee-write-identity.js";

const profile = { givenName: "Бат", clanName: "Боржигон", parentName: "Дорж", registrationNumber: "УБ00123456",
  insuranceTypeCode: "", occupationCode: "", citizenship: "", email: "" };
const input = { socialInsuranceProfile: profile, role: "Ажилтан", phone: "00123456", employeeType: "office",
  baseSalary: 100, socialInsuranceSalary: 0, payrollTaxExempt: true, payFrequency: "once",
  monthlyExpectedWorkDays: 0, joinedAt: "2026-01-01" };

test("new identity has a single canonical given name and derives its display label", () => {
  const parsed = CreateEmployeeBody.parse(input);
  const result = employeeIdentityWrite({ ...parsed, name: "Different legacy client name" });
  assert.equal(result.name, "Бат");
  assert.equal(result.phone, "00123456");
  assert.equal(result.socialInsuranceProfile.clanName, "Боржигон");
  assert.notEqual(result.socialInsuranceProfile.clanName, result.socialInsuranceProfile.parentName);
});

test("given name and registration are required in the profile; clan name is optional", () => {
  for (const key of ["givenName", "registrationNumber"] as const) {
    for (const value of ["", "   "]) {
      const bad = { ...input, socialInsuranceProfile: { ...profile, [key]: value } };
      assert.equal(CreateEmployeeBody.safeParse(bad).success, false);
      assert.equal(UpdateEmployeeBody.safeParse({ socialInsuranceProfile: bad.socialInsuranceProfile }).success, false);
    }
  }
  assert.equal(CreateEmployeeBody.safeParse({ ...input, socialInsuranceProfile: undefined }).success, false);
  const { clanName: _clanName, ...withoutClan } = profile;
  assert.equal(CreateEmployeeBody.safeParse({ ...input, socialInsuranceProfile: withoutClan }).success, true);
  assert.equal(UpdateEmployeeBody.safeParse({ socialInsuranceProfile: withoutClan }).success, true);
  for (const phone of ["", "123", "1234567x", "123456789"]) {
    assert.equal(CreateEmployeeBody.safeParse({ ...input, phone }).success, false);
    assert.equal(UpdateEmployeeBody.safeParse({ phone }).success, false);
  }
  assert.equal(UpdateEmployeeBody.safeParse({ socialInsuranceProfile: { ...profile, registrationNumber: "AB00123456" } }).success, false);
});

test("legacy display label and prior official identity are preserved without guessing", () => {
  const employee = { name: "Д.Бат", phone: "99112233", socialInsuranceProfile: profile };
  const result = employeeIdentityWrite({ phone: "99001122" }, employee);
  assert.equal(result.name, "Д.Бат");
  assert.equal(result.socialInsuranceProfile.givenName, "Бат");
  assert.equal(employeeIdentityDefaults({ ...employee, socialInsuranceProfile: null }).givenName, "");
  assert.equal(employeeIdentityDefaults({ name: "Бат", socialInsuranceProfile: null }).givenName, "Бат");
  assert.equal(employeeIdentityDefaults({ name: "Бат", socialInsuranceProfile: { ...profile, givenName: "Болд" } }).givenName, "Болд");
  assert.equal(employeeIdentityNeedsReview(employee.name, profile), false);
});

test("conflicting names require an explicit acknowledgement and cannot rewrite a legacy label", () => {
  const current = { name: "Д.Бат", phone: "99112233", socialInsuranceProfile: profile };
  const update = { socialInsuranceProfile: { ...profile, givenName: "Болд" } };
  assert.throws(() => employeeIdentityWrite(update, current), EmployeeIdentityError);
  const reviewed = employeeIdentityWrite({ ...update, identityReviewed: true }, current);
  assert.equal(reviewed.name, "Д.Бат");
  assert.equal(reviewed.socialInsuranceProfile.givenName, "Болд");
  assert.throws(() => employeeIdentityWrite({ name: "new display", identityReviewed: true }, current), EmployeeIdentityError);
});

test("a partial employee save cannot leave a legacy record with missing required identity", () => {
  assert.throws(() => employeeIdentityWrite({ phone: "99112233" },
    { name: "Д.Бат", phone: "", socialInsuranceProfile: null }), /Нэр/);
});

test("normalizing a migration-marked profile strips private metadata without treating it as text", () => {
  const marked = { ...profile, _identityGivenNameBackfilled: true };
  assert.deepEqual(normalizeEmployeeIdentityProfile(marked), profile);
});

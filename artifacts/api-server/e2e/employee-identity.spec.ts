import { expect, test, type Page } from "@playwright/test";

const profile = { givenName: "Бат", clanName: "Боржигон", parentName: "Дорж", registrationNumber: "УБ00123456",
  insuranceTypeCode: "01001", occupationCode: "0000-00", citizenship: "Монгол", email: "" };
const fixture = { id: 902, name: "Д.Бат", phone: "99112233", role: "Ажилтан", bankAccountNumber: "",
  employeeType: "office", salaryType: "monthly", payFrequency: "twice", baseSalary: 2000000,
  socialInsuranceSalary: 1000000, payrollTaxExempt: false, fullSalaryRegardlessAttendance: false,
  monthlyExpectedWorkDays: 0, status: "active", joinedAt: "2026-01-01", inactiveAt: null, socialInsuranceProfile: profile };

async function mockEmployees(page: Page, employees = [structuredClone(fixture)], failSave = false) {
  const writes: Array<Record<string, any>> = [];
  await page.route("**/api/**", async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (path === "/api/auth/me") return route.fulfill({ json: { authenticated: true, id: 1, username: "fixture", role: "admin" } });
    if (path === "/api/employees" && req.method() === "GET") return route.fulfill({ json: employees });
    if (/\/employees\/\d+\/salary-history$/.test(path)) return route.fulfill({ json: [] });
    if ((path === "/api/employees" && req.method() === "POST") || (/\/employees\/\d+$/.test(path) && req.method() === "PATCH")) {
      const body = req.postDataJSON(); writes.push(body);
      if (failSave) return route.fulfill({ status: 422, json: { error: "Регистр давхардсан.", fields: { "socialInsuranceProfile.registrationNumber": "Регистр давхардсан." } } });
      if (req.method() === "POST") employees.push({ ...fixture, ...body, id: 903, name: body.socialInsuranceProfile.givenName });
      else Object.assign(employees[0], body);
      return route.fulfill({ json: employees.at(-1) });
    }
    return route.fulfill({ json: [] });
  });
  return writes;
}

test("new employee requires name, registration and phone while clan name is optional", async ({ page }) => {
  const writes = await mockEmployees(page);
  await page.goto("/employees");
  await page.getByTestId("button-add-employee").click();
  const form = page.getByTestId("form-employee");
  for (const copy of [
    "Цалин, ирц, НДШ тайланд нэг л бүртгэл ашиглана.",
    "Ажилтны төрлөөс хамаарч өдрийн эсвэл сарын цалинг оруулна.",
    "Ажилтны хүлээн авах данс. Дугаарыг бүтнээр нь хадгална.",
    "Ажилласан хугацаанд ирц, таслалт, чөлөөнөөс үл хамааран сарын үндсэн цалинг бүтнээр тооцно.",
    "Ажиллах ёстой өдрийг тухайн сарын Даваа–Баасан гарагаар автоматаар тооцно.",
  ]) await expect(form).not.toContainText(copy);
  await page.getByTestId("button-save-employee").click();
  for (const id of ["input-employee-name", "input-employee-insurance-registrationNumber", "input-employee-phone"]) {
    await expect(page.getByTestId(`error-${id}`)).toBeVisible();
  }
  await expect(page.getByTestId("input-employee-insurance-givenName")).toHaveCount(0);
  await page.getByTestId("input-employee-name").fill("Бат");
  await page.getByTestId("input-employee-insurance-parentName").fill("Дорж");
  await page.getByTestId("input-employee-insurance-registrationNumber").fill("уб00123456");
  await page.getByTestId("input-employee-phone").fill("00123456");
  await page.getByTestId("input-employee-role").fill("Ажилтан");
  await page.getByTestId("input-employee-salary").fill("2000000");
  await page.getByTestId("input-employee-social-insurance-salary").fill("1000000");
  await page.getByTestId("button-save-employee").click();
  await expect(page.getByTestId("form-employee")).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes[0].name).toBeUndefined();
  expect(writes[0].socialInsuranceProfile).toMatchObject({ givenName: "Бат", clanName: "", parentName: "Дорж", registrationNumber: "УБ00123456" });
  expect(writes[0].phone).toBe("00123456");
  await expect(page.getByTestId("row-employee-903")).toContainText("Бат");
});

test("editing a conflicting official name requires confirmation and preserves the legacy label after reopen", async ({ page }) => {
  const writes = await mockEmployees(page);
  await page.goto("/employees");
  await page.getByTestId("button-edit-employee-902").click();
  await expect(page.getByTestId("input-employee-name")).toHaveValue("Бат");
  await expect(page.getByTestId("text-employee-legacy-label")).toContainText("Д.Бат");
  await page.getByTestId("input-employee-name").fill("Болд");
  await page.getByTestId("button-save-employee").click();
  await expect(page.getByTestId("section-employee-identity-review")).toContainText("Нэрийн зөрүүг шалгаж");
  expect(writes).toHaveLength(0);
  await page.getByTestId("checkbox-employee-identity-reviewed").check();
  await page.getByTestId("button-save-employee").click();
  await expect(page.getByTestId("form-employee")).toHaveCount(0);
  expect(writes[0].identityReviewed).toBe(true);
  expect(writes[0].name).toBeUndefined();
  expect(writes[0].baseSalary).toBeUndefined();
  expect(writes[0].salaryEffectiveDate).toBeUndefined();
  await expect(page.getByTestId("text-employee-identity-902")).toContainText("Болд");
  await page.getByTestId("button-edit-employee-902").click();
  await expect(page.getByTestId("input-employee-name")).toHaveValue("Болд");
  await expect(page.getByTestId("text-employee-legacy-label")).toContainText("Д.Бат");
});

test("legacy initials are not guessed and API field errors stay in the form", async ({ page }) => {
  const employees = [structuredClone(fixture)];
  employees[0].socialInsuranceProfile.givenName = "";
  const writes = await mockEmployees(page, employees, true);
  await page.goto("/employees");
  await page.getByTestId("button-edit-employee-902").click();
  await expect(page.getByTestId("input-employee-name")).toHaveValue("");
  await expect(page.getByTestId("message-employee-missing-given-name")).toBeVisible();
  await page.getByTestId("input-employee-name").fill("Бат");
  await page.getByTestId("button-save-employee").click();
  await expect(page.getByTestId("error-input-employee-insurance-registrationNumber")).toContainText("Регистр давхардсан.");
  expect(writes).toHaveLength(1);
  await expect(page.getByTestId("form-employee")).toBeVisible();
});

test("identity inputs fit a phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockEmployees(page);
  await page.goto("/employees");
  await page.getByTestId("button-add-employee").click();
  const section = page.getByTestId("section-employee-identity");
  await expect(section).toBeVisible();
  const bounds = await section.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await page.getByTestId("input-employee-insurance-clanName").fill("Боржигон");
  await page.getByTestId("input-employee-name").fill("Бат");
});

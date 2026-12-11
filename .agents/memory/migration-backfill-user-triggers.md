---
name: Migration backfill user triggers
description: Backfill UPDATEs on payroll source tables must disable user triggers inside the migration transaction.
---

When a production migration adds a column and backfills existing rows on payroll-guarded tables (such as `employees` or `employee_salary_history`), wrap the backfill `UPDATE` statements with `ALTER TABLE ... DISABLE TRIGGER USER;` and `ALTER TABLE ... ENABLE TRIGGER USER;` inside the migration transaction.

**Why:** Production has closed payroll months enforced by `payroll_closed_guard` (`guard_closed_payroll_sources()`), which rejects `UPDATE` statements on `employee_salary_history` for closed periods and rolls back the migration during Vercel production builds. Without disabling user triggers, `payroll_balance_invalidate` and `payroll_employee_change` also mark historical payroll balances dirty on a behavior-preserving backfill.

**How to apply:** Use `DISABLE TRIGGER USER` (not `ALL`, which requires superuser for RI triggers) immediately before the backfill `UPDATE` and `ENABLE TRIGGER USER` immediately after, within the single runner transaction so any failure restores trigger state automatically.

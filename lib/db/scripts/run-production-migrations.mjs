import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { withMigrationBuildLock } from "./migration-build-lock.mjs";
const migrationsDirectory = fileURLToPath(new URL("../migrations/", import.meta.url));
const migrationPolicyPath = fileURLToPath(new URL("../production-migrations.json", import.meta.url));

export function migrationChecksum(sql) {
  return createHash("sha256").update(sql).digest("hex");
}

function maskSqlCommentsAndStrings(sql) {
  let masked = "";
  for (let index = 0; index < sql.length;) {
    if (sql.startsWith("--", index)) {
      const end = sql.indexOf("\n", index + 2);
      const stop = end === -1 ? sql.length : end;
      masked += " ".repeat(stop - index);
      index = stop;
      continue;
    }
    if (sql.startsWith("/*", index)) {
      const end = sql.indexOf("*/", index + 2);
      if (end === -1) throw new Error("Unterminated SQL block comment");
      masked += " ".repeat(end + 2 - index);
      index = end + 2;
      continue;
    }
    const quote = sql[index];
    if (quote === "'" || quote === "\"") {
      let cursor = index + 1;
      while (cursor < sql.length) {
        if (sql[cursor] === quote && sql[cursor + 1] === quote) {
          cursor += 2;
          continue;
        }
        if (sql[cursor] === quote) {
          cursor += 1;
          break;
        }
        cursor += 1;
      }
      if (cursor > sql.length || sql[cursor - 1] !== quote) throw new Error("Unterminated SQL quoted value");
      masked += " ".repeat(cursor - index);
      index = cursor;
      continue;
    }
    if (quote === "$") {
      const tag = /^\$[a-zA-Z0-9_]*\$/.exec(sql.slice(index))?.[0];
      if (tag) {
        const end = sql.indexOf(tag, index + tag.length);
        if (end === -1) throw new Error("Unterminated SQL dollar-quoted value");
        const stop = end + tag.length;
        masked += " ".repeat(stop - index);
        index = stop;
        continue;
      }
    }
    masked += sql[index];
    index += 1;
  }
  return masked;
}

export function assertMigrationHasNoTransactionControl(filename, sql) {
  const masked = maskSqlCommentsAndStrings(sql);
  const transactionControl = /(?:^|;)\s*(BEGIN|START\s+TRANSACTION|COMMIT|ROLLBACK)\b/i.exec(masked);
  if (transactionControl) {
    throw new Error(`${filename} contains ${transactionControl[1]}; migrations must rely on the runner transaction`);
  }
}

export async function discoverForwardMigrations(directory = migrationsDirectory) {
  return (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /^\d{8}_[a-z0-9_]+\.sql$/.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

async function loadMigrations() {
  const policy = JSON.parse(await readFile(migrationPolicyPath, "utf8"));
  const discovered = (await discoverForwardMigrations())
    .filter((filename) => filename >= policy.managedStart);
  const policyFilenames = policy.migrations.map(({ filename }) => filename);
  if (JSON.stringify(discovered) !== JSON.stringify(policyFilenames)) {
    throw new Error("Managed migration files must exactly match production-migrations.json in filename order");
  }
  assertReleaseModes(policy.migrations, true);
  const migrations = await Promise.all(policyFilenames.map(async (filename) => {
    const sql = await readFile(path.join(migrationsDirectory, filename), "utf8");
    return {
      filename, sql, checksum: migrationChecksum(sql),
      releaseMode: policy.migrations.find((migration) => migration.filename === filename).releaseMode,
    };
  }));
  return { migrations, schemaFingerprint: policy.schemaFingerprint };
}

export function assertReleaseModes(migrations, contractConfirmed = false) {
  if (migrations.some(({ releaseMode }) => releaseMode !== "expand" && releaseMode !== "contract")) {
    throw new Error("Migration releaseMode must be expand or contract");
  }
  if (migrations.some(({ releaseMode }) => releaseMode === "contract") && !contractConfirmed) {
    throw new Error("Contract migration blocked: stop and drain the old meal API, prevent rollback to its old build, then explicitly confirm with CONFIRM_DRAINED_LEGACY_MEAL_API=yes");
  }
}

export function reconcileMigrationLedger(migrations, appliedRows) {
  const files = new Map(migrations.map((migration) => [migration.filename, migration]));
  const applied = new Map(appliedRows.map((row) => [row.filename, row.checksum]));

  for (const row of appliedRows) {
    const migration = files.get(row.filename);
    if (!migration) {
      throw new Error(`Applied migration file is missing or renamed: ${row.filename}`);
    }
    if (migration.checksum !== row.checksum) {
      throw new Error(`Applied migration checksum changed: ${row.filename}`);
    }
  }

  const pending = [];
  let foundPending = false;
  for (const migration of migrations) {
    if (applied.has(migration.filename)) {
      if (foundPending) {
        throw new Error(`Applied migrations are out of order at ${migration.filename}`);
      }
    } else {
      foundPending = true;
      pending.push(migration);
    }
  }
  return pending;
}

export async function managedSchemaFingerprint(client) {
  const result = await client.query(`
    WITH managed_columns(table_name, column_name) AS (
      VALUES
        ('public_holidays', 'id'),
        ('employees', 'social_insurance_mode'),
        ('employee_salary_history', 'social_insurance_mode'),
        ('public_holidays', 'date'),
        ('public_holidays', 'name'),
        ('public_holidays', 'enabled'),
        ('public_holidays', 'office_rest'),
        ('public_holidays', 'shift_rest'),
        ('public_holidays', 'five_two_rest'),
        ('public_holidays', 'updated_at'),
        ('payroll_social_insurance_rates', 'id'),
        ('payroll_social_insurance_rates', 'effective_date'),
        ('payroll_social_insurance_rates', 'rate'),
        ('payroll_social_insurance_rates', 'created_by'),
        ('payroll_social_insurance_rates', 'created_at'),
        ('payroll_social_insurance_rates', 'updated_at'),
        ('login_sessions', 'id'),
        ('login_sessions', 'user_id'),
        ('login_sessions', 'username'),
        ('login_sessions', 'role'),
        ('login_sessions', 'token_version'),
        ('login_sessions', 'ip'),
        ('login_sessions', 'device'),
        ('login_sessions', 'browser'),
        ('login_sessions', 'country'),
        ('login_sessions', 'city'),
        ('login_sessions', 'logged_in_at'),
        ('login_sessions', 'last_seen_at'),
        ('login_sessions', 'expires_at'),
        ('login_sessions', 'ended_at'),
        ('fixed_assets', 'details'),
        ('fixed_assets', 'bank_transaction_id'),
        ('bank_internal_transfers', 'id'),
        ('bank_internal_transfers', 'out_bank_transaction_id'),
        ('bank_internal_transfers', 'in_bank_transaction_id'),
        ('bank_internal_transfers', 'fee_amount'),
        ('bank_internal_transfers', 'created_by'),
        ('bank_internal_transfers', 'created_at'),
        ('users', 'full_name'),
        ('users', 'menu_paths'),
        ('users', 'editable_menu_paths'),
        ('inventory_custodian_employees', 'id'),
        ('inventory_custodian_employees', 'user_id'),
        ('inventory_custodian_employees', 'employee_id'),
        ('inventory_purchases', 'responsible_employee_id'),
        ('inventory_purchases', 'document_number'),
        ('inventory_purchases', 'discount_amount'),
        ('inventory_issues', 'responsible_employee_id'),
        ('inventory_purchases', 'responsible_user_id'),
        ('inventory_purchases', 'responsible_name'),
        ('inventory_issues', 'responsible_user_id'),
        ('inventory_issues', 'responsible_name'),
        ('inventory_opening_balances', 'id'),
        ('inventory_opening_balances', 'inventory_item_id'),
        ('inventory_opening_balances', 'date'),
        ('inventory_opening_balances', 'quantity'),
        ('inventory_opening_balances', 'remaining_quantity'),
        ('inventory_opening_balances', 'unit_price'),
        ('inventory_opening_balances', 'created_at'),
        ('inventory_opening_consumptions', 'id'),
        ('inventory_opening_consumptions', 'issue_id'),
        ('inventory_opening_consumptions', 'opening_balance_id'),
        ('inventory_opening_consumptions', 'quantity'),
        ('inventory_opening_consumptions', 'unit_price'),
        ('payroll_attendance_snapshots', 'month'),
        ('payroll_attendance_snapshots', 'payroll'),
        ('payroll_attendance_snapshots', 'advance'),
        ('payroll_attendance_snapshots', 'pulled_at'),
        ('payroll_month_balances', 'month'),
        ('payroll_month_balances', 'period_start'),
        ('payroll_month_balances', 'period_end'),
        ('payroll_month_balances', 'lines'),
        ('payroll_month_balances', 'dirty'),
        ('payroll_month_balances', 'updated_at'),
        ('payroll_month_closures', 'month'),
        ('payroll_month_closures', 'payroll'),
        ('payroll_month_closures', 'advance'),
        ('payroll_month_closures', 'closed_at'),
        ('payroll_month_closures', 'closed_by'),
        ('employees', 'social_insurance_profile'),
        ('employees', 'bank_account_number'),
        ('chart_of_accounts', 'normal_balance'),
        ('chart_of_accounts', 'is_active'),
        ('cash_transactions', 'journal_entry_id'),
        ('bank_transactions', 'journal_entry_id'),
        ('bank_transactions', 'rejected_account_ids'),
        ('inventory_purchases', 'journal_entry_id'),
          ('inventory_material_requests', 'requested_date'),
          ('inventory_material_requests', 'requester_id'),
          ('inventory_material_requests', 'meal_schedule_entry_id'),
          ('inventory_material_requests', 'note'),
          ('inventory_material_requests', 'status'),
          ('inventory_material_requests', 'created_at'),
          ('inventory_material_requests', 'updated_at'),
          ('inventory_material_request_items', 'request_id'),
          ('inventory_material_request_items', 'inventory_item_id'),
          ('inventory_material_request_items', 'item_name'),
          ('inventory_material_request_items', 'unit'),
          ('inventory_material_request_items', 'quantity'),
          ('meal_edit_requests', 'id'),
          ('meal_edit_requests', 'meal_id'),
          ('meal_edit_requests', 'requester_id'),
          ('meal_edit_requests', 'previous_name'),
          ('meal_edit_requests', 'previous_category'),
          ('meal_edit_requests', 'proposed_name'),
          ('meal_edit_requests', 'proposed_category'),
          ('meal_edit_requests', 'status'),
          ('meal_edit_requests', 'approved_by'),
          ('meal_edit_requests', 'requested_at'),
          ('meal_edit_requests', 'decided_at'),
           ('meal_schedule_entry_meals', 'id'),
           ('meal_schedule_entry_meals', 'entry_id'),
           ('meal_schedule_entry_meals', 'meal_id'),
           ('meal_schedule_entry_meals', 'sort_order'),
         ('payroll_adjustments', 'journal_entry_id'),
         ('payroll_adjustments', 'receivable_id'),
         ('payroll_adjustments', 'additional_payments')
    ),
    managed_indexes(index_name) AS (
      VALUES
        ('login_sessions_time_idx'),
        ('login_sessions_user_idx'),
        ('payroll_month_balances_dirty_idx'),
        ('attendance_payroll_date_idx'),
        ('journal_entries_source_idx'),
        ('journal_entries_date_idx'),
        ('journal_lines_entry_idx'),
         ('journal_lines_account_idx'),
         ('receivables_origin_line_idx'),
         ('receivables_open_idx'),
         ('receivable_allocations_settlement_line_idx'),
         ('receivable_allocations_receivable_idx'),
         ('payables_party_status_idx'),
         ('payables_journal_entry_idx'),
         ('payable_allocations_settlement_line_idx'),
         ('payable_allocations_payable_idx'),
         ('meal_schedule_slots_name_idx'),
         ('meal_schedule_slots_sort_order_idx'),
         ('meal_schedule_entries_date_slot_idx'),
         ('meal_schedule_entries_date_idx'),
          ('meal_schedule_entries_meal_id_idx'),
          ('meal_schedule_entry_meals_entry_meal_idx'),
          ('meal_schedule_entry_meals_entry_order_idx'),
          ('meal_schedule_entry_meals_meal_idx')
          ,('inventory_material_requests_requester_id_idx')
          ,('inventory_material_requests_requested_date_idx')
          ,('inventory_material_request_items_request_item_unique')
          ,('meal_edit_requests_pending_meal_idx')
          ,('meal_counts_date_normalized_meal_type_idx')
          ,('attendance_device_enrollments_employee_idx')
          ,('attendance_devices_employee_idx')
          ,('office_attendance_punches_employee_date_idx')
          ,('office_attendance_punches_pending_employee_idx')
          ,('inventory_custodian_user_employee_idx')
          ,('inventory_closing_balances_item_date_idx')
          ,('inventory_closing_balances_issue_idx')
          ,('inventory_purchases_document_number_idx')
    ),
    signature AS (
      SELECT
        'column' AS kind,
        columns.table_name AS object_name,
        columns.ordinal_position::text AS item_name,
        concat_ws('|', columns.column_name, columns.data_type, columns.udt_name, columns.is_nullable, columns.column_default) AS definition
      FROM information_schema.columns columns
      WHERE columns.table_schema = 'public'
        AND (
            columns.table_name IN ('journal_entries', 'journal_lines', 'receivables', 'receivable_allocations', 'payables', 'payable_allocations', 'meal_schedule_slots', 'meal_schedule_entries', 'meal_schedule_entry_meals', 'inventory_material_requests', 'inventory_material_request_items', 'meal_edit_requests', 'meal_counts', 'inventory_closing_balances', 'office_attendance_network', 'attendance_device_enrollments', 'attendance_devices', 'office_attendance_punches', 'office_attendance_nonces')
          OR (columns.table_name, columns.column_name) IN (SELECT * FROM managed_columns)
        )
      UNION ALL
      SELECT
        'constraint',
        relation.relname,
        constraint_row.conname,
        concat_ws('|', constraint_row.contype, constraint_row.convalidated, pg_get_constraintdef(constraint_row.oid, true))
      FROM pg_constraint constraint_row
      JOIN pg_class relation ON relation.oid = constraint_row.conrelid
      JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = 'public'
        AND (
              relation.relname = 'public_holidays'
          OR
              relation.relname = 'bank_internal_transfers'
          OR
              relation.relname IN ('journal_entries', 'journal_lines', 'receivables', 'receivable_allocations', 'payables', 'payable_allocations', 'meal_schedule_slots', 'meal_schedule_entries', 'meal_schedule_entry_meals', 'inventory_material_requests', 'inventory_material_request_items', 'meal_edit_requests', 'meal_counts', 'inventory_closing_balances', 'office_attendance_network', 'attendance_device_enrollments', 'attendance_devices', 'office_attendance_punches', 'office_attendance_nonces')
          OR constraint_row.conname IN (
            'chart_of_accounts_type_check',
            'inventory_custodian_employees_pkey',
            'inventory_custodian_employees_user_id_fkey',
            'inventory_custodian_employees_employee_id_fkey',
            'inventory_purchases_responsible_employee_id_fkey',
            'inventory_issues_responsible_employee_id_fkey',
            'chart_of_accounts_normal_balance_check',
            'cash_transactions_journal_entry_id_fkey',
            'bank_transactions_journal_entry_id_fkey',
            'inventory_purchases_journal_entry_id_fkey',
             'payroll_adjustments_journal_entry_id_fkey',
             'payroll_adjustments_receivable_id_receivables_id_fk',
             'payroll_additional_payments_array',
             'receivables_exactly_one_party_check',
            'payroll_month_balances_pkey',
            'payroll_month_closures_pkey',
            'payroll_month_closures_month_check',
            'payroll_attendance_snapshots_pkey',
            'payroll_attendance_snapshots_month_check',
            'payroll_month_balances_month_check',
            'payroll_month_balances_period_check',
             'receivables_amounts_check',
             'receivables_status_balance_check',
             'receivables_status_check',
             'receivable_allocations_amount_check',
             'inventory_material_requests_status_check',
             'inventory_material_request_items_quantity_check',
             'inventory_material_request_items_request_item_unique',
              'meal_edit_requests_status_check',
              'meals_type_check'
          )
        )
      UNION ALL
      SELECT
        'index',
        indexes.tablename,
        indexes.indexname,
        concat_ws('|', pg_index.indisvalid, pg_get_indexdef(pg_index.indexrelid))
      FROM pg_indexes indexes
      JOIN pg_class index_relation ON index_relation.relname = indexes.indexname
      JOIN pg_namespace index_namespace
        ON index_namespace.oid = index_relation.relnamespace AND index_namespace.nspname = indexes.schemaname
      JOIN pg_index ON pg_index.indexrelid = index_relation.oid
      WHERE indexes.schemaname = 'public'
        AND (indexes.tablename = 'bank_internal_transfers' OR indexes.indexname IN (SELECT index_name FROM managed_indexes))
      UNION ALL
      SELECT
        'trigger',
        relation.relname,
        trigger.tgname,
        concat_ws('|', trigger.tgenabled, pg_get_triggerdef(trigger.oid, true))
      FROM pg_trigger trigger
      JOIN pg_class relation ON relation.oid = trigger.tgrelid
      JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = 'public'
        AND NOT trigger.tgisinternal
        AND trigger.tgname IN (
          'payroll_balance_source_lock',
          'payroll_balance_invalidate',
          'payroll_closed_guard',
          'payroll_closed_balance_guard',
          'payroll_closed_snapshot_guard',
          'receivables_journal_line_parent_trigger',
          'receivable_allocations_journal_line_parent_trigger',
          'payables_party_trigger',
          'payables_employee_restrict_trigger',
          'payables_supplier_restrict_trigger',
          'payable_allocations_journal_line_parent_trigger',
          'attendance_employee_date_conflict_trigger'
          ,'inventory_purchases_document_number_trigger'
        )
      UNION ALL
      SELECT
        'function',
        namespace.nspname,
        procedure.proname || '(' || pg_get_function_identity_arguments(procedure.oid) || ')',
        pg_get_functiondef(procedure.oid)
      FROM pg_proc procedure
      JOIN pg_namespace namespace ON namespace.oid = procedure.pronamespace
      WHERE namespace.nspname = 'public'
        AND procedure.proname IN (
          'lock_payroll_balance_sources',
          'invalidate_payroll_month_balances',
          'guard_closed_payroll_sources',
          'guard_closed_payroll_balance',
          'guard_closed_payroll_snapshot',
          'validate_receivable_journal_line_links',
          'validate_receivable_settlement_line_links',
          'validate_payable_party',
          'restrict_payable_party_removal',
          'validate_payable_settlement_line_links',
          'prevent_duplicate_attendance_employee_date'
          ,'assign_inventory_purchase_document_number'
        )
    )
    SELECT kind, object_name, item_name, definition
    FROM signature
    ORDER BY kind, object_name, item_name
  `);
  const groupedPurchaseSchema = await client.query(`
    WITH managed_tables(table_name) AS (
      VALUES
        ('inventory_purchase_payment_groups'),
        ('inventory_purchase_payment_group_members')
        ,('inventory_purchase_document_counters')
    ), signature AS (
      SELECT
        'column'::text AS kind,
        column_row.table_name AS object_name,
        lpad(column_row.ordinal_position::text, 4, '0') || ':' || column_row.column_name AS item_name,
        concat_ws('|', column_row.data_type, column_row.udt_name, column_row.is_nullable, column_row.column_default) AS definition
      FROM information_schema.columns column_row
      JOIN managed_tables ON managed_tables.table_name = column_row.table_name
      WHERE column_row.table_schema = 'public'
      UNION ALL
      SELECT
        'constraint',
        relation.relname,
        constraint_row.conname,
        pg_get_constraintdef(constraint_row.oid)
      FROM pg_constraint constraint_row
      JOIN pg_class relation ON relation.oid = constraint_row.conrelid
      JOIN pg_namespace namespace ON namespace.oid = relation.relnamespace
      JOIN managed_tables ON managed_tables.table_name = relation.relname
      WHERE namespace.nspname = 'public'
        AND constraint_row.contype <> 'n'
      UNION ALL
      SELECT
        'index',
        tablename,
        indexname,
        indexdef
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename IN (
          'inventory_purchase_payment_groups',
          'inventory_purchase_payment_group_members'
        )
    )
    SELECT kind, object_name, item_name, definition
    FROM signature
    ORDER BY kind, object_name, item_name
  `);
  if (!groupedPurchaseSchema.rows.length) {
    throw new Error("Grouped inventory purchase payment schema is missing");
  }
  return migrationChecksum(
    `${migrationChecksum(JSON.stringify(result.rows))}:${migrationChecksum(JSON.stringify(groupedPurchaseSchema.rows))}`,
  );
}

async function applyMigrations(client, migrations, expectedSchemaFingerprint) {
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL search_path TO public");
    await client.query(`
      CREATE TABLE IF NOT EXISTS public.app_schema_migrations (
        filename text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const appliedResult = await client.query(
      "SELECT filename, checksum FROM public.app_schema_migrations ORDER BY filename",
    );
    const pending = reconcileMigrationLedger(migrations, appliedResult.rows);
    assertReleaseModes(pending, process.env.CONFIRM_DRAINED_LEGACY_MEAL_API === "yes");

    for (const migration of pending) {
      assertMigrationHasNoTransactionControl(migration.filename, migration.sql);
      console.log(`[db-migrate] Applying ${migration.filename}`);
      await client.query(migration.sql);
      await client.query(
        "INSERT INTO public.app_schema_migrations (filename, checksum) VALUES ($1, $2)",
        [migration.filename, migration.checksum],
      );
    }
    const actualSchemaFingerprint = await managedSchemaFingerprint(client);
    if (actualSchemaFingerprint !== expectedSchemaFingerprint) {
      throw new Error(`Managed production schema fingerprint mismatch: ${actualSchemaFingerprint}`);
    }
    await client.query("COMMIT");
    console.log("[db-migrate] Production schema is current");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

export async function runCommand(command, signal) {
  if (!command.length) return;
  signal?.throwIfAborted();
  console.log(`[db-migrate] Running protected build command: ${command.join(" ")}`);
  await new Promise((resolve, reject) => {
    const grouped = process.platform !== "win32";
    const child = spawn(command[0], command.slice(1), { stdio: "inherit", env: process.env, detached: grouped });
    let failure;
    let killTimer;
    const kill = (signal) => {
      if (!child.pid) return;
      try {
        if (grouped) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch (error) {
        if (error.code !== "ESRCH") failure ??= error;
      }
    };
    const abort = () => {
      failure ??= signal.reason;
      kill("SIGTERM");
      killTimer = setTimeout(() => kill("SIGKILL"), 5_000);
      killTimer.unref();
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    child.once("error", (error) => { failure ??= error; });
    // Wait for the child to stop before releasing the database build lock.
    child.once("close", (code, signalCode) => {
      signal?.removeEventListener("abort", abort);
      if (killTimer) {
        clearTimeout(killTimer);
        kill("SIGKILL");
      }
      if (failure) return reject(failure);
      if (code === 0) resolve();
      else reject(new Error(`Build command failed (${signalCode ?? `exit ${code}`})`));
    });
  });
}

async function run() {
  const separator = process.argv.indexOf("--");
  const buildCommand = separator === -1 ? [] : process.argv.slice(separator + 1);
  if (process.env.VERCEL_ENV !== "production") {
    console.log(`[db-migrate] Skipped for VERCEL_ENV=${process.env.VERCEL_ENV ?? "unset"}`);
    await runCommand(buildCommand);
    return;
  }
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required for production migrations");
  }

  const { migrations, schemaFingerprint } = await loadMigrations();
  const controller = new AbortController();
  const cancel = () => controller.abort(new Error("Production migration/build was interrupted"));
  process.once("SIGTERM", cancel);
  process.once("SIGINT", cancel);
  try {
    await withMigrationBuildLock(process.env.DATABASE_URL, async (client, signal) => {
      await applyMigrations(client, migrations, schemaFingerprint);
      signal.throwIfAborted();
      await runCommand(buildCommand, signal);
    }, { signal: controller.signal });
  } finally {
    process.removeListener("SIGTERM", cancel);
    process.removeListener("SIGINT", cancel);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch((error) => {
    console.error(`[db-migrate] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
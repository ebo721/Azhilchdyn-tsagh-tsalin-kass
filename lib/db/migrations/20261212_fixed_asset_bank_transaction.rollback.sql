DROP INDEX IF EXISTS fixed_assets_bank_transaction_idx;

ALTER TABLE fixed_assets
  DROP COLUMN IF EXISTS bank_transaction_id;

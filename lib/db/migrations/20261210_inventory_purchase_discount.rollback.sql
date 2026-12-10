-- DESTRUCTIVE: drops purchase discount amounts from inventory_purchases.
-- Do not run after discount values are recorded in production without exporting them first.
ALTER TABLE inventory_purchases DROP COLUMN IF EXISTS discount_amount;

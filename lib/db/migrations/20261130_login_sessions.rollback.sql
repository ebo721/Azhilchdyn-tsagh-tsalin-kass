-- Logical rollback is intentionally non-destructive.
-- Roll back application code only; old code ignores this expand-only table.
-- Never discard login audit history to roll back a deployment.
SELECT 1;

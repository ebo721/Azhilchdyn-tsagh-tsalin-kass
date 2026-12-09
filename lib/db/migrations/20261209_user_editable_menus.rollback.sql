-- Only roll back before custom per-user edit permissions are saved.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM users WHERE editable_menu_paths IS NOT NULL) THEN
    RAISE EXCEPTION 'Custom editable_menu_paths exist. Export and review them before rollback.';
  END IF;
END $$;
ALTER TABLE users DROP COLUMN IF EXISTS editable_menu_paths;

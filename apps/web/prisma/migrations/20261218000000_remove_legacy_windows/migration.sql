BEGIN;
-- Only new installations are supported; refuse to discard users or old windows.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "User" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "WindowConfig" LIMIT 1) THEN
    RAISE EXCEPTION 'Legacy window removal requires a new empty project database';
  END IF;
END $$;
DROP TABLE "WindowConfig";
COMMIT;

-- New projects only. Refuse to remove any existing user or legacy site data.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "User" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "Article" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "EcosystemItem" LIMIT 1) THEN
    RAISE EXCEPTION 'Legacy site removal requires a new empty project database';
  END IF;
END $$;
DROP TABLE "Article";
DROP TABLE "EcosystemItem";
COMMIT;

-- Defensive check also protects installations that applied prior migrations manually.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Group" WHERE "isMain") THEN
    RAISE EXCEPTION 'Legacy main community exists; back up and resolve separately before removing its marker.';
  END IF;
END $$;
ALTER TABLE "Group" DROP COLUMN "isMain";

-- Clean-install only: never silently change or delete a legacy community.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Group" WHERE "isMain") THEN
    RAISE EXCEPTION 'Legacy main community exists; back up and resolve separately before this clean-install migration.';
  END IF;
END $$;
ALTER TABLE "Group" ADD CONSTRAINT "Group_no_main_community_check" CHECK (NOT "isMain");

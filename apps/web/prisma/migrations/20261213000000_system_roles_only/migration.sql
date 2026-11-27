-- Never silently reclassify or delete existing legacy-role users.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "User" WHERE "role" NOT IN ('USER', 'ADMIN')) THEN
    RAISE EXCEPTION 'Legacy system roles exist; back up and plan an explicit role migration';
  END IF;
END $$;
ALTER TABLE "User" ADD CONSTRAINT "User_role_allowed_check" CHECK ("role" IN ('USER', 'ADMIN'));

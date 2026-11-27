BEGIN;
-- This project is installed on a new database, before user registration.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "User" LIMIT 1) THEN
    RAISE EXCEPTION 'Legacy registration-domain cleanup requires a new empty user database';
  END IF;
END $$;
-- Remove only the built-in seed row, not an administrator-created domain.
DELETE FROM "EmailDomainWhitelist" WHERE "id" = 'wl_trioz' AND "domain" = 'trioz.ru' AND "note" = 'Свой домен';
COMMIT;

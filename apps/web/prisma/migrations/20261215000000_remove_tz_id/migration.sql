-- New project, new database: old users and TZ ID data are not migrated.
-- Refuse to apply this destructive cleanup to a populated database.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "User" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "TzIdAuthorization" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "TzIdProjectSubscription" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "TzIdProjectNotification" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "TzIdNotificationPreference" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "TzIdProjectRole" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "TzIdQrLogin" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "TzIdArtifact" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "TzIdClient" LIMIT 1) THEN
    RAISE EXCEPTION 'TZ ID removal requires a new empty project database; legacy data is not migrated';
  END IF;
END $$;
DROP TABLE "TzIdAuthorization";
DROP TABLE "TzIdProjectSubscription";
DROP TABLE "TzIdProjectNotification";
DROP TABLE "TzIdNotificationPreference";
DROP TABLE "TzIdProjectRole";
DROP TABLE "TzIdQrLogin";
DROP TABLE "TzIdArtifact";
DROP TABLE "TzIdClient";
COMMIT;

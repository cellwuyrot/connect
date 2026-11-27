-- New deployment only. Do not silently erase historical data on a populated server.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Appeal") OR EXISTS (SELECT 1 FROM "AppealMessage")
     OR EXISTS (SELECT 1 FROM "PartnerProject" WHERE "appealId" IS NOT NULL)
     OR EXISTS (SELECT 1 FROM "DirectConversation" WHERE "appealId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Legacy appeal data exists; this clean-install migration requires an empty legacy appeal subsystem. Back up and resolve separately.';
  END IF;
END $$;

ALTER TABLE "PartnerProject" DROP CONSTRAINT "PartnerProject_appealId_fkey";
DROP INDEX "PartnerProject_appealId_idx";
ALTER TABLE "PartnerProject" DROP COLUMN "appealId";
DROP INDEX "DirectConversation_appealId_key";
ALTER TABLE "DirectConversation" DROP COLUMN "appealId";
DROP TABLE "AppealMessage";
DROP TABLE "Appeal";

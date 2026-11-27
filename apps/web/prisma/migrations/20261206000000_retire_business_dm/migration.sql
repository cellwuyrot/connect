-- Designed for a new installation; refuse to silently discard old business data.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "DirectConversation" WHERE kind NOT IN ('PERSONAL', 'SECURE') OR "handlerId" IS NOT NULL OR locked OR "lockedAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'Legacy or unsupported direct conversation data exists; back up and resolve separately before this clean-install migration.';
  END IF;
END $$;
ALTER TABLE "DirectConversation" DROP CONSTRAINT "DirectConversation_handlerId_fkey";
DROP INDEX "DirectConversation_handlerId_idx";
ALTER TABLE "DirectConversation" DROP COLUMN "handlerId", DROP COLUMN "locked", DROP COLUMN "lockedAt";
ALTER TABLE "DirectConversation" ADD CONSTRAINT "DirectConversation_supported_kind_check" CHECK (kind IN ('PERSONAL', 'SECURE'));

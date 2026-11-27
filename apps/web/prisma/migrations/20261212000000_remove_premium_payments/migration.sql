-- Only new/empty installations can remove the old payment data automatically.
-- Existing installations require a separately planned, backed-up data migration.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "User" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "PremiumSubscription" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "PaymentLink" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "CloudPaymentOrder" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "CloudPaymentTransaction" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "SiteConfig" WHERE "key" IN ('premium_price_month', 'premium_currency') OR "key" LIKE 'pay_sbp_%' OR "key" LIKE 'pay_acquiring_%' OR "key" LIKE 'paylink_%') THEN
    RAISE EXCEPTION 'Premium removal requires a new empty database; back up and plan migration of existing records';
  END IF;
END $$;
DROP TABLE "PaymentLink";
DROP TABLE "PremiumSubscription";
DROP TABLE "CloudPaymentTransaction";
DROP TABLE "CloudPaymentOrder";
ALTER TABLE "User" DROP COLUMN "isPremium";

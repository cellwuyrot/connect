-- Only a new installation without legacy VPN data is supported.
-- Do not delete existing VPN customers, accounting or configuration silently.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "VpnSettings" WHERE NOT (
       id = 'default' AND enabled = false AND dns = '1.1.1.1'
       AND "allowedIps" = '0.0.0.0/0, ::/0' AND "serviceAllowedIps" = '10.8.0.0/24'
       AND "maxPeersPerNode" = 200 AND "trafficLimitGb" = 250 AND "usagePeriodDays" = 30
       AND "overLimitAction" = 'BLOCK' AND "throttleKbps" = 2048 AND "activeProvider" = 'AMNEZIAWG'
     ) LIMIT 1)
     OR EXISTS (SELECT 1 FROM "VpnPeer" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "VpnAccountUsage" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "VpnSubscription" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "TrustTunnelAccess" LIMIT 1)
     OR EXISTS (SELECT 1 FROM "User" WHERE "vpnAccess" = true OR "vpnAccessUntil" IS NOT NULL LIMIT 1)
     OR EXISTS (SELECT 1 FROM "ServerNode" WHERE kind = 'VPN' OR "endpointHost" <> '' OR "transport" <> 'PLAIN' OR "obfuscation" <> '' OR "publicIps" <> '' LIMIT 1)
     OR EXISTS (SELECT 1 FROM "PaymentLink" WHERE kind = 'VPN' LIMIT 1)
     OR EXISTS (SELECT 1 FROM "CloudPaymentOrder" WHERE kind = 'VPN' LIMIT 1)
     OR EXISTS (SELECT 1 FROM "SiteConfig" WHERE key LIKE 'vpn\_%' ESCAPE '\' OR key LIKE 'vpnpay\_%' ESCAPE '\' OR key ILIKE 'trusttunnel%' LIMIT 1)
  THEN RAISE EXCEPTION 'VPN removal requires an empty VPN installation; no data was deleted';
  END IF;
END $$;
-- DropForeignKey
ALTER TABLE "VpnPeer" DROP CONSTRAINT "VpnPeer_userId_fkey";

-- DropForeignKey
ALTER TABLE "VpnPeer" DROP CONSTRAINT "VpnPeer_nodeId_fkey";

-- DropForeignKey
ALTER TABLE "VpnAccountUsage" DROP CONSTRAINT "VpnAccountUsage_userId_fkey";

-- DropForeignKey
ALTER TABLE "VpnSubscription" DROP CONSTRAINT "VpnSubscription_userId_fkey";

-- DropForeignKey
ALTER TABLE "VpnSubscription" DROP CONSTRAINT "VpnSubscription_grantedById_fkey";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "vpnAccess",
DROP COLUMN "vpnAccessUntil";

-- AlterTable
ALTER TABLE "ServerNode" DROP COLUMN "endpointHost",
DROP COLUMN "obfuscation",
DROP COLUMN "publicIps",
DROP COLUMN "transport";

-- DropTable
DROP TABLE "VpnSettings";

-- DropTable
DROP TABLE "VpnPeer";

-- DropTable
DROP TABLE "VpnAccountUsage";

-- DropTable
DROP TABLE "VpnSubscription";

-- DropTable
DROP TABLE "TrustTunnelAccess";


-- Prevent accidental recreation of retired records via direct database writes.
ALTER TABLE "ServerNode" ADD CONSTRAINT "ServerNode_no_vpn_kind" CHECK (kind <> 'VPN');
ALTER TABLE "PaymentLink" ADD CONSTRAINT "PaymentLink_no_vpn_kind" CHECK (kind <> 'VPN');
ALTER TABLE "CloudPaymentOrder" ADD CONSTRAINT "CloudPaymentOrder_no_vpn_kind" CHECK (kind <> 'VPN');
COMMIT;

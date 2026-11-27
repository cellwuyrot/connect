-- New installations only: do not destroy real data or existing monitor deployments.
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "BusinessContract" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty BusinessContract; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "BusinessPayment" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty BusinessPayment; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "PartnerProject" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty PartnerProject; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "PartnerProjectMessage" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty PartnerProjectMessage; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "PaymentRequisite" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty PaymentRequisite; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "ProjectDocument" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty ProjectDocument; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "ProjectEvent" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty ProjectEvent; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "ProjectInvoice" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty ProjectInvoice; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "Service" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty Service; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "TzBridgeNonce" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty TzBridgeNonce; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "TzManagedConnection" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty TzManagedConnection; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "TzManagedService" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty TzManagedService; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "TzServiceAudit" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty TzServiceAudit; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "ProjectDeployment" LIMIT 1) THEN
    RAISE EXCEPTION 'Business removal requires empty ProjectDeployment; no data was deleted';
  END IF;
  IF EXISTS (SELECT 1 FROM "Channel" WHERE "serviceId" IS NOT NULL) THEN
    RAISE EXCEPTION 'Business removal requires no service-linked channels';
  END IF;
  IF EXISTS (SELECT 1 FROM "SiteConfig" WHERE "key" LIKE 'bizpay\_%' ESCAPE '\' AND COALESCE("value", '') <> '') THEN
    RAISE EXCEPTION 'Business removal requires empty bizpay settings';
  END IF;
END $$;
ALTER TABLE "BusinessContract" DROP CONSTRAINT "BusinessContract_paymentId_fkey";
ALTER TABLE "BusinessContract" DROP CONSTRAINT "BusinessContract_uploadedById_fkey";
ALTER TABLE "BusinessPayment" DROP CONSTRAINT "BusinessPayment_conversationId_fkey";
ALTER TABLE "BusinessPayment" DROP CONSTRAINT "BusinessPayment_createdById_fkey";
ALTER TABLE "BusinessPayment" DROP CONSTRAINT "BusinessPayment_requisiteId_fkey";
ALTER TABLE "BusinessPayment" DROP CONSTRAINT "BusinessPayment_serviceId_fkey";
ALTER TABLE "PartnerProject" DROP CONSTRAINT "PartnerProject_ownerId_fkey";
ALTER TABLE "PartnerProject" DROP CONSTRAINT "PartnerProject_responsibleId_fkey";
ALTER TABLE "PartnerProject" DROP CONSTRAINT "PartnerProject_serviceId_fkey";
ALTER TABLE "PartnerProjectMessage" DROP CONSTRAINT "PartnerProjectMessage_authorId_fkey";
ALTER TABLE "PartnerProjectMessage" DROP CONSTRAINT "PartnerProjectMessage_projectId_fkey";
ALTER TABLE "PaymentRequisite" DROP CONSTRAINT "PaymentRequisite_ownerId_fkey";
ALTER TABLE "ProjectDeployment" DROP CONSTRAINT "ProjectDeployment_projectId_fkey";
ALTER TABLE "ProjectDocument" DROP CONSTRAINT "ProjectDocument_projectId_fkey";
ALTER TABLE "ProjectEvent" DROP CONSTRAINT "ProjectEvent_projectId_fkey";
ALTER TABLE "ProjectInvoice" DROP CONSTRAINT "ProjectInvoice_projectId_fkey";
DROP INDEX "Channel_serviceId_idx";
ALTER TABLE "Channel" DROP COLUMN "serviceId";
DROP TABLE "BusinessContract";
DROP TABLE "BusinessPayment";
DROP TABLE "PartnerProject";
DROP TABLE "PartnerProjectMessage";
DROP TABLE "PaymentRequisite";
DROP TABLE "ProjectDocument";
DROP TABLE "ProjectEvent";
DROP TABLE "ProjectInvoice";
DROP TABLE "Service";
DROP TABLE "TzBridgeNonce";
DROP TABLE "TzManagedConnection";
DROP TABLE "TzManagedService";
DROP TABLE "TzServiceAudit";
DELETE FROM "SiteConfig" WHERE "key" LIKE 'bizpay\_%' ESCAPE '\';
CREATE TABLE "MonitorProject" ("id" TEXT NOT NULL, "name" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CONSTRAINT "MonitorProject_pkey" PRIMARY KEY ("id"));
ALTER TABLE "ProjectDeployment" ADD CONSTRAINT "ProjectDeployment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "MonitorProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
COMMIT;

ALTER TABLE "UploadedFile" ADD COLUMN "revokedAt" TIMESTAMP(3);
CREATE TYPE "CoordinationStatus" AS ENUM ('DRAFT', 'SENT', 'ACKNOWLEDGED', 'CLOSED', 'WITHDRAWN');
CREATE TYPE "CoordinationAction" AS ENUM ('CREATED', 'EDITED', 'SENT', 'ACKNOWLEDGED', 'CLOSED', 'WITHDRAWN');
CREATE TABLE "CoordinationHub" (
  "id" TEXT NOT NULL PRIMARY KEY,
  CONSTRAINT "CoordinationHub_main_only" CHECK ("id" = 'MAIN')
);
INSERT INTO "CoordinationHub" ("id") VALUES ('MAIN');
CREATE TABLE "CoordinationCase" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "hubId" TEXT NOT NULL DEFAULT 'MAIN',
  "groupId" TEXT,
  "groupLabel" TEXT NOT NULL,
  "title" VARCHAR(120) NOT NULL,
  "brief" VARCHAR(4000) NOT NULL,
  "internalNote" VARCHAR(4000) NOT NULL DEFAULT '',
  "response" VARCHAR(2000),
  "status" "CoordinationStatus" NOT NULL DEFAULT 'DRAFT',
  "revision" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "sentAt" TIMESTAMP(3),
  CONSTRAINT "CoordinationCase_hubId_fkey" FOREIGN KEY ("hubId") REFERENCES "CoordinationHub" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CoordinationCase_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "CoordinationCase_groupId_id_idx" ON "CoordinationCase"("groupId", "id");
CREATE TABLE "CoordinationEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "caseId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "action" "CoordinationAction" NOT NULL,
  "revision" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CoordinationEvent_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "CoordinationCase" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CoordinationEvent_caseId_revision_key" ON "CoordinationEvent"("caseId", "revision");

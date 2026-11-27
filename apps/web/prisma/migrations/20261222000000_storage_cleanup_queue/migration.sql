ALTER TABLE "UploadedFile" ADD COLUMN "purgedAt" TIMESTAMP(3);

CREATE TABLE "StorageCleanupJob" (
    "id" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "nodeId" TEXT,
    "storageKey" TEXT,
    "reason" VARCHAR(40) NOT NULL,
    "state" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "notBefore" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "lastError" VARCHAR(300) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "StorageCleanupJob_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StorageCleanupJob_target_key" ON "StorageCleanupJob"("target");
CREATE INDEX "StorageCleanupJob_state_notBefore_idx" ON "StorageCleanupJob"("state", "notBefore");
CREATE INDEX "StorageCleanupJob_path_idx" ON "StorageCleanupJob"("path");
CREATE INDEX "StorageCleanupJob_nodeId_state_idx" ON "StorageCleanupJob"("nodeId", "state");

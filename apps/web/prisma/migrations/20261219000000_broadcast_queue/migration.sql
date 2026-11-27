CREATE TABLE "BroadcastJob" (
  "id" TEXT NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "body" TEXT NOT NULL,
  "cutoff" TIMESTAMP(3) NOT NULL,
  "total" INTEGER NOT NULL DEFAULT 0,
  "processed" INTEGER NOT NULL DEFAULT 0,
  "cursor" TEXT,
  "state" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  "pushSent" INTEGER NOT NULL DEFAULT 0,
  "pushFailed" INTEGER NOT NULL DEFAULT 0,
  "pushSkippedBatches" INTEGER NOT NULL DEFAULT 0,
  "pushFailedBatches" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BroadcastJob_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BroadcastJob_state_createdAt_idx" ON "BroadcastJob"("state", "createdAt");
CREATE TABLE "BroadcastPushBatch" (
  "id" TEXT NOT NULL,
  "jobId" TEXT NOT NULL,
  "userIds" TEXT[] NOT NULL,
  "deviceCursor" TEXT,
  "state" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  "leaseToken" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BroadcastPushBatch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BroadcastPushBatch_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "BroadcastJob"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "BroadcastPushBatch_state_leaseUntil_createdAt_idx" ON "BroadcastPushBatch"("state", "leaseUntil", "createdAt");
CREATE INDEX "BroadcastPushBatch_jobId_state_idx" ON "BroadcastPushBatch"("jobId", "state");

CREATE TABLE "Feedback" (
  "id" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "subject" VARCHAR(120) NOT NULL,
  "body" TEXT NOT NULL,
  "requestKey" VARCHAR(36) NOT NULL,
  "status" VARCHAR(16) NOT NULL DEFAULT 'OPEN',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Feedback_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Feedback_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Feedback_authorId_requestKey_key" ON "Feedback"("authorId", "requestKey");
CREATE INDEX "Feedback_createdAt_id_idx" ON "Feedback"("createdAt", "id");
CREATE INDEX "Feedback_authorId_createdAt_idx" ON "Feedback"("authorId", "createdAt");

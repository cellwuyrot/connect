-- WorkspaceTable is used by the application but was absent from historical migrations.
-- Fail on an unexpected pre-existing table instead of silently accepting an unknown schema.
CREATE TABLE "WorkspaceTable" (
    "id" TEXT NOT NULL,
    "ownerKey" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "cells" TEXT NOT NULL,
    "colWidths" TEXT,
    "rowHeights" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkspaceTable_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceTable_ownerKey_cardId_key" ON "WorkspaceTable"("ownerKey", "cardId");
CREATE INDEX "WorkspaceTable_ownerKey_idx" ON "WorkspaceTable"("ownerKey");

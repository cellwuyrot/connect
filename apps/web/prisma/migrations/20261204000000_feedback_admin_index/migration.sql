-- Feedback recipients are selected by role and deletion status on each submit.
CREATE INDEX "User_role_isDeleted_idx" ON "User"("role", "isDeleted");

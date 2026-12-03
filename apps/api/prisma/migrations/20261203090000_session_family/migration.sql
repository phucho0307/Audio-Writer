-- Every session that came from one sign-in shares a family, so a copied token
-- ends that sign-in and not the person's other devices.
ALTER TABLE "sessions" ADD COLUMN "familyId" UUID;
CREATE INDEX "sessions_familyId_idx" ON "sessions"("familyId");
CREATE INDEX "sessions_rotatedFrom_idx" ON "sessions"("rotatedFrom");

-- When each signed-in person was on the site: one row per stretch of time
-- with the site open, for the owner's admin page.
CREATE TABLE "visits" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "visits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "visits_startedAt_idx" ON "visits"("startedAt");
CREATE INDEX "visits_userId_idx" ON "visits"("userId");

ALTER TABLE "visits" ADD CONSTRAINT "visits_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

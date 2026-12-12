-- When a signed-out browser had the site open, by its random id.
CREATE TABLE "guest_visits" (
    "id" UUID NOT NULL,
    "visitorId" UUID NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "guest_visits_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "guest_visits_startedAt_idx" ON "guest_visits"("startedAt");
CREATE INDEX "guest_visits_visitorId_idx" ON "guest_visits"("visitorId");

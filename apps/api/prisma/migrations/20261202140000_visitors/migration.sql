CREATE TABLE "visitors" (
    "kind" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "claimed" BOOLEAN NOT NULL DEFAULT false,
    "firstSeen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "visitors_pkey" PRIMARY KEY ("kind", "id")
);

CREATE INDEX "visitors_lastSeen_idx" ON "visitors"("lastSeen");

-- Accounts that already exist have visited: last seen at their latest session.
INSERT INTO "visitors" ("kind", "id", "firstSeen", "lastSeen")
SELECT 'USER', u."id", u."createdAt", GREATEST(u."createdAt", COALESCE(MAX(s."createdAt"), u."createdAt"))
FROM "users" u LEFT JOIN "sessions" s ON s."userId" = u."id"
GROUP BY u."id";

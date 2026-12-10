-- Following a whole shelf (so far "Podcast tâm sự"): one row per follower.
CREATE TABLE "shelf_follows" (
    "userId" UUID NOT NULL,
    "shelf" TEXT NOT NULL,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shelf_follows_pkey" PRIMARY KEY ("userId","shelf")
);

ALTER TABLE "shelf_follows" ADD CONSTRAINT "shelf_follows_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

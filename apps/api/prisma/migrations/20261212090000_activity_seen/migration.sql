-- When the owner last opened the bell (ratings and comments on their stories).
ALTER TABLE "users" ADD COLUMN "activitySeenAt" TIMESTAMP(3);

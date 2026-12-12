-- Times the site was opened afresh. "Came back" used to mean seen on a later
-- Vietnam day than the first; those people keep counting as back.
ALTER TABLE "visitors" ADD COLUMN "visits" INTEGER NOT NULL DEFAULT 1;
UPDATE "visitors" SET "visits" = 2
WHERE ("lastSeen" + interval '7 hours')::date > ("firstSeen" + interval '7 hours')::date;

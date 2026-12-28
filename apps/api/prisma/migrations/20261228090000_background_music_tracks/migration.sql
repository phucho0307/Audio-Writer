BEGIN;

CREATE TABLE "background_music_tracks" (
    "id" TEXT PRIMARY KEY,
    "title" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "url" TEXT
);

ALTER TABLE "background_music_tracks" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read_background_music_tracks" ON "background_music_tracks" FOR SELECT USING (true);

INSERT INTO "background_music_tracks" ("id", "title", "sourceUrl") VALUES
    ('g-d2uxyqJ18', 'Thằng Điên Piano', 'https://www.youtube.com/watch?v=g-d2uxyqJ18'),
    ('uZNV1o7yLys', 'Âm Thầm Bên Em Piano', 'https://www.youtube.com/watch?v=uZNV1o7yLys');

COMMIT;

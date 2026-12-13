-- Takes the imported works of famous authors off the site. Hidden, not
-- deleted: the text, the audio and the readers' history stay, and making a
-- story PUBLIC again is all it takes to bring it back.
-- The imported Chinese novels and the podcast episodes also have a
-- "textSource"; they stay.
UPDATE "stories"
SET "visibility" = 'PRIVATE'
WHERE "visibility" <> 'PRIVATE'
  AND "textSource" IS NOT NULL
  AND jsonb_typeof("textSource") = 'object'
  AND coalesce("textSource"->>'collectionId', '') NOT IN ('chinese-drama', 'podcast-tam-su');

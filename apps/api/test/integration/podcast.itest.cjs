// Podcast tâm sự against a real Postgres: a follower of the shelf hears
// about episodes put up after they last looked.
// NEVER the live database: this file creates and deletes rows.
//
//   ITEST_DATABASE_URL=postgresql://user:pass@localhost:5432/aw_itest \
//     npx tsx --test test/integration/podcast.itest.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { FollowsService } = require('../../src/reading/follows.service');

const url = process.env.ITEST_DATABASE_URL;
if (url && !/localhost|127\.0\.0\.1/.test(url)) throw new Error('ITEST_DATABASE_URL must be a local throwaway database');

test('following the podcast shelf', { skip: !url && 'ITEST_DATABASE_URL is not set' }, async () => {
  const p = new PrismaClient({ datasources: { db: { url } } });
  const h = `q${randomUUID().slice(0, 8)}`;
  const me = await p.user.create({ data: { email: `${h}@x.vn`, handle: h, displayName: h, role: 'USER' } });
  const follows = new FollowsService(p, { current: async () => me, optional: async () => me });
  const ep = (createdAt) => p.story.create({ data: {
    ownerId: me.id, title: 'T', genres: [], visibility: 'PUBLIC', createdAt: new Date(createdAt),
    textSource: { collectionId: 'podcast-tam-su' },
  } });
  try {
    const now = Date.now();
    assert.equal((await follows.shelfState('podcast')).following, false);
    const s = await follows.followShelf('podcast');
    assert.equal(s.following, true);
    assert.equal(s.newEpisodes, 0);
    // Two episodes put up after the follow, one before, and a story that is not a podcast.
    await p.shelfFollow.update({ where: { userId_shelf: { userId: me.id, shelf: 'podcast' } }, data: { seenAt: new Date(now - 3_600_000) } });
    // Others already in this database count too: measured, then added to.
    const [{ newEpisodes: before }] = await follows.myShelves();
    await ep(now - 7_200_000);
    await ep(now - 60_000);
    await ep(now - 30_000);
    await p.story.create({ data: { ownerId: me.id, title: 'U', genres: [], visibility: 'PUBLIC' } });
    const mine = await follows.myShelves();
    assert.deepEqual(mine, [{ shelf: 'podcast', newEpisodes: before + 2 }]);
    await follows.shelfSeen('podcast');
    assert.equal((await follows.shelfState('podcast')).newEpisodes, 0);
    assert.equal((await follows.unfollowShelf('podcast')).following, false);
  } finally {
    await p.story.deleteMany({ where: { ownerId: me.id } });
    await p.user.delete({ where: { id: me.id } });
    await p.$disconnect();
  }
});

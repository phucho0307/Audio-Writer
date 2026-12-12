// A story goes public only once chapter 1 has text and it is over 100 words, against a real Postgres.
// NEVER the live database: this file creates and deletes rows.
//
//   ITEST_DATABASE_URL=postgresql://user:pass@localhost:5432/aw_itest \
//     npx tsx --test test/integration/publish-first-chapter.itest.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { StoriesService } = require('../../src/stories/stories.service');

const url = process.env.ITEST_DATABASE_URL;
if (url && !/localhost|127\.0\.0\.1/.test(url)) throw new Error('ITEST_DATABASE_URL must be a local throwaway database');

test('publishing needs words in chapter 1', { skip: !url && 'ITEST_DATABASE_URL is not set' }, async () => {
  const p = new PrismaClient({ datasources: { db: { url } } });
  const h = `p${randomUUID().slice(0, 8)}`;
  const me = await p.user.create({ data: { email: `${h}@x.vn`, handle: h, displayName: h, role: 'USER' } });
  const svc = new StoriesService(p, { current: async () => me }, {}, { emit() {} }, {});
  const code = (e) => e.response?.code;
  const chapter = (branchId, depth, textPlain) =>
    p.contribution.create({ data: { branchId, depth, authorId: me.id, authorType: 'HUMAN', content: {}, textPlain, wordCount: textPlain.trim() ? 1 : 0 } });
  try {
    await assert.rejects(svc.create({ title: 'T', visibility: 'PUBLIC' }), (e) => code(e) === 'FIRST_CHAPTER_EMPTY');

    const s = await p.story.create({ data: { ownerId: me.id, title: 'T', genres: [] } });
    const root = await p.branch.create({ data: { storyId: s.id, ownerId: me.id, isRoot: true } });
    const publish = () => svc.update(s.id, { visibility: 'PUBLIC', allowForks: true });

    await assert.rejects(publish(), (e) => code(e) === 'FIRST_CHAPTER_EMPTY'); // no chapters
    const c = await chapter(root.id, 0, '  \n ');
    await assert.rejects(publish(), (e) => code(e) === 'FIRST_CHAPTER_EMPTY'); // only spaces
    await p.contribution.update({ where: { id: c.id }, data: { textPlain: 'Ngày xưa' } });
    await assert.rejects(publish(), (e) => code(e) === 'STORY_TOO_SHORT');
    await p.contribution.update({ where: { id: c.id }, data: { textPlain: 'chữ '.repeat(100) } });
    await assert.rejects(publish(), (e) => code(e) === 'STORY_TOO_SHORT'); // 100 is not over 100
    await chapter(root.id, 1, 'nữa'); // every chapter counts
    assert.equal((await publish()).visibility, 'PUBLIC');

    // Taking it private and back again is checked against the main branch.
    await svc.update(s.id, { visibility: 'PRIVATE' });
    const main = await p.branch.create({ data: { storyId: s.id, ownerId: me.id, name: 'm' } });
    await chapter(main.id, 0, '');
    await p.story.update({ where: { id: s.id }, data: { mainBranchId: main.id } });
    await assert.rejects(publish(), (e) => code(e) === 'FIRST_CHAPTER_EMPTY');
  } finally {
    await p.story.deleteMany({ where: { ownerId: me.id } });
    await p.user.delete({ where: { id: me.id } });
    await p.$disconnect();
  }
});

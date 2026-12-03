// The admin page's writing section against a real Postgres: what counts as
// somebody writing, and that a revision's copied chapters do not count twice.
// NEVER the live database: this file creates and deletes rows.
//
//   ITEST_DATABASE_URL=postgresql://user:pass@localhost:5432/aw_itest \
//     npx tsx --test test/integration/admin-writing.itest.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { AdminService } = require('../../src/admin/admin.service');

const url = process.env.ITEST_DATABASE_URL;
if (url && !/localhost|127\.0\.0\.1/.test(url)) throw new Error('ITEST_DATABASE_URL must be a local throwaway database');

test('people writing and branching', { skip: !url && 'ITEST_DATABASE_URL is not set' }, async () => {
  const p = new PrismaClient({ datasources: { db: { url } } });
  const as = (role) => new AdminService(p, { current: async () => ({ role }) });
  const users = [];
  const stories = [];
  const user = async (role) => {
    const h = `w${randomUUID().slice(0, 8)}`;
    const u = await p.user.create({ data: { email: `${h}@x.vn`, handle: h, displayName: h, role } });
    users.push(u.id);
    return u.id;
  };
  const story = async (ownerId, extra) => {
    const s = await p.story.create({ data: { ownerId, title: 'T', genres: [], ...extra } });
    stories.push(s.id);
    return s.id;
  };
  const branch = async (storyId, ownerId, depths, extra) => {
    const b = await p.branch.create({ data: { storyId, ownerId, ...extra } });
    for (const depth of depths)
      await p.contribution.create({ data: { branchId: b.id, depth, authorId: ownerId, authorType: 'HUMAN', content: {}, textPlain: 'x', wordCount: 1 } });
    return b.id;
  };
  try {
    const before = await as('ADMIN').writing();
    const lan = await user('USER');
    const minh = await user('USER');
    const owner = await user('ADMIN');

    const mine = await story(lan);
    await branch(mine, lan, [0, 1], { isRoot: true });
    await branch(mine, lan, [0, 1, 2], { name: 'sửa', isDraft: true }); // a revision: only chapter 3 is new

    const imported = await story(owner, { textSource: { authorName: 'X' }, visibility: 'PUBLIC' });
    const root = await branch(imported, owner, [0, 1], { isRoot: true });
    const fork = await branch(imported, minh, [1], { name: 'rẽ', forkedFromBranchId: root, forkedAtDepth: 0 });
    await branch(imported, minh, [], { forkedFromBranchId: root, forkedAtDepth: 0 }); // empty: not written
    await branch(imported, owner, [1], { forkedFromBranchId: root, forkedAtDepth: 0 }); // the admin's own

    const w = await as('ADMIN').writing();
    const grew = (k) => w[k] - before[k];
    assert.deepEqual(
      ['stories', 'newStories', 'published', 'chapters', 'newChapters', 'writers', 'forks', 'newForks'].map(grew),
      [1, 1, 0, 4, 4, 2, 1, 1],
    );
    assert.equal(w.recent.find((s) => s.id === mine).visible, false);
    assert.equal(w.recent.some((s) => s.id === imported), false);
    const f = w.recentForks.find((b) => b.id === fork);
    assert.deepEqual([f.chapters, f.visible, f.story.id], [1, true, imported]);
    await assert.rejects(as('USER').writing(), (e) => e.getStatus() === 404);
  } finally {
    await p.branch.deleteMany({ where: { storyId: { in: stories }, forkedFromBranchId: { not: null } } });
    await p.story.deleteMany({ where: { id: { in: stories } } });
    await p.user.deleteMany({ where: { id: { in: users } } });
    await p.$disconnect();
  }
});

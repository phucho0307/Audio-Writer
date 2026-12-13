// One chapter at a time: the text sent, and that private stories
// and drafts are judged the same whatever is asked for.
//
//   npx tsx --test test/read-branch.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { StoriesService } = require('../src/stories/stories.service');

function world({ visibility = 'PUBLIC', isDraft = false, forked = false } = {}) {
  const story = { id: 's', ownerId: 'author', visibility };
  const rows = [0, 1, 2, 3].map((depth) => ({
    id: `c${depth}`, branchId: forked && depth < 2 ? 'root' : 'b', depth,
    title: depth === 1 ? null : `Title ${depth}`,
    content: { secret: `content ${depth}` }, textPlain: `first ${depth}\nsecret ${depth}`, author: null,
  }));
  const asked = [];
  const prisma = {
    branch: {
      findUnique: async ({ where }) =>
        where.id === 'b'
          ? { id: 'b', ownerId: 'author', isDraft, forkedAtDepth: forked ? 1 : null, lineage: forked ? ['root'] : [], story }
          : { forkedAtDepth: null },
    },
    branchCollaborator: { findFirst: async () => null },
    contribution: {
      findMany: async ({ where, omit, select }) => {
        if (where.id) {
          asked.push(...where.id.in);
          return rows.filter((r) => where.id.in.includes(r.id)).map((r) => ({ ...r }));
        }
        assert.ok(!select);
        return rows.filter((r) => r.branchId === where.branchId && (!where.depth || r.depth <= where.depth.lte)).map((r) => {
          const out = { ...r };
          for (const k of Object.keys(omit ?? {})) if (omit[k]) delete out[k];
          return out;
        });
      },
    },
  };
  let me = null;
  const svc = new StoriesService(prisma, { optional: async () => me }, { emit() {} }, {});
  return { svc, asked, as: (id) => (me = id ? { id, role: 'USER' } : null) };
}

test('without `only`, every chapter comes in full', async () => {
  const r = await world().svc.readBranch('b');
  assert.equal(r.contributions.length, 4);
  assert.ok(r.contributions.every((c) => c.content && c.textPlain.includes('secret')));
  assert.match(r.text, /secret 3/);
});

test('one chapter: its text, and nobody else\'s', async () => {
  const r = await world().svc.readBranch('b', 2);
  assert.equal(r.contributions.length, 4);
  assert.match(r.contributions[2].textPlain, /secret 2/);
  assert.deepEqual(r.contributions[2].content, { secret: 'content 2' });
  const rest = JSON.stringify([r.contributions[0], r.contributions[1], r.contributions[3], r.text]);
  assert.doesNotMatch(rest, /secret/);
  assert.equal(r.contributions[1].textPlain, 'first 1'); // no title: listed by its opening
});

test('none: no chapter text at all', async () => {
  assert.doesNotMatch(JSON.stringify(await world().svc.readBranch('b', null)), /secret/);
});

test('nothing is locked, and the owner is told apart from everyone else', async () => {
  const w = world();
  assert.deepEqual((await w.svc.readBranch('b')).access, { isOwner: false, unlocked: true, lockedCount: 0 });
  w.as('author');
  assert.equal((await w.svc.readBranch('b')).access.isOwner, true);
});

test('private stories and drafts stay closed', async () => {
  for (const w of [world({ visibility: 'PRIVATE' }), world({ isDraft: true })]) {
    for (const only of [undefined, null, 1]) {
      w.as(null);
      await assert.rejects(w.svc.readBranch('b', only), { status: 404 });
      w.as('stranger');
      await assert.rejects(w.svc.readBranch('b', only), { status: 404 });
      w.as('author');
      assert.equal((await w.svc.readBranch('b', only)).contributions.length, 4);
    }
  }
});

test('a fork: inherited chapters obey the same limit', async () => {
  const r = await world({ forked: true }).svc.readBranch('b', 0);
  assert.equal(r.contributions.length, 4);
  assert.match(r.contributions[0].textPlain, /secret 0/);
  assert.doesNotMatch(JSON.stringify(r.contributions.slice(1)), /secret/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { TtsService } = require('../dist/tts/tts.service');
const { PRIORITY } = require('../dist/queue/queue.constants');

function service({ chapters, prerender = 3, failOn = -1 }) {
  const asked = [];
  const s = Object.create(TtsService.prototype);
  Object.assign(s, {
    prerenderChapters: prerender,
    driver: { isConfigured: () => true, voices: [{ id: 'v' }], defaultVoice: 'v' },
    stories: { readBranch: async () => ({ contributions: chapters }) },
    enqueueOne: async (_b, c, _v, priority) => {
      if (c.depth === failOn) throw new Error('no');
      asked.push([c.depth, priority]);
      return { jobId: `job-${c.depth}` };
    },
  });
  return { s, asked };
}
const book = (n) => Array.from({ length: n }, (_, depth) => ({ id: `c${depth}`, depth, textPlain: 'x' })).reverse();
const settle = () => new Promise((r) => setImmediate(r));

test('playing chapter 1 queues chapters 2, 3 and 4, nearest first, behind anyone waiting', async () => {
  const { s, asked } = service({ chapters: book(9) });
  const ticket = await s.enqueueChapter('b', 0, 'v');
  await settle();
  assert.deepEqual(asked, [[0, PRIORITY.INTERACTIVE], [1, PRIORITY.AHEAD], [2, PRIORITY.AHEAD], [3, PRIORITY.AHEAD]]);
  assert.equal(ticket.jobId, 'job-0');
  assert.equal(ticket.next.jobId, 'job-1');
  assert(PRIORITY.INTERACTIVE < PRIORITY.AHEAD && PRIORITY.AHEAD < PRIORITY.BULK);
});

test('the last chapter has nothing ahead', async () => {
  const { s, asked } = service({ chapters: book(3) });
  assert.equal((await s.enqueueChapter('b', 2, 'v')).next, null);
  await settle();
  assert.equal(asked.length, 1);
});

test('one chapter failing to queue does not lose the ticket or the rest', async () => {
  const { s, asked } = service({ chapters: book(9), failOn: 1 });
  const ticket = await s.enqueueChapter('b', 0, 'v');
  await settle();
  assert.equal(ticket.next, null);
  assert.deepEqual(asked.map(([d]) => d), [0, 2, 3]);
});

test('a chapter added to a public story is made only within the first ones', async () => {
  for (const [depth, expected] of [[2, true], [3, false]]) {
    const { s } = service({ chapters: [] });
    s.prisma = { contribution: { findUnique: async () => ({ id: 'c', depth, textPlain: 'x', branchId: 'b', branch: { isDraft: false, story: { visibility: 'PUBLIC' } } }) } };
    assert.equal(await s.prerenderChapter('c'), expected);
  }
});

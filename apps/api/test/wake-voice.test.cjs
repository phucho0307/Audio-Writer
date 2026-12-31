const test = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { TtsService, WAKES_PER_WRITER_DAY, WAKES_PER_MONTH } = require('../dist/tts/tts.service');
const { MultiTtsDriver } = require('../dist/tts/multi-tts.driver');

function service({ user = { id: 'u1' }, asleep = true, redis } = {}) {
  const counts = new Map(); let woken = 0;
  const s = Object.create(TtsService.prototype);
  Object.assign(s, {
    logger: { warn() {} },
    driver: { canWake: () => asleep, wake: async () => { woken++; } },
    currentUser: { current: async () => { if (!user) throw new Error('401'); return user; } },
    redis: redis ?? { incrementWindow: async (k) => { counts.set(k, (counts.get(k) ?? 0) + 1); return counts.get(k); } },
  });
  return { s, counts, woken: () => woken, as: (id) => { user = { id }; } };
}

test('a member writing wakes the voice engine; a guest cannot', async () => {
  const a = service();
  assert.deepEqual(await a.s.wake(), { waking: true });
  assert.equal(a.woken(), 1);
  const guest = service({ user: null });
  await assert.rejects(guest.s.wake());
  assert.equal(guest.woken(), 0);
});

test('an engine that is already up is neither woken nor counted', async () => {
  const { s, counts, woken } = service({ asleep: false });
  assert.deepEqual(await s.wake(), { waking: false });
  assert.equal(woken(), 0);
  assert.equal(counts.size, 0);
});

test('one writer has a daily limit, and using it up does not stop the others', async () => {
  const { s, woken, as } = service();
  for (let i = 0; i < WAKES_PER_WRITER_DAY + 5; i++) await s.wake();
  assert.equal(woken(), WAKES_PER_WRITER_DAY);
  as('u2');
  assert.deepEqual(await s.wake(), { waking: true });
});

test('the whole site stops at the month limit', async () => {
  const { s, woken, as } = service();
  for (let i = 0; i < WAKES_PER_MONTH + 10; i++) { as(`u${i}`); await s.wake(); }
  assert.equal(woken(), WAKES_PER_MONTH);
});

test('without its counters it does not spend', async () => {
  const { s, woken } = service({ redis: { incrementWindow: async () => { throw new Error('down'); } } });
  assert.deepEqual(await s.wake(), { waking: false });
  assert.equal(woken(), 0);
});

test('several engines: only the one that sleeps is woken', async () => {
  let woken = 0;
  const edge = { name: 'edge' };
  const vieneu = { name: 'vieneu', canWake: () => true, wake: async () => { woken++; } };
  const multi = new MultiTtsDriver([edge, vieneu]);
  assert.equal(multi.canWake(), true);
  await multi.wake();
  assert.equal(woken, 1);
  assert.equal(new MultiTtsDriver([edge]).canWake(), false);
});

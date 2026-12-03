// Who is online, and how people are counted.
//
//   npx tsx --test test/presence.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PresenceService, vnDay, vnMidnight } = require('../src/presence/presence.module');

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function world(adminEmail = 'owner@x.vn') {
  const kv = new Map();
  const z = new Map();
  const counts = new Map();
  const client = {
    set: async (k, v) => (kv.has(k) ? null : (kv.set(k, v), 'OK')),
    del: async (...ks) => ks.forEach((k) => kv.delete(k)),
    zadd: async (_k, s, m) => void z.set(m, s),
    zrem: async (_k, m) => void z.delete(m),
    zremrangebyscore: async (_k, lo, hi) => { for (const [m, s] of z) if (s >= lo && s <= hi) z.delete(m); },
    zcard: async () => z.size,
  };
  const rows = new Map();
  const w = { me: null, rows, z, writes: 0 };
  const prisma = {
    visitor: {
      upsert: async ({ where, create, update }) => {
        w.writes += 1;
        const k = `${where.kind_id.kind}:${where.kind_id.id}`;
        rows.set(k, rows.has(k) ? { ...rows.get(k), ...update } : { claimed: false, ...create });
      },
    },
    $queryRaw: async () => [{ guests: 2, members: 3 }],
  };
  const redis = { client, incrementWindow: async (k) => { counts.set(k, (counts.get(k) ?? 0) + 1); return counts.get(k); } };
  const currentUser = { optional: async () => w.me, current: async () => w.me };
  w.svc = new PresenceService({ get: (k, d) => (k === 'ADMIN_EMAIL' ? adminEmail : d) }, prisma, redis, currentUser);
  return w;
}

test('a person beating all day is one online and one write', async () => {
  const w = world();
  for (let i = 0; i < 5; i++) {
    await w.svc.beat(uuid(1), 'ip');
    assert.equal(w.z.size, 1);
  }
  await w.svc.beat(uuid(2), 'ip');
  assert.equal(w.z.size, 2);
  assert.equal(w.writes, 2);
});

test('only admins receive the real online count', async () => {
  const w = world();
  assert.deepEqual(await w.svc.beat(uuid(1), 'ip'), { online: null });
  w.me = { id: uuid(9), role: 'USER' };
  assert.deepEqual(await w.svc.beat(uuid(2), 'ip'), { online: null });
  w.me = { id: uuid(10), role: 'ADMIN' };
  assert.deepEqual(await w.svc.beat(uuid(3), 'ip'), { online: 3 });
  w.me = null;
  assert.deepEqual(await w.svc.beat(uuid(1), 'ip'), { online: null });
});

test('silence takes a person offline', async () => {
  const w = world();
  await w.svc.beat(uuid(1), 'ip');
  w.z.set(`a:${uuid(1)}`, Date.now() - 15 * 60_000 - 1000);
  await w.svc.beat(uuid(2), 'ip');
  assert.equal(w.z.size, 1);
});

test('signing in moves a guest to the account, and back out does not count them again', async () => {
  const w = world();
  await w.svc.beat(uuid(1), 'ip');
  w.me = { id: uuid(9) };
  await w.svc.beat(uuid(1), 'ip');
  assert.equal(w.z.size, 1);
  assert.equal(w.rows.get(`ANON:${uuid(1)}`).claimed, true);
  assert.ok(w.rows.get(`USER:${uuid(9)}`));
  w.me = null;
  await w.svc.beat(uuid(1), 'ip');
  assert.equal(w.rows.get(`ANON:${uuid(1)}`).claimed, true);
});

test('one account on two devices is one person', async () => {
  const w = world();
  w.me = { id: uuid(9) };
  await w.svc.beat(uuid(1), 'ip');
  await w.svc.beat(uuid(2), 'ip');
  assert.equal(w.z.size, 1);
});

test('one network cannot inflate the count, and bots are not people', async () => {
  const w = world();
  for (let i = 0; i < 330; i++) await w.svc.beat(uuid(i), 'ip');
  await w.svc.beat(uuid(1), 'ip');
  assert.equal(w.z.size, 300);
  assert.equal(w.rows.size, 300);
  await w.svc.beat(uuid(500), 'ip2', 'Googlebot/2.1');
  assert.equal(w.rows.size, 300);
});

test('the table is for the owner: admin and the right address, or 404', async () => {
  const w = world();
  for (const me of [
    { role: 'USER', email: 'owner@x.vn' },
    { role: 'ADMIN', email: 'other@x.vn' },
  ]) {
    w.me = me;
    await assert.rejects(w.svc.totals(), (e) => e.getStatus() === 404);
  }
  w.me = { role: 'ADMIN', email: 'Owner@x.vn' };
  assert.deepEqual((await w.svc.totals()).all, { guests: 2, members: 3, total: 5 });
  const unset = world('');
  unset.me = { role: 'ADMIN', email: '' };
  await assert.rejects(unset.svc.totals(), (e) => e.getStatus() === 404);
});

test('days turn over at midnight in Vietnam', () => {
  const t = Date.parse('2026-12-02T17:30:00Z'); // 00:30 on the 3rd
  assert.equal(vnDay(t), '2026-12-03');
  assert.equal(vnMidnight(t).toISOString(), '2026-12-02T17:00:00.000Z');
});

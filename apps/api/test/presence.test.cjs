// Who is online, and how people are counted.
//
//   npx tsx --test test/presence.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PresenceService, vnDay, vnMidnight } = require('../src/presence/presence.module');

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function world(adminEmail = 'owner@x.vn') {
  const kv = new Map();
  // One map per Redis key, as Redis has it.
  const keyed = (all) => (k) => { if (!all.has(k)) all.set(k, new Map()); return all.get(k); };
  const sets = keyed(new Map());
  const hashes = keyed(new Map());
  const z = sets('presence:online');
  const guestVisits = [];
  const visits = [];
  const counts = new Map();
  const client = {
    set: async (k, v) => (kv.has(k) ? null : (kv.set(k, v), 'OK')),
    del: async (...ks) => ks.forEach((k) => kv.delete(k)),
    zadd: async (k, s, m) => void sets(k).set(m, s),
    zrem: async (k, m) => Number(sets(k).delete(m)),
    zscore: async (k, m) => { const v = sets(k).get(m); return v === undefined ? null : String(v); },
    zrangebyscore: async (k, lo, hi, ws) => {
      const top = hi === '+inf' ? Infinity : hi;
      const hits = [...sets(k)].filter(([, s]) => s >= lo && s <= top);
      return ws ? hits.flatMap(([m, s]) => [m, String(s)]) : hits.map(([m]) => m);
    },
    zrange: async (k, lo, hi, ws) => [...sets(k)].flatMap(([m, s]) => (ws ? [m, String(s)] : [m])),
    hset: async (k, f, v) => void hashes(k).set(f, v),
    hget: async (k, f) => hashes(k).get(f) ?? null,
    hdel: async (k, f) => void hashes(k).delete(f),
    hgetall: async (k) => Object.fromEntries(hashes(k)),
    zremrangebyscore: async (k, lo, hi) => { for (const [m, s] of sets(k)) if (s >= lo && s <= hi) sets(k).delete(m); },
    zcard: async (k) => sets(k).size,
  };
  const rows = new Map();
  const w = { me: null, rows, z, visits, guestVisits, writes: 0 };
  const prisma = {
    visitor: {
      findMany: async () => [],
      upsert: async ({ where, create, update }) => {
        w.writes += 1;
        const k = `${where.kind_id.kind}:${where.kind_id.id}`;
        rows.set(k, rows.has(k) ? { ...rows.get(k), ...update } : { claimed: false, ...create });
      },
    },
    $queryRaw: async () => [{ guests: 2, members: 3, guestsBack: 1, membersBack: 2 }],
    visit: {
      create: async ({ data }) => visits.push(data),
      findMany: async () => [...visits].reverse(),
    },
    guestVisit: {
      create: async ({ data }) => guestVisits.push(data),
      findMany: async () => [...guestVisits].reverse(),
    },
    user: { findMany: async ({ where }) => where.id.in.map((id) => ({ id, handle: `h${id.slice(-2)}`, displayName: 'N', role: 'USER' })) },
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
  w.z.set(`a:${uuid(1)}`, Date.now() - 3 * 60_000 - 1000);
  await w.svc.beat(uuid(2), 'ip');
  assert.equal(w.z.size, 1);
});

test('leaving takes a person offline at once, unless another tab or device is open', async () => {
  const w = world();
  const beat = (id, tab, leaving) => w.svc.beat(id, 'ip', '', false, tab, leaving);
  const online = async () => {
    const me = w.me;
    w.me = { id: uuid(99), role: 'ADMIN' };
    const r = await beat(uuid(99), 'ffffffff');
    w.me = me;
    return r.online - 1; // not counting the one who asks
  };
  await beat(uuid(1), 'aaaaaaaa');
  await beat(uuid(1), 'bbbbbbbb');
  assert.equal(await online(), 1);
  await beat(uuid(1), 'aaaaaaaa', true);
  assert.equal(await online(), 1);
  await beat(uuid(1), 'bbbbbbbb', true);
  assert.equal(await online(), 0);
  assert.equal(w.guestVisits.length, 0); // may still come back to the same visit
  await beat(uuid(1), 'aaaaaaaa');
  assert.equal(await online(), 1);

  w.me = { id: uuid(9) }; // an account on a phone and a computer
  await beat(uuid(2), 'cccccccc');
  await beat(uuid(3), 'dddddddd');
  assert.equal(await online(), 2);
  await beat(uuid(2), 'cccccccc', true);
  assert.equal(await online(), 2);
  await beat(uuid(3), 'dddddddd', true);
  assert.equal(await online(), 1);

  w.me = { id: uuid(99), role: 'ADMIN', email: 'owner@x.vn' };
  const seen = await w.svc.people();
  assert.deepEqual(seen.members.map((m) => m.user.handle), ['h99']);
  assert.equal(seen.guestList.length, 1);
  assert.equal(seen.history.find((v) => v.user.handle === 'h09').now, false);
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
  assert.deepEqual((await w.svc.totals()).all, { guests: 2, members: 3, total: 5, back: { guests: 1, members: 2, total: 3 } });
  const unset = world('');
  unset.me = { role: 'ADMIN', email: '' };
  await assert.rejects(unset.svc.totals(), (e) => e.getStatus() === 404);
});

test('days turn over at midnight in Vietnam', () => {
  const t = Date.parse('2026-12-02T17:30:00Z'); // 00:30 on the 3rd
  assert.equal(vnDay(t), '2026-12-03');
  assert.equal(vnMidnight(t).toISOString(), '2026-12-02T17:00:00.000Z');
});

test('time on the site becomes one visit, written once it goes quiet', async () => {
  const w = world();
  const realNow = Date.now;
  let t = Date.parse('2026-12-06T13:00:00Z');
  Date.now = () => t;
  try {
    w.me = { id: uuid(9) };
    for (let i = 0; i < 5; i++) { await w.svc.beat(uuid(1), 'ip'); t += 60_000; }
    assert.equal(w.visits.length, 0);
    w.me = { id: uuid(8) };
    await w.svc.beat(uuid(2), 'ip');
    w.me = { id: uuid(9), role: 'ADMIN', email: 'owner@x.vn' };
    let seen = await w.svc.people();
    assert.equal(seen.members.length, 2);
    assert.equal(seen.history.filter((v) => v.now).length, 2);
    assert.equal(new Date(seen.members.find((m) => m.user.handle === 'h09').since).toISOString(), '2026-12-06T13:00:00.000Z');

    t += 20 * 60_000; // both away
    w.me = { id: uuid(9) };
    await w.svc.beat(uuid(1), 'ip'); // back: the first visit closes, a new one opens
    assert.equal(w.visits.length, 2);
    const first = w.visits.find((v) => v.userId === uuid(9));
    assert.equal(first.startedAt.toISOString(), '2026-12-06T13:00:00.000Z');
    assert.equal(first.endedAt.toISOString(), '2026-12-06T13:04:00.000Z');
    w.me = { id: uuid(9), role: 'ADMIN', email: 'owner@x.vn' };
    seen = await w.svc.people();
    assert.equal(seen.members.length, 1);
    assert.equal(seen.history.length, 3);
    assert.equal(w.visits.length, 2); // closing again writes nothing twice
    w.me = { role: 'USER', email: 'owner@x.vn' };
    await assert.rejects(w.svc.people(), (e) => e.getStatus() === 404);
  } finally {
    Date.now = realNow;
  }
});

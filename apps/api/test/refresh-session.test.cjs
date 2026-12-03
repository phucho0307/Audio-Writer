// Staying signed in: tabs refreshing together, answers that never arrived -
// and that a copied cookie still ends the sign-in it came from, and only that.
//
//   npx tsx --test test/refresh-session.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TokenService } = require('../src/auth/token.service');

const USER = { id: 'u', handle: 'lan' };

function world() {
  const rows = [];
  let clock = Date.UTC(2026, 11, 3);
  const realNow = Date.now;
  const RealDate = Date;
  const matches = (r, w) =>
    Object.entries(w).every(([k, v]) => {
      if (k === 'OR') return v.some((x) => matches(r, x));
      if (v && typeof v === 'object' && !(v instanceof RealDate)) {
        if ('in' in v) return v.in.includes(r[k]);
        if ('gt' in v) return r[k] > v.gt;
      }
      return (r[k] ?? null) === v;
    });
  const session = {
    create: async ({ data }) => (rows.push({ id: `s${rows.length}`, revokedAt: null, rotatedFrom: null, familyId: null, createdAt: new RealDate(clock++), ...data }), rows.at(-1)),
    findUnique: async ({ where }) => { const r = rows.find((x) => matches(x, where)); return r ? { ...r, user: USER } : null; },
    findMany: async ({ where }) => rows.filter((r) => matches(r, where)).map((r) => ({ ...r })),
    count: async ({ where }) => rows.filter((r) => matches(r, where)).length,
    updateMany: async ({ where, data }) => { for (const r of rows) if (matches(r, where)) Object.assign(r, data, data.revokedAt ? { revokedAt: new RealDate(clock) } : {}); },
  };
  const prisma = { session, $transaction: async (ps) => Promise.all(ps) };
  const svc = new TokenService(prisma, { sign: () => 'jwt' }, { get: (_k, d) => d });
  svc.logger = { warn() {} };
  Date.now = () => clock;
  return {
    svc, rows,
    wait: (minutes) => (clock += minutes * 60_000),
    signIn: async () => (await svc.issue(USER, {})).refreshToken,
    use: async (t) => (await svc.rotate(t, {})).tokens.refreshToken,
    live: () => rows.filter((r) => !r.revokedAt).length,
    done: () => (Date.now = realNow),
  };
}

const code = (c) => (e) => e.getResponse().code === c;
const it = (name, fn) => test(name, async () => { const w = world(); try { await fn(w); } finally { w.done(); } });

it('a day of ordinary renewals', async (w) => {
  let t = await w.signIn();
  for (let i = 0; i < 96; i++) { w.wait(15); t = await w.use(t); }
  assert.equal(w.live(), 1);
});

it('two tabs at once: both stay in, whichever cookie is kept', async (w) => {
  const t = await w.signIn();
  w.wait(15);
  const [a, b] = await Promise.all([w.use(t), w.use(t)]);
  w.wait(15);
  await w.use(a);
  await w.use(b);
});

it('five tabs one after another with the same cookie', async (w) => {
  const t = await w.signIn();
  const got = [];
  for (let i = 0; i < 5; i++) got.push(await w.use(t));
  w.wait(15);
  for (const g of got) await w.use(g);
});

it('the answer was lost: the old cookie still works, even next week', async (w) => {
  const t = await w.signIn();
  w.wait(15);
  await w.use(t); // never received
  w.wait(7 * 24 * 60);
  const again = await w.use(t);
  w.wait(15);
  await w.use(again);
  assert.equal(w.live(), 1);
});

it('lost twice in a row', async (w) => {
  const t = await w.signIn();
  await w.use(t); w.wait(60);
  await w.use(t); w.wait(60);
  const ok = await w.use(t);
  w.wait(15);
  await w.use(ok);
});

it('a raced old cookie is refused without ending anything', async (w) => {
  const t = await w.signIn();
  const a = await w.use(t);
  const b = await w.use(a);
  await assert.rejects(w.use(t), code('REFRESH_STALE'));
  w.wait(15);
  await w.use(b);
});

it('stolen: an old cookie used later ends that sign-in, not the other device', async (w) => {
  const phone = await w.signIn();
  const t = await w.signIn();
  w.wait(15);
  const a = await w.use(t);
  w.wait(15);
  const b = await w.use(a);
  w.wait(15);
  await assert.rejects(w.use(t), code('REFRESH_REUSED'));
  await assert.rejects(w.use(b));
  await w.use(phone);
});

it('stolen: a thief with the last cookie is put out when the owner returns', async (w) => {
  const t = await w.signIn();
  w.wait(15);
  const owner = await w.use(t);
  w.wait(5);
  const thief = await w.use(t);
  w.wait(5);
  await assert.rejects(w.use(owner), code('REFRESH_REUSED'));
  await assert.rejects(w.use(thief));
  assert.equal(w.live(), 0);
});

it('signing out ends every tab of it, and nothing brings it back', async (w) => {
  const t = await w.signIn();
  const [a, b] = await Promise.all([w.use(t), w.use(t)]);
  await w.svc.revoke(a);
  await assert.rejects(w.use(b));
  await assert.rejects(w.use(t));
  w.wait(120);
  for (const x of [a, b, t]) await assert.rejects(w.use(x));
  assert.equal(w.live(), 0);
});

it('a password reset ends everything, old cookies included', async (w) => {
  const t = await w.signIn();
  w.wait(15);
  const a = await w.use(t);
  await w.svc.revokeAllFor('u');
  for (const x of [a, t]) await assert.rejects(w.use(x));
  w.wait(120);
  for (const x of [a, t]) await assert.rejects(w.use(x));
  assert.equal(w.live(), 0);
});

it('unknown and expired cookies', async (w) => {
  await assert.rejects(w.use('made-up'), code('INVALID_REFRESH'));
  const t = await w.signIn();
  w.wait(31 * 24 * 60);
  w.rows[0].expiresAt = new Date(0);
  await assert.rejects(w.use(t), code('REFRESH_EXPIRED'));
});

it('rows from before families: reuse ends them all, as before', async (w) => {
  const t = await w.signIn();
  const a = await w.use(t);
  w.rows[0].rotatedFrom = 'older';
  for (const r of w.rows) r.familyId = null;
  w.wait(15);
  await w.use(a);
  w.wait(15);
  await assert.rejects(w.use(t), code('REFRESH_REUSED'));
  assert.equal(w.live(), 0);
});

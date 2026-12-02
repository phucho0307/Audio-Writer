// Email sign-up: no account until the mailed code comes back.
//
//   npx tsx --test test/signup-code.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SignupService } = require('../src/auth/signup.service');
const { MailService } = require('../src/mail/mail.service');

function world({ mailOk = true } = {}) {
  const kv = new Map();
  const counts = new Map();
  const client = {
    get: async (k) => kv.get(k) ?? null,
    set: async (k, v) => void kv.set(k, v),
    del: async (k) => { kv.delete(k); counts.delete(k); },
    getdel: async (k) => { const v = kv.get(k) ?? null; kv.delete(k); return v; },
  };
  const redis = { client, incrementWindow: async (k) => { counts.set(k, (counts.get(k) ?? 0) + 1); return counts.get(k); } };
  const created = [];
  const auth = {
    prepareSignup: async (i) => ({ email: i.email, displayName: i.displayName, passwordHash: `hash:${i.password}` }),
    createAccount: async (p) => { created.push(p); return { id: 'u', ...p }; },
  };
  const sent = [];
  const mail = { send: async (m) => (sent.push(m), mailOk) };
  const code = (i = -1) => sent.at(i).subject.slice(0, 6);
  return { svc: new SignupService(auth, redis, mail), kv, created, sent, code };
}
const form = (password = 'mat-khau-dai') => ({ email: 'lan@example.com', password, displayName: 'Lan' });
const wrong = (c) => (c === '000000' ? '000001' : '000000');
const codeOf = (c) => (e) => e.getResponse().code === c;

test('the form alone creates nothing; the code does, once', async () => {
  const w = world();
  const { ticket } = await w.svc.start(form(), 'ip');
  assert.equal(w.created.length, 0);
  assert.ok(![...w.kv.values()].some((v) => v.includes(`"${w.code()}"`)), 'code not stored in the clear');
  await assert.rejects(w.svc.confirm(ticket, wrong(w.code())), codeOf('CODE_WRONG'));
  await w.svc.confirm(ticket, w.code());
  assert.equal(w.created.length, 1);
  await assert.rejects(w.svc.confirm(ticket, w.code()), codeOf('SIGNUP_EXPIRED'));
});

test('five wrong guesses end it, even for the right code', async () => {
  const w = world();
  const { ticket } = await w.svc.start(form(), 'ip');
  for (let i = 0; i < 5; i++) await assert.rejects(w.svc.confirm(ticket, wrong(w.code())));
  await assert.rejects(w.svc.confirm(ticket, w.code()), codeOf('SIGNUP_EXPIRED'));
  assert.equal(w.created.length, 0);
});

test("an attacker's later sign-up for the same address cannot be confirmed by its owner", async () => {
  const w = world();
  const owner = await w.svc.start(form('cua-chu'), 'ip');
  const ownersCode = w.code();
  await w.svc.start(form('cua-ke-xau'), 'ip2');
  if (w.code() !== ownersCode) await assert.rejects(w.svc.confirm(owner.ticket, w.code()), codeOf('CODE_WRONG'));
  await w.svc.confirm(owner.ticket, ownersCode);
  assert.equal(w.created[0].passwordHash, 'hash:cua-chu');
});

test('a new code replaces the old one, and only so many are sent', async () => {
  const w = world();
  const { ticket } = await w.svc.start(form(), 'ip');
  const first = w.code();
  await w.svc.resend(ticket, 'ip');
  if (w.code() !== first) await assert.rejects(w.svc.confirm(ticket, first), codeOf('CODE_WRONG'));
  for (let i = 0; i < 3; i++) await w.svc.resend(ticket, 'ip');
  await assert.rejects(w.svc.resend(ticket, 'ip'), codeOf('MAIL_LIMIT'));
});

test('mail that cannot go out says so', async () => {
  await assert.rejects(world({ mailOk: false }).svc.start(form(), 'ip'), codeOf('MAIL_FAILED'));
});

test('with a Resend key, a failure never falls back to the personal Gmail', async () => {
  const env = { RESEND_API_KEY: 'test', SMTP_URL: 'smtp://localhost:1', MAIL_FROM: 'x@nhipbut.com' };
  const svc = new MailService({ get: (k, d) => env[k] ?? d });
  let smtp = 0;
  svc.viaSmtp = async () => { smtp += 1; return true; };
  svc.viaResend = async () => false;
  assert.equal(await svc.send({ to: 'a@b.c', subject: 's', text: 't', html: 'h' }), false);
  assert.equal(smtp, 0);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { VieneuTtsDriver, HOUSE_VOICE } = require('../dist/tts/vieneu-tts.driver');

const PCM = Buffer.alloc(48_000, 1); // one second
const serve = async (handler) => {
  const s = http.createServer(async (req, res) => {
    const body = []; for await (const c of req) body.push(c);
    handler(req, res, Buffer.concat(body).toString('utf-8'));
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${s.address().port}`, close: () => { s.closeAllConnections(); s.close(); } };
};
/** The server's own sidecar: submit, then collect. */
const sidecar = (jobs) => serve((req, res, body) => {
  if (req.method === 'POST') { jobs.push(body); res.writeHead(202, { 'content-type': 'application/json' }).end('{"id":"j"}'); }
  else if (req.method === 'DELETE') res.end('{}');
  else res.writeHead(200, { 'x-sample-rate': '24000' }).end(PCM);
});
const HEALTH = { ok: true, voices: ['Trúc Ly'], fingerprint: 'vieneu:v3turbo:3.8.4', sampleRate: 24000 };
const good = { 'x-sample-rate': '24000', 'x-pcm-bytes': String(PCM.length) };

test('a chapter goes to the GPU whole, with the key, and the server is left alone', async () => {
  const jobs = []; const asked = [];
  const cpu = await sidecar(jobs);
  const gpu = await serve((req, res, body) => { asked.push({ url: req.url, key: req.headers['modal-key'], secret: req.headers['modal-secret'], body }); res.writeHead(200, good).end(PCM); });
  const d = new VieneuTtsDriver(cpu.url, 5000, { url: gpu.url, key: 'k', secret: 's' }); d.health = HEALTH;
  const text = 'Một.\n\n'.repeat(900);
  const out = await d.speak(text, HOUSE_VOICE);
  assert.equal(out.durationMs, 1000);
  assert.equal(out.provider, 'vieneu');
  assert.equal(asked.length, 1);
  assert.equal(asked[0].body, text);
  assert.equal(decodeURIComponent(asked[0].url.split('voice=')[1].replace(/\+/g, ' ')), 'Trúc Ly');
  assert.deepEqual([asked[0].key, asked[0].secret], ['k', 's']);
  assert.equal(jobs.length, 0);
  cpu.close(); gpu.close();
});

for (const [why, answer] of [
  ['the budget is spent', (res) => res.writeHead(429).end('workspace budget reached')],
  ['the audio arrives cut short', (res) => res.writeHead(200, { ...good, 'x-pcm-bytes': '999999' }).end(PCM)],
]) {
  test(`when ${why}, this server speaks instead and the GPU is not asked again at once`, async () => {
    const jobs = []; let asked = 0;
    const cpu = await sidecar(jobs);
    const gpu = await serve((_q, res) => { asked++; answer(res); });
    const d = new VieneuTtsDriver(cpu.url, 5000, { url: gpu.url, key: 'k', secret: 's' }); d.health = HEALTH;
    assert.equal((await d.speak('Xin chào.', HOUSE_VOICE)).durationMs, 1000);
    await d.speak('Xin chào.', HOUSE_VOICE);
    assert.equal(asked, 1);
    assert.equal(jobs.length, 2);
    cpu.close(); gpu.close();
  });
}

test('the voice is offered while either of them works, and both name a clip the same', () => {
  const gpu = { url: 'http://nowhere', key: 'k', secret: 's' };
  const only = new VieneuTtsDriver('http://nowhere', 5000, gpu);
  assert.equal(only.isConfigured(), true);
  const both = new VieneuTtsDriver('http://nowhere', 5000, gpu); both.health = HEALTH;
  assert.equal(only.fingerprint, both.fingerprint);
  only.gpuRestsUntil = Date.now() + 1000;
  assert.equal(only.isConfigured(), false);
  assert.equal(new VieneuTtsDriver('http://nowhere').isConfigured(), false);
});

test('waking sends the GPU an empty request, once, and not while it is already busy', async () => {
  const asked = []; let release;
  const held = new Promise((r) => { release = r; });
  const gpu = await serve(async (req, res, body) => {
    asked.push({ key: req.headers['modal-key'], body });
    await held;
    if (body) res.writeHead(200, good).end(PCM); else res.writeHead(400).end('no text');
  });
  const d = new VieneuTtsDriver('http://nowhere', 5000, { url: gpu.url, key: 'k', secret: 's' });
  const first = d.wake();
  assert.equal(d.canWake(), false);
  await d.wake();
  release(); await first;
  assert.deepEqual(asked, [{ key: 'k', body: '' }]);
  assert.equal(d.canWake(), true);
  const speaking = d.speak('Xin chào.', HOUSE_VOICE);
  assert.equal(d.canWake(), false);
  await d.wake(); await speaking;
  assert.equal(asked.length, 2);
  assert.equal(d.canWake(), true);
  gpu.close();
});

test('a wake that fails is quiet, and the next chapter still tries the GPU', async () => {
  const gpu = await serve((_q, res, body) => (body ? res.writeHead(200, good).end(PCM) : res.writeHead(500).end('x')));
  const d = new VieneuTtsDriver('http://nowhere', 5000, { url: gpu.url, key: 'k', secret: 's' });
  await d.wake();
  assert.equal((await d.speak('Xin chào.', HOUSE_VOICE)).durationMs, 1000);
  gpu.close();
  await d.wake(); // nobody there any more
  assert.equal(d.canWake(), true);
});

test('nothing to wake without a GPU, or while it is resting after a failure', async () => {
  assert.equal(new VieneuTtsDriver('http://nowhere').canWake(), false);
  const d = new VieneuTtsDriver('http://nowhere', 5000, { url: 'http://nowhere', key: 'k', secret: 's' });
  d.gpuRestsUntil = Date.now() + 1000;
  assert.equal(d.canWake(), false);
});

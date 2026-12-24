const test = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { TtsService } = require('../dist/tts/tts.service');
const { MultiTtsDriver } = require('../dist/tts/multi-tts.driver');
const { VieneuTtsDriver, HOUSE_VOICE } = require('../dist/tts/vieneu-tts.driver');

const EDGE = 'edge:vi-VN-HoaiMyNeural';
const drivers = (up) => {
  const house = new VieneuTtsDriver('http://nowhere');
  house.health = up ? { ok: true, voices: ['Trúc Ly'], fingerprint: 'f', sampleRate: 24000 } : null;
  const edge = { name: 'edge', defaultVoice: EDGE, voices: [{ id: EDGE, label: 'x' }], isConfigured: () => true, fingerprint: 'e' };
  return new MultiTtsDriver([house, edge]);
};

test('Trúc Ly is the only voice offered; Edge stands in while its engine is down', () => {
  assert.deepEqual(drivers(true).voices.map((v) => v.id), [HOUSE_VOICE]);
  assert.equal(drivers(true).defaultVoice, HOUSE_VOICE);
  assert.deepEqual(drivers(false).voices.map((v) => v.id), [EDGE]);
});

test('audio already made in the house voice is heard whichever voice is asked for', async () => {
  const s = Object.create(TtsService.prototype);
  const rows = [
    { contributionId: 'a', voice: HOUSE_VOICE, url: 'house-a' },
    { contributionId: 'a', voice: EDGE, url: 'edge-a' },
    { contributionId: 'b', voice: EDGE, url: 'edge-b' },
  ];
  const pick = ({ where }) => rows.filter((r) => where.voice.in.includes(r.voice));
  Object.assign(s, {
    driver: drivers(false),
    stories: { readBranch: async () => ({ contributions: ['a', 'b', 'c'].map((id, depth) => ({ id, depth, textPlain: 'x' })) }) },
    prisma: { audioClip: { findMany: async (q) => pick(q), findFirst: async (q) => pick(q).find((r) => r.contributionId === q.where.contributionId) ?? null } },
  });
  assert.deepEqual((await s.list('br', EDGE)).map((c) => c.url), ['house-a', 'edge-b', null]);
  const ticket = await s.enqueueOne('br', { id: 'a', textPlain: 'x' }, 'vieneu:ngoc-huyen', 2);
  assert.equal(ticket.cached, true);
  assert.equal(ticket.url, 'house-a');
});

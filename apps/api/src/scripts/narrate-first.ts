/**
 * Make the house voice for the first three chapters of the public stories
 * people actually open, on this machine, straight into R2 and the live
 * database. The rest are made by the server when somebody presses play.
 *
 *   tools/vieneu/narrate-first.cmd          (starts the voice engine too)
 *   npx tsx src/scripts/narrate-first.ts    (engine already on VIENEU_URL)
 *
 *   --dry            say what is missing and stop
 *   --replace-edge   for every clip made, delete one Edge clip of a chapter
 *                    that has the house voice, file included (not undoable)
 *
 * Not through the queue: the server's one voice engine is slower than this
 * laptop, and a chapter it is busy with is a wait for whoever just pressed
 * play. No render_jobs rows either, or the server's sweeper would find them
 * without a job and queue them there.
 *
 * Safe to stop at any time and run again: it always works from what is
 * missing now, and leaves alone what the server is already making.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { config as dotenv } from 'dotenv';
import { R2Storage } from '../storage/r2.storage';
import { StorageFullError } from '../storage/storage-driver';
import { AudioEncoder } from '../tts/audio-encoder';
import { clipHash } from '../tts/clip-hash';
import { VieneuTtsDriver } from '../tts/vieneu-tts.driver';

dotenv({ path: resolve(__dirname, '../../../../.env'), quiet: true });

const FIRST = 3;
/**
 * Views that count as "people open this". A robot once walked every story, so
 * a handful of views means nothing.
 */
const MIN_VIEWS = 12;
const DRY = process.argv.includes('--dry');
const REPLACE_EDGE = process.argv.includes('--replace-edge');
/** What this has made and deleted, so "one for one" holds across restarts. */
const LOG = join(homedir(), '.nhipbut', 'narrate-first.jsonl');

const db = new PrismaClient();
const config = new ConfigService();
const voiceDriver = new VieneuTtsDriver(process.env.VIENEU_URL || 'http://127.0.0.1:5063');
const VOICE = voiceDriver.defaultVoice;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (s: string) => console.log(`${new Date().toLocaleTimeString('vi-VN')}  ${s}`);

function log(entry: { made: string } | { dropped: string }) {
  mkdirSync(join(LOG, '..'), { recursive: true });
  appendFileSync(LOG, JSON.stringify({ ...entry, at: new Date().toISOString() }) + '\n');
}

/** Clips made here that no Edge clip has been deleted for yet. */
function owed(): number {
  if (!existsSync(LOG)) return 0;
  const lines = readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return lines.filter((l) => l.made).length - lines.filter((l) => l.dropped).length;
}

interface Todo {
  id: string;
  title: string;
  depth: number;
  chars: number;
}

/**
 * Stories a signed-in reader has a place in first, then every chapter 1, every chapter 2,
 * every chapter 3. Without the words: this is read before every chapter, and
 * all of them together are 9 MB.
 */
function missing(): Promise<Todo[]> {
  return db.$queryRaw<Todo[]>`
    select c.id, s.title, c.depth, length(c."textPlain") as chars
    from contributions c
    join branches b on b.id = c."branchId"
    join stories s on s.id = b."storyId"
    where s.visibility = 'PUBLIC' and not b."isDraft" and c.depth < ${FIRST}
      and length(trim(c."textPlain")) > 0
      and (s."viewCount" >= ${MIN_VIEWS} or exists (select 1 from reading_progress r where r."storyId" = s.id))
      and not exists (select 1 from audio_clips a where a."contributionId" = c.id and a.voice = ${VOICE})
      and not exists (select 1 from render_jobs j
        where j."contributionId" = c.id and j.voice = ${VOICE} and j.status in ('QUEUED', 'RUNNING'))
    order by exists (select 1 from reading_progress r where r."storyId" = s.id) desc,
      c.depth, s."viewCount" desc, c.id`;
}

async function make(id: string, storage: R2Storage, encoder: AudioEncoder): Promise<number> {
  const read = () => db.contribution.findUnique({ where: { id }, select: { textPlain: true } });
  const text = (await read())?.textPlain;
  if (!text) return 0;
  const hash = clipHash(voiceDriver.fingerprint, VOICE, text);
  const where = { contributionId_voice: { contributionId: id, voice: VOICE } };
  // A listener may have had the server make it since the list was read.
  if (await db.audioClip.findUnique({ where })) return 0;

  const same = await db.audioClip.findFirst({ where: { contentHash: hash }, orderBy: { createdAt: 'desc' } });
  let clip: { url: string; durationMs: number | null; bytes: number | null; provider: string };
  if (same) clip = same;
  else {
    if (!(await storage.hasRoom())) throw new StorageFullError('R2 is at its budget');
    const speech = await voiceDriver.speak(text, VOICE);
    const encoded = await encoder.encode(speech.wav);
    const stored = await storage.put(`${hash}.${encoded.ext}`, encoded.body, encoded.contentType);
    clip = { url: stored.url, bytes: stored.bytes, durationMs: speech.durationMs, provider: speech.provider };
  }

  // The words may have been edited while they were being read.
  if ((await read())?.textPlain !== text) return 0;
  const { url, durationMs, bytes, provider } = clip;
  const added = await db.audioClip.createMany({
    data: [{ contributionId: id, voice: VOICE, provider, url, durationMs, bytes, contentHash: hash }],
    skipDuplicates: true,
  });
  if (!added.count) return 0;
  log({ made: id });
  return durationMs ?? 0;
}

/** One Edge clip nobody needs: its chapter has the house voice. The row first, then the file if no other row uses it. */
async function dropOneEdge(s3: S3Client): Promise<boolean> {
  const [edge] = await db.$queryRaw<{ id: string; url: string }[]>`
    select e.id, e.url from audio_clips e
    where e.voice like 'edge:%'
      and exists (select 1 from audio_clips a where a."contributionId" = e."contributionId" and a.voice = ${VOICE})
    order by e.bytes desc nulls last limit 1`;
  if (!edge) return false;
  const base = (process.env.R2_PUBLIC_BASE ?? '').replace(/\/+$/, '') + '/';
  await db.audioClip.delete({ where: { id: edge.id } });
  log({ dropped: edge.id });
  if (edge.url.startsWith(base) && !(await db.audioClip.count({ where: { url: edge.url } }))) {
    await s3.send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET!, Key: decodeURIComponent(edge.url.slice(base.length)) }));
  }
  return true;
}

async function main() {
  const first = await missing();
  const chars = first.reduce((n, t) => n + t.chars, 0);
  say(`${first.length} chapters to make, about ${Math.round(chars / 19.7 / 3600)} hours of audio, ${((chars / 19.7) * 4070 / 1e9).toFixed(2)} GB`);
  say(`Edge clips still to delete for the ones already made: ${owed()}${REPLACE_EDGE ? '' : ' (off: no --replace-edge)'}`);
  if (DRY) return;

  await voiceDriver.init();
  const storage = new R2Storage(config);
  const encoder = new AudioEncoder(config);
  if (!encoder.available) throw new Error('no ffmpeg: this would upload uncompressed WAV');
  const s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID!, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY! },
  });

  const failures = new Map<string, number>();
  let made = 0;
  for (;;) {
    try {
      // Before making more, so the space is there.
      while (REPLACE_EDGE && owed() > 0 && (await dropOneEdge(s3)));
      const todo = (await missing()).filter((t) => (failures.get(t.id) ?? 0) < 3);
      if (!todo.length) break;
      const next = todo[0];
      const started = Date.now();
      try {
        const ms = await make(next.id, storage, encoder);
        if (ms) say(`${++made} made, ${todo.length - 1} left: ${next.title} ch.${next.depth + 1} (${Math.round(ms / 1000)}s of audio in ${Math.round((Date.now() - started) / 1000)}s)`);
      } catch (err) {
        if (err instanceof StorageFullError) throw err;
        // The engine or the network being away is not the chapter's fault.
        if (voiceDriver.isConfigured()) failures.set(next.id, (failures.get(next.id) ?? 0) + 1);
        throw err;
      }
    } catch (err) {
      if (err instanceof StorageFullError) throw err;
      say(`trying again in 30s: ${(err as Error).message.trim().split('\n').pop()}`);
      await sleep(30_000);
    }
  }
  say(`done: ${made} made; ${failures.size} chapters had trouble`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect().then(() => process.exit()));

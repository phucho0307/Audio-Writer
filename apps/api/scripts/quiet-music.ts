/**
 * iPhone copies of the background music, already turned down.
 *
 *   npx dotenv -e ../../.env -- tsx scripts/quiet-music.ts [--dry-run] [--only=<track id>]
 *
 * iPhone ignores a page's volume setting, so the file itself has to be quiet.
 * One copy per track at its level in apps/web/lib/background-music.ts: 15%, or
 * its own entry in TRACK_LEVELS. Covers the built-in tracks and the ones
 * registered in the database. Run again after adding a track or changing a
 * level. Writes go through R2Storage, so the R2_MAX_BYTES budget applies.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import ffmpeg from 'ffmpeg-static';
import { R2Storage } from '../src/storage/r2.storage';

const SOURCE = join(__dirname, '../../web/lib/background-music.ts');
const env = { get: (k: string, d?: string) => process.env[k] ?? d } as never;

async function main() {
  const dry = process.argv.includes('--dry-run');
  const list = readFileSync(SOURCE, 'utf8');
  const ceiling = Number(list.match(/MUSIC_CEILING = ([\d.]+)/)?.[1]);
  if (!ceiling) throw new Error('no music level found');
  const levels = new Map([...list.matchAll(/^ {2}'([\w-]{11})': ([\d.]+),/gm)].map((m) => [m[1], Number(m[2])]));
  const tracks = [...list.matchAll(/id: ["']([\w-]{11})["'].*?url: ["'](https:[^"']+)["']/g)].map((m) => ({ id: m[1], url: m[2] }));
  if (!tracks.length) throw new Error('no tracks found');
  const prisma = new PrismaClient();
  for (const t of await prisma.backgroundMusicTrack.findMany()) if (t.url) tracks.push({ id: t.id, url: t.url });
  await prisma.$disconnect();
  const r2 = new R2Storage(env);
  const dir = mkdtempSync(join(tmpdir(), 'quiet-'));
  let total = 0;
  let made = 0;
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
  for (const { id, url } of tracks) {
    if (only && only !== id) continue;
    const level = levels.get(id) ?? ceiling;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${id}: ${res.status}`);
    const from = join(dir, `${id}.in`);
    const to = join(dir, `${id}.m4a`);
    writeFileSync(from, Buffer.from(await res.arrayBuffer()));
    const out = spawnSync(
      ffmpeg as unknown as string,
      ['-v', 'error', '-y', '-i', from, '-vn', '-map_metadata', '-1', '-af', `volume=${level}`, '-ac', '2', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', to],
      { encoding: 'utf8' },
    );
    if (out.status !== 0) throw new Error(`${id}: ${out.stderr || out.error || out.signal || out.status}`);
    const body = readFileSync(to);
    total += body.length;
    made += 1;
    if (!dry) await r2.put(`background-music/quiet-${Math.round(level * 100)}/${id}.m4a`, body, 'audio/mp4');
    console.log(id, `${Math.round(level * 100)}%`, `${(body.length / 1e6).toFixed(1)} MB`);
  }
  rmSync(dir, { recursive: true, force: true });
  console.log(`${dry ? 'would upload' : 'uploaded'} ${made} files, ${(total / 1e6).toFixed(1)} MB`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

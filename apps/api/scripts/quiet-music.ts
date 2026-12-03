/**
 * iPhone copies of the background music, already turned down.
 *
 *   npx dotenv -e ../../.env -- tsx scripts/quiet-music.ts [--dry-run] [--only=<track id>]
 *
 * iPhone ignores a page's volume setting, so the file itself has to be quiet.
 * One copy per track at 15% (MUSIC_CEILING in apps/web/lib/background-music.ts;
 * keep the two the same). Run again after adding a track. Writes go through
 * R2Storage, so the R2_MAX_BYTES budget applies.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { R2Storage } from '../src/storage/r2.storage';

const LEVEL = 0.15;
const SOURCE = join(__dirname, '../../web/lib/background-music.ts');
const env = { get: (k: string, d?: string) => process.env[k] ?? d } as never;

async function main() {
  const dry = process.argv.includes('--dry-run');
  const list = readFileSync(SOURCE, 'utf8');
  const tracks = [...list.matchAll(/id: ["']([\w-]{11})["'].*?url: ["'](https:[^"']+)["']/g)];
  if (!tracks.length) throw new Error('no tracks found');
  const r2 = new R2Storage(env);
  const dir = mkdtempSync(join(tmpdir(), 'quiet-'));
  let total = 0;
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
  for (const [, id, url] of tracks) {
    if (only && only !== id) continue;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${id}: ${res.status}`);
    const from = join(dir, `${id}.in`);
    const to = join(dir, `${id}.m4a`);
    writeFileSync(from, Buffer.from(await res.arrayBuffer()));
    const out = spawnSync(
      ffmpeg as unknown as string,
      ['-v', 'error', '-y', '-i', from, '-vn', '-map_metadata', '-1', '-af', `volume=${LEVEL}`, '-ac', '2', '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', to],
      { encoding: 'utf8' },
    );
    if (out.status !== 0) throw new Error(`${id}: ${out.stderr || out.error || out.signal || out.status}`);
    const body = readFileSync(to);
    total += body.length;
    if (!dry) await r2.put(`background-music/quiet-15/${id}.m4a`, body, 'audio/mp4');
    console.log(id, `${(body.length / 1e6).toFixed(1)} MB`);
  }
  rmSync(dir, { recursive: true, force: true });
  console.log(`${dry ? 'would upload' : 'uploaded'} ${tracks.length} files, ${(total / 1e6).toFixed(1)} MB`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

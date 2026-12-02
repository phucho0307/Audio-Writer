/**
 * A track turned down in the file itself, for iPhone.
 *
 * iPhone ignores `audio.volume`, and Web Audio, the usual way round that, is
 * stopped when the screen locks. A plain audio element keeps playing there, so
 * the quietness is put into the samples: decode the track, scale it, and hand
 * back a WAV the element plays at full volume.
 *
 * Mono at 22 kHz: it sits under a voice at 15%, and a five-minute song is then
 * about 13 MB of memory instead of 100.
 */
const RATE = 22_050;

/** The last track decoded. One is enough: there is one player. */
let held: { url: string; samples: Promise<Int16Array> } | null = null;

export function decodeTrack(url: string): Promise<Int16Array> {
  if (held?.url === url) return held.samples;
  const samples = (async () => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`music ${res.status}`);
    const buf = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await res.arrayBuffer());
    const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
    const out = new Int16Array(buf.length);
    for (let i = 0; i < out.length; i++) {
      let v = 0;
      for (const ch of chans) v += ch[i];
      out[i] = Math.max(-1, Math.min(1, v / chans.length)) * 32767;
    }
    return out;
  })();
  const mine = { url, samples };
  held = mine;
  // A failed download must not be remembered as the track.
  samples.catch(() => {
    if (held === mine) held = null;
  });
  return samples;
}

/** The samples at `level` (0..1), as a WAV. */
export function wavAt(samples: Int16Array, level: number): Blob {
  const bytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + bytes);
  const v = new DataView(buf);
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  v.setUint32(4, 36 + bytes, true);
  text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, 'data');
  v.setUint32(40, bytes, true);
  const out = new Int16Array(buf, 44);
  for (let i = 0; i < out.length; i++) out[i] = samples[i] * level;
  return new Blob([buf], { type: 'audio/wav' });
}

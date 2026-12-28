'use client';

import { chooseTrack, setMusicOn, useMusicChoice } from '@/lib/background-music';

/**
 * Music under the voice, in the player's settings: a switch and the
 * track; the level follows the voice. On by default; the switch is how a listener who wants only the
 * voice turns it off, and the track they had stays selected for later.
 * A list rather than chips for the track: there are too many to lay out.
 */
export default function MusicPicker() {
  const { options, chosen, on } = useMusicChoice();

  return (
    <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 text-[12.5px] text-[var(--color-muted)]">
      <span className="flex items-center gap-1.5">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M9 18V5l11-2v13" />
          <circle cx="6" cy="18" r="3" fill="currentColor" stroke="none" />
          <circle cx="17" cy="16" r="3" fill="currentColor" stroke="none" />
        </svg>
        Nhạc nền
      </span>

      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={on ? 'Tắt nhạc nền' : 'Bật nhạc nền'}
        onClick={() => setMusicOn(!on)}
        className={`relative h-[18px] w-[32px] flex-none rounded-full transition-colors ${
          on ? 'bg-[var(--color-accent)]' : 'bg-[var(--color-line-strong)]'
        }`}
      >
        <span
          className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-[left] ${
            on ? 'left-[16px]' : 'left-[2px]'
          }`}
        />
      </button>

      <select
        id="music-track"
        aria-label="Bài nhạc nền"
        value={chosen.id}
        onChange={(e) => {
          chooseTrack(e.target.value);
          // Picking a track is asking to hear it.
          if (!on) setMusicOn(true);
        }}
        className={`min-w-0 max-w-full cursor-pointer rounded-full border bg-[var(--color-ground)] px-3 py-1 text-[12px] outline-none transition-colors focus-visible:border-[var(--color-accent)] ${
          on
            ? 'border-[var(--color-accent)] text-[var(--color-accent)]'
            : 'border-[var(--color-line-strong)] text-[var(--color-faint)]'
        }`}
      >
        {options.map((t) => (
          <option key={t.id} value={t.id} disabled={!t.url}>
            {t.title}{t.url ? '' : ' (chờ file audio)'}
          </option>
        ))}
      </select>
    </div>
  );
}

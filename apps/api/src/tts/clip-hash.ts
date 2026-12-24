import { createHash } from 'node:crypto';

/** The name of a clip: what made it, the voice, and the words. Shared with scripts/narrate-first.ts. */
export function clipHash(fingerprint: string, voice: string, textPlain: string): string {
  return createHash('sha256').update(`${fingerprint}\u0000${voice}\u0000${textPlain}`).digest('hex');
}

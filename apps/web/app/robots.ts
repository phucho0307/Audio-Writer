import type { MetadataRoute } from 'next';

/**
 * A request, not a lock: polite robots obey it, the rest do not.
 *
 * Search engines stay welcome, and so do the fetchers behind link previews
 * (Facebook, Zalo). Left out on purpose: OAI-SearchBot and PerplexityBot,
 * which send readers here like a search engine does.
 */
const COLLECTORS = [
  // Gather text to train AI. Google-Extended and Applebot-Extended are only
  // about that: Google and Apple search are unaffected.
  'GPTBot', 'ClaudeBot', 'anthropic-ai', 'CCBot', 'Google-Extended', 'Applebot-Extended', 'Bytespider',
  'Amazonbot', 'meta-externalagent', 'cohere-ai', 'Diffbot', 'ImagesiftBot', 'omgili',
  // Measure sites to sell the numbers.
  'AhrefsBot', 'SemrushBot', 'MJ12bot', 'DotBot', 'DataForSeoBot', 'BLEXBot', 'PetalBot',
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      // Personal pages; nothing in them for a search result.
      { userAgent: '*', allow: '/', disallow: ['/cai-dat', '/cua-toi', '/stories/', '/dat-lai-mat-khau', '/xac-minh'] },
      { userAgent: COLLECTORS, disallow: '/' },
    ],
  };
}

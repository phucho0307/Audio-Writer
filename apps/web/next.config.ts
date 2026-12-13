import type { NextConfig } from 'next';
import path from 'node:path';

const config: NextConfig = {
  reactStrictMode: true,
  // No "X-Powered-By: Next.js": it tells a scanner which exploits to try first.
  poweredByHeader: false,
  // `next build` also writes a self-contained server (.next/standalone) with
  // only the node_modules it imports - what the production image runs.
  output: 'standalone',
  // There is a stray package-lock.json in the Windows home directory. Without
  // this, Next infers that as the workspace root and warns on every start.
  outputFileTracingRoot: path.join(__dirname, '../../'),
  // Story pages must render on the server to be crawlable - that is the whole
  // organic-growth bet. Keep an eye on anything that forces a page to 'use client'.
  /**
   * Keep webpack's cache in memory during development.
   *
   * The default filesystem cache serialises the whole module graph into pack
   * files, and that allocation is what fails on this machine once the editor
   * (TipTap, ProseMirror, Yjs) joins the graph: `RangeError: Array buffer
   * allocation failed`, taking the dev server with it. The cache only makes a
   * restart faster; an in-memory one costs a slower cold start and nothing
   * else. Production builds are untouched.
   */
  webpack(config, { dev }) {
    if (dev) config.cache = { type: 'memory' };
    return config;
  },

  // Font files never change under the same name.
  async headers() {
    return [
      {
        source: '/fonts/:file*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },

  // A short address for the confession shelf, easy to say and to share.
  async redirects() {
    return [
      { source: '/tam-su', destination: '/kham-pha?ke=tam-su', permanent: false },
      // Pages that are gone (13/12/2026): old links land somewhere useful.
      { source: '/tac-pham/:path*', destination: '/kham-pha', permanent: false },
      { source: '/premium', destination: '/', permanent: false },
    ];
  },

  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${process.env.API_URL ?? 'http://localhost:4000'}/api/:path*`,
      },
    ];
  },
};

export default config;

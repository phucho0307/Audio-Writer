import { BRAND } from './brand';

/**
 * The site's own address, for links that leave it.
 *
 * SITE_URL is only there when the server runs. Pages made at build time never
 * see it, so the real address is the fallback: a shared link has to work.
 */
export const SITE = (process.env.SITE_URL ?? 'https://nhipbut.com').replace(/\/+$/, '');

/**
 * The picture beside a shared link, when the page has none of its own.
 *
 * Without one, chat apps take the first picture they find on the page, which
 * was some story's cover. The logo sits in the middle square, so apps that
 * crop to a square keep all of it. Apps remember a picture by its address:
 * a new one needs a new file name.
 */
export const SHARE_IMAGE = { url: '/share-logo.jpg', width: 1200, height: 630, alt: BRAND };

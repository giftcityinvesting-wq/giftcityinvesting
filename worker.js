// Entry point when the site is deployed as a Cloudflare Worker (wrangler.jsonc).
// Cloudflare Pages ignores this file and uses the functions/ folder instead.
import { handleShare } from './lib/share.js';
import { onRequest as sitemap } from './functions/sitemap.xml.js';
import { onRequest as robots } from './functions/robots.txt.js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/sitemap.xml') return sitemap({ request, env });
    if (pathname === '/robots.txt') return robots({ request, env });
    return handleShare(request, env, () => env.ASSETS.fetch(request));
  },
};

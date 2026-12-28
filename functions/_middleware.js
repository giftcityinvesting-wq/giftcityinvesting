// Cloudflare Pages Function: runs on every request.
// Writes the link preview (title, picture, "Brought to you by ...") for shared items. See lib/share.js.
import { handleShare } from '../lib/share.js';

export async function onRequest(context) {
  return handleShare(context.request, context.env, () => context.next());
}

// Share links and link previews.
// WhatsApp, LinkedIn etc. do not run JavaScript, so the preview for a shared item has to be written
// into the page on the server. Used by functions/_middleware.js (Cloudflare Pages) and worker.js (Cloudflare Workers).

const TABS = ['Settings', 'Funds', 'Presentations', 'Insights'];
const HEADING = { Settings: 'key', Funds: 'id', Presentations: 'title', Insights: 'title' };

function parseCSV(t) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cur); cur = ''; rows.push(row); row = []; }
    else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ''));
}
const toObjects = rows => {
  const head = (rows[0] || []).map(h => String(h).trim().toLowerCase().replace(/\s+/g, '_'));
  return rows.slice(1).map(r => { const o = {}; head.forEach((h, i) => { if (h) o[h] = (r[i] ?? '').trim(); }); return o; });
};

// slugify, plain, driveId and the slug rules in docsFrom must match assets/app.js
const slugify = s => { let t = String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); if (t.length > 70) t = t.slice(0, 70).replace(/-[^-]*$/, ''); return t; };
const plain = s => String(s ?? '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_#>`]+/g, '').replace(/\s+/g, ' ').trim();
const driveId = u => {
  u = String(u || '');
  const m = u.match(/drive\.google\.com\/file\/d\/([\w-]{10,})/) || u.match(/(?:drive|docs)\.google\.com\/[^\s?#]*\?(?:[^#\s]*&)?id=([\w-]{10,})/);
  return m ? m[1] : '';
};
const on = v => !/^(no|false|0|hide|hidden)$/i.test(String(v ?? 'yes').trim());
const visible = rows => (rows || []).filter(r => on(r.visible)).sort((a, b) => (parseFloat(a.order) || 0) - (parseFloat(b.order) || 0));
const isPH = u => !u || /REPLACE/i.test(u);
const unique = () => { const seen = {}; return s => { if (seen[s]) return s + '-' + (++seen[s]); seen[s] = 1; return s; }; };

function docsFrom(data) {
  const u = unique(), out = [];
  const add = (slug, o) => { if (!isPH(o.url)) out.push({ ...o, slug: u(slug || 'document') }); };
  visible(data.Presentations).forEach(p => add(slugify(p.slug) || slugify(p.title), { title: p.title, description: p.description, url: p.url, image: p.share_image }));
  visible(data.Funds).forEach(f => {
    const id = slugify(f.id) || slugify(f.name);
    add(id + '-presentation', { title: f.name + ' presentation', description: f.tagline, url: f.presentation_url, image: f.share_image });
    add(id + '-factsheet', { title: f.name + ' factsheet', description: f.tagline, url: f.factsheet_url, image: f.factsheet_share_image });
  });
  return out;
}

async function loadData(request, env) {
  const asset = path => env.ASSETS.fetch(new URL(path, request.url));
  let data = {}, sheetId = '';
  try { data = await (await asset('/data/fallback.json')).json(); } catch (e) { /* sheet only */ }
  try {
    const cfg = await (await asset('/config.js')).text();
    sheetId = (cfg.match(/sheetId\s*:\s*["']([^"']*)["']/) || [])[1] || '';
  } catch (e) { /* fallback only */ }
  if (sheetId) {
    await Promise.all(TABS.map(async name => {
      try {
        const res = await fetch(`https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?tqx=out:csv&headers=1&sheet=${name}`, { cf: { cacheTtl: 300, cacheEverything: true } });
        const text = await res.text();
        if (!res.ok || /^\s*</.test(text)) return;
        const rows = toObjects(parseCSV(text));
        // Google returns the FIRST tab when a tab name does not exist, so check the headings
        if (!rows.length || !(HEADING[name] in rows[0])) return;
        data[name] = name === 'Settings' ? [...(data[name] || []), ...rows] : rows;
      } catch (e) { /* keep the fallback for this tab */ }
    }));
  }
  const settings = {};
  (data.Settings || []).forEach(r => { if (r.key && r.value) settings[r.key] = r.value; });
  return { data, settings };
}

// What a shared address points to: a document, a fund or an article
function findItem(kind, slug, data) {
  if (kind === 'view') return docsFrom(data).find(d => d.slug === slug);
  if (kind === 'fund') {
    const f = visible(data.Funds).find(x => slugify(x.id) === slug);
    return f && { title: f.name, description: f.tagline, url: '', image: f.share_image };
  }
  const u = unique();
  const p = visible(data.Insights).map(x => ({ ...x, _slug: u(slugify(x.slug) || slugify(x.title) || 'post') })).find(x => x._slug === slug);
  return p && { title: plain(p.title), description: p.summary, url: '', image: p.image, type: 'article' };
}

// The picture for a preview, if the item has one of its own
function pictureFor(item) {
  const own = String(item.image || '').trim();
  const id = driveId(own) || (!own && (driveId(item.url) || (String(item.url).match(/docs\.google\.com\/(?:presentation|document)\/d\/([\w-]{10,})/) || [])[1]));
  if (id) return `https://drive.google.com/thumbnail?id=${id}&sz=w1200`;
  return /^https?:/i.test(own) ? own : '';
}

const ITEM = /^\/(view|fund|insights|share-image)\/([^/]+)\/?$/;

export async function handleShare(request, env, next) {
  const url = new URL(request.url), origin = url.origin;
  const match = url.pathname.match(ITEM);
  let kind = match && match[1], slug = '';
  if (match) { try { slug = decodeURIComponent(match[2]).toLowerCase(); } catch (e) { slug = match[2].toLowerCase(); } }

  // /share-image/<kind>--<slug> serves the item's picture from your own domain
  if (kind === 'share-image') {
    const fallback = () => Response.redirect(origin + '/assets/og-default.png', 302);
    try {
      const [k, s] = slug.split('--');
      const { data } = await loadData(request, env);
      const item = findItem(k, s, data);
      const src = item && pictureFor(item);
      if (!src) return fallback();
      const img = await fetch(src, { cf: { cacheTtl: 3600, cacheEverything: true } });
      const type = img.headers.get('content-type') || '';
      if (!img.ok || !type.startsWith('image/')) return fallback();
      return new Response(img.body, { headers: { 'content-type': type, 'cache-control': 'public, max-age=3600' } });
    } catch (e) { return fallback(); }
  }

  const res = await next();
  if (!(res.headers.get('content-type') || '').includes('text/html')) return res;

  const fixOrigin = {
    element(el) {
      for (const attr of ['content', 'href']) {
        const v = el.getAttribute(attr);
        if (v && v.indexOf('__ORIGIN__') === 0) el.setAttribute(attr, v.replace('__ORIGIN__', origin));
      }
    },
  };
  let rewriter = new HTMLRewriter().on('meta', fixOrigin).on('link', fixOrigin);

  if (kind) {
    let item, settings = {};
    try { const loaded = await loadData(request, env); settings = loaded.settings; item = findItem(kind, slug, loaded.data); } catch (e) { /* default preview */ }
    if (item) {
      const site = settings.site_name || 'GIFT City Investing';
      const by = (settings.share_message || 'Brought to you by {site}').split('{site}').join(site);
      const title = `${plain(item.title)} | ${site}`;
      const desc = [by.replace(/[.\s]+$/, ''), plain(item.description)].filter(Boolean).join('. ');
      const image = pictureFor(item) ? `${origin}/share-image/${kind}--${encodeURIComponent(slug)}` : `${origin}/assets/og-default.png`;
      const page = origin + url.pathname.replace(/\/$/, '');
      const e = v => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const meta = (attr, key, val) => `<meta ${attr}="${key}" content="${e(val)}">`;
      const tags = [
        meta('name', 'description', desc),
        meta('property', 'og:type', item.type || 'website'), meta('property', 'og:site_name', site),
        meta('property', 'og:title', title), meta('property', 'og:description', desc),
        meta('property', 'og:url', page), meta('property', 'og:image', image),
        meta('name', 'twitter:card', 'summary_large_image'), meta('name', 'twitter:title', title),
        meta('name', 'twitter:description', desc), meta('name', 'twitter:image', image),
        `<link rel="canonical" href="${e(page)}">`,
      ].join('\n');
      const remove = { element(el) { el.remove(); } };
      rewriter = rewriter
        .on('meta[property^="og:"]', remove).on('meta[name^="twitter:"]', remove).on('meta[name="description"]', remove)
        .on('title', { element(el) { el.setInnerContent(title); } })
        .on('head', { element(el) { el.append(tags, { html: true }); } });
    }
  }
  const out = rewriter.transform(res);
  if (!kind) return out;
  const fresh = new Response(out.body, out);
  fresh.headers.delete('etag');
  fresh.headers.set('cache-control', 'public, max-age=0, must-revalidate');
  return fresh;
}

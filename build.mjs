// Build script. Vercel runs: node build.mjs  ->  output in /dist
// Reads config.json (site name, URL, owner, menus) and every page in src/pages,
// wraps each page in the shared layout and writes plain HTML files.
// Use:  node build.mjs            (live site, clean URLs like /about)
//       node build.mjs --preview  (preview copy with .html links, output in /preview)
import fs from 'fs';
import path from 'path';

const ROOT = path.dirname(new URL(import.meta.url).pathname);
const PREVIEW = process.argv.includes('--preview');
const OUT = path.join(ROOT, PREVIEW ? 'preview' : 'dist');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const siteUrl = cfg.siteUrl.replace(/\/+$/, '');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// "/" -> "/" (live) or "index.html" (preview); "/about" -> "/about" or "about.html"
function link(href, root) {
  if (!href.startsWith('/')) return href;
  if (!PREVIEW) return href;
  const [p, hash] = href.split('#');
  const file = p === '/' ? 'index.html' : p.replace(/^\//, '').replace(/\/$/, '') + '.html';
  return root + file + (hash ? '#' + hash : '');
}

function copyDir(from, to) {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from)) {
    const a = path.join(from, f), b = path.join(to, f);
    if (fs.statSync(a).isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
copyDir(path.join(ROOT, 'public'), OUT);

const layout = read('src/layout.html');
const pagesDir = path.join(ROOT, 'src/pages');
const sitemap = [];

for (const file of fs.readdirSync(pagesDir).filter((f) => f.endsWith('.html')).sort()) {
  const raw = fs.readFileSync(path.join(pagesDir, file), 'utf8');
  const m = raw.match(/^<!--\s*(\{[\s\S]*?\})\s*-->\s*/);
  if (!m) throw new Error(`${file}: missing settings block at the top`);
  const meta = JSON.parse(m[1]);
  let body = raw.slice(m[0].length);

  const outFile = meta.path === '/' ? 'index.html' : meta.path.replace(/^\//, '') + '.html';
  const depth = outFile.split('/').length - 1;
  const root = depth ? '../'.repeat(depth) : '';
  const url = siteUrl + (meta.path === '/' ? '/' : meta.path);

  const nav = cfg.nav.map((n) => {
    const here = n.href === meta.path ? ' aria-current="page"' : '';
    return `<a href="${esc(link(n.href, root))}"${here}>${esc(n.label)}</a>`;
  }).join('');
  const foot = cfg.footerLinks.map((n) => `<a href="${esc(link(n.href, root))}">${esc(n.label)}</a>`).join('');
  const schema = (meta.schema || []).map((s) =>
    `<script type="application/ld+json">${JSON.stringify(s).replace(/</g, '\\u003c').replaceAll('{{url}}', url).replaceAll('{{siteName}}', cfg.siteName).replaceAll('{{siteUrl}}', siteUrl)}</script>`
  ).join('\n');

  const vars = {
    siteName: esc(cfg.siteName),
    owner: esc(cfg.owner),
    year: String(new Date().getFullYear()),
    root,
    home: esc(link('/', root)),
    contactEmail: esc(cfg.contactEmail || ''),
  };
  // Lines marked data-if-email only show when a contact email is set in config.json
  if (!cfg.contactEmail) body = body.replace(/<(\w+)[^>]*data-if-email[^>]*>[\s\S]*?<\/\1>\s*/g, '');
  body = body.replace(/href="(\/[^"]*)"/g, (_, h) => `href="${esc(link(h, root))}"`);

  let html = layout
    .replace('{{body}}', () => body)
    .replace('{{schema}}', () => schema)
    .replace('{{nav}}', () => nav)
    .replace('{{footerLinks}}', () => foot)
    .replaceAll('{{title}}', esc(meta.title))
    .replaceAll('{{description}}', esc(meta.description))
    .replaceAll('{{url}}', esc(url))
    .replaceAll('{{robots}}', meta.noindex ? 'noindex, nofollow' : 'index, follow');
  for (const [k, v] of Object.entries(vars)) html = html.replaceAll(`{{${k}}}`, v);

  if (PREVIEW) html = html.replace('data-lang-path=', 'data-lang-mode="js" data-lang-path=');
  const dest = path.join(OUT, outFile);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, html);
  if (!meta.noindex) sitemap.push({ url, lastmod: meta.updated });
}

// Preview only: the preview host cannot serve .gz files, so wrap each language file in a .js file.
if (PREVIEW) {
  const ld = path.join(OUT, 'lang');
  for (const f of fs.readdirSync(ld).filter((f) => f.endsWith('.traineddata.gz'))) {
    const code = f.replace('.traineddata.gz', '');
    const b64 = fs.readFileSync(path.join(ld, f)).toString('base64');
    fs.writeFileSync(path.join(ld, code + '.traineddata.js'), `(self.__ITT_LANG=self.__ITT_LANG||{})[${JSON.stringify(code)}]="${b64}";\n`);
    fs.unlinkSync(path.join(ld, f));
  }
}

// Admin page (not in sitemap, not indexed)
fs.copyFileSync(path.join(ROOT, 'src/admin.html'), path.join(OUT, 'admin.html'));

fs.writeFileSync(path.join(OUT, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  sitemap.map((s) => `  <url><loc>${esc(s.url)}</loc>${s.lastmod ? `<lastmod>${s.lastmod}</lastmod>` : ''}</url>`).join('\n') +
  `\n</urlset>\n`);
fs.writeFileSync(path.join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /admin\n\nSitemap: ${siteUrl}/sitemap.xml\n`);

console.log(`Built ${sitemap.length} pages into ${path.basename(OUT)}/`);

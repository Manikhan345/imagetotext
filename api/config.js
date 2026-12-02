// Admin API: read and save config.json in the GitHub repo.
// Saving makes a commit, and Vercel rebuilds the site with the new settings.
// Needs these Vercel environment variables:
//   ADMIN_PASSWORD  the password for /admin
//   GITHUB_TOKEN    a GitHub token with "Contents: read and write" on the repo
//   GITHUB_REPO     for example  Manikhan345/image-to-text
//   GITHUB_BRANCH   optional, default "main"

const tries = new Map(); // ip -> { n, until }
const MAX_TRIES = 5;
const LOCK_MS = 15 * 60 * 1000;

function ipOf(req) {
  return String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'x').split(',')[0].trim();
}

function checkPassword(req) {
  const ip = ipOf(req);
  const t = tries.get(ip) || { n: 0, until: 0 };
  if (t.until > Date.now()) return { ok: false, status: 429, error: 'Too many wrong passwords. Try again in 15 minutes.' };
  const given = String(req.headers['x-admin-password'] || '');
  const real = process.env.ADMIN_PASSWORD || '';
  if (!real) return { ok: false, status: 500, error: 'ADMIN_PASSWORD is not set in Vercel.' };
  if (given.length !== real.length || !require('crypto').timingSafeEqual(Buffer.from(given), Buffer.from(real))) {
    t.n += 1;
    if (t.n >= MAX_TRIES) { t.until = Date.now() + LOCK_MS; t.n = 0; }
    tries.set(ip, t);
    return { ok: false, status: 401, error: 'Wrong password.' };
  }
  tries.delete(ip);
  return { ok: true };
}

function validate(c) {
  const isStr = (v) => typeof v === 'string';
  const isLinks = (a) => Array.isArray(a) && a.every((l) => l && isStr(l.label) && isStr(l.href) && l.label.trim() && /^(\/|https?:\/\/)/.test(l.href));
  if (!c || typeof c !== 'object') return 'Settings are not valid.';
  if (!isStr(c.siteName) || !c.siteName.trim()) return 'Site name is required.';
  if (!isStr(c.siteUrl) || !/^https:\/\/[^\s/]+\.[^\s/]+/.test(c.siteUrl)) return 'Site URL must start with https:// and be a full address.';
  if (!isStr(c.owner) || !c.owner.trim()) return 'Owner is required.';
  if (!isStr(c.contactEmail) || (c.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.contactEmail))) return 'Contact email is not valid.';
  if (!isLinks(c.nav)) return 'Menu links need a label and a link that starts with / or https://';
  if (!isLinks(c.footerLinks)) return 'Footer links need a label and a link that starts with / or https://';
  return '';
}

async function gh(path, opts = {}) {
  const repo = process.env.GITHUB_REPO;
  const r = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'image-to-text-admin',
      ...(opts.headers || {})
    }
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.message || `GitHub error ${r.status}`);
  return body;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const auth = checkPassword(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
  if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPO) {
    return res.status(500).json({ error: 'GITHUB_TOKEN or GITHUB_REPO is not set in Vercel.' });
  }
  const branch = process.env.GITHUB_BRANCH || 'main';
  try {
    if (req.method === 'GET') {
      const f = await gh(`contents/config.json?ref=${encodeURIComponent(branch)}`);
      const config = JSON.parse(Buffer.from(f.content, 'base64').toString('utf8'));
      return res.status(200).json({ config, sha: f.sha });
    }
    if (req.method === 'PUT') {
      const { config, sha } = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const err = validate(config);
      if (err) return res.status(400).json({ error: err });
      const clean = {
        siteName: config.siteName.trim(),
        siteUrl: config.siteUrl.trim().replace(/\/+$/, ''),
        owner: config.owner.trim(),
        contactEmail: config.contactEmail.trim(),
        nav: config.nav.map((l) => ({ label: l.label.trim(), href: l.href.trim() })),
        footerLinks: config.footerLinks.map((l) => ({ label: l.label.trim(), href: l.href.trim() }))
      };
      const out = await gh('contents/config.json', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'Update site settings from admin panel',
          content: Buffer.from(JSON.stringify(clean, null, 2) + '\n').toString('base64'),
          sha,
          branch
        })
      });
      return res.status(200).json({ ok: true, sha: out.content.sha });
    }
    res.setHeader('Allow', 'GET, PUT');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    const msg = /sha/i.test(e.message) ? 'Settings were changed somewhere else. Reload and try again.' : e.message;
    return res.status(502).json({ error: msg });
  }
};

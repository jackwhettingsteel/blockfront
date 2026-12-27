// Blockfront inbox: holds edit ideas typed into the game by players who know the password.
// Two secrets are set in Cloudflare, never in this code: PLAYER_PASSWORD and ADMIN_KEY.
const SITE = 'https://jackwhettingsteel.github.io', MAX_TEXT = 500, PER_DAY = 20, KEEP = 200, WRONG_PER_HOUR = 8;
const STATUSES = ['done', 'no', 'waiting'], HOUR = 3600e3;
const cors = { 'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' };
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
async function same(a, b) {
  const h = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]); let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i]; return d === 0;
}
export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (path === '/') return new Response('Blockfront inbox is running.' + (env.PLAYER_PASSWORD && env.ADMIN_KEY ? '' : ' Secrets are missing.'));
    if (!env.PLAYER_PASSWORD || !env.ADMIN_KEY) return json({ error: 'The inbox is not set up yet.' }, 503, cors);
    if (+req.headers.get('Content-Length') > 8192) return json({ error: 'Too long.' }, 413, cors);
    return env.INBOX.get(env.INBOX.idFromName('main')).fetch(req);
  },
};
export class Inbox {
  constructor(ctx, env) { this.store = ctx.storage; this.env = env; }
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path.startsWith('/admin/')) return this.admin(req, path);
    if (req.headers.get('Origin') !== SITE) return json({ error: 'Not allowed.' }, 403);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST' || !['/suggest', '/mine'].includes(path)) return json({ error: 'Not found.' }, 404, cors);
    const body = await req.json().catch(() => null) || {}, now = Date.now();
    const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
    const wrong = (await this.store.get('wrong') || []).filter(w => now - w.t < HOUR);
    if (wrong.filter(w => w.ip === ip).length >= WRONG_PER_HOUR) return json({ error: 'Too many wrong passwords. Try again in an hour.' }, 429, cors);
    if (typeof body.password !== 'string' || !await same(body.password, this.env.PLAYER_PASSWORD)) {
      wrong.push({ ip, t: now }); await this.store.put('wrong', wrong.slice(-300)); return json({ error: 'Wrong password.' }, 401, cors);
    }
    let ideas = await this.store.get('ideas') || [];
    if (path === '/suggest') {
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text || text.length > MAX_TEXT) return json({ error: 'Type an idea, up to ' + MAX_TEXT + ' letters.' }, 400, cors);
      if (ideas.filter(i => now - i.t < 24 * HOUR).length >= PER_DAY) return json({ error: 'That is ' + PER_DAY + ' ideas today. Send more tomorrow!' }, 429, cors);
      ideas.push({ id: crypto.randomUUID(), t: now, text, status: 'new', reply: '' });
      while (ideas.length > KEEP) { const i = ideas.findIndex(q => q.status !== 'new'); ideas.splice(i < 0 ? 0 : i, 1); }
      await this.store.put('ideas', ideas);
    }
    return json({ ideas: ideas.slice(-20).reverse().map(({ t, text, status, reply }) => ({ t, text, status, reply })) }, 200, cors);
  }
  async admin(req, path) {
    if (!await same(req.headers.get('Authorization') || '', 'Bearer ' + this.env.ADMIN_KEY)) return json({ error: 'Not allowed.' }, 401);
    const ideas = await this.store.get('ideas') || [];
    if (req.method === 'GET' && path === '/admin/new') return json({ ideas: ideas.filter(i => i.status === 'new') });
    if (req.method === 'POST' && path === '/admin/resolve') {
      const b = await req.json().catch(() => null) || {}, i = ideas.find(q => q.id === b.id);
      if (!i || !STATUSES.includes(b.status)) return json({ error: 'Unknown idea or status.' }, 400);
      i.status = b.status; i.reply = String(b.reply || '').slice(0, 200); await this.store.put('ideas', ideas); return json({ ok: true });
    }
    return json({ error: 'Not found.' }, 404);
  }
}

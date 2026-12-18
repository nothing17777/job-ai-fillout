// Job finder website: serves the same page as the extension (jobs/jobs.html) and fetches job sources for it.
// Browsers won't let a website read other sites' job feeds directly (CORS), so the page asks /proxy here.
//
//   deno run --allow-net --allow-read --allow-env web/server.js          → http://127.0.0.1:8787
//   PORT=8080 HOST=0.0.0.0 PUBLIC=1 deno run --allow-net --allow-read --allow-env web/server.js
//
// Local (default): /proxy reads any public https page, so "add any careers page" and job descriptions work.
// PUBLIC=1 (when other people can reach it): /proxy only reads known job-board and job-feed hosts, so it
// can't be used as an open proxy. Private and loopback addresses are always refused.

const ROOT = new URL('..', import.meta.url);
const PORT = +(Deno.env.get('PORT') || 8787);
const HOST = Deno.env.get('HOST') || '127.0.0.1';
const PUBLIC = Deno.env.get('PUBLIC') === '1' || HOST !== '127.0.0.1';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const MAX_BYTES = 100 * 1024 * 1024; // SpaceX's Greenhouse board with descriptions is ~42 MB
const CACHE_MS = 10 * 60 * 1000;

// hosts the job finder reads (lib/jobfeed.js); PUBLIC mode allows only these
const ALLOW = [
  /^raw\.githubusercontent\.com$/, /^boards-api\.greenhouse\.io$/, /(^|\.)greenhouse\.io$/, /^api\.lever\.co$/, /^jobs\.(eu\.)?lever\.co$/,
  /^api\.ashbyhq\.com$/, /^jobs\.ashbyhq\.com$/, /^apply\.workable\.com$/, /^api\.smartrecruiters\.com$/, /(^|\.)smartrecruiters\.com$/,
  /\.myworkdayjobs\.com$/, /\.eightfold\.ai$/, /^explore\.jobs\.netflix\.net$/, /^apply\.careers\.microsoft\.com$/, /\.oraclecloud\.com$/,
  /^www\.google\.com$/, /^jobs\.apple\.com$/, /^www\.amazon\.jobs$/, /^remotive\.com$/, /^www\.arbeitnow\.com$/, /^himalayas\.app$/,
  /^jobicy\.com$/, /^remoteok\.com$/, /^hn\.algolia\.com$/, /^api\.adzuna\.com$/, /\.icims\.com$/, /\.applytojob\.com$/, /\.bamboohr\.com$/,
  /\.jobvite\.com$/, /\.breezy\.hr$/, /\.recruitee\.com$/, /\.teamtailor\.com$/, /^ats\.rippling\.com$/, /\.paylocity\.com$/, /\.successfactors\.com$/, /\.taleo\.net$/
];

const PRIVATE_V4 = [/^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^22[4-9]\.|^2[3-5]\d\./];
async function isPublicHost(host) {
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host)) return false;
  if (/^\[|:/.test(host)) return false; // no raw IPv6
  const ips = /^\d+\.\d+\.\d+\.\d+$/.test(host) ? [host] : await Deno.resolveDns(host, 'A').catch(() => []);
  if (!ips.length) return false;
  return ips.every(ip => !PRIVATE_V4.some(re => re.test(ip)));
}

const cache = new Map(); // GET url -> { at, status, type, body }
function remember(key, v) { cache.set(key, v); if (cache.size > 400) cache.delete(cache.keys().next().value); }

async function proxy(req) {
  const u = new URL(req.url).searchParams.get('url') || '';
  let target;
  try { target = new URL(u); } catch (_) { return text(400, 'Bad url'); }
  if (target.protocol !== 'https:') return text(400, 'Only https pages are read.');
  if (PUBLIC && !ALLOW.some(re => re.test(target.hostname))) return text(403, 'This site only reads job boards and job feeds.');
  if (!(await isPublicHost(target.hostname))) return text(403, 'That address is not reachable from here.');
  const method = req.method === 'POST' ? 'POST' : 'GET';
  const body = method === 'POST' ? await req.text() : undefined;
  if (body && body.length > 100_000) return text(413, 'Too large');
  const key = method + ' ' + target.href + ' ' + (body || '');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return new Response(hit.body, { status: hit.status, headers: { 'Content-Type': hit.type, 'X-Cache': 'hit' } });
  const headers = { 'User-Agent': UA, Accept: req.headers.get('X-Accept') || '*/*', 'Accept-Language': 'en-US,en;q=0.9' };
  if (method === 'POST') headers['Content-Type'] = req.headers.get('Content-Type') || 'application/json';
  // follow redirects ourselves, checking every hop
  let r, at = target;
  try {
    for (let hop = 0; ; hop++) {
      r = await fetch(at, { method, body, headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      const loc = r.status >= 300 && r.status < 400 && r.headers.get('location');
      if (!loc) break;
      if (hop >= 5) return text(502, 'Too many redirects');
      at = new URL(loc, at);
      if (at.protocol !== 'https:' || !(await isPublicHost(at.hostname)) || (PUBLIC && !ALLOW.some(re => re.test(at.hostname)))) return text(403, 'Redirected somewhere not allowed.');
    }
  } catch (e) { return text(502, 'Could not reach ' + at.hostname + ': ' + (e && e.message || e)); }
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf.byteLength > MAX_BYTES) return text(502, 'Response too large');
  const type = r.headers.get('content-type') || 'application/octet-stream';
  if (r.ok) remember(key, { at: Date.now(), status: r.status, type, body: buf });
  return new Response(buf, { status: r.status, headers: { 'Content-Type': type } });
}

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', svg: 'image/svg+xml', json: 'application/json' };
const SERVED = /^\/(jobs\/[\w.-]+|lib\/[\w.-]+\.(js|css)|icons\/[\w.-]+\.(png|svg))$/;
async function file(path) {
  if (!SERVED.test(path) || path.includes('..')) return text(404, 'Not found');
  try {
    const data = await Deno.readFile(new URL('.' + path, ROOT));
    return new Response(data, { headers: { 'Content-Type': TYPES[path.split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'no-cache' } });
  } catch (_) { return text(404, 'Not found'); }
}
const text = (status, t) => new Response(t, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

Deno.serve({ port: PORT, hostname: HOST, onListen: ({ hostname, port }) => console.log(`Job finder: http://${hostname}:${port}/  (${PUBLIC ? 'public mode: job sites only' : 'local mode'})`) }, async req => {
  const { pathname } = new URL(req.url);
  if (pathname === '/') return Response.redirect(new URL('/jobs/jobs.html', req.url), 302);
  if (pathname === '/proxy') return proxy(req);
  if (pathname === '/health') return text(200, 'ok');
  return file(pathname);
});

// Daily job fetch (GitHub Actions runs this; see .github/workflows/jobs.yml). Reads every source the job finder
// knows (lib/jobfeed.js, lib/jobpresets.js), keeps internships in software, security, AI/ML and electrical
// engineering that undergrads can apply to, adds descriptions for California ones (for match scores), and writes the site's jobs.json.
//
//   deno run --allow-net --allow-read --allow-write --allow-env scripts/fetch-jobs.js [out.json]
//
// Optional env: ADZUNA_APP_ID, ADZUNA_APP_KEY (free key from developer.adzuna.com) to also read Adzuna.

import '../lib/jobfeed.js';
import '../lib/jobpresets.js';
const F = globalThis.JAA.jobfeed;
const PRESET = globalThis.JAA.jobPresets.california;

const OUT = Deno.args[0] || 'site/jobs.json';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const TEXT_KEEP = 1500;           // description kept per job (enough for the match score)
const DETAIL_MAX = 900;           // descriptions fetched per run for CA jobs that came without one
const SCOPE = { internOnly: true, fields: { swe: true, security: true, aiml: true, ee: true } };

const fetchUA = (url, init = {}) => {
  const { credentials, cache, ...rest } = init; // not used server-side
  return fetch(url, { ...rest, headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', ...(init.headers || {}) }, signal: AbortSignal.timeout(60_000) });
};

const keys = { adzunaId: Deno.env.get('ADZUNA_APP_ID') || '', adzunaKey: Deno.env.get('ADZUNA_APP_KEY') || '' };
const feeds = ['simplify', 'vansh', 'zapply', 'zapplyML', 'dreamwork', 'google', 'apple', 'amazon', 'hn', 'himalayas', 'jobicy', 'remoteok', 'remotive', 'arbeitnow'].concat(keys.adzunaId ? ['adzuna'] : []);
const sources = feeds.map(type => ({ type, ref: '', name: F.SOURCES[type].fixedName || F.SOURCES[type].label }))
  .concat(PRESET.filter(p => !['google', 'apple', 'amazon'].includes(p.type)));

const t0 = Date.now();
const status = {};
const jobsBySource = {};
let done = 0;
const ctx = { fetch: fetchUA, query: 'intern', location: '', keys, concurrency: 8, slowGap: 600 };
let retries = 0;
await F.fetchAll(sources, ctx, async (s, r) => {
  if ((r.status === 429 || (r.status === 403 && s.type === 'eightfold')) && ++retries <= 10) {
    await new Promise(res => setTimeout(res, 20_000));
    r = await F.fetchSource(s, ctx);
  }
  const k = F.sourceKey(s);
  jobsBySource[k] = r.jobs.filter(j => F.inScope(j, SCOPE));
  status[k] = { name: s.name || F.SOURCES[s.type].label, type: s.type, count: r.jobs.length, kept: jobsBySource[k].length, error: r.error || '' };
  if (++done % 50 === 0) console.log(`${done}/${sources.length} sources · ${Math.round((Date.now() - t0) / 1000)}s`);
});

// Coverage estimate: for each list, the share of its California internships that the *other* sources found on
// their own. If independent sources mostly find the same jobs, the combined set is close to complete.
const nk = s => String(s || '').toLowerCase().replace(/\b(inc|llc|corp|corporation|company|the)\b/g, '').replace(/[^a-z0-9]+/g, '');
const keyOf = j => nk(j.company) + '|' + nk(j.title).replace(/(summer)?20\d\d|intern(ship)?|coop/g, '');
const ca = j => F.REGIONS.california.test(j.location);
const coverage = {};
for (const k of Object.keys(jobsBySource).filter(k => F.SOURCES[k] && F.SOURCES[k].kind === 'list')) {
  const mine = new Set(jobsBySource[k].filter(ca).map(keyOf));
  const others = new Set(Object.entries(jobsBySource).filter(([o]) => o !== k).flatMap(([, l]) => l.filter(ca).map(keyOf)));
  const found = [...mine].filter(x => others.has(x)).length;
  if (mine.size >= 20) coverage[k] = { label: F.SOURCES[k].label, californiaInternships: mine.size, alsoFoundElsewhere: found, percent: Math.round(100 * found / mine.size) };
}
console.log('coverage', JSON.stringify(coverage));

// boards first, so duplicates keep the version with a description
const order = { company: 0, feed: 1, list: 2 };
const keysSorted = Object.keys(jobsBySource).sort((a, b) => (order[(F.SOURCES[a.split(':')[0]] || {}).kind] ?? 3) - (order[(F.SOURCES[b.split(':')[0]] || {}).kind] ?? 3));
// the website is for undergrads: drop Master's / PhD-only listings (checked again below, once descriptions are in)
let jobs = F.dedupe(keysSorted.flatMap(k => jobsBySource[k])).filter(F.forUndergrads);

// keep firstSeen from the previous run (to mark new jobs) and descriptions we already fetched
let prev = [];
try { prev = JSON.parse(await Deno.readTextFile(OUT + '.prev')).jobs || []; } catch (_) { /* first run */ }
const prevById = new Map(prev.map(j => [j.id, j]));
const now = new Date().toISOString();
jobs.forEach(j => { const p = prevById.get(j.id); j.firstSeen = (p && p.firstSeen) || now; if (!j.text && p && p.text) j.text = p.text; });

// descriptions for California jobs that came without one (Workday, lists), so match scores work
const need = jobs.filter(j => !j.text && F.REGIONS.california.test(j.location)).slice(0, DETAIL_MAX);
console.log(`fetching ${need.length} descriptions`);
const wd = need.filter(j => /myworkdayjobs\.com/.test(j.url)), other = need.filter(j => !/myworkdayjobs\.com/.test(j.url));
const pool = async (list, n, gap) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const j = list[i++]; j.text = await F.fetchDetail(j, { fetch: fetchUA }); if (gap) await new Promise(r => setTimeout(r, gap)); } })); };
await Promise.all([pool(other, 6, 0), pool(wd, 1, 400)]);

jobs = jobs.filter(F.forUndergrads);

const slim = jobs.map(j => {
  const o = { id: j.id, source: j.source, via: j.via, company: j.company, title: j.title, location: j.location, remote: j.remote, posted: j.posted, url: j.url, firstSeen: j.firstSeen };
  for (const f of ['department', 'salary', 'category', 'terms', 'sponsorship']) if (j[f]) o[f] = j[f];
  if (j.also && j.also.length) o.also = j.also;
  if (j.text) o.text = j.text.slice(0, TEXT_KEEP);
  return o;
});
const credits = Array.from(new Set(Object.keys(jobsBySource).map(k => (F.SOURCES[k.split(':')[0]] || {}).credit).filter(Boolean)));
const out = { coverage, generatedAt: now, tookSeconds: Math.round((Date.now() - t0) / 1000), scope: SCOPE, sources: Object.keys(status).length, errors: Object.values(status).filter(s => s.error).length, credits, status, jobs: slim };
await Deno.mkdir(OUT.split('/').slice(0, -1).join('/') || '.', { recursive: true });
await Deno.writeTextFile(OUT, JSON.stringify(out));
const la = slim.filter(j => F.REGIONS.la.test(j.location)).length;
console.log(`wrote ${OUT}: ${slim.length} undergrad internships (${la} in the LA area) from ${out.sources} sources, ${out.errors} errors, ${out.tookSeconds}s`);

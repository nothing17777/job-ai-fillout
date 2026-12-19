/* Find internships page. Runs in two places:
 *  - inside the extension (jobs/jobs.html): fetches job sources directly with the extension's host access,
 *    keeps data in chrome.storage, saves jobs to the tracker, and the extension fills the applications;
 *  - as a website (web/server.js serves this same page): fetches through the site's /proxy, keeps data in IndexedDB;
 *  - as a static site (GitHub Pages): reads jobs.json, which a GitHub Action rebuilds every day (scripts/fetch-jobs.js).
 * The website is for undergrads only: it always shows internships, without the Master's / PhD-only ones.
 * The readers themselves are in lib/jobfeed.js; the company list is lib/jobpresets.js. */
(function () {
  'use strict';
  const F = JAA.jobfeed, M = JAA.match.lib;
  const IS_EXT = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id) && location.protocol === 'chrome-extension:';
  let STATIC = false; // GitHub Pages: listings come from the daily jobs.json
  document.body.classList.add(IS_EXT ? 'ext' : 'web');
  if (!IS_EXT) document.title = 'Undergrad internships · Job AI Fillout';
  const $ = id => document.getElementById(id);
  const h = JAA.page.h;
  const PAGE = 50;
  const BOARD_MIN_AGE = 3 * 3600e3;    // re-read a company board at most every 3 h
  const WORKDAY_MIN_AGE = 6 * 3600e3;  // Workday rate-limits: every 6 h

  /* ---------- storage: chrome.storage in the extension, IndexedDB on the web ---------- */
  const idb = (() => {
    let dbp;
    const db = () => dbp || (dbp = new Promise((res, rej) => { const r = indexedDB.open('jobfinder', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }));
    const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('kv', mode); const st = t.objectStore('kv'); const out = fn(st); t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error); }); };
    return { get: k => tx('readonly', st => st.get(k)), set: (k, v) => tx('readwrite', st => st.put(v, k)) };
  })();
  const store = {
    async get(k) { if (IS_EXT) return (await chrome.storage.local.get(k))[k]; return idb.get(k); },
    async set(k, v) { if (IS_EXT) return chrome.storage.local.set({ [k]: v }); return idb.set(k, v); }
  };

  /* ---------- fetching ---------- */
  // Web: every request goes through our own server, which fetches the job source (browsers block reading other sites).
  const webFetch = (url, init) => {
    init = init || {};
    return fetch('/proxy?url=' + encodeURIComponent(url), { method: init.method || 'GET', body: init.body, headers: { 'Content-Type': (init.headers && init.headers['Content-Type']) || 'text/plain', 'X-Accept': (init.headers && init.headers.Accept) || '*/*' } });
  };
  const doFetch = IS_EXT ? (u, i) => fetch(u, i) : webFetch;

  /* ---------- state ---------- */
  const DEFAULTS = {
    feeds: { simplify: true, vansh: true, zapply: true, zapplyML: true, dreamwork: true, internatlas: true, dreamworkOpen: true, aprameyak: true, zshah: true, cyber: true, applyguy: true, speedySWE: true, speedyAI: true, resumax: true, derec: true, notifyEng: true, notifyOff: true, jobright: true, coawpTech: false, coawpEng: false, findRole: true, jobbie: true, simplifyNewGrad: false, google: true, apple: true, amazon: true, hn: true, himalayas: true, jobicy: true, remoteok: true, remotive: true, arbeitnow: true, adzuna: false },
    usePreset: true, presetLA: false, sources: [], keys: { adzunaId: '', adzunaKey: '' }, hidden: [], saved: [],
    filters: { internOnly: true, fields: { swe: true, security: true, aiml: true, ee: true }, location: 'los angeles, california, remote', keywords: '', exclude: '', maxAgeDays: 0, sort: 'match', onlyNew: false, topOnly: false, hideTracked: false, showHidden: false },
    resume: ''
  };
  let S = null;                       // settings
  let C = { bySource: {}, status: {}, lastCheck: '', prevCheck: '' };  // cache
  let ALL = [];                       // deduped jobs
  let VIEW = [], shown = PAGE;
  let tracked = new Map();            // key/url -> tracker row (extension)
  let resumeText = '';
  const scores = new Map();           // job id -> match
  let busy = false;

  const deep = (a, b) => { const o = Object.assign({}, a); for (const k in b) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) ? deep(a[k] || {}, b[k]) : b[k]; return o; };
  const internOnly = () => !IS_EXT || S.filters.internOnly;
  let saveT = 0;
  const saveSettings = () => { clearTimeout(saveT); saveT = setTimeout(() => store.set('jobFinder', S), 250); };
  let cacheT = 0;
  const saveCache = () => { clearTimeout(cacheT); cacheT = setTimeout(() => store.set('jobCache', C).catch(e => setStatus('Could not save the job list: ' + e.message, true)), 800); };

  /* ---------- sources ---------- */
  const presetList = () => ((JAA.jobPresets && JAA.jobPresets.california) || []);
  function activeSources() {
    const out = [];
    for (const [type, on] of Object.entries(S.feeds)) if (on && F.SOURCES[type]) out.push({ type, ref: '', name: F.SOURCES[type].fixedName || F.SOURCES[type].label });
    if (S.usePreset) presetList().filter(p => !S.presetLA || p.la).forEach(p => { if (!['google', 'apple', 'amazon'].includes(p.type)) out.push(p); });
    S.sources.forEach(s => out.push(s));
    const seen = new Set();
    return out.filter(s => { const k = F.sourceKey(s); if (seen.has(k)) return false; seen.add(k); return true; });
  }
  const minAge = s => { const d = F.SOURCES[s.type] || {}; return d.minAgeMs || (s.type === 'workday' ? WORKDAY_MIN_AGE : d.kind === 'company' ? BOARD_MIN_AGE : 30 * 60e3); };

  async function ensureAccess() {
    if (!IS_EXT) return true;
    // one permission for all job sites (needed for hundreds of company boards and job pages)
    const want = { origins: ['https://*/*'] };
    if (await chrome.permissions.contains(want)) return true;
    return chrome.permissions.request(want);
  }

  async function refresh(force) {
    if (busy) return;
    // must be first: the permission prompt needs the click
    const access = IS_EXT ? chrome.permissions.request({ origins: ['https://*/*'] }).catch(() => false) : Promise.resolve(true);
    if (!(await access)) { setStatus('Job finder needs access to job sites to read listings. Press "Check for jobs" again and choose Allow.', true); return; }
    busy = true; $('refresh').disabled = true; $('bar').hidden = false;
    const all = activeSources();
    const now = Date.now();
    const todo = all.filter(s => force || !C.status[F.sourceKey(s)] || now - Date.parse(C.status[F.sourceKey(s)].at || 0) > minAge(s) || C.status[F.sourceKey(s)].error);
    // forget sources you removed
    const live = new Set(all.map(F.sourceKey));
    for (const k of Object.keys(C.bySource)) if (!live.has(k)) { delete C.bySource[k]; delete C.status[k]; }
    C.prevCheck = C.lastCheck || ''; C.lastCheck = new Date().toISOString();
    const ctx = { fetch: doFetch, query: internOnly() ? 'intern' : (F.terms(S.filters.keywords)[0] || ''), location: '', keys: S.keys, concurrency: IS_EXT ? 8 : 6 };
    let done = 0, workday429 = 0; // retries used
    const tick = () => { $('bar').firstElementChild.style.width = (100 * done / Math.max(1, todo.length)) + '%'; setStatus(`Checked ${done} of ${todo.length} sources${all.length > todo.length ? ` (${all.length - todo.length} checked recently, kept)` : ''} · ${countJobs().toLocaleString()} listings`); };
    tick();
    // Workday runs one board at a time; if it still rate-limits, wait and retry (twice per check at most)
    const slowCtx = Object.assign({}, ctx);
    await F.fetchAll(todo, ctx, async (s, r) => {
      const k = F.sourceKey(s);
      // rate limited (Workday 429, Eightfold 403): wait and try once more, a few times per check at most
      if ((r.status === 429 || (r.status === 403 && s.type === 'eightfold')) && ++workday429 <= 4) { await new Promise(res => setTimeout(res, 15000)); r = await F.fetchSource(s, slowCtx); }
      if (!r.error) { C.bySource[k] = F.merge(C.bySource[k], r.jobs.map(slim)); }
      C.status[k] = { at: new Date().toISOString(), count: r.jobs.length, error: r.error || '', name: s.name || (F.SOURCES[s.type] || {}).label || s.type, type: s.type };
      done++; tick();
      if (done % 25 === 0) { rebuild(); render(); saveCache(); }
    });
    rebuild(); render(); saveCache();
    const errs = Object.values(C.status).filter(x => x.error).length;
    setStatus(`Done: ${ALL.length.toLocaleString()} listings from ${Object.keys(C.bySource).length} sources${errs ? ` · ${errs} couldn't be read (see Where it looks)` : ''}.`);
    $('bar').hidden = true; busy = false; $('refresh').disabled = false;
    renderSources();
  }
  const countJobs = () => Object.values(C.bySource).reduce((n, l) => n + l.length, 0);
  // keep descriptions only for jobs in your fields, so storage stays small
  const slim = j => { if (j.text && !F.inScope(j, { internOnly: false, fields: { swe: 1, security: 1, aiml: 1, ee: 1 } })) j.text = ''; return j; };
  function rebuild() {
    const order = ['company', 'feed', 'list']; // boards first so dedupe keeps the version with a description
    const keys = Object.keys(C.bySource).sort((a, b) => order.indexOf((F.SOURCES[a.split(':')[0]] || {}).kind) - order.indexOf((F.SOURCES[b.split(':')[0]] || {}).kind));
    ALL = F.dedupe(keys.flatMap(k => C.bySource[k].map(j => Object.assign({}, j))));
    if (!IS_EXT) ALL = ALL.filter(F.forUndergrads);
    JAA.companies.learn(ALL);
    // a job keeps the LA flag of the preset company it came from, or gets it from its location
    ALL.forEach(j => { j.inLA = F.REGIONS.la.test(j.location); });
  }

  /* ---------- filtering and sorting ---------- */
  function trackedRow(j) { if (!tracked.size) return null; return tracked.get(keyOf(j.url)) || tracked.get(nu(j.url)) || null; }
  const nu = u => String(u || '').split('#')[0].split('?')[0].replace(/\/+$/, '').replace(/\/(apply|application)$/, '');
  const keyOf = u => { try { return JAA.jobKey(u); } catch (_) { return nu(u); } };
  function compute() {
    const f = S.filters;
    const hidden = new Set(S.hidden);
    VIEW = F.filterJobs(ALL, { scope: { internOnly: internOnly(), fields: f.fields }, keywords: f.keywords, exclude: f.exclude, location: f.location, maxAgeDays: +f.maxAgeDays, newSince: f.onlyNew ? C.prevCheck : '' })
      .filter(j => !f.topOnly || JAA.companies.isTop(j.company))
      .filter(j => f.showHidden || !hidden.has(j.id))
      .filter(j => !f.hideTracked || !(trackedRow(j) || S.saved.some(s => s.id === j.id)));
    const sc = j => { const s = scores.get(j.id); return s ? (s.thin ? -0.5 : s.score) : -1; }; // too few skills listed to score: below the scored ones
    const t = j => Date.parse(j.posted || j.firstSeen || 0) || 0;
    VIEW.sort((a, b) => F.locRank(a, f.location) - F.locRank(b, f.location) ||
      (f.sort === 'match' ? (sc(b) - sc(a)) || (t(b) - t(a)) : f.sort === 'company' ? a.company.localeCompare(b.company) || t(b) - t(a) : t(b) - t(a)));
  }

  /* ---------- match scores (and fetching descriptions the list didn't have) ---------- */
  let scoreRun = 0;
  async function scoreVisible() {
    const run = ++scoreRun;
    if (!resumeText) { $('scoring').textContent = IS_EXT || EXT ? 'Add your resume in the extension to see match scores.' : 'Install the extension (or paste your resume below) to see match scores.'; return; }
    // score everything we already have text for (fast, ~2 ms a job), so "best match" sorts the whole list
    let n = 0;
    for (const j of VIEW) {
      if (scores.has(j.id)) continue;
      scores.set(j.id, j.text ? M.analyze(j.text, resumeText, { title: j.title, company: j.company }) : null);
      if (++n % 200 === 0) { $('scoring').textContent = `Scoring… ${n}`; await new Promise(r => setTimeout(r, 0)); if (run !== scoreRun) return; }
    }
    // then fetch descriptions for the jobs on screen that came without one
    const need = STATIC ? [] : VIEW.slice(0, shown).filter(j => !j.text && !j.noText).slice(0, 40);
    let got = 0, dropped = false;
    $('scoring').textContent = need.length ? `Reading ${need.length} job descriptions…` : '';
    const pool = Array.from({ length: 4 }, async () => {
      while (need.length && run === scoreRun) {
        const j = need.shift();
        const text = await F.fetchDetail(j, { fetch: doFetch });
        const src = (C.bySource[j.id.split(':').slice(0, -1).join(':')] || []).find(x => x.id === j.id);
        if (text) { j.text = text; if (src) src.text = text; scores.set(j.id, M.analyze(text, resumeText, { title: j.title, company: j.company })); got++; }
        else { j.noText = true; }
        if (!IS_EXT && !F.forUndergrads(j)) { dropped = true; continue; } // the description says grad students only
        updateRow(j);
      }
    });
    await Promise.all(pool);
    if (got) saveCache();
    if (run !== scoreRun) return;
    $('scoring').textContent = '';
    if (dropped) { ALL = ALL.filter(F.forUndergrads); render(); }
  }

  /* ---------- rendering ---------- */
  const when = iso => { if (!iso) return ''; const d = (Date.now() - Date.parse(iso)) / 864e5; return d < 1 ? 'today' : d < 2 ? 'yesterday' : d < 30 ? Math.floor(d) + ' days ago' : new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d > 300 ? 'numeric' : undefined }); };
  const FIELD_SHORT = { swe: 'Software', security: 'Security', aiml: 'AI/ML', ee: 'Electrical' };
  function scoreBox(j) {
    const s = scores.get(j.id);
    if (!s) return h('div', { class: 'score', title: resumeText ? 'No job description to compare yet' : 'Add your resume for a match score' }, '–');
    if (s.thin) return h('div', { class: 'score', title: 'This job\'s description names too few skills for a fair score' }, '–');
    return h('div', { class: 'score ' + s.band.tone, title: `${s.band.label}: ${s.matchedCount} of ${s.total} keywords from this job are in your resume` }, String(s.score), h('small', {}, 'match'));
  }
  // the company's site icon, or its first letter when there is none
  function logo(j) {
    const box = h('div', { class: 'logo', 'aria-hidden': 'true' }, (String(j.company || '?').match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase());
    const src = JAA.companies.logo(j.company);
    if (src) {
      const img = new Image(); img.alt = ''; img.referrerPolicy = 'no-referrer';
      img.onload = () => { if (img.naturalWidth > 16 || JAA.companies.sure(j.company)) { box.textContent = ''; box.classList.add('has'); box.appendChild(img); } }; // 16 px = the "no icon" placeholder
      img.src = src;
    }
    return box;
  }
  function row(j) {
    const s = scores.get(j.id);
    const tr = trackedRow(j);
    const isSaved = !!tr || S.saved.some(x => x.id === j.id);
    const isNew = C.prevCheck && j.firstSeen > C.prevCheck;
    const pills = [];
    if (isNew) pills.push(h('span', { class: 'pill new' }, 'New'));
    if (j.inLA) pills.push(h('span', { class: 'pill la' }, 'LA area'));
    if (j.remote) pills.push(h('span', { class: 'pill' }, 'Remote'));
    F.fieldsOf(j).forEach(k => pills.push(h('span', { class: 'pill' }, FIELD_SHORT[k])));
    if (j.terms && !/^\s*(n\/?a|none|-)?\s*$/i.test(j.terms.split(',')[0])) pills.push(h('span', { class: 'pill' }, j.terms.split(',')[0]));
    if (j.salary) pills.push(h('span', { class: 'pill ok' }, j.salary));
    if (/offers sponsorship/i.test(j.sponsorship)) pills.push(h('span', { class: 'pill ok' }, 'Sponsors visas'));
    if (/does not offer|u\.?s\.? citizen/i.test(j.sponsorship)) pills.push(h('span', { class: 'pill warn' }, j.sponsorship));
    if (tr) pills.push(h('span', { class: 'pill ok' }, (JAA.STAGE_LABEL && JAA.STAGE_LABEL[tr.stage]) || 'In tracker'));
    const hidden = S.hidden.includes(j.id);
    const li = h('li', { 'data-id': j.id, class: hidden ? 'hid' : '' },
      scoreBox(j), logo(j),
      h('div', { class: 'info' },
        h('a', { class: 'jt', href: j.url, target: '_blank', rel: 'noopener' }, j.title),
        h('div', { class: 'meta' }, h('b', {}, j.company), j.location ? ' · ' : '', j.location ? h('span', { class: 'loc', title: j.location }, j.location) : '', j.posted ? ' · ' + when(j.posted) : '', ' · ', h('span', { class: 'muted' }, j.via + (j.also && j.also.length ? ' +' + j.also.length : ''))),
        pills.length ? h('div', { class: 'meta2' }, pills) : null,
        s && s.matched.length ? h('div', { class: 'kws' }, 'You have ', h('b', {}, s.matched.slice(0, 8).join(', ')), s.missing.length ? ' · missing ' + s.missing.slice(0, 5).join(', ') : '') : null),
      h('div', { class: 'acts' },
        h('a', { class: 'btn primary', href: j.url, target: '_blank', rel: 'noopener', title: IS_EXT ? 'Opens the application; the extension fills it' : 'Opens the application' }, 'Apply'),
        h('button', { class: 'secondary', type: 'button', disabled: isSaved, onclick: () => save(j) }, isSaved ? 'Saved' : 'Save'),
        IS_EXT || EXT ? h('button', { class: 'secondary', type: 'button', onclick: () => tailor(j), title: 'Make a version of your resume for this job' }, 'Tailor resume') : null,
        h('button', { class: 'ghost', type: 'button', onclick: () => toggleHide(j) }, hidden ? 'Unhide' : 'Hide')));
    return li;
  }
  function updateRow(j) { const old = document.querySelector(`li[data-id="${CSS.escape(j.id)}"]`); if (old) old.replaceWith(row(j)); }
  function render() {
    compute();
    const list = $('list'); list.textContent = '';
    VIEW.slice(0, shown).forEach(j => list.appendChild(row(j)));
    const la = VIEW.filter(j => F.locRank(j, S.filters.location) === 0).length;
    $('count').textContent = VIEW.length ? `${VIEW.length.toLocaleString()} jobs${S.filters.location ? ` · ${la.toLocaleString()} in ${F.terms(S.filters.location)[0]}` : ''}` : '';
    $('more').hidden = VIEW.length <= shown;
    $('empty').hidden = !!VIEW.length;
    $('empty').textContent = ALL.length ? 'No jobs match these filters.' : 'Press "Check for jobs" to load listings.';
    const credits = new Set(STATIC ? (C.credits || []) : Object.keys(C.bySource).map(k => (F.SOURCES[k.split(':')[0]] || {}).credit).filter(Boolean));
    $('credit').textContent = credits.size ? 'Listings include data from ' + Array.from(credits).join(', ') + '. Links go to the original postings.' : '';
    $('summary').textContent = C.lastCheck ? `Last checked ${when(C.lastCheck)} · ${ALL.length.toLocaleString()} listings from ${STATIC ? Object.keys(C.status).length : Object.keys(C.bySource).length} sources. Los Angeles first.` : $('summary').textContent;
    scoreVisible();
  }

  function renderSources() {
    if (STATIC) {
      const sts = Object.values(C.status || {});
      const errs = sts.filter(x => x.error);
      $('srcSummary').textContent = `${sts.length} sources, read every day on GitHub` + (errs.length ? ` · ${errs.length} with errors` : '');
      $('srcStatus').textContent = '';
      errs.concat(sts.filter(x => !x.error).sort((a, b) => (b.kept || 0) - (a.kept || 0))).forEach(x => $('srcStatus').appendChild(h('div', { class: x.error ? 'bad' : '' }, `${x.name} (${(F.SOURCES[x.type] || {}).label || x.type}): ${x.error || `${x.count} listings, ${x.kept} internships in these fields`}`)));
      return;
    }
    const P = presetList();
    $('presetN').textContent = P.length; $('presetLAN').textContent = P.filter(p => p.la).length;
    $('usePreset').checked = S.usePreset; $('presetLA').checked = S.presetLA; $('presetLA').disabled = !S.usePreset;
    document.querySelectorAll('.feeds').forEach(box => {
      box.textContent = '';
      Object.entries(F.SOURCES).filter(([t, d]) => d.kind === box.dataset.kind && t in S.feeds).forEach(([t, d]) => {
        const st = C.status[t];
        box.appendChild(h('label', { class: 'tog' }, h('input', { type: 'checkbox', checked: !!S.feeds[t], onchange: e => { S.feeds[t] = e.target.checked; $('adzunaKeys').hidden = !S.feeds.adzuna; saveSettings(); renderSources(); } }), d.label,
          st ? h('span', { class: 'note' + (st.error ? ' bad' : '') }, st.error ? '(error)' : `(${st.count})`) : null));
      });
    });
    $('adzunaKeys').hidden = !S.feeds.adzuna;
    const box = $('sources'); box.textContent = '';
    S.sources.forEach((s, i) => {
      const st = C.status[F.sourceKey(s)];
      box.appendChild(h('span', { class: 'src' + (st && st.error ? ' err' : ''), title: st && st.error || (F.SOURCES[s.type] || {}).label },
        s.name || s.ref, h('span', { class: 'n' }, st ? (st.error ? 'error' : String(st.count)) : 'not checked yet'),
        h('button', { type: 'button', title: 'Remove', 'aria-label': 'Remove ' + (s.name || s.ref), onclick: () => { S.sources.splice(i, 1); saveSettings(); renderSources(); } }, '×')));
    });
    const sts = Object.values(C.status);
    const errs = sts.filter(x => x.error);
    $('srcSummary').textContent = `${activeSources().length} sources` + (sts.length ? ` · ${errs.length} with errors last time` : '');
    $('srcStatus').textContent = '';
    if (!sts.length) $('srcStatus').textContent = 'Not checked yet.';
    errs.concat(sts.filter(x => !x.error).sort((a, b) => b.count - a.count)).slice(0, 400).forEach(x =>
      $('srcStatus').appendChild(h('div', { class: x.error ? 'bad' : '' }, `${x.name} (${(F.SOURCES[x.type] || {}).label || x.type}): ${x.error || x.count + ' listings'}`)));
  }

  function setStatus(t, bad) { $('status').textContent = t; $('status').className = 'small ' + (bad ? 'bad' : 'muted'); }

  /* ---------- the extension, when this page is the website (content/jobsite.js answers) ---------- */
  // It gives us the resume saved in the extension and takes Save / Tailor. Without the extension, the page
  // falls back to a pasted resume and a list saved in this browser.
  let EXT = null; // { resume, tracked } once the extension has said hello
  const bridge = (() => {
    const waits = new Map(); let n = 0;
    window.addEventListener('message', e => {
      if (IS_EXT || e.source !== window || e.origin !== location.origin || !e.data || e.data.source !== 'jaa-ext') return;
      if (e.data.type === 'hello') { onExtension(e.data); return; }
      const w = waits.get(e.data.id); if (w) { waits.delete(e.data.id); w(e.data.result); }
    });
    const call = (type, payload) => new Promise(res => { const id = ++n; waits.set(id, res); window.postMessage({ source: 'jaa-page', id, type, payload }, location.origin); setTimeout(() => { if (waits.delete(id)) res(null); }, 8000); });
    return { call, hello: () => window.postMessage({ source: 'jaa-page', type: 'hello' }, location.origin) };
  })();
  function setTracked(list) {
    tracked = new Map();
    (list || []).forEach(a => { if (a.key) tracked.set(a.key, a); if (a.url) tracked.set(nu(a.url), a); if (a.formUrl) tracked.set(nu(a.formUrl), a); });
  }
  function onExtension(d) {
    const first = !EXT;
    EXT = { resume: String(d.resume || '') };
    document.body.classList.add('has-ext');
    setTracked(d.tracked);
    const before = resumeText;
    const pasted = (S && S.resume) || '';
    resumeText = EXT.resume.trim().length > 40 ? EXT.resume : pasted.trim().length > 40 ? pasted : '';
    $('resumeFrom').textContent = EXT.resume.trim().length > 40 ? 'Match scores use the resume saved in your Job AI Fillout extension.' : 'Your extension has no resume yet. Add one in its settings (Resume), or paste one below.';
    $('resumeCard').classList.toggle('need', EXT.resume.trim().length <= 40);
    if (first || before !== resumeText) { scores.clear(); }
    if (S && ALL) render();
  }

  /* ---------- actions ---------- */
  async function save(j) {
    if (IS_EXT) {
      const r = await JAA.page.send({ type: 'tracker:bookmark', entry: { company: j.company, title: j.title, url: j.url, site: j.via, location: j.location, salary: j.salary } });
      if (!r || !r.ok) { setStatus((r && r.error) || 'Could not save to the tracker.', true); return; }
      await loadTracker();
    } else if (EXT) {
      const r = await bridge.call('save', { company: j.company, title: j.title, url: j.url, site: j.via, location: j.location, salary: j.salary });
      if (!r || !r.ok) { setStatus((r && r.error) || 'Could not save to your tracker in the extension.', true); return; }
      setTracked(await bridge.call('tracked'));
    } else {
      S.saved.push({ id: j.id, company: j.company, title: j.title, url: j.url, at: new Date().toISOString() }); saveSettings();
    }
    updateRow(j);
  }
  function toggleHide(j) {
    const i = S.hidden.indexOf(j.id);
    if (i >= 0) S.hidden.splice(i, 1); else S.hidden.push(j.id);
    if (S.hidden.length > 5000) S.hidden.splice(0, S.hidden.length - 5000);
    saveSettings();
    if (i < 0 && !S.filters.showHidden) { const el = document.querySelector(`li[data-id="${CSS.escape(j.id)}"]`); if (el) el.remove(); } else updateRow(j);
  }
  async function tailor(j) {
    let text = j.text;
    if (!text) text = await F.fetchDetail(j, { fetch: doFetch });
    const job = { title: j.title, company: j.company, description: text || '', url: j.url, site: j.via, key: keyOf(j.url) };
    if (IS_EXT) await JAA.page.send({ type: 'tailor:open', job });
    else if (EXT) await bridge.call('tailor', job);
  }

  async function addSource(e) {
    e.preventDefault();
    const v = $('addInput').value.trim(); if (!v) return;
    const msg = $('addMsg'); msg.className = 'small'; msg.textContent = 'Looking at that page…';
    if (IS_EXT && !(await ensureAccess())) { msg.className = 'small bad'; msg.textContent = 'Allow access to job sites to add companies.'; return; }
    try {
      const src = await F.resolvePage(/^https?:\/\//i.test(v) || /\./.test(v) ? (/^https?:/i.test(v) ? v : 'https://' + v) : v, { fetch: doFetch });
      const r = await F.fetchSource(Object.assign({}, src, { name: src.name || '' }), { fetch: doFetch, query: '' });
      if (r.error) throw new Error(r.error);
      const company = src.name || (r.jobs[0] && r.jobs[0].company) || src.ref;
      const full = Object.assign({}, src, { name: company, la: r.jobs.some(j => F.REGIONS.la.test(j.location)) });
      if (S.sources.some(s => F.sourceKey(s) === F.sourceKey(full))) { msg.textContent = company + ' is already in your list.'; return; }
      S.sources.push(full); saveSettings();
      const k = F.sourceKey(full);
      C.bySource[k] = F.merge(C.bySource[k], r.jobs.map(j => Object.assign(slim(j), { company: j.company || company })));
      C.status[k] = { at: new Date().toISOString(), count: r.jobs.length, error: '', name: company, type: full.type };
      saveCache(); rebuild(); render(); renderSources();
      msg.textContent = `Added ${company} (${(F.SOURCES[full.type] || {}).label}): ${r.jobs.length} open jobs.`;
      $('addInput').value = '';
    } catch (err) { msg.className = 'small bad'; msg.textContent = String(err && err.message || err); }
  }

  /* ---------- tracker and resume ---------- */
  async function loadTracker() {
    if (!IS_EXT) return;
    const r = await JAA.page.send({ type: 'tracker:list', limit: 5000 });
    tracked = new Map();
    ((r && r.rows) || []).forEach(a => { if (a.key) tracked.set(a.key, a); if (a.url) tracked.set(nu(a.url), a); if (a.formUrl) tracked.set(nu(a.formUrl), a); });
  }
  async function loadResume() {
    if (IS_EXT) { const { resumeMaster, profile } = await chrome.storage.local.get(['resumeMaster', 'profile']); resumeText = M.resumeTextOf(profile || {}, resumeMaster || null); }
    else resumeText = EXT && EXT.resume.trim().length > 40 ? EXT.resume : S.resume || '';
    resumeText = resumeText.trim().length > 40 ? resumeText : '';
  }

  /* ---------- filters UI ---------- */
  function bindFilters() {
    const f = S.filters;
    document.querySelectorAll('[data-field]').forEach(cb => { cb.checked = !!f.fields[cb.dataset.field]; cb.onchange = () => { f.fields[cb.dataset.field] = cb.checked; changed(); }; });
    const bind = (id, key, prop) => { const el = $(id); el[prop] = f[key]; el.addEventListener(prop === 'checked' || el.tagName === 'SELECT' ? 'change' : 'input', () => { f[key] = el[prop]; changed(); }); };
    bind('fIntern', 'internOnly', 'checked'); bind('fLocation', 'location', 'value'); bind('fKeywords', 'keywords', 'value'); bind('fExclude', 'exclude', 'value');
    bind('fAge', 'maxAgeDays', 'value'); bind('fSort', 'sort', 'value'); bind('fTop', 'topOnly', 'checked'); bind('fNew', 'onlyNew', 'checked'); bind('fHideTracked', 'hideTracked', 'checked'); bind('fShowHidden', 'showHidden', 'checked');
    $('usePreset').onchange = e => { S.usePreset = e.target.checked; saveSettings(); renderSources(); };
    $('presetLA').onchange = e => { S.presetLA = e.target.checked; saveSettings(); renderSources(); };
    $('adzunaId').value = S.keys.adzunaId; $('adzunaKey').value = S.keys.adzunaKey;
    $('adzunaId').oninput = e => { S.keys.adzunaId = e.target.value.trim(); saveSettings(); };
    $('adzunaKey').oninput = e => { S.keys.adzunaKey = e.target.value.trim(); saveSettings(); };
    $('resumeText').value = S.resume || '';
    $('resumeText').oninput = e => { S.resume = e.target.value; saveSettings(); clearTimeout(rT); rT = setTimeout(async () => { if (EXT) onExtension({ resume: EXT.resume, tracked: [...new Set(tracked.values())] }); else { await loadResume(); scores.clear(); render(); } }, 600); };
  }
  let rT = 0, cT = 0;
  function changed() { saveSettings(); shown = PAGE; clearTimeout(cT); cT = setTimeout(render, 150); }

  // GitHub Pages: one file with today's listings
  async function loadStatic(first) {
    $('refresh').disabled = true;
    try {
      const r = await fetch('../jobs.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error('jobs.json answered ' + r.status);
      const d = await r.json();
      // "new" = first seen after the data you last looked at
      if (first) { C.prevCheck = S.seenData || ''; if (d.generatedAt !== S.seenData) { S.lastSeenData = S.seenData; S.seenData = d.generatedAt; saveSettings(); } else C.prevCheck = S.lastSeenData || ''; }
      C.lastCheck = d.generatedAt;
      C.status = d.status || {};
      C.credits = d.credits || [];
      C.bySource = { daily: (d.jobs || []).map(j => Object.assign({ text: '', department: '', salary: '', category: '', terms: '', sponsorship: '' }, j)) };
      rebuild(); render(); renderSources();
      setStatus(`Updated ${new Date(d.generatedAt).toLocaleString()} by the daily run · ${ALL.length.toLocaleString()} undergrad internships from ${d.sources} sources${d.errors ? ` (${d.errors} couldn't be read)` : ''}.`);
    } catch (e) { setStatus('Could not load today\'s jobs: ' + e.message, true); }
    $('refresh').disabled = false;
  }

  async function init() {
    S = deep(DEFAULTS, (await store.get('jobFinder')) || {});
    if (S.filters.location === 'los angeles, remote') S.filters.location = DEFAULTS.filters.location; // the old default
    if (!IS_EXT) { try { const h = await fetch('../jobs.json', { method: 'HEAD', cache: 'no-cache' }); STATIC = h.ok; } catch (_) { /* server mode */ } }
    if (STATIC) {
      document.body.classList.add('static');
      bindFilters(); await loadResume();
      $('refresh').textContent = 'Reload';
      $('refresh').onclick = () => loadStatic(false);
      $('more').onclick = () => { shown += PAGE; render(); };
      $('getExt').onclick = e => { e.preventDefault(); alert('Install Job AI Fillout in Chrome (download the repo, then chrome://extensions → Developer mode → Load unpacked → the folder). Then every "Apply" link opens an application it can fill.'); };
      await loadStatic(true);
      bridge.hello();
      return;
    }
    C = Object.assign({ bySource: {}, status: {}, lastCheck: '', prevCheck: '' }, (await store.get('jobCache')) || {});
    bindFilters();
    await Promise.all([loadTracker(), loadResume()]);
    rebuild(); renderSources(); render();
    $('refresh').onclick = e => refresh(e.shiftKey);
    $('more').onclick = () => { shown += PAGE; render(); };
    $('addForm').onsubmit = addSource;
    $('getExt').onclick = e => { e.preventDefault(); alert('Install Job AI Fillout in Chrome (chrome://extensions → Load unpacked → this project\'s folder). Then every "Apply" link opens an application it can fill.'); };
    if (IS_EXT) chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && (ch.applications)) loadTracker().then(render); if (area === 'local' && (ch.profile || ch.resumeMaster)) loadResume().then(() => { scores.clear(); render(); }); });
    if (!IS_EXT) bridge.hello();
    if (!C.lastCheck) setStatus('Press "Check for jobs" to load listings. The first check reads every source and takes a few minutes.');
  }
  init().catch(e => setStatus('Could not start: ' + (e && e.message || e), true));
})();

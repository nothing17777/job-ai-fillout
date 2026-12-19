/* Repeating sections: work experience, education, certifications, languages and websites.
 * Forms show one entry (or none) and an "Add" / "Add Another" button. This finds the entries on the page, adds one for
 * everything in your profile, and decides which entry is for which job, school, ... An entry is recognised by its main
 * box (Company, School, ...) under a matching heading, so it isn't tied to one site. */
(function () {
  'use strict';
  const JAA = window.JAA, C = JAA.core, norm = C.norm, NONE = 999;
  const KINDS = {
    job: { head: /\b(work|professional|employment|job|relevant)\b.{0,20}\b(experience|history)\b|^(experience|employment)\b/i, key: /^(company|employer|organi[sz]ation)( name)?$|^name of (company|employer)$/, also: /^(job |position )?title$|^position$|^role$/,
      id: /\bworkExperience-(\d+)--|(?:^|[^a-z])(?:company[-_]?name|employer)--(\d+)\b/i, named: /\b(experience|employment|job|position|employer)\b/i },
    edu: { head: /^(your )?education(al)?\b/i, key: /^(school|university|college|institution)( (or|and) (school|university|college|institution))?( name)?$|^school name$/, also: /^degree/,
      id: /\beducation-(\d+)--school|(?:^|[^a-z])school(?:[-_]name)?--(\d+)\b/i, named: /\b(education|school|degree)\b/i },
    cert: { head: /\b(certifications?|certificates?|licen[sc]es?)\b/i, key: /^(certification|certificate|license)s?( or license)?( name)?$/, named: /\b(certification|certificate|license)\b/i },
    lang: { head: /^languages?\b/i, key: /^languages?( name)?$/, named: /\blanguage\b/i },
    web: { head: /^((personal|relevant|your|other) )?(web ?sites?|web addresses|links|urls?)\b/i, key: /^(url|website|web ?site url|web address|link)$/, named: /\b(web ?site|url|link)\b/i }
  };
  const t = el => (el && el.textContent || '').replace(/\s+/g, ' ').trim();
  const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const shown = el => el.getClientRects().length > 0 && !el.closest('#jaa-host, [data-jaa-ui]');
  const headings = () => Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"], legend')).filter(h => shown(h) && t(h) &&
    (h.tagName !== 'LEGEND' || Object.values(KINDS).some(K => t(h).length < 60 && K.head.test(t(h)))));
  const above = (el, hs) => { let last = null; for (const h of hs) if (follows(h, el) && !h.contains(el)) last = h; return last; };
  const under = (K, el, hs) => { const h = above(el, hs); return !!h && t(h).length < 60 && K.head.test(t(h)); };

  let cache = {}; // kind -> { at, rows }: looked up for every field, so kept for a moment
  function rowsOf(kind) {
    const c = cache[kind]; if (c && Date.now() - c.at < 250 && c.rows.every(r => r.el.isConnected)) return c.rows;
    const K = KINDS[kind], hs = headings(), ad = JAA.sites.detect(location), keys = [];
    document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=date]):not([type=month]):not([type=number]), select, button[aria-haspopup="listbox"]').forEach(el => {
      if (!shown(el) && !(el.parentElement && shown(el.parentElement))) return;
      const m = K.id && (el.id + ' ' + (el.getAttribute('name') || '')).match(K.id);
      const label = norm(C.labelForControl(el, ad)).replace(/ required$/, '');
      if (K.key.test(label) && (m || under(K, el, hs))) keys.push(el);
    });
    const add = addButton(kind, hs);
    const rows = keys.map(el => {
      let box = el;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        if (keys.some(k => k !== el && p.contains(k)) || (add && p.contains(add)) || p.tagName === 'FORM' || p.tagName === 'MAIN') break;
        if (hs.some(h => p.contains(h) && !(K.head.test(t(h)) && /\d$/.test(t(h))))) break; // reached the section itself
        box = p;
      }
      return { el, box };
    });
    cache[kind] = { at: Date.now(), rows };
    return rows;
  }
  function addButton(kind, hs) {
    const K = KINDS[kind]; hs = hs || headings();
    return Array.from(document.querySelectorAll('button, [role="button"], a[href="#"], a[href=""], a:not([href])')).find(b => {
      const re = /^\+?\s*add(?: another| more| new| an?)*(?: (.{2,30}))?$/i, m = t(b).match(re), a = (b.getAttribute('aria-label') || '').match(re);
      if (!m || b.disabled || !shown(b)) return false;
      const name = m[1] || (a && a[1]); if (name) return K.named.test(name);
      // Greenhouse: no heading, only <div class="education--container">
      const box = b.closest('[class*="education" i], [class*="employment" i], [class*="work-experience" i]');
      if (box && !/^(FORM|MAIN|BODY)$/.test(box.tagName)) return kind === 'edu' ? /education/i.test(box.className) : kind === 'job' && !/education/i.test(box.className);
      return under(K, b, hs);
    });
  }
  const readEl = el => {
    const box = el.closest('[data-automation-id="multiSelectContainer"]'), pill = box && box.querySelector('[data-automation-id="selectedItem"]');
    return pill ? t(pill) : C.readValue({ el, kind: el.tagName === 'BUTTON' ? 'listbutton' : el.tagName === 'SELECT' ? 'select' : el.getAttribute('role') === 'combobox' ? 'combobox' : 'text', options: el.tagName === 'SELECT' ? Array.from(el.options).map(o => ({ el: o, text: o.text, value: o.value })) : undefined }) || '';
  };
  function textsOf(kind, r) {
    const K = KINDS[kind]; let second = '';
    if (K.also) for (const el of r.box.querySelectorAll('input:not([type=hidden]):not([type=checkbox]), select, button[aria-haspopup="listbox"]')) {
      if (el !== r.el && K.also.test(norm(C.labelForControl(el, JAA.sites.detect(location))))) { second = readEl(el); break; }
    }
    return [readEl(r.el), second];
  }

  /* ---- what your profile has for each section ---- */
  const bareUrl = u => String(u || '').trim().toLowerCase().replace(/^https?:\/\/(www\.)?|^www\.|\/+$/g, '');
  let webSkip = [];
  function webLinks(p) {
    const seen = new Set();
    return ['linkedin', 'github', 'portfolio', 'website'].filter(k => !webSkip.includes(k)).map(k => String(p[k] || '').trim())
      .filter(u => /\w\.\w/.test(u) && !/\s|@/.test(u) && !seen.has(bareUrl(u)) && seen.add(bareUrl(u)))
      .map(u => (/^https?:\/\//i.test(u) ? u : 'https://' + u));
  }
  // "Spanish (Conversational)" / "English - Native" -> { name, level }
  const parseLang = s => { const m = String(s).match(/^\s*([^(:–—-]+?)\s*(?:[(:–—-]+\s*(.*?)\)?\s*)?$/); return m ? { name: m[1], level: m[2] || '' } : { name: String(s).trim(), level: '' }; };
  const FLUENT = /\b(native|fluent|fluency|bilingual|mother tongue|full professional)\b/i;
  function langs(p) {
    const b = addButton('lang'), h = b && above(b, headings()); let says = '';
    for (let x = h && h.parentElement, i = 0; x && i < 3 && t(x).length < 600; x = x.parentElement, i++) says = t(x);
    const list = (p.languages || []).map(parseLang).filter(l => l.name);
    return /\bfluent/i.test(says) ? list.filter(l => !l.level || FLUENT.test(l.level)) : list;
  }
  const CERT_WORDS = /\b(certified|certifications?|certificates?|the|in|of|for|by|from|issued|exam|credential|\d{4})\b/g;
  const certWords = s => norm(String(s).replace(/\([^)]*\)/g, ' ')).replace(CERT_WORDS, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
  const abbr = s => (String(s).match(/\(([^)]{2,12})\)/) || [])[1];
  // the same certificate, never a similar one ("Cloud Practitioner" is not "Developer")
  function sameCert(a, b) {
    if (norm(a) === norm(b)) return true;
    const x = certWords(a), y = certWords(b); if (x && x === y) return true;
    const s = [abbr(a), abbr(b)].filter(Boolean).map(norm);
    return s.length === 2 && s[0] === s[1] || s.length === 1 && (norm(a) === s[0] || norm(b) === s[0]);
  }
  const expired = s => { const m = String(s).match(/\b(?:expired|expires?d?|valid (?:until|through))\b\D{0,12}((?:19|20)\d\d)/i); return /\b(expired|in progress|pending|expected)\b/i.test(s) && !m || !!m && +m[1] < new Date().getFullYear(); };
  const LANG_ALT = { mandarin: /\bmandarin\b|^chinese( simplified)?$/, cantonese: /\bcantonese\b/, chinese: /^chinese\b|\bmandarin\b/, farsi: /\b(farsi|persian)\b/, persian: /\b(farsi|persian)\b/, tagalog: /\b(tagalog|filipino)\b/, filipino: /\b(tagalog|filipino)\b/ };
  const sameLang = (want, text) => { const w = norm(want), x = norm(text); return x === w || (LANG_ALT[w] ? LANG_ALT[w].test(x) : new RegExp('^' + w.replace(/[^a-z ]/g, '.') + '\\b').test(x)); };
  function listOf(p, kind) {
    if (kind === 'job') return (p.workHistory || []).map(j => [j.company, j.title]);
    if (kind === 'edu') return C.eduOrder(p).map(e => [e.school, e.degree]);
    if (kind === 'cert') return (p.certifications || []).filter(c => c && !expired(c)).map(c => [c, '']);
    if (kind === 'lang') return langs(p).map(l => [l.name, '']);
    return webLinks(p).map(u => [u, '']);
  }
  const SAME = {
    job: (a, b) => norm(a) === norm(b), edu: (a, b) => norm(a) === norm(b) || !!JAA.schools.match(a, [{ text: b }]),
    cert: (a, b) => sameCert(b, a), lang: (a, b) => sameLang(b, a), web: (a, b) => bareUrl(a) === bareUrl(b)
  };

  /* ---- which entry is for what: decided once per fill, so an entry you filled yourself keeps its job ---- */
  let plans = {};
  const given = new WeakMap(); // main box -> the entry we put there, so filling again never adds it twice (a site may call it "Other")
  function plan(p, kind) {
    const list = listOf(p, kind), live = rowsOf(kind), rows = live.map(r => textsOf(kind, r)), out = rows.map(() => -1), used = new Set();
    const same = (a, b) => !!norm(a) && !!norm(b) && SAME[kind](a, b), same2 = (a, b) => !!norm(a) && norm(a) === norm(b);
    const pass = fn => rows.forEach((r, i) => { if (out[i] >= 0 || !r.some(x => norm(x))) return; const k = list.findIndex((e, n) => !used.has(n) && fn(r, e)); if (k >= 0) { out[i] = k; used.add(k); } });
    live.forEach((r, i) => { const g = given.get(r.el); if (!g || (rows[i][0] && rows[i][0] !== g.text && !SAME[kind](rows[i][0], g.e[0]))) return; const k = list.findIndex((e, n) => !used.has(n) && e[0] === g.e[0] && e[1] === g.e[1]); if (k >= 0) { out[i] = k; used.add(k); } });
    pass((r, e) => same(r[0], e[0]) && same2(r[1], e[1]));
    pass((r, e) => same(r[0], e[0]));
    if (kind === 'job') pass((r, e) => same2(r[1], e[1])); // you reworded the company
    rows.forEach((r, i) => { if (out[i] < 0 && r.some(x => norm(x))) out[i] = NONE; }); // something that isn't in your profile: left alone
    const left = list.map((_, n) => n).filter(n => !used.has(n));
    out.forEach((v, i) => { if (v < 0) out[i] = left.length ? left.shift() : NONE; });
    live.forEach((r, i) => { if (list[out[i]] && !given.has(r.el)) given.set(r.el, { e: list[out[i]], text: '' }); });
    plans[kind] = { out, list };
    return left.length;
  }
  // the number of the job / school / ... this field belongs to; -1 = it isn't in a repeating section
  function index(f, kind) {
    const el = f.el || (f.els && f.els[0]); if (!el || !el.isConnected) return -1;
    const i = rowsOf(kind).findIndex(r => r.box.contains(el)); if (i < 0) return -1;
    const pl = plans[kind]; return pl && pl.out[i] != null ? pl.out[i] : i;
  }
  const entry = (p, f, kind) => { const k = index(f, kind); return k < 0 ? null : (((plans[kind] || {}).list || listOf(p, kind))[k] || ['', ''])[0]; };

  let mine = { cert: [], lang: [] }; // entries added by us, taken away again if the site has no such choice
  async function addAll(profile, on, adapter) {
    plans = {}; cache = {}; mine = { cert: [], lang: [] };
    // LinkedIn / GitHub boxes of their own already take those links
    webSkip = ['linkedin', 'github'].filter(k => document.querySelector(`input[id*="${k}" i], input[name*="${k}" i]`));
    let added = 0;
    for (const kind of Object.keys(KINDS)) {
      let left = plan(profile, kind);
      // on a site I don't know, an "Add" without any entry yet may open a window: only add next to a visible entry
      while (on && left > 0 && added < 40 && (rowsOf(kind).length || adapter.addsInline)) {
        const before = rowsOf(kind).map(r => r.el), b = addButton(kind); if (!b) break;
        C.blockSubmits(true); try { b.click(); } finally { C.blockSubmits(false); }
        let now = before;
        for (let i = 0; i < 25 && now.length <= before.length; i++) { await C.sleep(120); cache = {}; now = rowsOf(kind).map(r => r.el); }
        if (now.length <= before.length) break;
        await C.sleep(200); cache = {};
        if (mine[kind]) mine[kind].push(...rowsOf(kind).map(r => r.el).filter(e => !before.includes(e)));
        added++; left = plan(profile, kind);
      }
    }
    return added;
  }
  // "Certification" rows whose choice the site doesn't have: an empty required box would block Next
  async function clean() {
    const gone = [];
    for (const kind of Object.keys(plans)) rowsOf(kind).forEach(r => { const g = given.get(r.el); if (g && !g.text) g.text = readEl(r.el); });
    for (const kind of ['cert', 'lang']) for (const el of mine[kind]) {
      cache = {}; const all = rowsOf(kind), i = all.findIndex(r => r.el === el), r = all[i]; if (!r || readEl(r.el)) continue;
      const pl = plans[kind], name = (pl.list[pl.out[i]] || [''])[0];
      const b = Array.from(r.box.querySelectorAll('button, [role="button"]')).find(x => /^(delete|remove)\b/i.test((t(x) || x.getAttribute('aria-label') || '').trim()) && !x.closest('[data-automation-id="selectedItem"]'));
      if (!b) continue;
      C.blockSubmits(true); try { b.click(); } finally { C.blockSubmits(false); }
      await C.sleep(250); cache = {};
      if (!el.isConnected) { pl.out.splice(i, 1); gone.push(name); }
    }
    return gone;
  }
  JAA.rows = { addAll, clean, index, entry, webLinks, sameCert, sameLang, parseLang, FLUENT, _rows: rowsOf };
})();

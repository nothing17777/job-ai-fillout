/* Add what's on your LinkedIn to your profile: jobs with their dates, schools, skills, languages, certifications.
 * Three ways in: the "Read my LinkedIn" button (opens your own profile, where you are signed in, and reads only that),
 * LinkedIn's own "Save to PDF" file, or the .zip from "Get a copy of your data". LinkedIn's rules don't allow tools to
 * read its pages, so the button only runs when you press it and says so. Everything stays on this computer.
 * Nothing saved is thrown away: it adds what's missing and completes dates, and you tick what to keep. */
(function (g) {
  'use strict';
  const JAA = g.JAA = g.JAA || {};
  const norm = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  const MON = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
  const WHEN = `(?:(?:${MON})\\s+)?(?:19|20)\\d\\d`;
  const RANGE = new RegExp(`(${WHEN})(?:\\s*[-–—]\\s*(${WHEN}|Present))?`, 'i');
  const DATE_LINE = new RegExp(`^${WHEN}(?:\\s*[-–—]\\s*(?:${WHEN}|Present))?\\s*(?:\\([^)]*\\))?$`, 'i');
  const LENGTH = /^(?:(?:less than|about|almost|over)?\s*(?:an?|\d+)\s+(?:years?|yrs?|months?|mos?)\s*)+$/i; // "2 years 3 months" under a company
  const fmt = s => { const w = JAA.parseWhen(s); return !w ? '' : w.present ? 'Present' : JAA.fmtWhen ? JAA.fmtWhen(w) : s; };
  const DEG = [[/\b(ph\.?d|doctor)/i, 'Doctorate'], [/\bmaster|\bm\.?s\b|\bmba\b|\bm\.?eng/i, "Master's"], [/\bbachelor|\bb\.?s\b|\bb\.?a\b|\bb\.?eng/i, "Bachelor's"], [/\bassociate|\ba\.?s\b|\ba\.?a\b/i, "Associate's"], [/high school|\bged\b/i, 'High School'], [/boot ?camp/i, 'Bootcamp'], [/certificat/i, 'Certificate']];
  const degreeOf = s => (DEG.find(d => d[0].test(s || '')) || [0, ''])[1];
  const school = (name, degreeText, field, start, end) => { const w = JAA.parseWhen(end), now = new Date(), open = !!w && (w.present || w.y * 12 + (w.m || 12) - 1 >= now.getFullYear() * 12 + now.getMonth()); return { school: name, degreeText, degree: degreeOf(degreeText), field, start: fmt(start), end: w && w.present ? '' : fmt(end), location: '', status: open ? 'in progress' : degreeOf(degreeText) ? 'completed' : 'attended' }; };
  const empty = () => ({ firstName: '', lastName: '', email: '', phone: '', linkedin: '', location: '', summary: '', workHistory: [], education: [], skills: [], languages: [], certifications: [] });
  const bullets = lines => { const out = []; lines.forEach(l => { const b = /^\s*[•▪●\-–*·]\s+/.test(l); const x = l.replace(/^\s*[•▪●\-–*·]\s+/, '').trim(); if (!x) return; if (b || !out.length || /[.!?:]$/.test(out[out.length - 1])) out.push(x); else out[out.length - 1] += ' ' + x; }); return out.slice(0, 12); };

  /* ---- "Save to PDF": a narrow left column (contact, skills, languages) and a wide right one ---- */
  function fromLines(lines) { // [{ text, x, size, side }] in reading order
    const out = empty(), main = lines.filter(l => !l.side && !/^Page \d+ of \d+$/i.test(l.text)), side = lines.filter(l => l.side);
    const HEAD = /^(contact|top skills|languages|certifications|honou?rs[- ]awards|publications|patents)$/i;
    const parts = {}; let cur = '';
    side.forEach(l => { if (HEAD.test(l.text)) { cur = l.text.toLowerCase(); parts[cur] = []; } else if (cur) parts[cur].push(l); });
    const contact = (parts.contact || []).map(l => l.text).join('');
    out.email = (contact.match(/[\w.+-]+@[\w-]+(?:\.[a-z]{2,6})+/i) || [''])[0].replace(/(\.(?:com|edu|org|net))(?:www|http).*$/i, '$1');
    out.linkedin = (contact.match(/linkedin\.com\/in\/[\w%-]+/i) || [''])[0]; if (out.linkedin) out.linkedin = 'https://www.' + out.linkedin;
    const ph = (parts.contact || []).map(l => l.text).find(x => /\((mobile|home|work)\)/i.test(x) && x.replace(/\D/g, '').length >= 7); if (ph) out.phone = ph.replace(/\s*\(.*$/, '');
    out.skills = (parts['top skills'] || []).map(l => l.text);
    (parts.languages || []).forEach(l => { const t = l.text, a = out.languages; if (a.length && /\([^)]*$/.test(a[a.length - 1])) a[a.length - 1] += ' ' + t; else a.push(t); });
    (parts.certifications || []).forEach((l, i, all) => { const p = all[i - 1]; if (p && l.y != null && p.page === l.page && l.y - p.y < l.size * 1.45) out.certifications[out.certifications.length - 1] += ' ' + l.text; else out.certifications.push(l.text); });
    const isHead = l => /^(summary|experience|education)$/i.test(l.text) && l.size >= 13;
    const first = main.findIndex(isHead), top = main.slice(0, first < 0 ? main.length : first);
    if (top[0]) { const n = top[0].text.replace(/,.*$/, '').replace(/\([^)]*\)/g, '').trim().split(/\s+/); out.firstName = n[0] || ''; out.lastName = n.slice(1).join(' '); }
    const place = top.slice(1).reverse().find(l => /,|\barea\b/i.test(l.text) && l.text.length < 70 && !/[@|]/.test(l.text)); if (place) out.location = place.text;
    const sec = { summary: [], experience: [], education: [] }; cur = '';
    main.forEach(l => { if (isHead(l)) cur = l.text.toLowerCase(); else if (cur) sec[cur].push(l); });
    out.summary = sec.summary.map(l => l.text).join(' ');
    const X = sec.experience; let company = '', job = null, desc = [];
    const done = () => { if (job) { job.bullets = bullets(desc); out.workHistory.push(job); } job = null; desc = []; };
    const at = X.map((l, i) => (DATE_LINE.test(l.text) && i > 0 ? i : -1)).filter(i => i >= 0);
    let from = 0;
    at.forEach((i, n) => {
      const body = Math.max(...X.slice(i, i + 1).map(l => l.size)); // the date and description are the smallest text
      let s = i - 1; while (s - 1 >= from && X[s - 1].size > body + 0.3 && !(X[s - 1].size > X[i - 1].size + 0.3)) s--; // a long title can wrap
      const title = X.slice(s, i).map(l => l.text).join(' ');
      let c = s - 1; if (c >= from && LENGTH.test(X[c].text)) c--;
      let start = s; if (c >= from && X[c].size > X[i - 1].size + 0.2) { company = X[c].text; start = c; while (start - 1 >= from && X[start - 1].size > X[i - 1].size + 0.2) { start--; company = X[start].text + ' ' + company; } }
      if (job) desc = X.slice(from, start).map(l => l.text);
      done();
      const m = X[i].text.match(RANGE); let loc = ''; from = i + 1;
      const nx = X[i + 1]; if (nx && nx.size <= body + 0.3 && nx.text.length < 70 && !/[.!?]$|^[•▪●\-–*·]/.test(nx.text) && (/^[^,]+, [^,]+(, [^,]+)?$|\barea\b|^remote$/i.test(nx.text))) { loc = nx.text; from++; }
      job = { title, company, location: loc, start: fmt(m[1]), end: m[2] ? fmt(m[2]) : fmt(m[1]), bullets: [] }; job.current = job.end === 'Present';
      if (n === at.length - 1) { desc = X.slice(from).map(l => l.text); done(); }
    });
    const E = sec.education; let s = null, rest = '';
    const eduDone = () => { if (!s) return; const m = rest.match(RANGE), t = rest.replace(/·?\s*\(?\s*$/, '').split(/\s*·\s*\(/)[0].replace(m && !/·/.test(rest) ? m[0] : '\u0000', '').replace(/[·()\s]+$/, ''), k = t.indexOf(', '); out.education.push(school(s, k > 0 ? t.slice(0, k) : t, k > 0 ? t.slice(k + 2) : '', m && m[2] ? m[1] : '', m ? m[2] || m[1] : '')); s = null; rest = ''; };
    const big = Math.max(0, ...E.map(l => l.size));
    E.forEach((l, i) => { if (l.size > big - 0.3 && E.some(x => x.size < big - 0.3)) { if (s && !rest) { s += ' ' + l.text; return; } eduDone(); s = l.text; } else if (s) rest += (rest ? ' ' : '') + l.text; });
    eduDone();
    return out;
  }
  async function fromPdf(ab) {
    if (!g.pdfjsLib && JAA.page) await JAA.page.need('pdf');
    const lib = g.pdfjsLib;
    if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc && g.chrome && chrome.runtime) lib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/vendor/pdf.worker.min.js');
    const pdf = await lib.getDocument({ data: new Uint8Array(ab.slice(0)), isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
    const lines = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n), vp = page.getViewport({ scale: 1 }), cut = vp.width * 0.33, cols = [[], []];
      (await page.getTextContent()).items.forEach(it => { if (it.str && it.str.trim()) cols[it.transform[4] < cut ? 0 : 1].push({ s: it.str, x: it.transform[4], y: vp.height - it.transform[5], w: it.width, size: Math.abs(it.transform[3]) || it.height }); });
      cols.forEach((items, c) => {
        items.sort((a, b) => a.y - b.y || a.x - b.x); let cur = null;
        for (const it of items) {
          if (cur && Math.abs(it.y - cur.y) <= 2.5) { cur.items.push(it); continue; }
          cur = { y: it.y, items: [it], page: n, side: c === 0, size: it.size }; lines.push(cur);
        }
      });
    }
    lines.forEach(l => { l.items.sort((a, b) => a.x - b.x); let t = '', end = null; for (const i of l.items) { if (end != null && i.x - end > i.size * 0.15 && !/\s$/.test(t)) t += ' '; t += i.s; end = i.x + i.w; } l.text = t.replace(/[\s\u00a0]+/g, ' ').trim(); l.x = l.items[0].x; l.size = Math.max(...l.items.map(i => i.size)); });
    const ok = lines.filter(l => l.text);
    if (!ok.some(l => l.side && /^contact$/i.test(l.text)) || !ok.some(l => /linkedin/i.test(l.text))) throw new Error('This doesn\'t look like the PDF LinkedIn makes. On your LinkedIn profile press More (or Resources), then "Save to PDF".');
    return fromLines(ok);
  }

  /* ---- "Get a copy of your data": a .zip of tables ---- */
  function csv(text) {
    const rows = []; let row = [], cell = '', q = false; text = String(text).replace(/^\ufeff/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    const head = (rows.shift() || []).map(x => x.trim());
    return rows.filter(r => r.some(x => x.trim())).map(r => Object.fromEntries(head.map((k, i) => [k, (r[i] || '').trim()])));
  }
  function fromTables(read) { // read(name) -> rows
    const out = empty(), p = read('Profile')[0] || {};
    out.firstName = p['First Name'] || ''; out.lastName = p['Last Name'] || ''; out.summary = p.Summary || ''; out.location = p['Geo Location'] || '';
    const mail = read('Email Addresses'), m = mail.find(x => /yes/i.test(x.Primary)) || mail[0]; if (m) out.email = m['Email Address'] || '';
    const ph = read('PhoneNumbers')[0]; if (ph) out.phone = ph.Number || '';
    out.workHistory = read('Positions').map(j => ({ title: j.Title || '', company: j['Company Name'] || '', location: j.Location || '', start: fmt(j['Started On']), end: j['Finished On'] ? fmt(j['Finished On']) : 'Present', current: !j['Finished On'], bullets: bullets(String(j.Description || '').split(/\r?\n|(?=•)/)) }));
    out.education = read('Education').map(e => { const d = e['Degree Name'] || '', k = d.indexOf(', '); return school(e['School Name'] || '', k > 0 ? d.slice(0, k) : d, k > 0 ? d.slice(k + 2) : '', e['Start Date'], e['End Date']); });
    out.skills = read('Skills').map(s => s.Name).filter(Boolean);
    out.languages = read('Languages').map(l => l.Name + (l.Proficiency ? ` (${l.Proficiency})` : '')).filter(Boolean);
    out.certifications = read('Certifications').map(c => c.Name + (c['Finished On'] ? ` (expires ${c['Finished On']})` : '')).filter(Boolean);
    return out;
  }
  async function fromZip(ab) {
    if (!g.JSZip) await JAA.page.need('zip');
    const zip = await g.JSZip.loadAsync(ab), tables = {};
    for (const n of Object.keys(zip.files)) { const b = n.split('/').pop(); if (/^(Profile|Email Addresses|PhoneNumbers|Positions|Education|Skills|Languages|Certifications)\.csv$/i.test(b)) tables[b.slice(0, -4).toLowerCase()] = csv(await zip.files[n].async('string')); }
    if (!Object.keys(tables).length) throw new Error('This .zip isn\'t a LinkedIn data download (no Positions.csv or Profile.csv in it).');
    return fromTables(n => tables[n.toLowerCase()] || []);
  }
  async function parse(file) {
    const ab = await file.arrayBuffer();
    if (/\.zip$/i.test(file.name)) return fromZip(ab);
    if (/\.pdf$/i.test(file.name)) return fromPdf(ab);
    throw new Error('Choose the PDF from "Save to PDF", or the .zip LinkedIn emails you.');
  }

  /* ---- "Read my LinkedIn": your own profile pages, in a tab you can see ---- */
  const PAGES = ['experience', 'education', 'skills', 'certifications', 'languages'];
  // runs inside the LinkedIn page -> { path, ready, lines: [{ t, link, hr }] }
  async function readPage(section) {
    const wait = ms => new Promise(f => setTimeout(f, ms)), norm = x => String(x || '').replace(/[\s\u00a0]+/g, ' ').trim();
    const title = { experience: /^experience$/i, education: /^education$/i, skills: /^skills$/i, certifications: /^licenses & certifications$/i, languages: /^languages$/i }[section];
    const take = () => {
      const m = document.querySelector('main') || document.body, out = []; let on = false;
      for (const e of m.querySelectorAll('p,h1,h2,h3,hr')) {
        if (!e.getClientRects().length) continue;
        if (e.tagName === 'HR') { if (on) out.push({ hr: true }); continue; }
        const raw = e.innerText, t = norm(raw); if (!t) continue;
        if (!on) { if (title.test(t)) on = true; continue; }
        if (/^H\d$/.test(e.tagName) || t === 'About' && e.closest('a')) break; // the side column or the footer
        out.push({ t: raw.replace(/\u00a0/g, ' ').trim(), link: !!e.closest('a'), icon: /^[\s\u00a0]/.test(raw) || !!e.querySelector('svg') });
      }
      return { on, out };
    };
    let last = -1, still = 0, got = take();
    for (let i = 0; i < 24 && still < 3; i++) { // it loads in pieces, and long lists only load when scrolled
      const m = document.querySelector('main'); if (m) m.scrollTop = m.scrollHeight; window.scrollTo(0, document.documentElement.scrollHeight);
      await wait(500); got = take(); still = got.on && got.out.length === last ? still + 1 : 0; last = got.out.length;
    }
    return { path: location.pathname, ready: got.on, lines: got.out };
  }
  const TYPE = /^(full[- ]time|part[- ]time|self[- ]employed|freelance|contract|internship|apprenticeship|seasonal|temporary|volunteer)$/i;
  const WHEN_LINE = new RegExp(`^${WHEN}\\s*(?:[-–—]\\s*(?:${WHEN}|Present))?(?:\\s*·.*)?$`, 'i');
  const blocks = lines => lines.reduce((a, l) => { if (l.hr) a.push([]); else a[a.length - 1].push(l); return a; }, [[]]).filter(b => b.length);
  function fromPages(pages) { // { experience: lines, … }
    const out = empty(), get = k => blocks(pages[k] || []); let group = '';
    get('experience').forEach(b => {
      const at = b.map((l, i) => (WHEN_LINE.test(l.t) ? i : -1)).filter(i => i > 0); if (!at.length) return;
      const head = b.slice(0, at[0]).map(l => l.t), long = head.findIndex(t => LENGTH.test(t.split(' · ').pop())); // "1 yr 3 mos" under a company with several jobs
      if (long > 0) group = head[0];
      at.forEach((i, n) => {
        let k = i - 1; const before = n ? at[n - 1] + 1 : long > 0 ? long + 1 : 0, pre = [];
        while (k >= before && pre.length < 2) { if (!TYPE.test(b[k].t)) pre.unshift(b[k].t); k--; }
        let title, company;
        if (long > 0 || n || pre.length === 1) { title = pre[pre.length - 1] || ''; company = group; } else { title = pre[0] || ''; company = (pre[1] || '').split(' · ')[0]; group = ''; }
        const m = b[i].t.match(RANGE), next = n + 1 < at.length ? at[n + 1] : b.length; let rest = b.slice(i + 1, next), loc = '';
        if (rest[0] && rest[0].t.length < 90 && !/\n|[.!?]$|^[•\-–]/.test(rest[0].t) && (rest[0].link || /,|\barea\b|^(remote|hybrid|on-site)/i.test(rest[0].t)) && !rest[0].icon) { loc = rest[0].t.split(' · ')[0]; rest = rest.slice(1); }
        const desc = rest.filter(l => !l.link && !l.icon && !/^present$/i.test(l.t) && !/\+\d+ skills?$/i.test(l.t) && !TYPE.test(l.t)).map(l => l.t.replace(/\s*…\s*(see )?more$/i, ''));
        const job = { title, company, location: loc, start: fmt(m[1]), end: m[2] ? fmt(m[2]) : fmt(m[1]), bullets: desc.join('\n').split(/\n+/).map(x => x.replace(/^\s*[•▪●\-–*·]\s*/, '').trim()).filter(Boolean).slice(0, 12) };
        job.current = job.end === 'Present'; if (title || company) out.workHistory.push(job);
      });
    });
    get('education').forEach(b => {
      const L = b.map(l => l.t), i = L.findIndex((t, n) => n && WHEN_LINE.test(t)), m = i > 0 ? L[i].match(RANGE) : null, d = L[1] && i !== 1 && !/^(skills|grade|activities)\b/i.test(L[1]) ? L[1] : '', k = d.indexOf(', ');
      out.education.push(school(L[0], k > 0 ? d.slice(0, k) : d, k > 0 ? d.slice(k + 2) : '', m && m[2] ? m[1] : '', m ? m[2] || m[1] : ''));
    });
    out.skills = get('skills').map(b => b[0].t.replace(/\s*\((programming language|software)\)$/i, '')).filter(t => t.length < 80);
    out.languages = get('languages').map(b => b[0].t + (b[1] && /proficiency/i.test(b[1].t) ? ` (${b[1].t})` : ''));
    get('certifications').forEach(b => { const L = b.map(l => l.t).filter(t => !/^certifications from connected apps/i.test(t)); if (!L[0]) return; const x = L.join(' ').match(new RegExp(`Expire[sd]\\s+(${WHEN})`, 'i')); out.certifications.push(L[0] + (x ? ` (expires ${x[1]})` : '')); });
    // "Nothing to see for now" stands in for an empty section
    for (const k of ['skills', 'languages', 'certifications']) out[k] = out[k].filter(t => !/^nothing to see|will appear here/i.test(t));
    out.education = out.education.filter(e => !/^nothing to see|will appear here/i.test(e.school));
    return out;
  }
  const slugOf = u => { const m = String(u || '').match(/linkedin\.com\/in\/([^/?#\s]+)/i); try { return m ? decodeURIComponent(m[1]).toLowerCase() : ''; } catch (e) { return m[1].toLowerCase(); } };
  // /in/me/ always leads to the profile of whoever is signed in, so this can't read anyone else's
  async function fromSite(savedLink, say, isStopped) {
    const here = await chrome.tabs.getCurrent(), ME = 'https://www.linkedin.com/in/me/', wait = ms => new Promise(f => setTimeout(f, ms));
    const tab = await chrome.tabs.create({ url: ME });
    const look = async () => { try { return await chrome.tabs.get(tab.id); } catch (e) { throw new Error('The LinkedIn tab was closed before it finished. Press the button to try again.'); } };
    const stop = () => { if (isStopped && isStopped()) throw new Error('Stopped.'); };
    let slug = '', sent = Date.now(); const until = Date.now() + 5 * 60e3;
    while (!slug) {
      stop(); const t = await look(), u = t.url || '', s = slugOf(u);
      if (t.status === 'complete') {
        if (s && s !== 'me') { slug = s; break; }
        const signedOut = /linkedin\.com\/(login|uas|authwall|checkpoint|signup|m\/login)|accounts\.google|appleid\.apple/i.test(u) || /linkedin\.com\/?(\?|$)/i.test(u);
        if (signedOut) say('Sign in to LinkedIn in the tab that opened. This carries on by itself once you\'re in.', 'bad');
        else if (/linkedin\.com\//i.test(u) && Date.now() - sent > 6000) { sent = Date.now(); await chrome.tabs.update(tab.id, { url: ME }); } // signed in, but it opened the home page
      }
      if (Date.now() > until) throw new Error('LinkedIn wasn\'t signed in after 5 minutes. Sign in there, then press the button again.');
      await wait(700);
    }
    const saved = slugOf(savedLink);
    if (saved && saved !== 'me' && saved !== slug) throw new Error(`You're signed in to LinkedIn as "${slug}", but your profile has "${saved}". Sign in to the right account, or fix the link in your profile.`);
    const pages = {}, missed = [];
    for (const k of PAGES) {
      stop(); say(`Reading your ${k}… (${PAGES.indexOf(k) + 1} of ${PAGES.length})`);
      await chrome.tabs.update(tab.id, { url: `https://www.linkedin.com/in/${encodeURIComponent(slug)}/details/${k}/` });
      let res = null;
      for (let i = 0; i < 40; i++) { await wait(400); stop(); const t = await look(); if (t.status === 'complete' && (t.url || '').includes(`/details/${k}`)) break; }
      try { res = (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage, args: [k] }))[0].result; } catch (e) { await look(); }
      if (res && res.ready && slugOf('linkedin.com' + res.path) === slug) pages[k] = res.lines; else missed.push(k);
    }
    const li = fromPages(pages); li.linkedin = `https://www.linkedin.com/in/${slug}`; li.missed = missed;
    if (!li.workHistory.length && !li.education.length) throw new Error('Couldn\'t read your jobs or schools from the page. If LinkedIn isn\'t in English, switch it to English, or use "Save to PDF" below.');
    await chrome.tabs.remove(tab.id).catch(() => {}); if (here) await chrome.tabs.update(here.id, { active: true }).catch(() => {});
    return li;
  }

  /* ---- what would change in your profile ---- */
  const core = s => norm(s).replace(/\b(inc|llc|ltd|corp|corporation|company|co|the)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const near = (a, b) => { const x = core(a), y = core(b); return !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 4 && (` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `)))); };
  const level = s => { const w = JAA.parseWhen(s); return !w ? 0 : w.present || w.m ? 2 : 1; }; // nothing, year only, month and year
  // -> [{ text, on, apply(profile) }]
  function changes(p, li) {
    const out = [], jobs = p.workHistory || [], used = new Set();
    const label = j => [j.title, j.company].filter(Boolean).join(' at ');
    const dates = (what, saved, found, get) => {
      for (const k of ['start', 'end']) {
        const a = saved[k] || '', b = found[k] || ''; if (!b || a === b || fmt(a) === b) continue;
        const la = level(a), lb = level(b), wa = JAA.parseWhen(a), wb = JAA.parseWhen(b);
        if (la > lb) continue;
        const finer = la < lb && (!la || (wa.y === wb.y));
        out.push({ text: `${what}: ${k === 'start' ? 'started' : 'ended'} ${b}` + (a ? ` (saved: ${a})` : ''), on: finer, apply: q => { const e = get(q); if (e) { e[k] = b; if (k === 'end' && 'current' in e) e.current = b === 'Present'; } } });
      }
    };
    (li.workHistory || []).forEach(j => {
      let i = jobs.findIndex((s, n) => !used.has(n) && near(s.company, j.company) && near(s.title, j.title));
      const same = jobs.map((s, n) => n).filter(n => !used.has(n) && near(jobs[n].company, j.company));
      if (i < 0 && same.length === 1 && li.workHistory.filter(x => near(x.company, j.company)).length === 1) i = same[0];
      if (i < 0) { out.push({ text: `New job: ${label(j)}${j.start ? `, ${j.start} – ${j.end}` : ''}`, on: true, apply: q => {
        const list = q.workHistory = q.workHistory || [], when = x => { const w = JAA.parseWhen(x.start); return w && w.y ? w.y * 12 + (w.m || 1) : 0; }; // newest first
        const at = list.findIndex(x => when(x) && when(x) < when(j)); list.splice(at < 0 ? list.length : at, 0, JSON.parse(JSON.stringify(j)));
      } }); return; }
      used.add(i); const s = jobs[i], get = q => (q.workHistory || []).find(x => x.company === s.company && x.title === s.title);
      dates(label(s), s, j, get);
      if (!s.location && j.location) out.push({ text: `${label(s)}: location ${j.location}`, on: true, apply: q => { const e = get(q); if (e) e.location = j.location; } });
      if (!(s.bullets || []).length && j.bullets.length) out.push({ text: `${label(s)}: description (${j.bullets.length} line${j.bullets.length > 1 ? 's' : ''})`, on: true, apply: q => { const e = get(q); if (e) e.bullets = j.bullets; } });
    });
    const edu = JAA.educationListOf(p), usedE = new Set();
    (li.education || []).forEach(e => {
      if (!e.school) return;
      const i = edu.findIndex((s, n) => !usedE.has(n) && (near(s.school, e.school) || (JAA.schools && JAA.schools.same && JAA.schools.same(s.school, e.school))));
      if (i < 0) { out.push({ text: `New school: ${[e.school, e.degreeText, e.field, { completed: 'finished', attended: 'no degree' }[e.status] || 'in progress'].filter(Boolean).join(', ')}`, on: !(e.degree === 'High School' && edu.concat(li.education).some(x => x.school && x.degree !== 'High School')), apply: q => { q.educationList = JAA.educationListOf(q).concat([Object.assign({ highest: false }, e)]); } }); return; }
      usedE.add(i); const s = edu[i], get = q => (q.educationList = JAA.educationListOf(q)).find(x => x.school === s.school && (x.degree || '') === (s.degree || ''));
      if (!s.field && e.field) out.push({ text: `${s.school}: field of study ${e.field}`, on: true, apply: q => { const x = get(q); if (x) x.field = e.field; } });
      dates(s.school, s, e, get);
      if (!s.degree && e.degree) out.push({ text: `${s.school}: degree ${e.degreeText}`, on: s.status !== 'attended', apply: q => { const x = q.educationList && q.educationList.find(y => y.school === s.school) || get(q); if (x) { x.degree = e.degree; x.degreeText = e.degreeText; } } });
    });
    for (const [k, word] of [['skills', 'skill'], ['certifications', 'certification'], ['languages', 'language']]) {
      const plain = x => norm(k === 'languages' ? String(x).replace(/\(.*$/, '') : x), have = (p[k] || []).map(plain);
      const add = (li[k] || []).filter((x, i, a) => plain(x) && !(k === 'languages' && plain(x) === 'chinese' && have.some(y => /mandarin|cantonese|chinese/.test(y))) && !have.includes(plain(x)) && a.findIndex(y => plain(y) === plain(x)) === i);
      if (add.length) out.push({ text: `New ${word}${add.length > 1 ? 's' : ''}: ${add.join(', ')}`, on: true, apply: q => { q[k] = (q[k] || []).concat(add); } });
      if (k === 'languages') (li[k] || []).forEach(x => { // "Mandarin" -> "Mandarin (Native or Bilingual)": forms ask how well you speak it
        const i = have.indexOf(plain(x)); if (i >= 0 && /\(/.test(x) && !/\(/.test(p[k][i])) out.push({ text: `${p[k][i]}: ${x.replace(/^[^(]*\(|\)\s*$/g, '')}`, on: true, apply: q => { q[k] = q[k].map(y => (y === p[k][i] ? x : y)); } });
      });
    }
    for (const [k, word] of [['firstName', 'First name'], ['lastName', 'Last name'], ['email', 'Email'], ['phone', 'Phone'], ['linkedin', 'LinkedIn link'], ['location', 'Location'], ['summary', 'Summary']]) if (li[k] && !p[k]) out.push({ text: `${word}: ${String(li[k]).slice(0, 120)}`, on: true, apply: q => { q[k] = li[k]; } });
    return out;
  }
  function apply(p, list) {
    const q = JSON.parse(JSON.stringify(p)); list.forEach(c => c.apply(q));
    q.workHistory = (q.workHistory || []).map(JAA.normalizeJob); JAA.syncCurrent(q); if (JAA.syncEducation) JAA.syncEducation(q);
    return q;
  }

  function mount(root, opts) {
    const { h } = JAA.page; opts = opts || {}; root.innerHTML = '';
    const input = h('input', { type: 'file', accept: '.pdf,.zip,application/pdf,application/zip', hidden: true });
    const drop = h('div', { class: 'drop', tabindex: '0', role: 'button' }, h('div', { style: 'font-weight:700;font-size:16px' }, 'Drop your LinkedIn PDF here, or click to choose'),
      h('div', { class: 'muted small' }, 'Adds jobs, dates, schools and skills you\'re missing. Your resume file stays as it is.'));
    let busy = false, stopped = false;
    const read = h('button', { type: 'button', class: 'primary', onclick: async () => {
      if (busy) { stopped = true; return; }
      busy = true; stopped = false; read.textContent = 'Stop'; out.innerHTML = ''; say('Opening your LinkedIn profile…');
      try { const p = (await chrome.storage.local.get('profile')).profile || {}; await show(await fromSite(p.linkedin, say, () => stopped)); } catch (e) { say(e.message || String(e), 'bad'); }
      busy = false; read.textContent = 'Read my LinkedIn';
    } }, 'Read my LinkedIn');
    const msg = h('p', { class: 'muted', role: 'status' }), out = h('div');
    root.append(h('p', { class: 'muted' }, 'Opens your own LinkedIn profile in a new tab and reads your jobs, dates, schools, skills, certifications and languages. Not signed in? Sign in on that tab and it carries on.'), h('p', {}, read),
      h('p', { class: 'muted small' }, 'LinkedIn\'s rules don\'t allow tools to read its pages, and it can restrict accounts for it. This reads only your own profile, and only when you press the button. To avoid that risk, use "Save to PDF" instead: on your profile press More (or Resources), then "Save to PDF".'),
      msg, out, input, drop);
    const say = (t, k) => { msg.textContent = t; msg.className = k || 'muted'; };
    const handle = async file => {
      out.innerHTML = ''; say('Reading ' + file.name + '…');
      try {
        await show(await parse(file));
      } catch (e) { say(e.message || String(e), 'bad'); }
    };
    const show = async li => {
        const saved = async () => JAA.migrateProfile(JAA.merge(JAA.EMPTY_PROFILE, (await chrome.storage.local.get('profile')).profile));
        const list = changes(await saved(), li);
        const missed = (li.missed || []).length ? ` Couldn't read: ${li.missed.join(', ')}.` : '';
        say(`Found ${li.workHistory.length} job${li.workHistory.length === 1 ? '' : 's'} and ${li.education.length} school${li.education.length === 1 ? '' : 's'}.` + (list.length ? ' Tick what to add:' : ' Your profile already has all of it.') + missed);
        if (!list.length) return;
        const card = h('div', { class: 'card', style: 'padding:14px 18px' }), boxes = list.map(c => { const b = h('input', { type: 'checkbox' }); b.checked = c.on; card.append(h('label', { class: 'check', style: 'display:flex;gap:8px;align-items:flex-start;margin:6px 0' }, b, h('span', {}, c.text))); return b; });
        if (list.some(c => !c.on)) card.append(h('p', { class: 'muted small' }, 'Unticked ones differ from what you saved. Tick them if LinkedIn is right.'));
        const save = h('button', { class: 'primary', type: 'button', onclick: async () => {
          save.disabled = true; const pick = list.filter((c, i) => boxes[i].checked), profile = apply(await saved(), pick);
          await chrome.storage.local.set({ profile }); out.innerHTML = ''; say(`Saved ${pick.length} change${pick.length === 1 ? '' : 's'} to your profile.`, 'ok'); if (opts.onSaved) opts.onSaved(profile);
        } }, 'Add to my profile');
        card.append(h('p', {}, save)); out.append(card);
    };
    drop.addEventListener('click', () => input.click());
    drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); }); drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) handle(e.dataTransfer.files[0]); });
    input.addEventListener('change', () => { if (input.files[0]) handle(input.files[0]); input.value = ''; });
    return { handle };
  }
  JAA.linkedin = { mount, parse, fromLines, fromTables, fromPages, readPage, csv, changes, apply };
})(self);

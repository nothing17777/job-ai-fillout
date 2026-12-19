/* Add what's on your LinkedIn to your profile: jobs with their dates, schools, skills, languages, certifications.
 * Reads LinkedIn's own "Save to PDF" file, or the .zip from "Get a copy of your data". LinkedIn pages are never read:
 * LinkedIn forbids that, and it could get your account restricted. Everything stays on this computer.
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
  const school = (name, degreeText, field, start, end) => { const w = JAA.parseWhen(end), now = new Date(), open = !!w && (w.present || w.y * 12 + (w.m || 12) - 1 >= now.getFullYear() * 12 + now.getMonth()); return { school: name, degreeText, degree: degreeOf(degreeText), field, start: fmt(start), end: w && w.present ? '' : fmt(end), location: '', status: open ? 'in progress' : 'completed' }; };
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
      if (i < 0) { out.push({ text: `New school: ${[e.school, e.degreeText, e.field, e.status === 'completed' ? 'finished' : 'in progress'].filter(Boolean).join(', ')}`, on: true, apply: q => { q.educationList = JAA.educationListOf(q).concat([Object.assign({ highest: false }, e)]); } }); return; }
      usedE.add(i); const s = edu[i], get = q => (q.educationList = JAA.educationListOf(q)).find(x => x.school === s.school && (x.degree || '') === (s.degree || ''));
      if (!s.field && e.field) out.push({ text: `${s.school}: field of study ${e.field}`, on: true, apply: q => { const x = get(q); if (x) x.field = e.field; } });
      dates(s.school, s, e, get);
      if (!s.degree && e.degree) out.push({ text: `${s.school}: degree ${e.degreeText}`, on: s.status !== 'attended', apply: q => { const x = q.educationList && q.educationList.find(y => y.school === s.school) || get(q); if (x) { x.degree = e.degree; x.degreeText = e.degreeText; } } });
    });
    for (const [k, word] of [['skills', 'skill'], ['certifications', 'certification'], ['languages', 'language']]) {
      const plain = x => norm(k === 'languages' ? String(x).replace(/\(.*$/, '') : x), have = (p[k] || []).map(plain);
      const add = (li[k] || []).filter((x, i, a) => plain(x) && !have.includes(plain(x)) && a.findIndex(y => plain(y) === plain(x)) === i);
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
    const open = h('button', { type: 'button', class: 'secondary', onclick: async () => {
      const p = (await chrome.storage.local.get('profile')).profile || {}, u = String(p.linkedin || '').trim(), m = u.match(/linkedin\.com\/in\/[^/?#\s]+/i);
      chrome.tabs.create({ url: 'https://www.' + (m ? m[0] : 'linkedin.com/in/me/') });
    } }, 'Open my LinkedIn profile');
    const msg = h('p', { class: 'muted', role: 'status' }), out = h('div');
    root.append(h('p', { class: 'muted' }, 'On your LinkedIn profile press More (or Resources), then "Save to PDF", and drop that file here.'), h('p', {}, open), input, drop, msg, out);
    const say = (t, k) => { msg.textContent = t; msg.className = k || 'muted'; };
    const handle = async file => {
      out.innerHTML = ''; say('Reading ' + file.name + '…');
      try {
        const li = await parse(file), saved = async () => JAA.migrateProfile(JAA.merge(JAA.EMPTY_PROFILE, (await chrome.storage.local.get('profile')).profile));
        const list = changes(await saved(), li);
        say(`Found ${li.workHistory.length} job${li.workHistory.length === 1 ? '' : 's'} and ${li.education.length} school${li.education.length === 1 ? '' : 's'}.` + (list.length ? ' Tick what to add:' : ' Your profile already has all of it.'));
        if (!list.length) return;
        const card = h('div', { class: 'card', style: 'padding:14px 18px' }), boxes = list.map(c => { const b = h('input', { type: 'checkbox' }); b.checked = c.on; card.append(h('label', { class: 'check', style: 'display:flex;gap:8px;align-items:flex-start;margin:6px 0' }, b, h('span', {}, c.text))); return b; });
        if (list.some(c => !c.on)) card.append(h('p', { class: 'muted small' }, 'Unticked ones differ from what you saved. Tick them if LinkedIn is right.'));
        const save = h('button', { class: 'primary', type: 'button', onclick: async () => {
          save.disabled = true; const pick = list.filter((c, i) => boxes[i].checked), profile = apply(await saved(), pick);
          await chrome.storage.local.set({ profile }); out.innerHTML = ''; say(`Saved ${pick.length} change${pick.length === 1 ? '' : 's'} to your profile.`, 'ok'); if (opts.onSaved) opts.onSaved(profile);
        } }, 'Add to my profile');
        card.append(h('p', {}, save)); out.append(card);
      } catch (e) { say(e.message || String(e), 'bad'); }
    };
    drop.addEventListener('click', () => input.click());
    drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); }); drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) handle(e.dataTransfer.files[0]); });
    input.addEventListener('change', () => { if (input.files[0]) handle(input.files[0]); input.value = ''; });
    return { handle };
  }
  JAA.linkedin = { mount, parse, fromLines, fromTables, csv, changes, apply };
})(self);

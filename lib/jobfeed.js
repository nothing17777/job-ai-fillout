/* Job finder: reads job listings from public sources and turns them into one list.
 *
 *  - Lists:      SimplifyJobs and vanshb03 internship lists (open JSON on GitHub; thousands of internships
 *                at nearly every company, whatever site they're on), SimplifyJobs new-grad list.
 *  - Companies:  Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Workday, Eightfold, Oracle Cloud boards,
 *                plus Google, Apple, Amazon and Microsoft's own career sites, plus any careers page
 *                (we look for the job board it embeds, else read its schema.org JobPosting data and job links).
 *  - Feeds:      Remotive, Arbeitnow, Himalayas, Jobicy, RemoteOK, Hacker News "Who is hiring",
 *                Adzuna (needs your free API key).
 *
 * Every listing becomes { id, source, company, title, location, remote, posted, url, department, salary, category, text }.
 * `url` is the page you apply on, which the extension fills. Plain functions; `fetch` is passed in for tests.
 * Nothing here signs in anywhere, and LinkedIn / Indeed / Handshake / jobright.ai are not read (their terms forbid it). */
(function (g) {
  'use strict';
  const JAA = g.JAA = g.JAA || {};

  const TEXT_MAX = 4000;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- text helpers ---------- */
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…', bull: '•', middot: '·' };
  function decode(s) {
    return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
      if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return n ? String.fromCodePoint(n) : m; } catch (_) { return m; } }
      const v = ENT[e.toLowerCase()]; return v != null ? v : m;
    });
  }
  // Shorten a long description, keeping what the job asks for: the opening, then the requirements, not the
  // company story. A plain cut at the front often lost every skill the job needs.
  const ASKS_RE = /(qualifications|requirements|what (you|we)['’]?(ll|re| will| are)? ?(need|bring|look)|who you are|you (have|bring|should have|might|may)|must[- ]have|nice to have|skills|about you|experience (with|in)|proficien|familiar|knowledge of|pursuing|enrolled|degree|programming|responsibilities|what you['’]?(ll| will) do)/i;
  const STORY_RE = /(equal opportunity|accommodation|benefits|perks|401|dental|about (us|the company)|compensation range|all qualified applicants|regardless of|privacy|e-verify)/i;
  function condense(s, max) {
    s = String(s || ''); if (s.length <= max) return s;
    const parts = s.split(/\n+|(?<=[a-z0-9)]{2}[.!?])\s+(?=[A-Z])/).map(x => x.trim()).filter(Boolean);
    let near = 0;
    const rank = parts.map((p, i) => { if (STORY_RE.test(p)) { near = 0; return 9; } if (ASKS_RE.test(p)) near = 14; else if (near) near--; return near ? 1 : i < 3 ? 0 : 5; });
    const keep = new Set(); let n = 0;
    parts.map((p, i) => i).sort((a, b) => rank[a] - rank[b] || a - b).forEach(i => { const l = Math.min(parts[i].length, 600) + 1; if (n + l <= max) { keep.add(i); n += l; } });
    return parts.filter((p, i) => keep.has(i)).map(p => p.slice(0, 600)).join('\n');
  }
  function htmlToText(html, max) {
    let s = String(html || '');
    if (/&lt;\/?[a-z]/i.test(s)) s = decode(s);
    s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<li[^>]*>/gi, '\n• ')
      .replace(/<\/(p|div|h[1-6]|li|ul|ol|tr|section)>|<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ');
    return decode(s).replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max || TEXT_MAX * 3);
  }
  const clip = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  function iso(v) {
    if (v == null || v === '') return '';
    if (typeof v === 'string' && /^\d+$/.test(v)) v = +v;
    if (typeof v === 'number') v = v < 1e12 ? v * 1000 : v;
    if (typeof v === 'string') { // Workday: "Posted Today", "Posted 3 Days Ago", "Posted 30+ Days Ago"
      const m = v.match(/posted\s+(today|yesterday|(\d+)\+?\s+days?\s+ago)/i);
      if (m) return new Date(Date.now() - (m[1].toLowerCase() === 'today' ? 0 : m[1].toLowerCase() === 'yesterday' ? 1 : +m[2]) * 864e5).toISOString();
    }
    const d = new Date(v); return isNaN(d) ? '' : d.toISOString();
  }
  const REMOTE_RE = /\bremote\b|anywhere|work from home|\bwfh\b/i;
  const titleCase = s => String(s || '').replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const qs = o => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');

  /* ---------- what we look for ---------- */
  // Fields: a job counts when its title (or list category) names one of them.
  const FIELDS = {
    swe: { label: 'Software engineering', re: /\b(software|swe|sde|developer|programmer|full[- ]?stack|front[- ]?end|back[- ]?end|web|mobile|ios|android|platform|infrastructure|devops|dev ops|sre|site reliability|cloud|distributed|systems? (engineer|developer|software)|computer science|\bcs\b|application(s)? (engineer|developer)|game (developer|programmer|engineer)|gameplay|engine programmer|tools? (engineer|developer)|automation engineer|qa engineer|quality engineer|test (automation|engineer)|sdet|coding)\b/i, cats: /software/i },
    security: { label: 'Cybersecurity', re: /\b(security|cyber|cybersecurity|infosec|penetration|pen ?test|threat|vulnerabilit|red team|blue team|appsec|soc analyst|incident response|cryptograph|forensic|malware|identity (and|&) access|grc|detection engineer)/i, cats: /secur/i },
    aiml: { label: 'AI / ML / data', re: /(\bai\b|a\.i\.|artificial intelligence|machine learning|\bml\b|mlops|deep learning|data scien|data engineer|data analyst|analytics engineer|\bnlp\b|natural language|computer vision|\bllm|genai|generative|research (scientist|engineer)|applied scientist|robotics|perception|autonomy|autonomous|reinforcement|quant(itative)? (research|developer))/i, cats: /\bai\b|\bml\b|data|machine learning/i },
    ee: { label: 'Electrical / hardware', re: /\b(electrical|electronics?|\bee\b|ece|hardware|embedded|firmware|fpga|asic|vlsi|rtl|silicon|semiconductor|chip|soc design|analog|mixed[- ]signal|\brf\b|radio frequency|antenna|microwave|power (electronics|systems|engineer|integrity)|circuit|pcb|board design|signal (processing|integrity)|dsp|controls? (engineer|systems)|mechatronics|avionics|photonics|optical engineer|test engineer|validation engineer|product engineer|layout engineer|design verification|physical design|battery|motor control)/i, cats: /hardware|electrical/i }
  };
  const NOT_INTERN_RE = /\b(new grad|new graduate|university graduate|recent graduate|full[- ]time|early career(?! intern)|entry[- ]level)\b/i;
  const INTERN_RE = /\b(intern|interns|internship|internships|co-?op|coop|student (researcher|engineer|developer)|summer (20\d\d|analyst|associate)|apprentice(ship)?|university (program|graduate)|early (career|talent) intern)\b/i;

  function inScope(j, scope) {
    if (!scope) return true;
    if (scope.internOnly && (!INTERN_RE.test(j.title + ' ' + (j.terms || '')) || (NOT_INTERN_RE.test(j.title) && !/\bintern/i.test(j.title)))) return false;
    const on = Object.keys(FIELDS).filter(k => scope.fields && scope.fields[k]);
    if (!on.length) return true;
    return on.some(k => FIELDS[k].re.test(j.title) || (j.category && FIELDS[k].cats.test(j.category)));
  }
  const fieldsOf = j => Object.keys(FIELDS).filter(k => FIELDS[k].re.test(j.title) || (j.category && FIELDS[k].cats.test(j.category)));

  // Undergrads: false when a listing is only for Master's, MBA, PhD, postdoc or high school students.
  // A listing that also takes undergrads ("BS/MS", "undergraduate or graduate") stays, and so does one that doesn't say.
  const UNDERGRAD_RE = /\bunder-?grad|\bbachelor|\bbaccalaureate|\bfreshm[ae]n|\bsophomores?\b|\brising (juniors?|seniors?)\b|\b(college|university) (juniors?|seniors?)\b|\bjuniors?,? (or |and )?seniors?\b|\bseniors?,? or (ms|master|grad)|\bassociate['’]?s degree/i;
  const BS_RE = /\bB\.?\s?S\.?c?\b|\bB\.?A\.?(?=\s*(\/|,|or\b|degree|in\b))|\bB\.?Eng\b|\bB\.?Tech\b/; // case matters
  const POST_RE = /\bpost[- ]?(undergrad\w*|bachelor\w*|bacc\w*)/ig;
  const takesUndergrads = s => { s = s.replace(POST_RE, ' '); return UNDERGRAD_RE.test(s) || BS_RE.test(s); };
  // "graduate" counts in a title, but not "new graduate" / "entry-level graduate"; "master" alone can be "master data" or "scrum master"
  const GRAD_TITLE_RE = /\bph\.?\s?d\b|\b(pre|post)[- ]?doc|\bdoctora(l|te)\b|\bmasters\b|\bmaster['’]s|\bmaster (degree|level|student)|[\/(]\s*master\b|\bmaster\s*[\/)]|\bmba\b|(?<!\b(new|recent|entry[- ]level|university|college) )\bgrad(uate)?\b|\bpost[- ]?(undergrad|bachelor|bacc)|\bhigh school\b/i;
  const MS_RE = /\bM\.?S\.?c?\b(?! (office|excel|dynamics|teams|access|project)\b)|\bM\.?Eng\b/i;
  const GRAD_DEGREE = "(ph\\.?\\s?d|doctora(l|te)|master['’]?s|mba\\b|m\\.?s\\.?c?\\b(?! (office|excel))|(?<!under)(?<!under-)graduate (degree|program|school|student|studies))";
  const GRAD_NEED_RE = new RegExp("\\b(pursuing|enrolled|enrollment|working towards?|studying|completing|candidates?|students?|degree level|in the process of (receiving|obtaining|earning))\\b[^\\n;•]{0,90}?\\b" + GRAD_DEGREE + '|\\b' + GRAD_DEGREE + '[^\\n.;•]{0,25}\\b(students?|candidates?)\\b', 'i');
  const SOFT_RE = /\b(prefer(red|ably)?|a plus|bonus|nice to have|ideally|alongside|mentor|view our opening)\b/i;
  function forUndergrads(j) {
    const title = String(j.title || '').replace(/(?<!intern(ship)?|co-?op),\s*MS\s*$/i, ''); // "Canton, MS" is Mississippi
    if (takesUndergrads(title)) return true;
    if (GRAD_TITLE_RE.test(title) || MS_RE.test(title)) return false;
    if (j.text && takesUndergrads(String(j.text))) return true; // the posting itself beats a list's label
    const deg = String(j.degrees || ''); // some lists say which degrees they take
    if (deg && !takesUndergrads(deg) && /ph\.?d|master|graduate|\bms\b|doctor/i.test(deg)) return false;
    const text = String(j.text || '');
    if (!text || takesUndergrads(text)) return true;
    return !text.split(/\n|;|•|(?<=[a-z)]{2}\.)\s+(?=[A-Z])/).some(s => GRAD_NEED_RE.test(s) && !SOFT_RE.test(s));
  }

  // Regions: a location term like "los angeles" matches the whole area.
  const REGIONS = {
    'los angeles': /los angeles|\bla\b(?!\s+(jolla|paz|crosse|porte|grange|quinta|mesa))|santa monica|culver city|el segundo|playa vista|pasadena(?![\s,-]*(?:wisconsin|wi\b|arizona|az\b|texas|tx\b|colorado|co\b|maryland|md\b))|burbank|glendale(?![\s,-]*(?:wisconsin|wi\b|arizona|az\b|texas|tx\b|colorado|co\b|maryland|md\b))|irvine|long beach|torrance|hawthorne|redondo beach|manhattan beach|hermosa beach|venice|marina del rey|inglewood|carson|gardena|van nuys|woodland hills|thousand oaks|westlake village|agoura hills|calabasas|santa clarita|valencia|chatsworth|northridge|costa mesa|newport beach|santa ana|anaheim|orange,? ca|tustin|fullerton|lake forest|mission viejo|aliso viejo|laguna|huntington beach|ontario,? ca|rancho cucamonga|pomona|riverside|san bernardino|downey|cerritos|alhambra|monrovia|arcadia|el monte|west covina|city of industry|sherman oaks|encino|studio city|hollywood|beverly hills|west hollywood|lancaster,? ca|palmdale|simi valley|oxnard|camarillo|ventura|seal beach|cypress,? ca|brea|azusa|san gabriel|lawndale|san pedro|commerce,? ca|vernon|edwards afb|port hueneme|point mugu|orange county|southern california|socal/i,
    'california': /california|,\s*ca\b|\bca,\s*(us|usa|united states)|\bcalif\b|san francisco|bay area|silicon valley|san jose|santa clara|sunnyvale|mountain view|palo alto|menlo park|cupertino|redwood city|oakland|berkeley|fremont|milpitas|san mateo|foster city|south san francisco|emeryville|san diego|sacramento|los angeles|irvine|pasadena(?![\s,-]*(?:wisconsin|wi\b|arizona|az\b|texas|tx\b|colorado|co\b|maryland|md\b))|santa monica|el segundo|long beach|culver city|burbank|torrance|hawthorne|livermore|pleasanton|san ramon|walnut creek|carlsbad|la jolla|santa barbara|goleta|davis,? ca|los gatos|campbell|san bruno|burlingame|newark,? ca|union city|hayward|vacaville|fresno|bakersfield|riverside|orange county|socal|norcal/i
  };
  // Same-named places elsewhere ("Ontario, Canada", "Glendale, WI", "Ruston, LA") don't count, checked one place at a time.
  const CALI_RE = /\bca\b|calif|los angeles/i;
  const ELSEWHERE_RE = /[,\s-](A[KLRZ]|C[OT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY])(?=$|[,\s(-])|\b(LA|Louisiana)\b.*Bossier/;
  const ABROAD_RE = /\b(canada|toronto|markham|france|spain|italy|germany|united kingdom|england|india|mexico|australia|venezuela|chile|wisconsin|arizona|texas|colorado|florida|illinois|louisiana|maryland|massachusetts|new jersey|north carolina|ohio|pennsylvania|virginia)\b|, (can|uk)$/i;
  { const la = REGIONS['los angeles'];
    REGIONS['los angeles'] = { test: l => String(l || '').split(/\s*[;|]\s*/).some(x => la.test(x) && (CALI_RE.test(x) || !(ELSEWHERE_RE.test(x) || ABROAD_RE.test(x)))) }; }
  // "Toronto, ON, CA": that CA is Canada
  const CANADA_RE = /\bcanada\b|\b(ON|BC|QC|AB|MB|SK|NS|NB|NL|PE),?\s*CA\b|\b(toronto|montreal|vancouver|ottawa|calgary|edmonton|ontario|quebec|british columbia|alberta)\b(?!,?\s*(ca|california)\b(?!.*canada)\s*(,|$|\d))|\btoronto\b/i;
  { const cal = REGIONS.california;
    REGIONS.california = { test: l => String(l || '').split(/\s*[;|]\s*/).some(x => cal.test(x) && !CANADA_RE.test(x)) }; }
  REGIONS.la = REGIONS['los angeles']; REGIONS.socal = REGIONS['los angeles']; REGIONS.ca = REGIONS.california; REGIONS['bay area'] = /san francisco|bay area|silicon valley|san jose|santa clara|sunnyvale|mountain view|palo alto|menlo park|cupertino|redwood city|oakland|berkeley|fremont|milpitas|san mateo|foster city|south san francisco|emeryville|los gatos|campbell|san bruno|burlingame|pleasanton|livermore|san ramon|walnut creek|hayward|newark,? ca|union city/i;
  const regionRe = t => REGIONS[t] || null;

  // When searching for internships, stop paging once a page has no internship titles (search engines match "internal" too).
  const pageDone = (ctx, titles) => !!ctx.query && /intern/i.test(ctx.query) && !titles.some(t => INTERN_RE.test(t || ''));

  /* ---------- sources ---------- */
  // Each source: label, kind ('list' | 'company' | 'feed'), origins (host access needed), run(src, ctx) -> raw jobs.
  // ctx: { fetch, query: 'intern', location: 'California' }
  async function getJSON(ctx, url, init) {
    const r = await ctx.fetch(url, Object.assign({ headers: { Accept: 'application/json' }, credentials: 'omit', cache: 'no-store' }, init || {}));
    if (r.status === 404) { const e = new Error('Not found (404)'); e.status = 404; throw e; }
    if (r.status === 429) { const e = new Error('Too many requests (429), try again later'); e.status = 429; throw e; }
    if (!r.ok) { const e = new Error('Answered ' + r.status); e.status = r.status; throw e; }
    return r.json();
  }
  async function getText(ctx, url) {
    const r = await ctx.fetch(url, { credentials: 'omit', cache: 'no-store', headers: { Accept: 'text/html,application/xhtml+xml' } });
    if (!r.ok) { const e = new Error('Answered ' + r.status); e.status = r.status; throw e; }
    return r.text();
  }
  const SIMPLIFY = (repo, branch) => `https://raw.githubusercontent.com/${repo}/${branch || 'dev'}/.github/scripts/listings.json`;
  function parseRepoList(d, label) {
    return (Array.isArray(d) ? d : []).filter(j => j.active !== false && j.is_visible !== false && j.url).map(j => {
      const loc = clip((j.locations || []).join('; '));
      return { jid: j.id || j.url, company: j.company_name, title: j.title, location: loc, remote: REMOTE_RE.test(loc), posted: iso(j.date_posted || j.date_updated), url: j.url, category: j.category || '', terms: (j.terms || []).join(', ') || j.season || '', sponsorship: j.sponsorship || '', via: label };
    });
  }

  // Zapply's README tables: | **Company** | Role | Location | Posted (13m, 2h, 3d, 1w) | Visa | [Apply](url) |
  function parseZapply(md, label, defaultCat) {
    const out = []; let cat = defaultCat || '';
    const ago = s => { const m = String(s).trim().match(/^(\d+)\s*(m|h|d|w|mo)$/); if (!m) return ''; const n = +m[1], u = { m: 6e4, h: 36e5, d: 864e5, w: 6048e5, mo: 2592e6 }[m[2]]; return new Date(Date.now() - n * u).toISOString(); };
    String(md).split('\n').forEach(line => {
      const sm = line.match(/<summary>.*?<strong>([^<]+)<\/strong>/); if (sm) { cat = sm[1].trim(); return; }
      if (!/^\|\s*\*\*/.test(line)) return;
      const c = line.split('|').slice(1, -1).map(x => x.trim());
      const url = (line.match(/\]\((https?:\/\/[^)\s]+)\)\s*\|?\s*$/) || [])[1]; if (!url || c.length < 5) return;
      const company = c[0].replace(/\*\*/g, '').trim(), loc = clip(c[2]);
      out.push({ jid: url.replace(/[?&]utm_source=zapply/, ''), company, title: decode(c[1]), location: loc, remote: REMOTE_RE.test(loc), posted: ago(c[3]), url: url.replace(/[?&]utm_source=zapply$/, ''), category: /software/i.test(cat) ? 'Software' : /data|ai/i.test(cat) ? 'AI/ML/Data' : /hardware/i.test(cat) ? 'Hardware' : cat, sponsorship: /sponsor/i.test(c[4]) ? 'Offers Sponsorship' : '', via: label });
    });
    return out;
  }

  // Other README tables (speedyapply, resumax, DereC4 …): columns are found by their headings.
  const domainOf = u => { try { const h = new URL(u).hostname.toLowerCase().replace(/^(www|careers?|jobs?|[\w-]*careers[\w-]*)\./, ''); return /simplify|speedyapply|resumax|imgur|shields|github/.test(h) ? '' : h; } catch (_) { return ''; } };
  function parseTables(md, label) {
    const out = []; let col = null, cat = '', last = '';
    const links = s => Array.from(String(s).matchAll(/\]\((https?:\/\/[^)\s]+)\)|href="(https?:\/\/[^"]+)"/g)).map(m => decode(m[1] || m[2]));
    const plain = s => clip(decode(String(s).replace(/<br\s*\/?>/gi, '; ').replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[((?:\\.|[^\[\]\\]|\[[^\]]*\])*)\]\([^)]*\)/g, '$1').replace(/\\([\[\]()|_*])/g, '$1').replace(/<[^>]+>/g, ' ').replace(/\*\*/g, '')).replace(/[\u{1F000}-\u{1FFFF}\u2600-\u27BF\uFE0F\u200D]/gu, ''));
    const clean = u => u.replace(/([?&])(utm_[a-z]+|ref|src)=[^&#]*/g, '$1').replace(/[?&]+(?=$|#)/, '').replace(/\?&+/, '?');
    const when = s => {
      const m = s.match(/(\d+)\s*(mo|m|h|d|w)\b/i); if (m) return new Date(Date.now() - m[1] * { m: 6e4, h: 36e5, d: 864e5, w: 6048e5, mo: 2592e6 }[m[2].toLowerCase()]).toISOString();
      if (/^\d{4}-\d\d-\d\d/.test(s)) return iso(s);
      const d = s.match(/^([A-Z][a-z]{2}) (\d{1,2})(?:, (\d{4}))?$/); if (!d) return '';
      let t = Date.parse(`${d[1]} ${d[2]}, ${d[3] || new Date().getFullYear()}`); if (!d[3] && t > Date.now() + 864e5) t -= 365 * 864e5; return isNaN(t) ? '' : new Date(t).toISOString();
    };
    String(md).split('\n').forEach(line => {
      const hd = line.match(/^#{1,4}\s+(.+)/) || line.match(/<summary>(.*?)<\/summary>/); if (hd) { cat = plain(hd[1]); return; }
      if (!/^\s*\|/.test(line)) { if (!line.trim()) col = null; return; }
      const c = line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(x => x.trim());
      const names = c.map(x => plain(x).toLowerCase());
      if (names.some(n => /^company/.test(n)) && names.some(n => /^(role|position|title|job)/.test(n))) {
        const at = re => names.findIndex(n => re.test(n));
        col = { co: at(/^company/), title: at(/^(role|position|title|job)/), loc: at(/^location/), pay: at(/^(salary|pay|comp(ensation)?\b)/), age: at(/^(age|posted|date|added)/), link: at(/^(posting|apply|application|link)/) }; return;
      }
      if (!col || /^[\s:|-]+$/.test(line) || c.length < 3) return;
      let company = plain(c[col.co]).replace(/\s+job board$/i, ''); if (/^[↳"]?$/.test(company)) company = last; else last = company;
      const title = plain(c[col.title] || ''), url = (links(c[col.link] || '')[0] || links(c[col.title] || '')[0] || ''); if (!url || !title || !company) return;
      const loc = clip(plain(c[col.loc] || '').replace(/\s*\+\d+$/, '')), u = clean(url);
      out.push({ jid: u, company, domain: domainOf(links(c[col.co] || '')[0] || ''), title, location: loc, remote: REMOTE_RE.test(loc), posted: col.age >= 0 ? when(plain(c[col.age] || '')) : '', url: u, salary: col.pay >= 0 ? plain(c[col.pay] || '') : '', section: cat, via: label });
    });
    return out;
  }
  const RAW = 'https://raw.githubusercontent.com/';
  const repoList = (label, repo, path, map) => ({ label, kind: 'list', origins: [RAW + '*'], minAgeMs: 2 * 3600e3, credit: `${label.replace(/ (list|internships)$/, '')} (github.com/${repo})`,
    run: async (src, ctx) => map ? map(await getJSON(ctx, RAW + repo + '/' + path)) : parseTables(await getText(ctx, RAW + repo + '/' + path), label) });

  // COAWP leaves "PhD" / "Master's" out of its titles, so its jobs count only once the posting itself has been read
  const NEEDS_TEXT = /^coawp/;
  const coawpJob = j => { const loc = clip((j.locations || []).join('; ')); return { jid: j.id, company: j.company, title: j.title, location: loc, remote: j.work_mode === 'remote' || REMOTE_RE.test(loc), posted: iso(j.posted), url: j.apply_url, terms: (j.terms || []).join(', '), via: 'COAWP' }; };
  const SOURCES = {
    /* --- lists --- */
    simplify: { label: 'SimplifyJobs internships', kind: 'list', origins: ['https://raw.githubusercontent.com/*'], minAgeMs: 2 * 3600e3,
      credit: 'SimplifyJobs/Summer2027-Internships on GitHub',
      run: async (src, ctx) => parseRepoList(await getJSON(ctx, SIMPLIFY('SimplifyJobs/Summer2027-Internships')), 'SimplifyJobs') },
    vansh: { label: 'vanshb03 internships', kind: 'list', origins: ['https://raw.githubusercontent.com/*'], minAgeMs: 2 * 3600e3,
      credit: 'vanshb03/Summer2027-Internships on GitHub',
      run: async (src, ctx) => parseRepoList(await getJSON(ctx, SIMPLIFY('vanshb03/Summer2027-Internships')), 'vanshb03') },
    zapply: { label: 'Zapply internships', kind: 'list', origins: ['https://raw.githubusercontent.com/*'], minAgeMs: 2 * 3600e3,
      credit: 'Zapply (github.com/zapplyjobs/Internships-2027)',
      run: async (src, ctx) => parseZapply(await getText(ctx, 'https://raw.githubusercontent.com/zapplyjobs/Internships-2027/main/README.md'), 'Zapply') },
    zapplyML: { label: 'Zapply ML internships', kind: 'list', origins: ['https://raw.githubusercontent.com/*'], minAgeMs: 2 * 3600e3,
      credit: 'Zapply (github.com/zapplyjobs/awesome-ml-internships-2027)',
      run: async (src, ctx) => parseZapply(await getText(ctx, 'https://raw.githubusercontent.com/zapplyjobs/awesome-ml-internships-2027/main/README.md'), 'Zapply', 'Data Science & AI') },
    dreamwork: { label: 'Dreamwork internships', kind: 'list', origins: ['https://raw.githubusercontent.com/*'], minAgeMs: 2 * 3600e3,
      credit: 'Dreamwork (github.com/dreamworkhq/Tech-Internships-2027)',
      run: async (src, ctx) => ((await getJSON(ctx, 'https://raw.githubusercontent.com/dreamworkhq/Tech-Internships-2027/main/data/listings.json')).listings || []).map(j => ({
        jid: j.id, company: j.company, title: j.title, location: clip(j.location), remote: j.remoteType === 'remote' || REMOTE_RE.test(j.location || ''), posted: iso(j.postedAt || j.firstIndexedAt),
        url: j.url, salary: j.salaryMin ? `$${(+j.salaryMin).toLocaleString('en-US')}${j.salaryMax && j.salaryMax !== j.salaryMin ? '–$' + (+j.salaryMax).toLocaleString('en-US') : ''}${j.salaryPeriod === 'hourly' ? '/h' : '/yr'}` : '', category: j.aiRoleKind && j.aiRoleKind !== 'non_ai' ? 'AI' : '', via: 'Dreamwork' })) },
    internatlas: repoList('InternAtlas', 'sonak11/internatlas', 'main/generated/exports/internships.json', d => (d.internships || []).filter(j => j.status === 'open' && j.apply_url).map(j => {
      const loc = clip((j.locations || []).map(l => [l.city, l.state || l.region, l.country === 'USA' ? '' : l.country].filter(Boolean).join(', ')).filter(Boolean).join('; '));
      const deg = (j.eligibility && j.eligibility.degree_levels) || [];
      return { jid: j.id, company: j.company && j.company.name, title: j.role + (/intern|co-?op/i.test(j.role) ? '' : ' (Internship)'), location: loc, remote: j.work_mode === 'remote' || REMOTE_RE.test(loc), posted: iso(j.dates && (j.dates.posted || j.dates.discovered)), url: j.apply_url, terms: j.season && j.year ? titleCase(j.season) + ' ' + j.year : '', via: 'InternAtlas' };
    })),
    dreamworkOpen: repoList('Dreamwork open', 'dreamworkhq/Open-Tech-Internships-2027', 'main/data/listings.json', d => (d.listings || []).map(j => ({ jid: j.id, company: j.company, domain: j.companyDomain || '', title: j.title, location: clip(j.location), remote: j.remoteType === 'remote' || REMOTE_RE.test(j.location || ''), posted: iso(j.postedAt || j.firstIndexedAt), url: j.url, category: j.aiRoleKind && j.aiRoleKind !== 'non_ai' ? 'AI' : '', via: 'Dreamwork' }))),
    aprameyak: repoList('aprameyak list', 'aprameyak/2027-tech-jobs', 'main/listings.json', d => d.filter(j => j.url && j.active !== false && Date.now() - Date.parse(j.date_added) < 30 * 864e5 /* it keeps closed jobs: recent ones only */ && /summer|intern|off|fall|winter|spring|co-?op/i.test(j.type || '')).map(j => ({ jid: j.url, company: j.company, title: j.role, location: clip(j.location), remote: REMOTE_RE.test(j.location || ''), posted: iso(j.date_added), url: j.url.replace(/[?&]utm_source=aprameyak/, ''), terms: j.season || '', degrees: j.education || '', via: 'aprameyak' }))),
    zshah: repoList('zshah101 list', 'zshah101/Automated-List-Of-Summer-2027-and-Fall-2026-Tech-Internships', 'main/docs/api/jobs.json', d => (d.jobs || []).map(j => ({ jid: j.id, company: j.company, title: j.title, location: clip(j.location), remote: !!j.remote, posted: iso(j.posted_at || j.first_seen_at), url: j.url, salary: typeof j.salary === 'string' ? j.salary : '', category: j.category || '', terms: j.season || '', via: 'zshah101' }))),
    cyber: repoList('2027 cyber jobs', 'HackedRico/2027-cyber-jobs', 'main/listings.json', d => d.filter(j => j.url && j.active !== false).map(j => ({ jid: j.url, company: j.company, title: j.role, location: clip(j.location), remote: REMOTE_RE.test(j.location || ''), posted: iso(j.date_added), url: j.url, category: 'Security', via: 'HackedRico' }))),
    applyguy: repoList('ApplyGuy', 'ApplyGuy/2027-Internships', 'main/data/internships.json', d => (d.jobs || []).filter(j => j.listingUrl).map(j => ({ jid: j.id, company: j.company, title: j.title, location: clip(j.location), remote: REMOTE_RE.test(j.location || ''), posted: iso(j.posted), url: j.listingUrl, category: j.category || '', terms: j.season || '', via: 'ApplyGuy' }))),
    speedySWE: repoList('SpeedyApply software', 'speedyapply/2027-SWE-College-Jobs', 'main/README.md'),
    speedyAI: repoList('SpeedyApply AI', 'speedyapply/2027-AI-College-Jobs', 'main/README.md'),
    resumax: repoList('Resumax', 'resumax/tech-internships', 'main/README.md'),
    derec: repoList('DereC4 list', 'DereC4/internships-and-newgrad', 'main/README.md'),
    notifyEng: repoList('Notify engineering', 'notify-careers/summer-2027-engineering-internships-us', 'main/README.md'),
    notifyOff: repoList('Notify off-season', 'notify-careers/off-season-2027-internships-us', 'main/README.md'),
    // Jobright's site may not be read by programs (its terms), so only the lists it publishes on GitHub are used, and
    // its job pages are never fetched (see fetchDetail): a job found only here links to Jobright's page.
    jobright: { label: 'Jobright internships', kind: 'list', origins: [RAW + '*'], minAgeMs: 2 * 3600e3, credit: 'Jobright (github.com/jobright-ai)',
      run: async (src, ctx) => {
        const got = await Promise.allSettled(['Software-Engineer', 'Engineer', 'Data-Analysis', 'Product-Management', 'Business-Analyst', 'Support', 'Design'].map(async k =>
          parseTables(await getText(ctx, RAW + `jobright-ai/2026-${k}-Internship/master/README.md`), 'Jobright')));
        const ok = got.filter(r => r.status === 'fulfilled'); if (!ok.length) throw got[0].reason;
        return ok.flatMap(r => r.value).filter(j => !/^game companies$/i.test(j.company)).map(j => Object.assign(j, { section: '' }));
      } },
    coawpTech: repoList('COAWP tech', 'coawp-com/US-Tech-Internships-2027', 'main/listings.json', d => d.map(coawpJob)),
    coawpEng: repoList('COAWP engineering', 'coawp-com/US-Engineering-Internships-2027', 'main/listings.json', d => d.map(coawpJob)),
    findRole: repoList('Find Your Role First', 'yt6363/summer-2027-internships', 'main/README.md'),
    jobbie: { label: 'Jobbie', kind: 'list', origins: [RAW + '*'], minAgeMs: 2 * 3600e3, credit: 'Jobbie (github.com/jobbie-bot/Summer-2027-Tech-Internships)',
      run: async (src, ctx) => parseTables(await getText(ctx, RAW + 'jobbie-bot/Summer-2027-Tech-Internships/main/README.md'), 'Jobbie').map(j => { const m = j.title.match(/^(.*?)\s+·\s+((?:[A-Z]{2})?\$.*)$/); return m ? Object.assign(j, { title: m[1], salary: m[2] }) : j; }) },
    simplifyNewGrad: { label: 'SimplifyJobs new grad', kind: 'list', origins: ['https://raw.githubusercontent.com/*'], minAgeMs: 2 * 3600e3,
      run: async (src, ctx) => parseRepoList(await getJSON(ctx, SIMPLIFY('SimplifyJobs/New-Grad-Positions')), 'SimplifyJobs') },

    /* --- company boards: src.ref is the board's id --- */
    greenhouse: { label: 'Greenhouse', kind: 'company', origins: ['https://boards-api.greenhouse.io/*'],
      run: async (src, ctx) => (await getJSON(ctx, `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(src.ref)}/jobs?content=true`)).jobs.map(j => {
        const loc = clip(j.location && j.location.name);
        return { jid: j.id, company: j.company_name || src.name, title: j.title, location: loc, remote: REMOTE_RE.test(loc + ' ' + JSON.stringify(j.metadata || '')), posted: iso(j.first_published || j.updated_at), url: j.absolute_url, department: clip((j.departments || []).map(x => x.name).join(', ')), text: htmlToText(j.content) };
      }) },
    lever: { label: 'Lever', kind: 'company', origins: ['https://api.lever.co/*'],
      run: async (src, ctx) => (await getJSON(ctx, `https://api.lever.co/v0/postings/${encodeURIComponent(src.ref)}?mode=json`)).map(j => {
        const c = j.categories || {}; const loc = clip(c.location || (c.allLocations || []).join('; '));
        const sal = j.salaryRange && j.salaryRange.min ? `${j.salaryRange.currency || ''} ${j.salaryRange.min}–${j.salaryRange.max} ${j.salaryRange.interval || ''}`.trim() : '';
        return { jid: j.id, company: src.name, title: j.text, location: loc, remote: j.workplaceType === 'remote' || REMOTE_RE.test(loc), posted: iso(j.createdAt), url: j.applyUrl || j.hostedUrl, department: clip(c.team), salary: sal,
          text: [j.descriptionPlain, (j.lists || []).map(l => l.text + '\n' + htmlToText(l.content)).join('\n'), j.additionalPlain].filter(Boolean).join('\n').slice(0, TEXT_MAX * 3) };
      }) },
    ashby: { label: 'Ashby', kind: 'company', origins: ['https://api.ashbyhq.com/*'],
      run: async (src, ctx) => (await getJSON(ctx, `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(src.ref)}?includeCompensation=true`)).jobs.filter(j => j.isListed !== false).map(j => {
        const loc = clip([j.location].concat((j.secondaryLocations || []).map(x => x.location)).filter(Boolean).join('; '));
        return { jid: j.id, company: src.name, title: j.title, location: loc, remote: !!j.isRemote || REMOTE_RE.test(loc), posted: iso(j.publishedAt), url: j.applyUrl || j.jobUrl, department: clip(j.department || j.team), salary: (j.compensation && j.compensation.compensationTierSummary) || '', text: (j.descriptionPlain || htmlToText(j.descriptionHtml)).slice(0, TEXT_MAX * 3) };
      }) },
    workable: { label: 'Workable', kind: 'company', origins: ['https://apply.workable.com/*'],
      run: async (src, ctx) => { const d = await getJSON(ctx, `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(src.ref)}?details=true`); return (d.jobs || []).map(j => {
        const loc = clip([j.city, j.state, j.country].filter(Boolean).join(', '));
        return { jid: j.shortcode, company: d.name || src.name, title: j.title, location: loc, remote: !!j.telecommuting || REMOTE_RE.test(loc), posted: iso(j.published_on || j.created_at), url: j.application_url || j.url, department: clip(j.department), text: htmlToText(j.description) };
      }); } },
    smartrecruiters: { label: 'SmartRecruiters', kind: 'company', origins: ['https://api.smartrecruiters.com/*'],
      run: async (src, ctx) => {
        const out = [];
        for (let off = 0; off < 1000; off += 100) {
          const d = await getJSON(ctx, `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(src.ref)}/postings?` + qs({ limit: 100, offset: off, q: ctx.query }));
          (d.content || []).forEach(j => { const l = j.location || {}; const loc = clip(l.fullLocation || [l.city, l.region, l.country && l.country.toUpperCase()].filter(Boolean).join(', '));
            out.push({ jid: j.id, company: (j.company && j.company.name) || src.name, title: j.name, location: loc, remote: !!l.remote || REMOTE_RE.test(loc), posted: iso(j.releasedDate), url: `https://jobs.smartrecruiters.com/${encodeURIComponent((j.company && j.company.identifier) || src.ref)}/${j.id}`, department: clip(j.department && j.department.label) }); });
          if (!(d.totalFound > off + 100)) break;
        }
        return out;
      } },
    // src.ref = "host/site", e.g. nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite. Workday rate-limits, so pages are paced.
    workday: { label: 'Workday', kind: 'company', origins: ['https://*.myworkdayjobs.com/*'], slow: 'workday',
      run: async (src, ctx) => {
        const [host, site] = src.ref.split('/'); const tenant = host.split('.')[0];
        const out = [];
        for (let off = 0; off < 400; off += 20) {
          const d = await getJSON(ctx, `https://${host}/wday/cxs/${tenant}/${site}/jobs`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: off, searchText: ctx.query || '' }) });
          (d.jobPostings || []).forEach(j => { if (!j.externalPath) return;
            out.push({ jid: j.externalPath.split('_').pop() || j.externalPath, company: src.name, title: j.title, location: clip(j.locationsText), remote: REMOTE_RE.test(j.locationsText || '') || /remote/i.test(j.remoteType || ''), posted: iso(j.postedOn), url: `https://${host}/${site}${j.externalPath}`, detail: { type: 'workday', host, tenant, site, path: j.externalPath } }); });
          if (!(d.total > off + 20) || !(d.jobPostings || []).length || pageDone(ctx, d.jobPostings.map(j => j.title))) break;
          await sleep(250);
        }
        return out;
      } },
    // src.ref = "host|domain", e.g. explore.jobs.netflix.net|netflix.com, paypal.eightfold.ai|paypal.com
    eightfold: { label: 'Eightfold', kind: 'company', origins: ['https://*.eightfold.ai/*', 'https://explore.jobs.netflix.net/*', 'https://apply.careers.microsoft.com/*'], slow: 'eightfold',
      run: async (src, ctx) => {
        const [host, domain] = src.ref.split('|'); const out = [];
        let api = 'pcsx';
        for (let start = 0; start < 500; start += 10) {
          let d;
          try { d = api === 'pcsx' ? (await getJSON(ctx, `https://${host}/api/pcsx/search?` + qs({ domain, query: ctx.query, location: ctx.location, start }))).data : await getJSON(ctx, `https://${host}/api/apply/v2/jobs?` + qs({ domain, query: ctx.query, location: ctx.location, start, num: 10 })); }
          catch (e) { if (api === 'pcsx' && start === 0) { api = 'v2'; start -= 10; continue; } throw e; }
          const ps = (d && d.positions) || [];
          ps.forEach(p => { const loc = clip((p.locations || [p.location]).filter(Boolean).join('; '));
            out.push({ jid: p.id, company: src.name, title: p.name || p.posting_name, location: loc, remote: /remote/i.test(p.workLocationOption || p.work_location_option || '') || REMOTE_RE.test(loc), posted: iso(p.postedTs || p.t_create), url: p.canonicalPositionUrl || `https://${host}${p.positionUrl || '/careers/job/' + p.id}`, department: clip(p.department), text: htmlToText(p.job_description) }); });
          if (ps.length < 10 || start + 10 >= (d.count || 0) || pageDone(ctx, ps.map(p => p.name || p.posting_name))) break;
          await sleep(200);
        }
        return out;
      } },
    // src.ref = "host/siteNumber", e.g. eeho.fa.us2.oraclecloud.com/CX_45001
    oracle: { label: 'Oracle Cloud', kind: 'company', origins: ['https://*.oraclecloud.com/*'],
      run: async (src, ctx) => {
        const [host, site] = src.ref.split('/'); const out = [];
        for (let off = 0; off < 500; off += 25) {
          const finder = `findReqs;siteNumber=${site},limit=25,offset=${off}` + (ctx.query ? `,keyword=${ctx.query}` : '') + ',sortBy=POSTING_DATES_DESC';
          const d = await getJSON(ctx, `https://${host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList.secondaryLocations&finder=${encodeURIComponent(finder)}`);
          const it = (d.items || [])[0] || {}; const list = it.requisitionList || [];
          list.forEach(j => out.push({ jid: j.Id, company: src.name, title: j.Title, location: clip(j.PrimaryLocation), remote: /remote/i.test(j.WorkplaceType || '') || REMOTE_RE.test(j.PrimaryLocation || ''), posted: iso(j.PostedDate), url: `https://${host}/hcmUI/CandidateExperience/en/sites/${site}/job/${j.Id}`, text: htmlToText([j.ShortDescriptionStr, j.ExternalQualificationsStr, j.ExternalResponsibilitiesStr].filter(Boolean).join('\n')) }));
          if (list.length < 25 || off + 25 >= (it.TotalJobsCount || 0) || pageDone(ctx, list.map(j => j.Title))) break;
        }
        return out;
      } },
    // Any careers page: resolved to a board when it embeds one (see resolvePage); otherwise its JobPosting data and job links.
    page: { label: 'Careers page', kind: 'company', origins: [],
      run: async (src, ctx) => readPage(await getText(ctx, src.ref), src.ref, src.name) },

    /* --- big companies' own sites (no board id needed) --- */
    google: { label: 'Google Careers', kind: 'company', origins: ['https://www.google.com/*'], fixedName: 'Google',
      run: async (src, ctx) => {
        const out = [];
        for (let page = 1; page <= 15; page++) {
          const html = await getText(ctx, 'https://www.google.com/about/careers/applications/jobs/results/?' + qs({ q: ctx.query, location: ctx.location, page }));
          const m = html.match(/AF_initDataCallback\(\{key: 'ds:1'[\s\S]*?data:([\s\S]*?), sideChannel/);
          if (!m) break;
          const d = JSON.parse(m[1]); const list = (d && d[0]) || [];
          list.forEach(j => { const locs = (j[9] || []).map(l => l[0]).filter(Boolean);
            out.push({ jid: j[0], company: j[7] || 'Google', title: j[1], location: locs.join('; '), remote: REMOTE_RE.test(locs.join(' ')), posted: iso(j[12] && j[12][0]), url: `https://www.google.com/about/careers/applications/jobs/results/${j[0]}`, text: htmlToText([j[10] && j[10][1], j[3] && j[3][1], j[4] && j[4][1]].filter(Boolean).join('\n')) }); });
          if (list.length < 20) break;
          await sleep(300);
        }
        return out;
      } },
    apple: { label: 'Apple Jobs', kind: 'company', origins: ['https://jobs.apple.com/*'], fixedName: 'Apple',
      run: async (src, ctx) => {
        const out = [];
        for (let page = 1; page <= 15; page++) {
          const html = await getText(ctx, 'https://jobs.apple.com/en-us/search?' + qs({ search: ctx.query, sort: 'newest', location: ctx.appleLocation, page }));
          const m = html.match(/__staticRouterHydrationData = JSON\.parse\(("(?:[^"\\]|\\.)*")\)/);
          if (!m) break;
          const s = JSON.parse(JSON.parse(m[1])); const res = (s.loaderData && s.loaderData.search) || {}; const list = res.searchResults || [];
          list.forEach(j => { const loc = clip((j.locations || []).map(l => [l.city, l.stateProvince, l.countryName].filter(Boolean).join(', ')).join('; '));
            out.push({ jid: j.positionId || j.id, company: 'Apple', title: j.postingTitle, location: loc, remote: !!j.homeOffice, posted: iso(j.postDateInGMT || j.postingDate), url: `https://jobs.apple.com/en-us/details/${j.positionId || j.id}/${j.transformedPostingTitle || ''}`, department: clip(j.team && j.team.teamName), text: clip(j.jobSummary).slice(0, TEXT_MAX * 3) }); });
          if (!list.length || out.length >= (res.totalRecords || 0)) break;
          await sleep(300);
        }
        return out;
      } },
    amazon: { label: 'Amazon Jobs', kind: 'company', origins: ['https://www.amazon.jobs/*'], fixedName: 'Amazon',
      run: async (src, ctx) => {
        const out = [];
        for (let off = 0; off < 1000; off += 100) {
          const d = await getJSON(ctx, 'https://www.amazon.jobs/en/search.json?' + qs({ base_query: ctx.query, loc_query: ctx.location, result_limit: 100, offset: off, sort: 'recent' }));
          (d.jobs || []).forEach(j => out.push({ jid: j.id_icims || j.id, company: 'Amazon', title: j.title, location: clip(j.normalized_location || j.location), remote: REMOTE_RE.test(j.location || ''), posted: iso(j.posted_date), url: 'https://www.amazon.jobs' + j.job_path, department: clip(j.job_category), text: htmlToText([j.description, 'Basic qualifications\n' + (j.basic_qualifications || ''), 'Preferred qualifications\n' + (j.preferred_qualifications || '')].join('\n')) }));
          if (!(d.jobs || []).length || off + 100 >= (d.hits || 0) || pageDone(ctx, d.jobs.map(j => j.title))) break;
        }
        return out;
      } },

    /* --- open feeds --- */
    remotive: { label: 'Remotive', kind: 'feed', origins: ['https://remotive.com/*'], minAgeMs: 6 * 3600e3, credit: 'Remotive (remotive.com)',
      run: async (src, ctx) => (await getJSON(ctx, 'https://remotive.com/api/remote-jobs?' + qs({ search: ctx.query }))).jobs.map(j => ({ jid: j.id, company: j.company_name, title: j.title, location: clip(j.candidate_required_location) || 'Remote', remote: true, posted: iso(j.publication_date), url: j.url, department: clip(j.category), salary: clip(j.salary), text: htmlToText(j.description) })) },
    arbeitnow: { label: 'Arbeitnow', kind: 'feed', origins: ['https://www.arbeitnow.com/*'], minAgeMs: 3600e3,
      run: async (src, ctx) => { const out = []; for (let p = 1; p <= 3; p++) { const d = await getJSON(ctx, 'https://www.arbeitnow.com/api/job-board-api?page=' + p); (d.data || []).forEach(j => out.push({ jid: j.slug, company: j.company_name, title: j.title, location: clip(j.location), remote: !!j.remote, posted: iso(j.created_at), url: j.url, department: clip((j.tags || []).join(', ')), text: htmlToText(j.description) })); if (!(d.links && d.links.next)) break; } return out; } },
    himalayas: { label: 'Himalayas', kind: 'feed', origins: ['https://himalayas.app/*'], minAgeMs: 3600e3,
      run: async (src, ctx) => { const out = []; for (let off = 0; off < 400; off += 20) { const d = await getJSON(ctx, 'https://himalayas.app/jobs/api?' + qs({ limit: 20, offset: off })); (d.jobs || []).forEach(j => out.push({ jid: j.guid || j.applicationLink, company: j.companyName, title: j.title, location: clip((j.locationRestrictions || []).join(', ')) || 'Remote', remote: true, posted: iso(j.pubDate), url: j.applicationLink || j.guid, department: clip((j.parentCategories || []).join(', ')), text: htmlToText(j.description) })); if ((d.jobs || []).length < 20) break; } return out; } },
    jobicy: { label: 'Jobicy', kind: 'feed', origins: ['https://jobicy.com/*'], minAgeMs: 3600e3,
      run: async (src, ctx) => (await getJSON(ctx, 'https://jobicy.com/api/v2/remote-jobs?' + qs({ count: 100, tag: ctx.query }))).jobs.map(j => ({ jid: j.id, company: j.companyName, title: decode(j.jobTitle), location: clip(j.jobGeo) || 'Remote', remote: true, posted: iso(j.pubDate), url: j.url, department: clip([].concat(j.jobIndustry || []).join(', ')), salary: j.salaryMin ? `${j.salaryCurrency || ''} ${j.salaryMin}–${j.salaryMax} ${j.salaryPeriod || ''}`.trim() : '', text: htmlToText(j.jobDescription) })) },
    remoteok: { label: 'RemoteOK', kind: 'feed', origins: ['https://remoteok.com/*'], minAgeMs: 3600e3, credit: 'Remote OK (remoteok.com)',
      run: async (src, ctx) => (await getJSON(ctx, 'https://remoteok.com/api')).filter(j => j && j.id && j.position).map(j => ({ jid: j.id, company: j.company, title: j.position, location: clip(j.location) || 'Remote', remote: true, posted: iso(j.epoch || j.date), url: j.url || j.apply_url, department: clip((j.tags || []).join(', ')), salary: j.salary_min ? `$${j.salary_min}–$${j.salary_max}` : '', text: htmlToText(j.description) })) },
    hn: { label: 'Hacker News: Who is hiring', kind: 'feed', origins: ['https://hn.algolia.com/*'], minAgeMs: 3600e3,
      run: async (src, ctx) => {
        const s = await getJSON(ctx, 'https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=5');
        const story = (s.hits || []).find(h => /who is hiring/i.test(h.title)); if (!story) return [];
        const out = [];
        for (let page = 0; page < 3; page++) {
          const d = await getJSON(ctx, `https://hn.algolia.com/api/v1/search?tags=comment,story_${story.objectID}&hitsPerPage=1000&page=${page}`);
          (d.hits || []).filter(h => String(h.parent_id) === String(story.objectID) && h.comment_text).forEach(h => {
            const text = htmlToText(h.comment_text); const first = text.split('\n')[0]; const parts = first.split(/\s+\|\s+/);
            if (parts.length < 2) return;
            const loc = parts.slice(1).find(p => /remote|onsite|on-site|hybrid|,\s*[A-Z]{2}\b|\b(sf|nyc|la|london|berlin)\b/i.test(p)) || '';
            out.push({ jid: h.objectID, company: parts[0].replace(/\(.*?\)/g, '').trim().slice(0, 80), title: first.slice(0, 200), location: clip(loc), remote: REMOTE_RE.test(first), posted: iso(h.created_at), url: `https://news.ycombinator.com/item?id=${h.objectID}`, text });
          });
          if (page + 1 >= (d.nbPages || 0)) break;
        }
        return out;
      } },
    adzuna: { label: 'Adzuna (your API key)', kind: 'feed', origins: ['https://api.adzuna.com/*'], needsKey: true, credit: 'Adzuna (adzuna.com)',
      run: async (src, ctx) => {
        if (!ctx.keys || !ctx.keys.adzunaId || !ctx.keys.adzunaKey) throw new Error('Add your free Adzuna app id and key first.');
        const out = [];
        for (let p = 1; p <= 10; p++) {
          const d = await getJSON(ctx, `https://api.adzuna.com/v1/api/jobs/us/search/${p}?` + qs({ app_id: ctx.keys.adzunaId, app_key: ctx.keys.adzunaKey, results_per_page: 50, what: ctx.query, where: ctx.location, sort_by: 'date', 'content-type': 'application/json' }));
          (d.results || []).forEach(j => out.push({ jid: j.id, company: j.company && j.company.display_name, title: j.title, location: clip(j.location && j.location.display_name), remote: REMOTE_RE.test(j.title + ' ' + (j.location && j.location.display_name)), posted: iso(j.created), url: j.redirect_url, department: clip(j.category && j.category.label), salary: j.salary_min ? `$${Math.round(j.salary_min)}–$${Math.round(j.salary_max)}` : '', text: htmlToText(j.description) }));
          if ((d.results || []).length < 50) break;
          await sleep(300);
        }
        return out;
      } }
  };

  /* ---------- any careers page ---------- */
  // Find the job board a page embeds or links to. Returns { type, ref } or null.
  function boardFromText(s) {
    s = String(s || '');
    let m;
    if ((m = s.match(/boards(?:-api)?\.greenhouse\.io\/(?:v1\/boards\/|embed\/job_board(?:\/js)?\?for=)([\w-]+)/i))) return { type: 'greenhouse', ref: m[1] };
    if ((m = s.match(/(?:job-boards|boards)\.(?:eu\.)?greenhouse\.io\/([\w-]+)/i)) && !/^(embed|v1)$/i.test(m[1])) return { type: 'greenhouse', ref: m[1] };
    if ((m = s.match(/jobs\.(?:eu\.)?lever\.co\/([\w-]+)/i))) return { type: 'lever', ref: m[1] };
    if ((m = s.match(/api\.lever\.co\/v0\/postings\/([\w-]+)/i))) return { type: 'lever', ref: m[1] };
    if ((m = s.match(/jobs\.ashbyhq\.com\/([\w%.-]+)/i)) && !/^api$/i.test(m[1])) return { type: 'ashby', ref: decodeURIComponent(m[1]) };
    if ((m = s.match(/([\w-]+\.wd\d+\.myworkdayjobs\.com)\/(?:[a-z]{2}-[A-Za-z]{2}\/)?([\w-]+)/i)) && !/^(wday|en-us)$/i.test(m[2])) return { type: 'workday', ref: m[1].toLowerCase() + '/' + m[2] };
    if ((m = s.match(/(?:jobs|careers)\.smartrecruiters\.com\/([\w-]+)/i)) && !/^(api|v1)$/i.test(m[1])) return { type: 'smartrecruiters', ref: m[1] };
    if ((m = s.match(/apply\.workable\.com\/([\w-]+)/i)) && !/^(j|api)$/i.test(m[1])) return { type: 'workable', ref: m[1] };
    if ((m = s.match(/([\w-]+)\.eightfold\.ai/i)) && !/^(www|app)$/i.test(m[1])) return { type: 'eightfold', ref: m[1].toLowerCase() + '.eightfold.ai|' + m[1].toLowerCase() + '.com' };
    if ((m = s.match(/(fa-[\w-]+\.fa\.[\w.]+oraclecloud\.com|[\w-]+\.fa\.[\w.]+oraclecloud\.com)\/hcmUI\/CandidateExperience\/[a-z-]+\/sites\/([\w-]+)/i))) return { type: 'oracle', ref: m[1].toLowerCase() + '/' + m[2] };
    return null;
  }
  const BIG = { 'google.com': 'google', 'careers.google.com': 'google', 'jobs.apple.com': 'apple', 'apple.com': 'apple', 'amazon.jobs': 'amazon', 'www.amazon.jobs': 'amazon', 'careers.microsoft.com': 'microsoft', 'jobs.careers.microsoft.com': 'microsoft', 'apply.careers.microsoft.com': 'microsoft', 'jobs.netflix.com': 'netflix', 'explore.jobs.netflix.net': 'netflix' };
  // A pasted link or "type:ref" to a source, without fetching. Null when the page has to be read first.
  function detectSource(input) {
    const s = String(input || '').trim();
    const pre = s.match(/^(greenhouse|lever|ashby|workable|smartrecruiters|workday|eightfold|oracle)\s*:\s*(\S+)$/i);
    if (pre) return { type: pre[1].toLowerCase(), ref: pre[2] };
    let u; try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch (_) { return null; }
    const h = u.hostname.toLowerCase().replace(/^www\.(?=(google|apple)\.com$)/, '');
    if (BIG[h] && (h !== 'google.com' || /careers/.test(u.pathname)) && (h !== 'apple.com' || /jobs|careers/.test(u.pathname))) return PRESET_BIG[BIG[h]];
    return boardFromText(u.href);
  }
  // Read a careers page we can't map from its address: the board it embeds, else the page itself.
  async function resolvePage(url, ctx) {
    const direct = detectSource(url); if (direct) return direct;
    const html = await getText(ctx, url);
    const b = boardFromText(html);
    if (b) return b;
    const jobs = readPage(html, url, '');
    if (!jobs.length) throw new Error('No job listings found on that page. Try the page that lists the openings, or an individual job link.');
    return { type: 'page', ref: url };
  }
  // schema.org JobPosting blocks, then links that look like job postings
  function readPage(html, base, company) {
    const out = [];
    const host = (() => { try { return new URL(base).hostname.replace(/^www\./, ''); } catch (_) { return ''; } })();
    const name = company || titleCase(host.split('.').slice(-2, -1)[0] || host);
    (String(html).match(/<script[^>]+application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi) || []).forEach(tag => {
      let d; try { d = JSON.parse(tag.replace(/^<script[^>]*>|<\/script>$/gi, '').trim()); } catch (_) { return; }
      const items = [].concat(d && d['@graph'] ? d['@graph'] : d).flatMap(x => x && x.itemListElement ? x.itemListElement.map(e => e.item || e) : [x]);
      items.filter(x => x && /JobPosting/.test([].concat(x['@type']).join(' '))).forEach(x => {
        const locs = [].concat(x.jobLocation || []).map(l => l && l.address ? [l.address.addressLocality, l.address.addressRegion, l.address.addressCountry && (l.address.addressCountry.name || l.address.addressCountry)].filter(Boolean).join(', ') : '').filter(Boolean);
        const remote = /TELECOMMUTE/i.test(x.jobLocationType || '');
        out.push({ jid: (x.identifier && (x.identifier.value || x.identifier)) || x.url || x.title, company: (x.hiringOrganization && x.hiringOrganization.name) || name, title: decode(x.title), location: locs.join('; ') || (remote ? 'Remote' : ''), remote: remote || REMOTE_RE.test(locs.join(' ')), posted: iso(x.datePosted), url: abs(x.url || base, base), text: htmlToText(x.description) });
      });
    });
    if (out.length) return out;
    const seen = new Set();
    const re = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi; let m;
    while ((m = re.exec(html))) {
      const href = abs(decode(m[1]), base); const text = clip(htmlToText(m[2], 200));
      if (!href || seen.has(href) || text.length < 6 || text.length > 140) continue;
      if (!/\/(jobs?|careers?|positions?|openings?|opportunit(y|ies)|vacanc(y|ies)|requisitions?|postings?)\/[^/?]*[\w-]{3,}|[?&](gh_jid|jobid|job_id|jid|req)=/i.test(href)) continue;
      if (/^(view all|see all|all jobs|careers?|jobs?|search|apply|learn more|back)$/i.test(text)) continue;
      seen.add(href);
      out.push({ jid: href, company: name, title: text, location: '', remote: REMOTE_RE.test(text), posted: '', url: href });
    }
    return out;
  }
  function abs(u, base) { try { return new URL(u, base).href; } catch (_) { return ''; } }

  /* ---------- job descriptions (for the match score) ---------- */
  // Fetch a description for a job that came without one. Returns text or ''.
  async function fetchDetail(job, ctx) {
    const u = job.url; let m;
    if (/^https?:\/\/([\w-]+\.)*jobright\.ai\//i.test(u)) return ''; // its terms forbid automated reading
    try {
      const wd = job.detail && job.detail.type === 'workday' ? job.detail : ((m = u.match(/^https:\/\/(([\w-]+)\.wd\d+\.myworkdayjobs\.com)\/(?:[a-z]{2}-[A-Za-z]{2}\/)?([\w-]+)(\/job\/[^?#]+)/i)) ? { host: m[1], tenant: m[2], site: m[3], path: m[4] } : null);
      if (wd) { const d = await getJSON(ctx, `https://${wd.host}/wday/cxs/${wd.tenant}/${wd.site}${wd.path.replace(/\/apply\/?$/, '')}`); return htmlToText(d.jobPostingInfo && d.jobPostingInfo.jobDescription); }
      if ((m = u.match(/greenhouse\.io\/(?:embed\/job_app\?for=([\w-]+)&token=(\d+)|([\w-]+)\/jobs\/(\d+))/i))) {
        const board = m[1] || m[3], id = m[2] || m[4]; const d = await getJSON(ctx, `https://boards-api.greenhouse.io/v1/boards/${board}/jobs/${id}`); return htmlToText(d.content);
      }
      if ((m = u.match(/jobs\.(?:eu\.)?lever\.co\/([\w-]+)\/([\w-]{36})/i))) { const d = await getJSON(ctx, `https://api.lever.co/v0/postings/${m[1]}/${m[2]}`); return [d.descriptionPlain, (d.lists || []).map(l => l.text + '\n' + htmlToText(l.content)).join('\n'), d.additionalPlain].filter(Boolean).join('\n').slice(0, TEXT_MAX * 3); }
      if ((m = u.match(/jobs\.ashbyhq\.com\/([\w%.-]+)\/([\w-]{36})/i))) { const d = await getJSON(ctx, `https://api.ashbyhq.com/posting-api/job-board/${m[1]}`); const j = (d.jobs || []).find(x => x.id === m[2]); if (!j) job.gone = true; return j ? (j.descriptionPlain || htmlToText(j.descriptionHtml)).slice(0, TEXT_MAX * 3) : ''; }
      const html = await getText(ctx, u);
      const ld = readPage(html, u, '').find(j => j.text);
      if (ld) return ld.text;
      const meta = html.match(/<meta[^>]+(?:name|property)=["'](?:og:)?description["'][^>]+content=["']([^"']{80,})/i);
      return meta ? decode(meta[1]).slice(0, TEXT_MAX * 3) : '';
    } catch (e) { if (e && (e.status === 404 || e.status === 410)) job.gone = true; return ''; } // gone: the posting was taken down
  }

  /* ---------- running sources ---------- */
  const sourceKey = src => src.type + (src.ref ? ':' + String(src.ref).toLowerCase() : '');
  // Returns { jobs, error }. Never throws.
  async function fetchSource(src, ctx) {
    const def = SOURCES[src.type];
    if (!def) return { jobs: [], error: 'Unknown source ' + src.type };
    ctx = Object.assign({ fetch: g.fetch.bind(g) }, ctx || {});
    let raw;
    try { raw = await def.run(src, ctx); } catch (e) { return { jobs: [], error: String(e && e.message || e), status: e && e.status }; }
    const key = sourceKey(src);
    const jobs = (raw || []).filter(j => j && j.title && j.url && /^https?:/.test(j.url)).map(j => ({
      id: key + ':' + j.jid, source: src.type, via: j.via || def.label, company: clip(j.company || src.name || def.fixedName || ''), title: clip(j.title), location: j.location || '',
      remote: !!j.remote, posted: j.posted || '', url: j.url, department: j.department || '', salary: j.salary || '', category: j.category || '',
      domain: j.domain || '', degrees: j.degrees || '', terms: j.terms || '', sponsorship: j.sponsorship || '', text: condense(j.text, TEXT_MAX), detail: j.detail || null, la: !!src.la
    }));
    return { jobs, error: '' };
  }
  // Run many sources: `concurrency` at a time; slow ones one at a time with a pause (Workday: per data center, wd1, wd5 …).
  async function fetchAll(sources, ctx, onEach) {
    const fast = sources.filter(s => !(SOURCES[s.type] || {}).slow);
    const lane = s => s.type === 'workday' ? 'workday ' + ((String(s.ref).match(/\.(wd\d+)\./) || [])[1] || '') : SOURCES[s.type].slow;
    const groups = {}; sources.filter(s => (SOURCES[s.type] || {}).slow).forEach(s => (groups[lane(s)] = groups[lane(s)] || []).push(s));
    const runPool = async (list, n, gap) => { let i = 0; await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const s = list[i++]; const r = await fetchSource(s, ctx); if (onEach) await onEach(s, r); if (gap) await sleep(gap); } })); };
    await Promise.all([runPool(fast, ctx.concurrency || 6, 0)].concat(Object.values(groups).map(g => runPool(g, 1, ctx.slowGap == null ? 700 : ctx.slowGap))));
  }

  /* ---------- combining, filtering ---------- */
  const normKey = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/\b(inc|llc|ltd|corp|corporation|company|co|the)\b/g, '').replace(/[^a-z0-9]+/g, '');
  const normUrl = u => String(u || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/(apply|application)\/?$/, '').replace(/\/+$/, '');
  // The posting's own id, so the same job is recognised through different links (company page, job board, "/en-US/" …).
  function postingId(u) {
    u = String(u || ''); let m;
    if ((m = u.match(/[?&]gh_jid=(\d{5,})/i) || u.match(/greenhouse\.io\/.*?\/jobs\/(\d{5,})/i) || u.match(/greenhouse\.io\/.*[?&]token=(\d{5,})/i))) return 'gh' + m[1];
    if ((m = u.match(/(?:ashbyhq\.com|lever\.co)\/.*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i))) return m[1].toLowerCase();
    if ((m = u.match(/^https?:\/\/([\w-]+)\.wd\d+\.myworkday(?:jobs|site)\.com\/.*_([A-Za-z]*-?\d[\w-]*?)(?:-\d{1,2})?(?:\/apply.*)?(?:[?#].*)?$/i))) return 'wd' + m[1].toLowerCase() + m[2].toLowerCase();
    if ((m = u.match(/smartrecruiters\.com\/[^/]+\/(\d{9,})/i))) return 'sr' + m[1];
    if ((m = u.match(/amazon\.jobs\/.*?jobs\/(\d{5,})/i))) return 'amz' + m[1];
    if ((m = u.match(/\/\/([\w.-]+)\.icims\.com\/jobs\/(\d+)/i))) return 'ic' + m[1].toLowerCase() + m[2];
    if ((m = u.match(/\/\/([\w.-]+oraclecloud\.com)\/.*\/job\/(\d+)/i))) return 'or' + m[1].toLowerCase() + m[2];
    if ((m = u.match(/[?&](?:job_?id|jid|req_?id|job|jobreq|id|ShowJob|pid)=([\w-]{4,})/i))) return normUrl(u) + '#' + m[1].toLowerCase();
    return normUrl(u);
  }
  const ST = { california: 'ca', washington: 'wa', 'new york': 'ny', texas: 'tx', massachusetts: 'ma', colorado: 'co', illinois: 'il', virginia: 'va', florida: 'fl', georgia: 'ga', arizona: 'az', oregon: 'or', pennsylvania: 'pa', 'north carolina': 'nc', maryland: 'md', michigan: 'mi', ohio: 'oh', utah: 'ut', minnesota: 'mn' };
  const placeKey = l => normKey(String(l || '').split(/[;|]/)[0].toLowerCase().replace(/,?\s*(united states( of america)?|usa|us)\s*$/, '').replace(/,\s*([a-z ]+)$/, (m, s) => ', ' + (ST[s.trim()] || s)));
  // Same job from two sources (a list and the company's own board): keep the one with a description.
  function dedupe(jobs) {
    const byUrl = new Map(), byName = new Map(), out = [];
    const middle = j => /\/\/([\w-]+\.)*jobright\.ai\//i.test(j.url) ? 2 : NEEDS_TEXT.test(j.source || '') ? 1 : 0; // a link to the company's own page wins, then a list with full titles
    const better = (a, b) => middle(a) - middle(b) || (b.text ? 1 : 0) - (a.text ? 1 : 0) || (a.source === 'simplify' ? -1 : 0);
    for (const j of jobs) {
      const ku = postingId(j.url), kn = normKey(j.company) + '|' + normKey(j.title) + '|' + placeKey(j.location);
      const hit = byUrl.get(ku) || byName.get(kn);
      if (hit) {
        const keep = better(hit, j) > 0 ? j : hit, drop = keep === hit ? j : hit;
        // keep useful bits from both
        for (const f of ['text', 'category', 'terms', 'sponsorship', 'salary', 'posted', 'location', 'domain']) if (!keep[f] && drop[f]) keep[f] = drop[f];
        keep.la = keep.la || drop.la; keep.also = Array.from(new Set([].concat(keep.also || [], drop.via)));
        if (keep !== hit) { out[out.indexOf(hit)] = keep; }
        byUrl.set(ku, keep); byName.set(kn, keep); byUrl.set(postingId(keep.url), keep);
        continue;
      }
      byUrl.set(ku, j); byName.set(kn, j); out.push(j);
    }
    return out;
  }
  // Keep firstSeen across refreshes so new listings can be marked; carry over fetched descriptions.
  function merge(oldJobs, fresh, now) {
    const old = new Map((oldJobs || []).map(j => [j.id, j]));
    const t = new Date(now || Date.now()).toISOString();
    return fresh.map(j => { const o = old.get(j.id); return Object.assign(j, { firstSeen: (o && o.firstSeen) || t, text: j.text || (o && o.text) || '' }); });
  }

  const terms = s => String(s || '').toLowerCase().split(/[,;\n]+/).map(x => x.trim()).filter(Boolean);
  const wordHit = (hay, t) => new RegExp('(^|[^a-z0-9+#])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=$|[^a-z0-9+#])', 'i').test(hay);
  function locHit(j, t) {
    if (t === 'remote') return j.remote;
    const re = regionRe(t);
    return re ? re.test(j.location) : j.location.toLowerCase().includes(t);
  }
  // f: { scope:{internOnly, fields}, keywords, exclude, location, remoteOnly, maxAgeDays, newSince, company }
  function filterJobs(jobs, f, now) {
    f = f || {}; now = now || Date.now();
    const inc = terms(f.keywords), exc = terms(f.exclude), locs = terms(f.location), cos = terms(f.company);
    const cutoff = +f.maxAgeDays > 0 ? now - f.maxAgeDays * 864e5 : 0;
    return jobs.filter(j => {
      if (!inScope(j, f.scope)) return false;
      if (inc.length && !inc.some(k => wordHit(j.title, k) || wordHit(j.company, k))) return false;
      if (exc.length && exc.some(k => wordHit(j.title, k))) return false;
      if (cos.length && !cos.some(k => j.company.toLowerCase().includes(k))) return false;
      if (f.remoteOnly && !j.remote) return false;
      if (locs.length && !locs.some(k => locHit(j, k))) return false;
      if (cutoff && j.posted && Date.parse(j.posted) < cutoff) return false;
      if (f.newSince && !(j.firstSeen > f.newSince)) return false;
      return true;
    });
  }
  // 0 = in your first location (e.g. LA), 1 = in a later one (e.g. remote), 2 = elsewhere
  function locRank(j, location) {
    const locs = terms(location);
    const i = locs.findIndex(k => locHit(j, k));
    return i === 0 ? 0 : i > 0 ? 1 : 2;
  }

  const PRESET_BIG = {
    google: { type: 'google', ref: '', name: 'Google' },
    apple: { type: 'apple', ref: '', name: 'Apple' },
    amazon: { type: 'amazon', ref: '', name: 'Amazon' },
    microsoft: { type: 'eightfold', ref: 'apply.careers.microsoft.com|microsoft.com', name: 'Microsoft' },
    netflix: { type: 'eightfold', ref: 'explore.jobs.netflix.net|netflix.com', name: 'Netflix' }
  };

  const api = { NEEDS_TEXT, SOURCES, FIELDS, INTERN_RE, REGIONS, PRESET_BIG, detectSource, resolvePage, boardFromText, readPage, sourceKey, fetchSource, fetchAll, fetchDetail, dedupe, merge, filterJobs, inScope, forUndergrads, fieldsOf, locRank, htmlToText, condense, terms, iso };
  JAA.jobfeed = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof self !== 'undefined' ? self : this);

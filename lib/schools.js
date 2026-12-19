/* School names: the same school is written many ways on application forms.
 *   "University of California - Los Angeles", "UCLA", "California, University of, Los Angeles",
 *   "The University of Texas at Austin" / "UT Austin", "Georgia Institute of Technology-Main Campus" …
 * match(saved, options, location) finds the option that is the same school. It never settles for a
 * different campus of the same system: no match is better than the wrong school.
 *   -> { index, level } | null     level: 'same' (sure) | 'campus' | 'typo' | 'other' (the user should check)
 * queries(saved) lists what to type into a search box, best first. */
(function (g) {
  'use strict';
  const JAA = g.JAA = g.JAA || {};

  const STATES = { al: 'alabama', ak: 'alaska', az: 'arizona', ar: 'arkansas', ca: 'california', co: 'colorado', ct: 'connecticut', de: 'delaware', dc: 'district of columbia', fl: 'florida', ga: 'georgia', hi: 'hawaii', id: 'idaho', il: 'illinois', in: 'indiana', ia: 'iowa', ks: 'kansas', ky: 'kentucky', la: 'louisiana', me: 'maine', md: 'maryland', ma: 'massachusetts', mi: 'michigan', mn: 'minnesota', ms: 'mississippi', mo: 'missouri', mt: 'montana', ne: 'nebraska', nv: 'nevada', nh: 'new hampshire', nj: 'new jersey', nm: 'new mexico', ny: 'new york', nc: 'north carolina', nd: 'north dakota', oh: 'ohio', ok: 'oklahoma', or: 'oregon', pa: 'pennsylvania', ri: 'rhode island', sc: 'south carolina', sd: 'south dakota', tn: 'tennessee', tx: 'texas', ut: 'utah', vt: 'vermont', va: 'virginia', wa: 'washington', wv: 'west virginia', wi: 'wisconsin', wy: 'wyoming', pr: 'puerto rico' };
  const STATE_NAMES = new Set(Object.values(STATES));
  const COUNTRY = /^(usa|us|u s a?|united states( of america)?|canada|uk|united kingdom|england|scotland|wales|ireland|india|china|australia|germany|france|singapore|mexico|japan|south korea|korea)$/;

  // Names that don't follow from the letters alone. First entry = the full name; the rest mean the same school.
  const SAME = [
    ['University of California Los Angeles', 'UCLA', 'UC Los Angeles', 'UC LA', 'Cal Los Angeles'],
    ['University of California Berkeley', 'UC Berkeley', 'UCB', 'Berkeley', 'Cal Berkeley'],
    ['University of California San Diego', 'UC San Diego', 'UCSD'], ['University of California Santa Barbara', 'UC Santa Barbara', 'UCSB'],
    ['University of California Santa Cruz', 'UC Santa Cruz', 'UCSC'], ['University of California Irvine', 'UC Irvine', 'UCI'],
    ['University of California Davis', 'UC Davis', 'UCD'], ['University of California Riverside', 'UC Riverside', 'UCR'],
    ['University of California Merced', 'UC Merced', 'UCM'], ['University of California San Francisco', 'UC San Francisco', 'UCSF'],
    ['California State University Los Angeles', 'Cal State LA', 'CSULA', 'CSU LA', 'Cal State Los Angeles'],
    ['California State University Long Beach', 'CSULB', 'Long Beach State', 'Long Beach State University'],
    ['California State University Northridge', 'CSUN'], ['California State University Fullerton', 'CSUF'],
    ['California State University Dominguez Hills', 'CSUDH'], ['California State University San Bernardino', 'CSUSB'],
    ['California State University Sacramento', 'Sacramento State', 'Sac State', 'Sacramento State University', 'CSUS'],
    ['California State University Fresno', 'Fresno State', 'Fresno State University'], ['California State University Chico', 'Chico State'],
    ['California State University East Bay', 'CSUEB'], ['California State University Monterey Bay', 'CSUMB'], ['California State University San Marcos', 'CSUSM'],
    ['California State University Channel Islands', 'CSUCI'], ['California State University Bakersfield', 'CSUB'], ['California State University Stanislaus', 'Stanislaus State'],
    ['San Diego State University', 'SDSU', 'California State University San Diego'], ['San Francisco State University', 'SFSU', 'SF State', 'California State University San Francisco'],
    ['San Jose State University', 'SJSU', 'California State University San Jose'],
    ['California Polytechnic State University San Luis Obispo', 'Cal Poly San Luis Obispo', 'Cal Poly SLO', 'California Polytechnic State University', 'Cal Poly'],
    ['California State Polytechnic University Pomona', 'Cal Poly Pomona', 'CPP', 'California Polytechnic State University Pomona'],
    ['California Polytechnic State University Humboldt', 'Cal Poly Humboldt', 'Humboldt State University', 'California State Polytechnic University Humboldt'],
    ['University of Southern California', 'USC'], ['California Institute of Technology', 'Caltech', 'Cal Tech'],
    ['Stanford University', 'Stanford', 'Leland Stanford Junior University'], ['Massachusetts Institute of Technology', 'MIT'],
    ['Harvard University', 'Harvard', 'Harvard College'], ['Yale University', 'Yale', 'Yale College'], ['Princeton University', 'Princeton'],
    ['Columbia University', 'Columbia University in the City of New York', 'Columbia', 'Columbia College Columbia University'],
    ['Cornell University', 'Cornell'], ['Brown University', 'Brown'], ['Dartmouth College', 'Dartmouth', 'Dartmouth University'], ['Duke University', 'Duke'],
    ['University of Pennsylvania', 'UPenn', 'U Penn', 'Penn'], ['Pennsylvania State University', 'Penn State', 'PSU', 'Penn State University'],
    ['Carnegie Mellon University', 'CMU', 'Carnegie Mellon'], ['New York University', 'NYU'], ['Northwestern University', 'Northwestern'],
    ['Johns Hopkins University', 'JHU', 'Johns Hopkins', 'John Hopkins University'], ['Washington University in St Louis', 'WashU', 'Wash U', 'WUSTL', 'Washington University'],
    ['Georgia Institute of Technology', 'Georgia Tech', 'GaTech', 'GT'], ['Virginia Polytechnic Institute and State University', 'Virginia Tech', 'VT', 'Virginia Polytechnic Institute'],
    ['University of Illinois', 'UIUC', 'University of Illinois Urbana Champaign', 'University of Illinois Champaign'], ['University of Illinois Chicago', 'UIC'],
    ['University of Michigan', 'UMich', 'U Mich'], ['Michigan State University', 'MSU'], ['Ohio State University', 'Ohio State'],
    ['University of Texas', 'UT Austin', 'University of Texas Austin'], ['University of Texas Dallas', 'UT Dallas', 'UTD'], ['University of Texas Arlington', 'UT Arlington', 'UTA'],
    ['University of Texas San Antonio', 'UTSA', 'UT San Antonio'], ['University of Texas El Paso', 'UTEP', 'UT El Paso'], ['University of Texas Rio Grande Valley', 'UTRGV'],
    ['Texas A&M University', 'TAMU', 'Texas A&M'], ['University of Wisconsin', 'UW Madison'], ['University of Washington', 'UW Seattle', 'UDub'],
    ['University of North Carolina', 'UNC', 'UNC Chapel Hill'], ['North Carolina State University', 'NC State', 'NCSU', 'NC State University', 'North Carolina State University at Raleigh'],
    ['University of Virginia', 'UVA'], ['University of Maryland', 'UMD', 'UMCP'], ['University of Maryland Baltimore County', 'UMBC'],
    ['University of Massachusetts', 'UMass', 'UMass Amherst'], ['University of Massachusetts Lowell', 'UMass Lowell'], ['University of Massachusetts Boston', 'UMass Boston'],
    ['University of Connecticut', 'UConn'], ['University of Florida', 'UF'], ['Florida State University', 'FSU'], ['Florida International University', 'FIU'],
    ['University of Central Florida', 'UCF'], ['University of South Florida', 'USF'], ['Arizona State University', 'ASU'], ['University of Colorado', 'CU Boulder'],
    ['Louisiana State University', 'LSU', 'Louisiana State University and Agricultural and Mechanical College'], ['Brigham Young University', 'BYU', 'Brigham Young University Provo'],
    ['Rutgers University', 'Rutgers', 'Rutgers The State University of New Jersey', 'Rutgers State University of New Jersey', 'State University of New Jersey', 'Rutgers The State University of New Jersey New Brunswick'],
    ['Rensselaer Polytechnic Institute', 'RPI'], ['Rochester Institute of Technology', 'RIT'], ['Worcester Polytechnic Institute', 'WPI'], ['New Jersey Institute of Technology', 'NJIT'],
    ['Illinois Institute of Technology', 'Illinois Tech', 'IIT Chicago'], ['Stevens Institute of Technology', 'Stevens'], ['Michigan Technological University', 'Michigan Tech'],
    ['George Washington University', 'GWU', 'GW'], ['George Mason University', 'GMU'], ['Boston University', 'BU'], ['Southern Methodist University', 'SMU'], ['Texas Christian University', 'TCU'],
    ['University of Notre Dame', 'Notre Dame', 'University of Notre Dame du Lac'], ['Tulane University', 'Tulane', 'Tulane University of Louisiana'], ['Indiana University', 'IU Bloomington', 'Indiana University Bloomington'],
    ['University of Tennessee', 'UT Knoxville', 'University of Tennessee Knoxville'], ['Miami University', 'Miami University of Ohio'],
    ['State University of New York at Buffalo', 'University at Buffalo', 'SUNY Buffalo', 'UB'], ['State University of New York at Stony Brook', 'Stony Brook University', 'SUNY Stony Brook', 'Stony Brook'],
    ['State University of New York at Binghamton', 'Binghamton University', 'SUNY Binghamton'], ['State University of New York at Albany', 'University at Albany', 'SUNY Albany'],
    ['City College of New York', 'CCNY', 'CUNY City College', 'City College'], ['Baruch College', 'Bernard M Baruch College', 'CUNY Bernard M Baruch College'],
    ['University of Oxford', 'Oxford', 'Oxford University'], ['University of Cambridge', 'Cambridge University'], ['Imperial College London', 'Imperial College'],
    ['University College London', 'UCL'], ['London School of Economics and Political Science', 'LSE', 'London School of Economics'], ["King's College London", 'KCL'],
    ['University of Toronto', 'UofT', 'U of T'], ['University of British Columbia', 'UBC'], ['University of Waterloo', 'Waterloo', 'UWaterloo'], ['McGill University', 'McGill'],
    ['ETH Zurich', 'Swiss Federal Institute of Technology Zurich', 'ETHZ', 'Eidgenossische Technische Hochschule Zurich'], ['National University of Singapore', 'NUS'], ['Nanyang Technological University', 'NTU']
  ];
  // The campus people mean when they name only the university.
  const MAIN = {
    'university michigan': ['ann arbor'], 'university illinois': ['urbana champaign', 'urbana', 'champaign'], 'university texas': ['austin'], 'university wisconsin': ['madison'],
    'university minnesota': ['twin cities', 'minneapolis'], 'university north carolina': ['chapel hill'], 'university maryland': ['college park'], 'university massachusetts': ['amherst'],
    'university colorado': ['boulder'], 'university tennessee': ['knoxville'], 'university nebraska': ['lincoln'], 'university washington': ['seattle'], 'university missouri': ['columbia'],
    'university hawaii': ['manoa'], 'university alabama': ['tuscaloosa'], 'university arkansas': ['fayetteville'], 'university south carolina': ['columbia'], 'university oklahoma': ['norman'],
    'university virginia': ['charlottesville'], 'university kansas': ['lawrence'], 'university pittsburgh': ['pittsburgh'], 'university connecticut': ['storrs'], 'university houston': ['houston'],
    'purdue university': ['west lafayette'], 'pennsylvania state university': ['university park', 'state college'], 'ohio state university': ['columbus'], 'indiana university': ['bloomington'],
    'arizona state university': ['tempe'], 'texas am university': ['college station'], 'rutgers university': ['new brunswick'], 'louisiana state university': ['baton rouge'],
    'georgia institute technology': ['atlanta'], 'virginia polytechnic institute state university': ['blacksburg'], 'kent state university': ['kent'], 'brigham young university': ['provo']
  };
  // Systems, not schools: "University of California" alone never means one campus.
  const SYSTEM = new Set(['university california', 'california state university', 'suny', 'cuny', 'uc', 'csu', 'state university new york', 'city university new york', 'california', 'university', 'college']);
  // Parts that make it a different school or a separate program.
  const APART = /\b(extension|online|global|worldwide|law|medical|medicine|health|hastings|community|high school|district|system|office|dental|seminary|center|centre|qatar|shanghai|abu dhabi|dubai)\b/;
  const OTHER = /^(other|others|other school|other university|other institution|other college|other not listed|other please specify|(my )?(school|university|college|institution)( is)? not (listed|found|on (the |this )?list)|not listed|not in list|school not listed|unlisted|none of the above)\b/;

  // lower case, no accents, abbreviations spelled out, small words gone; commas and dashes are handled before this
  function plain(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[\u2018\u2019'`´]/g, '').replace(/\ba\s*(&|and|\+)\s*m\b/g, 'am').replace(/\ba\s*(&|and|\+)\s*t\b/g, 'at_').replace(/&/g, ' and ')
      .replace(/\bu\.\s*s\.\s*a\.?/g, 'usa').replace(/\b([a-z])\.(?=[a-z]\b)/g, '$1').replace(/[^\p{L}\p{N}_]+/gu, ' ').trim();
  }
  function canon(s) {
    let t = ' ' + plain(s) + ' ';
    t = t.replace(/ u of (?!t )/, ' university of ').replace(/ u (?=(mass|penn|mich) )/, ' u').replace(/ (univ|unv|uni|univer|universtiy|univeristy) /g, ' university ').replace(/ (inst) /g, ' institute ')
      .replace(/ (coll|clg) /g, ' college ').replace(/ (tech) (?=(university|institute))/g, ' technology ').replace(/ ste? /g, ' saint ').replace(/ mt /g, ' mount ').replace(/ ft /g, ' fort ').replace(/ intl /g, ' international ')
      .replace(/ cal state /g, ' california state university ').replace(/ california state university university /g, ' california state university ').replace(/^ csu (?=\w)/, ' california state university ')
      .replace(/^ uc (?=\w)/, ' university of california ').replace(/^ ut (?=\w)/, ' university of texas ').replace(/^ unc (?=\w)/, ' university of north carolina ').replace(/^ umass (?=\w)/, ' university of massachusetts ')
      .replace(/ state university of new york /g, ' suny ').replace(/ city university of new york /g, ' cuny ').replace(/ (the|of|at|in|and|for|du|de|la(?= (universite|universidad))) /g, ' ').replace(/ (the|of|at|in|and|for|de) /g, ' ')
      .replace(/ suny (college|university) /g, ' suny ').replace(/ (main|central) campus /g, ' ').replace(/ campus (?=$)/, ' ').replace(/ system office /g, ' system ');
    t = t.replace(/\s+/g, ' ').trim();
    if (t.startsWith('cuny ')) t = t.slice(5);          // "CUNY Hunter College" = "Hunter College"
    else if (/ cuny$/.test(t)) t = t.slice(0, -5);
    if (/. suny$/.test(t)) t = 'suny ' + t.slice(0, -5).replace(/^(college|university) /, '').replace(/ (college|university)$/, '');
    for (const base in MAIN) for (const c of MAIN[base]) if (t === base + ' ' + c) return base;
    return t;
  }
  const ALIAS = new Map();
  SAME.forEach(l => { const to = canon(l[0]); l.forEach(n => ALIAS.set(canon(n), to)); });
  const key = s => { const c = canon(s); return ALIAS.get(c) || c; };
  const FULL = new Map(SAME.map(l => [canon(l[0]), l]));

  const isState = s => { const t = plain(s); return !!STATES[t] || STATE_NAMES.has(t); };
  const isPlace = s => isState(s) || COUNTRY.test(plain(s));
  const stateOf = s => { const t = plain(s); return STATES[t] || (STATE_NAMES.has(t) ? t : ''); };
  const SCHOOLISH = /\b(universi\w*|college|institut\w*|polytechnic|school|academy|ecole|hochschule)\b/;
  const PART = /\b(school|college|faculty|department|dept|division) of\b|\b(school|honors college|extension)$/;

  // Every reading of a name: { keys (same school), base (without its last part), state }
  const cache = new Map();
  function read(name) {
    name = String(name == null ? '' : name).replace(/\s+/g, ' ').trim();
    if (cache.has(name)) return cache.get(name);
    const out = { keys: new Set(), short: new Set(), base: '', extra: '', state: '' };
    const add = s => { const k = key(s); if (k && !(out.keys.size && SYSTEM.has(k))) out.keys.add(k); };
    let s = name;
    // parentheses: "(UCLA)", "(Cambridge, MA)", "(Main Campus)"
    s = s.replace(/[([]([^)\]]*)[)\]]/g, (m, inner) => {
      const bits = inner.split(',').map(x => x.trim()).filter(Boolean);
      if (bits.length && isPlace(bits[bits.length - 1])) { if (!out.state) out.state = stateOf(bits[bits.length - 1]) || (bits.length > 1 ? stateOf(bits[bits.length - 2]) : ''); return ' '; }
      if (/^(main|central) campus$/i.test(inner.trim())) return ' ';
      if (/^[A-Z][A-Za-z&.-]{1,9}$/.test(inner.trim()) && /[A-Z].*[A-Z]/.test(inner)) { if (!SYSTEM.has(plain(inner))) out.short.add(key(inner)); return ' '; }
      return ' - ' + inner + ' ';
    }).replace(/\s+/g, ' ').replace(/[\s,–—-]+$/, '').trim();
    // "California, University of, Los Angeles" / "Michigan, University of"
    const inv = s.match(/^([^,]+),\s*(?:the\s+)?((?:university|univ\.?|college|institute) of)\b[\s,–—-]*(.*)$/i);
    if (inv && !SCHOOLISH.test(plain(inv[1]))) s = `${inv[2]} ${inv[1]}${inv[3] ? ', ' + inv[3] : ''}`;
    add(s);
    // parts split on commas, spaced dashes, slashes, "at"; a tight hyphen only before a capital ("California-Los Angeles")
    let parts = s.split(/\s*[,;|/]\s*|\s+[-–—:]+\s*|\s*[–—]\s*|-(?=[A-Z])|\s+at\s+(?=[A-Z])/).map(x => x.trim()).filter(Boolean);
    // trailing state / country, then a city when the rest still names one school
    while (parts.length > 1 && isPlace(parts[parts.length - 1])) {
      const p = parts.pop(); out.state = stateOf(p) || out.state; add(parts.join(' '));
      const noCity = parts.slice(0, -1).join(' ');
      if (out.state && parts.length > 1 && !SYSTEM.has(canon(noCity)) && !MAIN[canon(noCity)] && SCHOOLISH.test(plain(noCity)) && !SCHOOLISH.test(plain(parts[parts.length - 1]))) out.city = key(noCity);
    }
    // a short name next to the full one: "UCLA - University of California, Los Angeles"
    parts.forEach((p, i) => { if (parts.length > 1 && /^[A-Z][A-Za-z&]{1,7}$/.test(p) && /[A-Z].*[A-Z]/.test(p) && !SYSTEM.has(plain(p)) && !isState(p)) { const rest = parts.filter((_, k) => k !== i).join(' '); if (SCHOOLISH.test(plain(rest))) { out.short.add(key(p)); add(rest); } } });
    // a school within the university: "Haas School of Business, UC Berkeley"
    const core = parts.filter(p => !PART.test(plain(p)));
    if (core.length && core.length < parts.length) { const k = key(core.join(' ')); if (ALIAS.has(k) || SCHOOLISH.test(plain(core.join(' ')))) if (!SYSTEM.has(k)) out.within = k; }
    const lead = s.match(/^(\S+)\s+(.+)$/);
    if (lead && PART.test(plain(lead[2])) && /[A-Z].*[A-Z]/.test(lead[1]) && ALIAS.has(canon(lead[1]))) out.within = key(lead[1]);
    // a well-known short name adds nothing next to a full one, and can mislead: "University of South Carolina (USC)"
    if (SCHOOLISH.test(plain(s))) for (const k of out.short) if (FULL.has(k)) out.short.delete(k);
    if (parts.length > 1) { out.base = key(parts.slice(0, -1).join(' ')); out.extra = plain(parts[parts.length - 1]); }
    cache.set(name, out); if (cache.size > 12000) cache.clear();
    return out;
  }

  // one letter missing, extra, wrong or swapped
  function near(a, b) {
    if (a === b) return true; if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    let x = a.length - 1, y = b.length - 1; while (x >= i && y >= i && a[x] === b[y]) { x--; y--; }
    const ra = a.slice(i, x + 1), rb = b.slice(i, y + 1);
    return (ra.length <= 1 && rb.length <= 1) || (ra.length === 2 && rb.length === 2 && ra[0] === rb[1] && ra[1] === rb[0]);
  }
  function typo(a, b) {
    const A = a.split(' '), B = b.split(' '); if (A.length !== B.length) return false;
    let off = 0;
    for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) { if (A[i].length < 7 || !near(A[i], B[i])) return false; off++; }
    return off > 0 && off <= 2;
  }
  const meets = (a, b) => { for (const x of a) if (b.has(x)) return true; return false; };

  function level(v, o, optText) {
    if (meets(v.keys, o.keys)) return 5;
    // only an abbreviation on one side: "MIT" / "Massachusetts Institute of Technology (MIT)"
    if (meets(v.keys, o.short) || meets(v.short, o.keys)) return 4.5;
    if ((o.city && v.keys.has(o.city)) || (v.city && o.keys.has(v.city))) return 4;
    if (v.within && o.keys.has(v.within)) return 4;
    if (o.base && !SYSTEM.has(o.base) && v.keys.has(o.base) && !APART.test(o.extra) && !MAIN[o.base]) return 3;
    if (v.base && !SYSTEM.has(v.base) && o.keys.has(v.base) && !MAIN[v.base] && !APART.test(v.extra)) return 3;
    for (const a of v.keys) for (const b of o.keys) if (typo(a, b)) return 2;
    return 0;
  }
  function match(name, options, location) {
    const v = read(name); if (!v.keys.size) return null;
    const texts = (options || []).map(o => String(o && o.text != null ? o.text : o));
    const want = v.state || stateOf(String(location || '').split(',').pop());
    let best = [], top = 0;
    texts.forEach((t, i) => {
      if (!t.trim() || OTHER.test(plain(t))) return;
      const o = read(t), l = level(v, o, t);
      // "University of St. Thomas (TX)" is not the one in Minnesota
      if (!l || (want && o.state && o.state !== want)) return;
      if (l > top) { top = l; best = [i]; } else if (l === top) best.push(i);
    });
    if (!best.length) return null;
    const raw = plain(name);
    const exact = best.find(i => plain(texts[i]) === raw);
    if (exact != null) return { index: exact, level: 'same' };
    const inState = want ? best.filter(i => read(texts[i]).state === want) : [];
    const pick = inState.length ? inState : best;
    const states = new Set(pick.map(i => read(texts[i]).state).filter(Boolean));
    const city = plain(String(location || '').split(',')[0]);
    const here = city ? pick.find(i => (' ' + plain(texts[i]) + ' ').includes(' ' + city + ' ')) : undefined;
    if (top === 3 && pick.length > 1) return here != null ? { index: here, level: 'campus' } : null; // several campuses and no way to tell
    if (states.size > 1) return { index: here != null ? here : pick[0], level: 'campus' };
    return { index: pick[0], level: top >= 4 ? 'same' : top === 3 ? 'campus' : 'typo' };
  }
  function other(options) {
    const i = (options || []).findIndex(o => OTHER.test(plain(o && o.text != null ? o.text : o)));
    return i >= 0 ? { index: i, level: 'other' } : null;
  }

  // What to type into a search box: forms filter by plain text, so try the punctuation variants, the
  // distinctive part on its own ("Los Angeles"), the short name, and the beginning.
  function queries(name) {
    const s = String(name || '').replace(/[([][^)\]]*[)\]]/g, ' ').replace(/\s+/g, ' ').trim();
    const v = read(name), out = [];
    const add = q => { q = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 60); if (q.length > 1 && !out.some(x => x.toLowerCase() === q.toLowerCase())) out.push(q); };
    add(s);
    const ks = Array.from(v.keys).concat(Array.from(v.short), v.within || []);
    const names = ks.map(k => FULL.get(k)).find(Boolean);
    const full = names ? names[0] : s;
    const sys = full.match(/^(University of California|California State University|University of Texas|University of North Carolina|State University of New York at)\s+(.+)$/);
    if (sys) { const sy = sys[1].replace(/ at$/, ''); add(`${sy}, ${sys[2]}`); add(`${sy}-${sys[2]}`); add(`${sy} - ${sys[2]}`); add(full); add(sys[2]); }
    else add(full);
    if (names) { add(names[1]); }
    const bare = s.replace(/^the\s+/i, '');
    add(bare); if (/\s&\s|&/.test(bare)) add(bare.replace(/\s*&\s*/g, ' and ')); if (/\band\b/i.test(bare)) add(bare.replace(/\s+and\s+/ig, ' & '));
    if (/\bSt\.?\s/.test(bare)) { add(bare.replace(/\bSt\.?\s/g, 'Saint ')); add(bare.replace(/\bSt\.?\s/g, 'St. ')); } if (/\bSaint\s/i.test(bare)) { add(bare.replace(/\bSaint\s/ig, 'St. ')); add(bare.replace(/\bSaint\s/ig, 'St ')); }
    const ascii = bare.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); add(ascii);
    const cut = bare.split(/\s*[,;|/–—]\s*|\s+-\s+|-(?=[A-Z])|\s+at\s+/).filter(Boolean);
    cut.filter(p => !PART.test(plain(p)) && !isPlace(p)).forEach(p => { if (!SYSTEM.has(canon(p))) add(p); });
    const words = plain(ascii).split(' ').filter(w => w.length > 3 && !/^(university|college|institute|school|state|technology|california|of|the)$/.test(w));
    if (words.length) add(words.sort((a, b) => b.length - a.length)[0]);
    return out.slice(0, 9);
  }
  const same = (a, b) => { const m = match(a, [b]); return !!m && m.level === 'same'; };

  const api = { match, other, queries, same, read };
  JAA.schools = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof self !== 'undefined' ? self : this);

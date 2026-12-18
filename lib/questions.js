/* "About you": the questions nearly every application asks. Answered once in setup, then filled by rules
 * (content/core.js) without any AI. The AI is only asked what these answers and the resume don't cover.
 * Equal-opportunity answers are optional, start empty, and are never sent to an AI. */
(function (g) {
  'use strict';
  const JAA = g.JAA = g.JAA || {};
  const YN = ['Yes', 'No'], E = JAA.EEO_CHOICES;
  // k = profile key, need = asked before the first fill, pick = choices
  const SECTIONS = [
    { title: 'You', items: [
      { k: 'firstName', q: 'First name', need: true, auto: 'given-name' }, { k: 'lastName', q: 'Last name', need: true, auto: 'family-name' },
      { k: 'preferredName', q: 'Preferred name' }, { k: 'email', q: 'Email', need: true, type: 'email', auto: 'email' },
      { k: 'phone', q: 'Phone', need: true, type: 'tel', auto: 'tel' }, { k: 'linkedin', q: 'LinkedIn link', type: 'url' },
      { k: 'github', q: 'GitHub link', type: 'url' }, { k: 'portfolio', q: 'Portfolio or website', type: 'url' }
    ] },
    { title: 'Where you live', items: [
      { k: 'street', q: 'Street address', auto: 'street-address' }, { k: 'city', q: 'City', need: true, auto: 'address-level2' },
      { k: 'state', q: 'State or region', need: true, auto: 'address-level1' }, { k: 'zip', q: 'ZIP or postal code', auto: 'postal-code' },
      { k: 'country', q: 'Country', need: true, auto: 'country-name' }
    ] },
    { title: 'Permission to work', items: [
      { k: 'workAuthorizedUS', q: 'Are you legally authorized to work in the United States?', pick: YN, need: true },
      { k: 'needsSponsorship', q: 'Will you need visa sponsorship, now or later?', pick: YN, need: true },
      { k: 'over18', q: 'Are you 18 or older?', pick: YN, need: true },
      { k: 'citizenship', q: 'Citizenship', placeholder: 'e.g. U.S. citizen' },
      { k: 'securityClearance', q: 'Do you have an active security clearance?', pick: YN }
    ] },
    { title: 'What you want', items: [
      { k: 'availability', q: 'When can you start?', placeholder: 'e.g. Immediately, or 2 weeks notice' },
      { k: 'salaryExpectation', q: 'Expected salary (never sent to an AI)', placeholder: 'e.g. $120,000' },
      { k: 'yearsExperience', q: 'Years of work experience', placeholder: 'e.g. 3' },
      { k: 'howDidYouHear', q: 'Usual answer to "How did you hear about us?"', placeholder: 'e.g. LinkedIn' },
      { k: 'willingToRelocate', q: 'Are you open to relocating?', pick: YN },
      { k: 'onsite', q: 'Can you work on-site or hybrid?', pick: YN },
      { k: 'travel', q: 'Are you willing to travel for work?', pick: YN }
    ] },
    { title: 'Common checks', items: [
      { k: 'backgroundCheck', q: 'Are you willing to take a background check?', pick: YN },
      { k: 'driversLicense', q: "Do you have a valid driver's license?", pick: YN },
      { k: 'nonCompete', q: 'Are you bound by a non-compete or similar agreement?', pick: YN }
    ] },
    { title: 'Equal opportunity (optional)', note: 'Employers ask these for reporting. Your answers fill only those sections and are never sent to an AI. Anything left as "Not set" stays blank on the form for you to answer.', items: [
      { k: 'eeo.veteran', q: 'Veteran status', pick: E.veteran, list: true }, { k: 'eeo.disability', q: 'Disability status', pick: E.disability, list: true },
      { k: 'eeo.gender', q: 'Gender', pick: E.gender, list: true }, { k: 'pronouns', q: 'Pronouns', pick: E.pronouns, list: true },
      { k: 'eeo.hispanicLatino', q: 'Are you Hispanic or Latino?', pick: E.hispanicLatino, list: true }, { k: 'eeo.ethnicity', q: 'Race or ethnicity', pick: E.ethnicity, list: true },
      { k: 'eeo.transgender', q: 'Do you identify as transgender?', pick: E.transgender, list: true }, { k: 'eeo.sexualOrientation', q: 'Sexual orientation', pick: E.sexualOrientation, list: true }
    ] }
  ];
  const ALL = SECTIONS.flatMap(s => s.items);
  const get = (o, k) => k.split('.').reduce((a, p) => (a ? a[p] : undefined), o);
  const set = (o, k, v) => { const ps = k.split('.'), last = ps.pop(); ps.reduce((a, p) => (a[p] = a[p] || {}), o)[last] = v; };
  const missing = profile => ALL.filter(x => x.need && !String(get(profile, x.k) || '').trim()).map(x => x.q);

  let lock = Promise.resolve();
  function save(changes) { // one at a time, onto the newest stored profile
    lock = lock.then(async () => {
      const { profile } = await chrome.storage.local.get('profile');
      const p = JAA.merge(JAA.EMPTY_PROFILE, profile);
      for (const [k, v] of Object.entries(changes)) set(p, k, v);
      if ('city' in changes || 'state' in changes) p.location = [p.city, p.state].filter(Boolean).join(', ');
      await chrome.storage.local.set({ profile: p });
    });
    return lock;
  }

  async function mount(box) {
    const el = (t, cls, text) => { const e = document.createElement(t); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    const { profile } = await JAA.loadAll();
    box.textContent = '';
    const status = el('p', 'q-status'); status.setAttribute('role', 'status');
    const tally = async () => {
      const left = missing((await JAA.loadAll()).profile);
      status.textContent = left.length ? `Still needed: ${left.join(' · ')}` : 'Saved. Everything required is answered.';
      status.classList.toggle('ok', !left.length);
    };
    const put = async (k, v) => { await save({ [k]: v }); await tally(); };
    let n = 0;
    for (const s of SECTIONS) {
      const fs = el('fieldset', 'q-sec'); fs.append(el('legend', '', s.title));
      if (s.note) fs.append(el('p', 'muted', s.note));
      const grid = el('div', 'q-grid');
      for (const x of s.items) {
        const id = 'q' + (++n), now = String(get(profile, x.k) || '');
        const label = x.q + (x.need ? ' *' : '');
        if (x.pick && !x.list) {
          const f = el('fieldset', 'q-yn'); f.append(el('legend', '', label));
          const opts = now && !x.pick.includes(now) ? x.pick.concat(now) : x.pick; // keep an older free-text answer
          opts.forEach(c => {
            const l = el('label'), r = el('input'); r.type = 'radio'; r.name = id; r.value = c; r.checked = now === c; r.dataset.k = x.k;
            r.onchange = () => put(x.k, c); l.append(r, ' ' + c); f.append(l);
          });
          grid.append(f);
          continue;
        }
        const wrap = el('div', 'q-item'), l = el('label', '', label), c = el(x.pick ? 'select' : 'input');
        l.htmlFor = c.id = id; c.dataset.k = x.k;
        if (x.pick) { c.append(new Option('Not set', '')); (now && !x.pick.includes(now) ? x.pick.concat(now) : x.pick).forEach(o => c.append(new Option(o, o))); }
        else { c.type = x.type || 'text'; if (x.placeholder) c.placeholder = x.placeholder; if (x.auto) c.autocomplete = x.auto; if (x.need) c.required = true; }
        c.value = now;
        c.onchange = () => put(x.k, c.value.trim());
        wrap.append(l, c); grid.append(wrap);
      }
      fs.append(grid); box.append(fs);
    }
    box.append(status);
    await tally();
  }
  JAA.questions = { SECTIONS, missing, mount, save };
})(typeof self !== 'undefined' ? self : this);

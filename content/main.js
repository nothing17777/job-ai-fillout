/* Orchestrates a fill run and answers messages from the popup. */
(function () {
  'use strict';
  if (window.__JAA_MAIN__) return;
  window.__JAA_MAIN__ = true;
  const JAA = window.JAA;
  const C = JAA.core;
  let running = false;

  function send(msg) {
    if (JAA.demo && JAA.demo.handle) { const d = JAA.demo.handle(msg); if (d) return d; } // practice tour: canned answers
    return new Promise(resolve => {
      try {
        chrome.runtime.sendMessage(msg, r => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(r || { ok: false, error: 'No reply from extension background.' });
        });
      } catch (e) { resolve({ ok: false, error: String(e.message || e) }); }
    });
  }

  function scan(adapter) {
    const root = adapter.formRoot ? adapter.formRoot() : document;
    if (!root) return []; // e.g. LinkedIn without the Easy Apply modal open
    let fields = C.collect(root, adapter);
    if (!fields.length && root !== document) fields = C.collect(document, adapter);
    // An "Autofill from resume" box next to the real Resume upload: the resume goes into the Resume field
    // only, so the site's own parser doesn't overwrite answers (Ashby, and copies of it on other sites).
    let files = fields.filter(f => f.kind === 'file');
    if (files.length > 1) {
      const txt = f => f.label + ' ' + f.name + ' ' + f.idAttr;
      const pane = f => /\bauto[\s-]?fill/i.test(txt(f)) || !!(f.el && f.el.closest && f.el.closest('[class*="autofill" i]'));
      const panes = files.filter(pane);
      if (panes.length && files.some(f => !panes.includes(f) && !/cover/i.test(txt(f)) && /resume|cv|curriculum/i.test(txt(f)))) {
        fields = fields.filter(f => !panes.includes(f));
        files = files.filter(f => !panes.includes(f));
      }
    }
    if (files.length === 1) files[0].isOnlyFile = true;
    return fields;
  }

  const MAX_LLM_QUESTIONS = 30;
  let lastRetryable = false;
  // Answer bank used for matching: normal entries, plus company-specific templates
  // ("Why {company}?") only when the user opted in, with the current company filled in.
  function prepareBank(bank, settings, company) {
    return (bank || []).filter(e => e && e.q && e.a != null && e.a !== '').flatMap(e => {
      if (!e.companySpecific) return [e];
      if (!settings.learnCompanySpecific || !company) return [];
      const fillCo = t => String(t).replace(/\{company\}/g, company);
      return [Object.assign({}, e, { q: fillCo(e.q), a: fillCo(e.a) })];
    });
  }
  // The submit guard is armed only while we touch the page (a few ms per field), never while
  // waiting minutes for the model, so the user can still press Submit himself at any time.
  async function guardedFill(f, v, alts) {
    C.blockSubmits(true);
    try { return await C.fill(f, v, alts); } catch (e) { return { ok: false, why: e.message }; } finally { C.blockSubmits(false); }
  }
  // Fill, then re-read the value after a moment; if the site dropped it, try once more.
  async function fillVerified(f, v, alts) {
    let res = await guardedFill(f, v, alts);
    if (!res.ok || f.kind === 'file') return res;
    await C.sleep(250);
    if (C.verify(f, res.shown)) return res;
    res = await guardedFill(f, v, alts);
    if (!res.ok) return res;
    await C.sleep(400);
    if (C.verify(f, res.shown)) return Object.assign(res, { retried: true });
    return { ok: false, unstuck: true, why: 'Didn\'t stick: the site cleared or changed it (fill it by hand)' };
  }
  JAA.fillField = fillVerified;
  // true for a value the site guessed by itself (your city from your internet connection), not one you typed
  const typed = new WeakSet();
  document.addEventListener('input', e => { if (e.isTrusted && e.target) typed.add(e.target); }, true);
  const guessed = (adapter, f) => !!(adapter.sitePrefill && f.el && !typed.has(f.el) && adapter.sitePrefill(f));
  // Small models sometimes put another question's option under this id (seen live: a free-text "work from our
  // office?" answered with "No - I do not consent to receiving WhatsApp messages"). Free-text fields only.
  function borrowedOption(f, a, questions) {
    if (typeof a !== 'string' || (f.options && f.options.length) || f.kind === 'combobox' || f.kind === 'listbutton') return false;
    const v = C.norm(a); if (!v) return false;
    return questions.some(q => q.id !== f.id && Array.isArray(q.options) && q.options.some(o => C.norm(o) === v && v.length > 3));
  }
  const ESSAY = /\b(why|describe|tell us|explain|share|what excites|what interests|most impressive|proud|cover letter|additional information|anything else|motivat|walk us through|example of)\b/i;
  const isEssay = f => (f.kind === 'textarea' || f.kind === 'text') && !f.options && (f.kind === 'textarea' || (f.label || '').length > 110 || ESSAY.test(f.label || ''));
  const MAX_OPTIONS = 40;
  // Long dropdowns (e.g. 2,000 universities) would blow the small model's context:
  // keep "Other / not listed" style options plus the ones closest to the hint/question.
  function trimOptions(f, question) {
    if (f.options.length <= MAX_OPTIONS) return f.options;
    const keep = f.options.filter(o => /\b(other|not listed|none|n\/a|prefer not|decline)\b/i.test(o.text));
    const ref = (f.hint ? String(f.hint) + ' ' : '') + question;
    const ranked = f.options.filter(o => !keep.includes(o))
      .map(o => ({ o, s: C.similarity(ref, o.text) }))
      .sort((a, b) => b.s - a.s).slice(0, MAX_OPTIONS - keep.length).map(x => x.o);
    return ranked.concat(keep);
  }

  async function run(opts) {
    opts = opts || {};
    if (running) return { ok: false, error: 'Already filling.' };
    running = true;
    let adapter = opts.generic ? JAA.sites.generic : JAA.sites.detect(location);
    try {
      // Detect-only ATS: keep the site name for UI/tracker, fill with generic scanning
      if (adapter.stub && !opts.generic) {
        const detectedName = adapter.name;
        const note = adapter.note || (`${detectedName} detected. Trying a careful generic fill — review before you submit.`);
        adapter = Object.assign({}, JAA.sites.generic, {
          name: detectedName,
          labelFor: adapter.labelFor, addsInline: adapter.addsInline,
          detectOnly: true,
          stub: true,
          note,
          jobInfo: adapter.jobInfo || JAA.sites.generic.jobInfo,
          jobDescription: adapter.jobDescription || JAA.sites.generic.jobDescription,
          stepInfo: adapter.stepInfo || JAA.sites.generic.stepInfo
        });
        if (JAA.ui && JAA.ui.open) {
          JAA.ui.open();
          if (JAA.ui.add) JAA.ui.add('sys', note);
        }
      }
      if (adapter.accountPage && adapter.accountPage()) {
        JAA.ui.message('Sign in yourself', adapter.accountNote);
        return { ok: false, account: true, error: adapter.accountNote };
      }
      let data = await JAA.loadAll();
      const need = location.protocol === 'chrome-extension:' || !JAA.questions ? [] : JAA.questions.missing(data.profile);
      if (need.length) {
        JAA.ui.busy('Waiting for your details…');
        if (!await JAA.login.aboutYou(need)) return { ok: false, error: 'Answer the "About you" questions first (toolbar icon → Setup).' };
        data = await JAA.loadAll();
      }
      // a separate email for job applications (Options → Behaviour) replaces the profile email here only
      if (data.settings.applicationEmail) data.profile = Object.assign({}, data.profile, { email: data.settings.applicationEmail });
      data.tailored = await tailoredForThisJob();
      const info0 = (adapter.jobInfo ? adapter.jobInfo() : {}) || {};
      data.answerBank = prepareBank(data.answerBank, data.settings, info0.company);
      if (JAA.rows && !/LinkedIn/.test(adapter.name)) {
        JAA.ui.busy('Adding your jobs and schools…');
        try { await JAA.rows.addAll(data.profile, JAA.fieldOn(data.settings, 'jobRows'), adapter); } catch (_) { /* fill the rows that are there */ }
      }
      let fields = scan(adapter);
      if (!fields.length) {
        const msg = adapter.needsApplyPage && adapter.needsApplyPage()
          ? (adapter.applyHint || 'Open the application form first (click "Apply" on the job page), then press Fill again.')
          : 'No application fields found on this page.';
        JAA.ui.message('Nothing to fill', msg);
        return { ok: false, error: msg };
      }
      JAA.ui.busy('Filling…');
      if (JAA.chat) { JAA.chat.beginRun(opts); if (opts.source !== 'chat') await JAA.chat.ensureIntro(); }
      if (!opts.retry) C.clearMarks(document);
      if (JAA.suggest) JAA.suggest.clear();

      const items = [];
      const pending = [];
      const unstuck = [];
      let filled = 0, ai = 0, kept = 0;
      const step = opts.step || (adapter.stepInfo ? adapter.stepInfo() : null);
      const jobDescription = (adapter.jobDescription ? adapter.jobDescription() : '') || '';
      JAA.state = { fields, items, adapter, info: info0, data, step, jobDescription, at: Date.now() };
      const live = () => ({ ok: true, scanning: true, scanned: fields.length, site: adapter.name, title: info0.title || '', company: info0.company || '', filled, ai, kept, items, step });
      JAA.ui.summary(live(), fields);
      for (let i = 0, looks = 0; ; i++) {
        if (i >= fields.length) {
          // an answer can reveal another question (Greenhouse shows race only after Hispanic/Latino): look again
          if (looks++ >= 3) break;
          await C.sleep(500);
          const more = scan(adapter).filter(n => !fields.some(o => o.el === n.el || (o.els && o.els.includes(n.el))));
          if (!more.length) break;
          more.forEach((n, k) => { n.id = 'f' + (1000 + fields.length + k); });
          fields.push(...more);
        }
        const f = fields[i];
        if (f.el && !f.el.isConnected) continue; // an earlier answer took it away ("I currently work here" hides "To")
        const item = { id: f.id, label: f.label || f.question || f.name, kind: f.kind, required: !!f.required, desc: f.desc || '' };
        if (items.length) JAA.ui.summary(live(), fields); // tick the previous field off
        items.push(item);
        if (!data.settings.overwriteExisting && C.hasValue(f) && !guessed(adapter, f)) { kept++; item.status = 'kept'; continue; }
        const r = C.resolve(f, data);
        if (r && 'value' in r) {
          const res = await fillVerified(f, r.value, r.alts);
          if (res.ok) {
            filled++; item.status = 'ok'; item.value = res.shown; if (res.left && res.left.length) item.left = res.left; item.source = r.source; item.ruleKey = r.key;
            // low confidence: an option guessed from the saved wording, or a saved answer to a similar question
            if (res.guessed && !r.eeo) { item.guessed = true; item.from = String(Array.isArray(r.value) ? r.value[0] : r.value).slice(0, 80); }
            if (r.weak) { item.weak = true; item.bankQ = String(r.bankQ || '').slice(0, 120); }
            C.mark(f, item.guessed || item.weak ? 'jaa-check' : 'jaa-ok');
            continue;
          }
          if (res.unstuck) { unstuck.push(item.label); item.status = 'todo'; item.why = res.why; item.unstuck = true; C.mark(f, 'jaa-todo'); continue; }
          // option not found: EEO answers are never guessed by the model
          if (r.eeo || f.kind === 'file') { item.status = 'todo'; item.why = res.why; C.mark(f, 'jaa-todo'); continue; }
          // Closed Yes/No (etc.): don't ask the model to invent a third value — leave for the user
          if (f.options && f.options.length && C.isClosedYesNo(f.options)) {
            item.status = 'todo'; item.why = 'Couldn\'t match your answer to Yes/No — pick one'; C.mark(f, 'jaa-todo'); continue;
          }
          // a school that isn't in the list: the AI would only pick a wrong one
          if (res.school) { item.status = 'todo'; item.why = `Couldn't find "${String(r.value).slice(0, 60)}" in this list. Pick your school.`; C.mark(f, 'jaa-todo'); continue; }
          if (r.alts && r.alts.same) { item.status = 'todo'; item.why = `"${String(r.value).slice(0, 60)}" isn't in this list`; C.mark(f, 'jaa-todo'); continue; } // only that exact one will do
          if (f.kind === 'dateparts') { item.status = 'todo'; item.why = res.why; C.mark(f, 'jaa-todo'); continue; }
          if (f.kind === 'multi') { item.status = 'todo'; item.why = res.why; C.mark(f, 'jaa-todo'); continue; } // the AI can't add what the list doesn't have
          f.hint = r.value;
          pending.push({ f, item });
          continue;
        }
        if (r && r.missing) { item.status = 'todo'; item.missing = r.missing; item.why = r.why || (r.missing === 'resume' ? 'Add your resume in Options' : `Not in your profile (${r.missing})`); item.eeo = !!r.eeo; C.mark(f, 'jaa-todo'); continue; }
        if (r && r.skip) { item.status = 'todo'; item.why = r.skip; item.cover = !!r.cover; item.off = !!r.off; if (!r.off) C.mark(f, 'jaa-todo'); continue; }
        pending.push({ f, item });
      }
      // live ticks: the loop above awaits each fill, so the card updates field by field
      for (const p of pending) p.item.pendingAI = data.settings.useLLM && JAA.fieldOn(data.settings, 'ai');
      JAA.ui.summary(live(), fields);

      let llmError = null;
      const summarize = (progress, retryable) => ({ ok: true, site: adapter.name, title: info0.title || '', company: info0.company || '', url: location.href, filled, ai, kept, todo: items.filter(i => i.status === 'todo' || (!i.status && i.pendingAI)).length, llmError, items, progress, retryable, unstuck, step, remember: data.settings.rememberAnswers !== false });
      if (pending.length) {
        if (!data.settings.useLLM || !JAA.fieldOn(data.settings, 'ai')) {
          llmError = data.settings.useLLM ? 'AI answers are turned off in Options → Fields to fill.' : 'AI is off (Options), so open questions were left for you.';
        } else {
          pending.forEach(p => { p.item.pendingAI = true; p.essay = isEssay(p.f); });
          // short factual questions first; long free-text drafts last
          const ordered = pending.filter(p => !p.essay).sort((x, y) => (y.f.options ? 1 : 0) - (x.f.options ? 1 : 0)).concat(pending.filter(p => p.essay)).slice(0, MAX_LLM_QUESTIONS);
          // chat sites read long prompts well but each message is slow, so ask many questions at once
          const viaChat = ['auto', 'web', 'api'].includes(data.settings.aiEngine) && (data.settings.chatProviders || []).concat(data.settings.apiProviders || []).length > 0;
          const size = viaChat ? 25 : Math.max(1, Math.min(10, Number(data.settings.llmBatchSize) || 5));
          const batches = [];
          let cur = [];
          for (const p of ordered) {
            const lim = p.essay ? (viaChat ? 5 : 2) : size;
            if (cur.length && (cur.length >= lim || cur[0].essay !== p.essay)) { batches.push(cur); cur = []; }
            cur.push(p);
          }
          if (cur.length) batches.push(cur);

          // Closed-choice dropdowns (Greenhouse react-select, etc.) have no options until opened —
          // peek them first so the model is constrained to the real Yes/No (or other) list.
          JAA.ui.busy('Reading options…');
          C.blockSubmits(true);
          try {
            for (const p of ordered) {
              if ((p.f.kind === 'combobox' || p.f.kind === 'listbutton') && !(p.f.options && p.f.options.length)) {
                try {
                  const texts = await C.peekOptions(p.f);
                  if (texts && texts.length) p.f.options = texts.map(t => ({ text: t, value: t }));
                } catch (_) { /* leave without options */ }
              }
            }
          } finally { C.blockSubmits(false); }

          if (viaChat && JAA.login) { JAA.ui.busy('Checking AI login…'); await JAA.login.ensure(data.settings); }
          JAA.ui.busy('Asking AI…');
          JAA.ui.summary(Object.assign(summarize(viaChat ? 'Asking your AI chat…' : 'Loading local model… (first time can take a minute)'), { scanned: fields.length }), fields);
          const w = await send({ type: 'ollama:warm' });
          if (w && w.ok === false && w.error && !/took longer/i.test(w.error)) llmError = w.error;

          let timeouts = 0;
          const errors = [];
          for (let bi = 0; bi < batches.length && !llmError; bi++) {
            const batch = batches[bi];
            const label = `AI: batch ${bi + 1}/${batches.length} (${batch.length} ${batch[0].essay ? 'long answer' + (batch.length > 1 ? 's' : '') : 'question' + (batch.length > 1 ? 's' : '')})…`;
            JAA.ui.busy(`AI ${bi + 1}/${batches.length}…`);
            JAA.ui.summary(Object.assign(summarize(label), { scanned: fields.length }), fields);
            const questions = batch.map(({ f, essay }) => {
              const qd = { id: f.id, question: (f.question ? f.question + ' — ' : '') + (f.label || f.name || 'Untitled field'), type: f.kind === 'checkboxGroup' ? 'multi-select' : (essay ? 'long-text' : f.kind) };
              if (f.options && f.options.length) {
                qd.options = trimOptions(f, qd.question).map(o => o.text);
                qd.note = 'Answer MUST be copied EXACTLY from options (one of: ' + qd.options.slice(0, 12).map(t => JSON.stringify(t)).join(', ') + (qd.options.length > 12 ? ', …' : '') + '). If none fit, null.';
              } else if (f.kind === 'combobox' || f.kind === 'listbutton') {
                qd.note = 'dropdown; if you are not sure of the exact option text, return null';
              }
              if (f.hint) qd.suggested = String(f.hint);
              if (f.required) qd.required = true;
              return qd;
            });
            const timeoutSec = bi === 0 ? (data.settings.llmFirstTimeoutSec || 180) : (data.settings.llmTimeoutSec || 90);
            const isE = batch[0].essay;
            const res = await send({ type: 'ollama:answer', questions, kind: isE ? 'essay' : 'short', timeoutSec, company: info0.company || '', jobTitle: isE ? info0.title || '' : '', jobDescription: isE ? jobDescription.slice(0, 2000) : '' });
            if (res.ok && res.partial) {
              // timed out mid-reply: keep the answers that were complete, retry the rest later
              errors.push(`batch ${bi + 1}: ${res.error}`);
              batch.forEach(p => { if (!(p.f.id in (res.answers || {}))) p.item.why = 'AI timed out (Retry AI)'; });
            }
            if (!res.ok) {
              errors.push(`batch ${bi + 1}: ${res.error}`);
              batch.forEach(p => { p.item.why = res.timeout ? 'AI timed out (Retry AI)' : 'AI error (Retry AI)'; });
              if (res.fatal) { llmError = res.error; break; }
              if (res.timeout && ++timeouts >= 2) {
                llmError = res.error + (/qwen2\.5:3b/.test(res.error) ? '' : ' Timeouts keep happening: on an 8 GB Mac use qwen2.5:3b (Options → AI).');
                break;
              }
              continue; // a failed batch doesn't throw away the others
            }
            if (res.partial) { if (++timeouts >= 2) llmError = res.error; } else timeouts = 0;
            const answers = res.answers || {};
            for (const { f, item } of batch) {
              item.pendingAI = false;
              let a = answers[f.id];
              if (a == null || a === '' || (Array.isArray(a) && !a.length)) { item.why = item.why || 'AI had no answer'; continue; }
              if (!data.settings.overwriteExisting && C.hasValue(f)) { item.status = 'kept'; kept++; continue; } // the user typed it meanwhile
              if (borrowedOption(f, a, questions)) { item.why = 'AI answer didn\'t fit: it looks like an answer to another question'; continue; }
              // Choice fields: never invent — map to an actual option or leave as needs-you
              const choiceOpts = f.options && f.options.length ? f.options
                : (f.kind === 'select' || f.kind === 'radio' || f.kind === 'buttons' || f.kind === 'checkboxGroup' ? f.options : null);
              if (choiceOpts && choiceOpts.length && f.kind !== 'checkbox') {
                const pick = C.chooseOption(Array.isArray(a) ? a[0] : a, choiceOpts);
                if (!pick) { item.why = 'AI answer didn\'t match any option'; C.mark(f, 'jaa-todo'); item.status = 'todo'; continue; }
                a = f.kind === 'checkboxGroup' && Array.isArray(a) ? a : pick.text;
              }
              if (data.settings.fillMode === 'ask' && JAA.suggest) {
                item.status = 'todo'; item.why = 'AI suggestion ready: use, edit or skip it next to the question'; item.suggested = true;
                C.mark(f, 'jaa-todo');
                JAA.suggest.show(f, a, res.via, async v => {
                  const done = await fillVerified(f, v);
                  if (done.ok) { item.status = 'you'; item.source = 'ai'; item.value = done.shown; item.reviewed = true; item.why = ''; C.mark(f, 'jaa-you'); if (JAA.ui.refreshTriage) JAA.ui.refreshTriage(); if (JAA.chat && JAA.chat.updateCount) JAA.chat.updateCount(); }
                  return done;
                });
                continue;
              }
              const out = await fillVerified(f, a);
              if (out.ok) {
                ai++; item.status = 'ai'; item.value = out.shown; item.source = 'ai'; item.essay = isEssay(f); C.mark(f, 'jaa-ai');
                // answer guard (background): claims it removed / still flags, and the resume lines it drew on
                const g = res.guard && res.guard[f.id];
                if (g) { item.guard = g; item.sources = g.sources || []; if (g.flagged && g.flagged.length) item.flagged = g.flagged; }
              }
              else if (out.unstuck) { unstuck.push(item.label); item.why = out.why; item.unstuck = true; }
              else item.why = 'AI answer didn\'t fit: ' + out.why;
            }
            JAA.ui.summary(Object.assign(summarize(bi + 1 < batches.length ? `Filled batch ${bi + 1}/${batches.length}…` : ''), { scanned: fields.length }), fields);
          }
          if (!llmError && errors.length) llmError = `${errors.length} of ${batches.length} AI batches failed (the rest were filled). ${errors[errors.length - 1].replace(/^batch \d+: /, '')}`;
          if (pending.length > ordered.length) llmError = (llmError ? llmError + ' ' : '') + `Only the first ${MAX_LLM_QUESTIONS} open questions were sent to the model.`;
        }
        for (const { f, item } of pending) {
          item.pendingAI = false;
          if (!item.status) { item.status = 'todo'; item.why = item.why || (llmError ? 'AI unavailable' : 'No answer found'); C.mark(f, 'jaa-todo'); }
        }
      }
      // a guess the site wrote over your answer after we filled it
      if (adapter.sitePrefill) for (const it of items) {
        const f = it.status === 'ok' && it.source === 'rule' && fields.find(x => x.id === it.id);
        if (!f || f.kind !== 'text' || !f.el) continue;
        const again = () => { if (f.el.isConnected && f.el.value !== it.value && guessed(adapter, f)) return fillVerified(f, it.value); };
        await again(); [1500, 4000, 8000].forEach(ms => setTimeout(again, ms)); // its guess can arrive late
      }
      if (adapter.fillSections && JAA.fieldOn(data.settings, 'jobRows')) {
        JAA.ui.busy('Adding your jobs and schools…');
        const made = await adapter.fillSections(data.profile, C).catch(() => []);
        made.forEach((m, k) => { if (m.ok) filled++; items.push({ id: 's' + k, label: m.label, kind: 'section', required: !m.ok, status: m.ok ? 'ok' : 'todo', source: 'rule', value: m.ok ? 'added' : '', why: m.ok ? '' : 'It needs something more: finish it on the page and press Update' }); });
      }
      if (JAA.rows) {
        const gone = await JAA.rows.clean().catch(() => []);
        if (gone.length) {
          for (let i = items.length - 1; i >= 0; i--) { const f = fields.find(x => x.id === items[i].id); if (f && f.el && !f.el.isConnected && items[i].status === 'todo') items.splice(i, 1); }
          if (JAA.ui.add) JAA.ui.add('sys', `Not in this site's list, so I left ${gone.length > 1 ? 'them' : 'it'} out: ${gone.join(', ')}.`);
        }
      }
      lastRetryable = items.some(i => i.status === 'todo' && /AI|AI/.test(i.why || ''));

      const info = (adapter.jobInfo ? adapter.jobInfo() : {}) || {};
      const summary = { ok: true, site: adapter.name, title: info.title || '', company: info.company || '', url: location.href, filled, ai, kept, todo: items.filter(i => i.status === 'todo').length, llmError, items, retryable: lastRetryable && data.settings.useLLM, unstuck, step, remember: data.settings.rememberAnswers !== false, scanned: fields.length };
      JAA.ui.summary(summary, fields);
      if (JAA.chat) JAA.chat.afterRun(summary, fields, opts);
      if (JAA.learn) JAA.learn.watch(fields, items, { company: summary.company, site: adapter.name });
      const extra = (JAA.jobMeta ? JAA.jobMeta() : {}) || {};
      // the practice page (inside the extension) shows a "Practice fill done" note; real sites never see this event
      if (location.protocol === 'chrome-extension:') { try { window.dispatchEvent(new CustomEvent('jaa-filled', { detail: { filled, todo: summary.todo } })); } catch (_) { /* ignore */ } }
      send({ type: 'tracker:log', entry: { key: JAA.jobKey(location.href), company: summary.company, title: summary.title, url: (window.top === window ? location.href : (document.referrer || location.href)), formUrl: location.href, site: adapter.name, filled, ai, todo: summary.todo, location: extra.location || '', salary: extra.salary || '' } });
      return summary;
    } catch (e) {
      C.blockSubmits(false);
      console.error('[Job AI Fillout]', e);
      JAA.ui.message('Something went wrong', String(e && e.message || e), true);
      return { ok: false, error: String(e && e.message || e) };
    } finally {
      C.blockSubmits(false); // always disarm the submit guard
      running = false;
      JAA.ui.busy(null);
    }
  }
  JAA.run = run;
  JAA.isRunning = () => running;
  JAA.scan = () => scan(JAA.sites.detect(location));
  JAA.frameHasForm = () => frameHasForm();

  function frameHasForm() {
    const a = JAA.sites.detect(location);
    try { return scan(a).length >= 2; } catch (_) { return false; }
  }

  // the newest tailored resume made for this job (Tailor page), if any
  async function tailoredForThisJob() {
    try {
      const { tailored = [] } = await chrome.storage.local.get('tailored');
      const k = JAA.jobKey(location.href);
      return tailored.filter(t => t.jobKey === k).sort((a, b) => b.createdAt - a.createdAt)[0] || null;
    } catch (_) { return null; }
  }
  // "Attach to the application" from the Tailor page: put the tailored file into the resume upload
  async function attachTailored(entryId) {
    const { tailored = [], settings } = await chrome.storage.local.get(['tailored', 'settings']);
    const entry = tailored.find(t => t.id === entryId);
    if (!entry) return { ok: false, error: 'Tailored resume not found.' };
    const adapter = JAA.sites.detect(location);
    const fields = scan(adapter).filter(f => f.kind === 'file' && !/cover/i.test(f.label + ' ' + f.name + ' ' + f.idAttr) && (/resume|cv|curriculum/i.test(f.label + ' ' + f.name + ' ' + f.idAttr) || f.isOnlyFile));
    if (!fields.length) return { ok: false, error: 'No resume upload field found on this page.' };
    const file = C.pickTailored(fields[0], { tailored: entry, settings: JAA.merge(JAA.DEFAULT_SETTINGS, settings) }, true);
    if (!file) return { ok: false, error: 'This upload field does not accept the formats you created.' };
    const r = await C.fill(fields[0], file);
    if (r.ok) { C.mark(fields[0], 'jaa-ok'); C.flash(fields[0]); }
    return r.ok ? { ok: true, name: file.name } : { ok: false, error: r.why || 'Could not attach.' };
  }

  JAA.attachTailored = attachTailored;
  // Cover letter from the Cover letter page (after the user approved it): text box or upload field
  function coverFields() {
    return scan(JAA.sites.detect(location)).filter(f => /\bcover\b/i.test(f.label + ' ' + f.name + ' ' + f.idAttr) && (f.kind === 'file' || f.kind === 'textarea' || f.kind === 'text'));
  }
  async function coverFill(entryId, mode) {
    const { coverLetters = [] } = await chrome.storage.local.get('coverLetters');
    const entry = coverLetters.find(t => t.id === entryId);
    if (!entry) return { ok: false, error: 'Cover letter not found.' };
    const fields = coverFields();
    const textF = fields.find(f => f.kind !== 'file'), fileF = fields.find(f => f.kind === 'file');
    const useText = mode === 'text' ? textF : mode === 'file' ? null : textF;
    if (useText) {
      const r = await C.fill(useText, entry.text);
      if (r.ok) { C.mark(useText, 'jaa-you'); C.flash(useText); }
      return r.ok ? { ok: true, how: 'text' } : { ok: false, error: r.why || 'Could not fill the cover letter box.' };
    }
    if (!fileF) return { ok: false, error: 'No cover letter field on this page. Copy the text from the Cover letter page instead.' };
    const files = entry.files || [];
    const accept = String(fileF.el.accept || '').toLowerCase();
    const okPdf = !accept || /pdf|\*/.test(accept), okDocx = !accept || /docx|word|officedocument|\*/.test(accept);
    const pdf = files.find(x => /pdf/.test(x.mime)), docx = files.find(x => /word|officedocument/.test(x.mime));
    const pick = (okPdf && pdf) || (okDocx && docx);
    if (!pick) return { ok: false, error: 'Make a PDF or DOCX of the letter first (this field accepts ' + (accept || 'files') + ').' };
    const r = await C.fill(fileF, { name: pick.name, type: pick.mime, dataUrl: pick.dataUrl });
    if (r.ok) { C.mark(fileF, 'jaa-you'); C.flash(fileF); }
    return r.ok ? { ok: true, how: 'file', name: pick.name } : { ok: false, error: r.why || 'Could not attach.' };
  }
  JAA.coverFill = coverFill;

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return false;
    if (msg.type === 'jaa:panel') {
      if (window.top !== window) return false;
      if (JAA.chat) JAA.chat.openPanel(msg.tab || 'assistant');
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'cover:fill') {
      if (!frameHasForm() || !coverFields().length) return false;
      if (location.protocol === 'chrome-extension:' && !msg.practice) return false;
      coverFill(msg.entryId, msg.mode).then(sendResponse);
      return true;
    }
    if (msg.type === 'tailor:attach') {
      if (!frameHasForm()) return false;
      if (location.protocol === 'chrome-extension:' && !msg.practice) return false; // only the background's relay
      attachTailored(msg.entryId).then(sendResponse);
      return true;
    }
    if (msg.type === 'jaa:autodetect') { // the user just allowed this site: start watching for the form now
      if (!autoStarted) { autoStarted = true; maybeShowButton(); }
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'jaa:ping') {
      const has = frameHasForm();
      if (!has && window.top !== window) return false; // let the frame with the form answer
      const a = JAA.sites.detect(location);
      sendResponse({ ok: true, hasForm: has, site: a.name, stub: !!a.stub, note: a.note || '', top: window.top === window });
      return false;
    }
    if (msg.type === 'jaa:fill') {
      if (!msg.generic && !frameHasForm() && window.top !== window) return false;
      if (!msg.generic && !frameHasForm()) {
        // top frame without a form: if the form lives in an embedded ATS iframe, let that frame answer
        // other sites: a form in a sizeable iframe answers for itself (the popup injected it there too)
        const generic = JAA.sites.detect(location).generic;
        const embedded = Array.from(document.querySelectorAll('iframe')).some(f => /greenhouse\.io|lever\.co|ashbyhq\.com/.test(f.src || '') || (generic && f.offsetHeight > 150 && f.offsetWidth > 200));
        if (embedded) return false;
      }
      run(msg).then(sendResponse);
      return true;
    }
    return false;
  });

  // "Fill everything for me": start by itself, once per application page, when there is a profile to fill from.
  let autoFilled = false;
  async function autoFill(settings) {
    if (autoFilled || settings.fillMode !== 'auto' || location.protocol === 'chrome-extension:') return;
    // the "About you" prompt appears by itself once per tab; the Fill button always works
    const { profile } = await JAA.loadAll();
    if (JAA.questions.missing(profile).length) { if (sessionStorage.getItem('jaa-about-asked')) return; sessionStorage.setItem('jaa-about-asked', '1'); }
    autoFilled = true;
    await C.sleep(800); // let the page finish loading its own handlers
    if (!running && frameHasForm()) run({ source: 'auto' });
  }

  // Show the floating button once the page has a form (Ashby/Greenhouse render late).
  async function maybeShowButton() {
    const { settings } = await JAA.loadAll();
    if (!settings.showFloatingButton) return;
    const a = JAA.sites.detect(location);
    // sites without their own adapter are filled generically, but only when the page really is an application
    // v0.6.7: on a site the user allowed (not built in), the button appears only when the page really
    // looks like a job application (lib/jobdetect.js). Below the bar: nothing, but popup Fill still works.
    if (a.generic && !JAA.jobDetect) return;
    const looksLikeApplication = () => !(a.generic || a.stub) || JAA.jobDetect.check(document, location).ok;
    // Workday and LinkedIn open their forms later (wizard pages / Easy Apply modal): keep looking
    const patient = a.name === 'Workday' || /LinkedIn/.test(a.name);
    let tries = 0, warmed = false, statusSent = false;
    const tick = () => {
      if (frameHasForm() && looksLikeApplication()) {
        JAA.ui.showButton(true);
        send({ type: 'page:status', kind: 'application', site: a.name });
        if (settings.panelAuto === 'auto' && window.top === window && JAA.chat && !JAA.ui.isOpen() && !sessionStorage.getItem('jaa-auto-opened')) {
          sessionStorage.setItem('jaa-auto-opened', '1'); JAA.chat.openPanel();
        }
        if (!warmed && settings.useLLM && settings.warmUp !== false) { warmed = true; send({ type: 'ollama:warm' }); } // load the model before the user clicks Fill
        if (JAA.steps) JAA.steps.start();
        autoFill(settings);
        // SPA frameworks (Remix/React hydration on Greenhouse, Ashby) can wipe nodes they
        // don't own; put the button back if that happens.
        setInterval(() => { if (!document.getElementById('jaa-host') && frameHasForm()) JAA.ui.showButton(true); }, 2000);
        return;
      }
      if (!a.generic && !statusSent && window.top === window && (statusSent = true)) send({ type: 'page:status', kind: JAA.match && JAA.match.isPosting() ? 'posting' : 'site', site: a.name });
      if (patient || ++tries < 20) setTimeout(tick, patient ? 2500 : 1500);
    };
    tick();
  }
  let autoStarted = false;
  if (!window.__JAA_INJECTED_BY_POPUP__) { autoStarted = true; maybeShowButton(); }
})();

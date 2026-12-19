/* Core form logic shared by every site adapter:
 *   collect()  - find fillable fields + their question labels
 *   resolve()  - deterministic answer from profile rules / answer bank
 *   fill()     - write a value into a field the way a person would (React-safe events)
 * Nothing in here ever clicks a submit button. */
(function () {
  'use strict';
  if (window.__JAA_CORE__) return;
  window.__JAA_CORE__ = true;
  const JAA = window.JAA = window.JAA || {};

  /* ---------------- text helpers ---------------- */
  const STOP = new Set('a an the of to in on for and or is are you your do does did be been have has with at by this that as from we our us please any if will would can could which what'.split(' '));
  function norm(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/[\u2018\u2019']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function tokens(s) { return norm(s).split(' ').filter(t => t.length > 1 && !STOP.has(t)); }
  function similarity(a, b) {
    const A = new Set(tokens(a)), B = new Set(tokens(b));
    if (!A.size || !B.size) return 0;
    let inter = 0;
    A.forEach(t => { if (B.has(t)) inter++; });
    const jacc = inter / (A.size + B.size - inter);
    // containment only counts when at least two meaningful words overlap
    const contain = inter >= 2 ? inter / Math.min(A.size, B.size) : 0;
    return Math.max(jacc, contain * 0.85);
  }
  function cleanLabel(s) {
    return String(s || '').replace(/\s+/g, ' ').replace(/[\u2731\u2217*]+/g, ' ').replace(/\s+/g, ' ').replace(/\(required\)/ig, '').replace(/\s*\*\s*/g, ' ').trim().slice(0, 400);
  }
  const textOf = el => (el ? (el.innerText || el.textContent || '') : '').replace(/\s+/g, ' ').trim();
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---------------- DOM helpers ---------------- */
  function isVisible(el) {
    if (!el || !el.getClientRects || !el.getClientRects().length) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  }
  // Include ARIA textboxes / contenteditable used by modern ATS UIs (Workable, Rippling, …)
  const CONTROL_SEL = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), textarea, select, [role="textbox"]:not(input):not(textarea), [contenteditable="true"]';
  function esc(id) { return (window.CSS && CSS.escape) ? CSS.escape(id) : id.replace(/"/g, '\\"'); }
  function ownerDoc(el) { return el.ownerDocument || document; }

  // the document or open shadow root the element lives in (labels and aria ids resolve there)
  function scopeOf(el) {
    const r = el.getRootNode ? el.getRootNode() : null;
    return r && r.getElementById && r.querySelector ? r : ownerDoc(el);
  }
  function labelById(el) {
    const ids = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
    const t = ids.map(id => textOf(scopeOf(el).getElementById(id) || ownerDoc(el).getElementById(id))).filter(Boolean).join(' ');
    if (t) return t;
    if (el.id) {
      const l = scopeOf(el).querySelector(`label[for="${esc(el.id)}"]`);
      // <label for=x>Gender<select id=x>…</select></label>: the label text without the option texts
      if (l && l.querySelector('select, textarea, [role="listbox"]')) { const t = labelTextWithoutControls(l); if (t) return t; }
      if (l && textOf(l)) return textOf(l);
    }
    return '';
  }

  // Text of a <label> that wraps its control, without the control's own option/value text.
  function labelTextWithoutControls(label) {
    const c = label.cloneNode(true);
    c.querySelectorAll('select, textarea, input, [role="listbox"], option').forEach(x => x.remove());
    return (c.textContent || '').replace(/\s+/g, ' ').trim();
  }

  // Climb ancestors until we reach a container whose text (minus option text) names the question.
  function climbLabel(startEl, ownControls, excludeTexts) {
    let node = startEl.parentElement;
    for (let depth = 0; node && depth < 7; depth++, node = node.parentElement) {
      const controls = Array.from(node.querySelectorAll(CONTROL_SEL));
      if (controls.some(c => !ownControls.includes(c))) break; // container now holds other questions
      const legend = node.querySelector(':scope > legend, :scope > label, :scope > [class*="label" i], :scope > [class*="question" i], :scope > [class*="title" i]');
      let t = legend && !ownControls.some(c => legend.contains(c)) ? textOf(legend) : textOf(node);
      for (const x of excludeTexts) {
        if (!x) continue;
        t = t.replace(new RegExp('(^|\\s)' + x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=\\s|$)', 'g'), ' ');
      }
      t = t.replace(/\s+/g, ' ').trim();
      if (t.length > 1) return { text: t.slice(0, 400), container: node };
    }
    return { text: '', container: startEl.parentElement };
  }

  // Containers that hold exactly one question on the supported ATSs, and the element
  // inside them that carries the question text.
  const QUESTION_BOX = '.application-question, [class*="field-entry" i], [data-automation-id^="formField"], .field-wrapper, .field, fieldset, [class*="question" i], [class*="form-group" i], [class*="form-field" i], [data-test-form-element], .fb-dash-form-element, .jobs-easy-apply-form-section__grouping, [data-ui="section-fields"], [data-ui="section"], .ant-form-item, .MuiFormControl-root, [class*="FormField" i], [class*="formField" i], .RCMFormField, [class*="apply-flow" i]';
  const QUESTION_TITLE = ':scope legend, :scope .application-label, :scope [class*="question-title" i], :scope [class*="questionTitle" i], :scope [data-automation-id="formLabel"], :scope label, :scope [class*="label" i], :scope [class*="title" i], :scope .MuiFormLabel-root, :scope .ant-form-item-label';
  function boxLabel(el, ownControls) {
    let box = el.parentElement;
    for (let d = 0; box && d < 6; d++, box = box.parentElement) {
      if (!box.matches || !box.matches(QUESTION_BOX)) continue;
      const controls = Array.from(box.querySelectorAll(CONTROL_SEL)).filter(c => c.type !== 'hidden' && c.getAttribute('aria-hidden') !== 'true');
      if (controls.some(c => !ownControls.includes(c))) return '';  // box holds other questions too
      const titles = Array.from(box.querySelectorAll(QUESTION_TITLE)).filter(x => !ownControls.some(c => x.contains(c)) && !x.closest('[role="listbox"]'));
      const tt = titles.map(textOf).find(x => x && x.length > 1);
      if (tt) return tt;
    }
    return '';
  }
  // aria-describedby / helper text: extra context for the AI and the chat (not part of the label)
  function describe(el) {
    const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    const t = ids.map(id => textOf(ownerDoc(el).getElementById(id))).filter(Boolean).join(' ');
    return t.replace(/\s+/g, ' ').trim().slice(0, 240);
  }

  // unknown markup: "first_name" / "applicantPhone" / "q[email]" -> readable words
  const humanize = s => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
  // HTML autocomplete tokens -> the label our rules understand (used when a field has no visible label)
  const AUTOCOMPLETE_LABEL = { 'given-name': 'First name', 'family-name': 'Last name', name: 'Full name', email: 'Email', tel: 'Phone', 'tel-national': 'Phone',
    'postal-code': 'Postal code', 'address-level2': 'City', 'address-level1': 'State', country: 'Country', 'country-name': 'Country', organization: 'Current company', 'organization-title': 'Current job title', url: 'Website' };
  function labelForControl(el, adapter) {
    if (adapter && adapter.labelFor) {
      const t = adapter.labelFor(el);
      if (t) return cleanLabel(t);
    }
    let t = labelById(el);
    if (!t) {
      const wrap = el.closest('label');
      if (wrap) t = labelTextWithoutControls(wrap);
    }
    if (!t) t = el.getAttribute('aria-label') || '';
    if (!t) t = boxLabel(el, [el]);
    if (!t) t = climbLabel(el, [el], []).text;
    if (!t) t = el.getAttribute('placeholder') || '';
    if (!t) t = AUTOCOMPLETE_LABEL[String(el.getAttribute('autocomplete') || '').toLowerCase().replace(/^(section-\S+|shipping|billing)\s+/g, '')] || '';
    if (!t) t = humanize(el.name || el.id || '');
    return cleanLabel(t);
  }

  // File inputs often carry only the button's label ("Attach", "Upload"); the real name ("Resume/CV",
  // "Cover Letter") is on the surrounding group (new Greenhouse boards: role=group + aria-labelledby).
  function fileLabel(el, adapter) {
    const t = labelForControl(el, adapter);
    if (t && !/^(attach|upload|browse|choose( a)? files?|select( a)? files?|add( a)? files?|upload( a)? files?|attach( a)? files?)$/i.test(t)) return t;
    const g = el.closest('[role="group"], fieldset');
    const lg = g && g.querySelector('legend');
    const gt = g ? (labelById(g) || g.getAttribute('aria-label') || (lg ? textOf(lg) : '')) : '';
    return cleanLabel(gt || boxLabel(el, [el]) || t);
  }

  function groupLabel(els) {
    const first = els[0];
    const fs = first.closest('fieldset');
    if (fs) {
      const lg = fs.querySelector('legend');
      if (lg && textOf(lg)) return { text: cleanLabel(textOf(lg)), container: fs };
    }
    const rg = first.closest('[role="radiogroup"], [role="group"]');
    if (rg) {
      const t = labelById(rg) || rg.getAttribute('aria-label');
      if (t) return { text: cleanLabel(t), container: rg };
    }
    const bt = boxLabel(first, els);
    const optSet = new Set(els.map(e => norm(optionText(e))));
    if (bt && !optSet.has(norm(bt))) {
      const box = first.closest(QUESTION_BOX) || first.parentElement;
      return { text: cleanLabel(bt), container: box };
    }
    const optTexts = els.map(optionText);
    const r = climbLabel(first, els, optTexts);
    return { text: cleanLabel(r.text), container: r.container };
  }

  function optionText(el) {
    let t = labelById(el);
    if (!t) { const wrap = el.closest('label'); if (wrap) t = labelTextWithoutControls(wrap); }
    if (!t) t = el.getAttribute('aria-label') || '';
    if (!t) {
      const sib = el.nextElementSibling || (el.parentElement && el.parentElement.nextElementSibling);
      if (sib) t = textOf(sib);
    }
    if (!t) t = el.value || '';
    return t.replace(/\s+/g, ' ').trim();
  }

  function isCombobox(el) {
    if (el.getAttribute('role') === 'combobox' || el.getAttribute('aria-haspopup') === 'listbox') return true;
    if (el.tagName !== 'INPUT') return false;
    return el.getAttribute('aria-autocomplete') === 'list' ||
      /select__input|react-select/.test(el.className + ' ' + (el.id || ''));
  }
  // Workday's search-and-pick boxes (skills, school, "how did you hear"): typed text alone is thrown away
  const multiBox = el => el.closest('[data-automation-id="multiSelectContainer"], [data-uxi-widget-type="multiselect"]');
  const multiPicked = el => { const b = multiBox(el); return b ? Array.from(b.querySelectorAll('[data-automation-id="selectedItem"]')).map(textOf).filter(Boolean) : []; };
  function isAriaTextbox(el) {
    if (!el || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return false;
    return el.getAttribute('role') === 'textbox' || el.getAttribute('contenteditable') === 'true';
  }

  // One question whose checkboxes don't share a name (Workday's race and disability lists): all of its boxes, or null.
  // Separate agreements that merely sit together stay separate.
  function boxSiblings(el, adapter) {
    const sel = 'fieldset, [role="group"], [data-automation-id^="formField"]';
    for (let box = el.closest(sel); box; box = box.parentElement && box.parentElement.closest(sel)) {
      const all = Array.from(box.querySelectorAll('input:not([type="hidden"]), select, textarea, button[aria-haspopup="listbox"]'));
      if (all.length < 2) continue;
      if (all.length > 40 || all.some(x => x.type !== 'checkbox')) return null;
      const texts = all.map(optionText), label = groupLabel(all).text;
      if (!label || texts.some(t => !t || norm(t) === norm(label) || /\b(agree|consent|certify|acknowledge|authori[sz]e|terms|privacy|subscribe|text messages)\b/i.test(t))) return null;
      const oneQuestion = (adapter && adapter.name === 'Workday') || JAA.isEeoText(label, texts) || /\?|\b(select|check|choose|which)\b/i.test(label);
      return oneQuestion ? all.filter(x => !x.disabled) : null;
    }
    return null;
  }

  /* ---------------- collect ---------------- */
  function collect(root, adapter) {
    root = root || document;
    const fields = [];
    const seen = new Set();
    let n = 0;
    const push = f => { f.id = 'f' + (n++); if (f.el && !f.desc) f.desc = describe(f.el); fields.push(f); };
    // sites that aren't built in: also look inside open shadow roots (custom elements), best effort
    const deep = adapter && adapter.generic && JAA.jobDetect;
    const controls = deep ? JAA.jobDetect.deepAll(root, CONTROL_SEL) : Array.from(root.querySelectorAll(CONTROL_SEL));
    for (const el of controls) {
      if (seen.has(el) || el.disabled) continue;
      // react-select & co. render aria-hidden "requiredInput" helpers: not real questions
      if (el.getAttribute('aria-hidden') === 'true' && el.type !== 'file') { seen.add(el); continue; }
      if (adapter && adapter.ignore && adapter.ignore(el)) continue;
      const tag = el.tagName;
      const type = (el.getAttribute('type') || (tag === 'INPUT' ? 'text' : tag.toLowerCase())).toLowerCase();
      const base = { name: el.name || '', idAttr: el.id || '', autocomplete: (el.getAttribute('autocomplete') || '').toLowerCase(), required: el.required || el.getAttribute('aria-required') === 'true' };
      if (type === 'file') {
        seen.add(el);
        push(Object.assign(base, { kind: 'file', el, label: fileLabel(el, adapter), accept: el.accept || '' }));
        continue;
      }
      if (type === 'radio' || type === 'checkbox') {
        const form = el.form || (deep && el.getRootNode && el.getRootNode() !== ownerDoc(el) ? el.getRootNode() : root);
        let group = el.name ? Array.from(form.querySelectorAll(`input[type="${type}"][name="${esc(el.name)}"]`)) : [el];
        if (type === 'checkbox' && group.length === 1) group = boxSiblings(el, adapter) || group;
        group = group.filter(g => !g.disabled);
        group.forEach(g => seen.add(g));
        const vis = group.some(g => isVisible(g) || isVisible(g.closest('label')) || (g.id && isVisible(ownerDoc(g).querySelector(`label[for="${esc(g.id)}"]`))));
        if (!vis) continue;
        if (type === 'checkbox' && group.length === 1) {
          const lbl = labelForControl(el, adapter);
          const gl = groupLabel(group);
          push(Object.assign(base, { kind: 'checkbox', el, label: lbl, question: gl.text && gl.text !== lbl ? gl.text : '', container: gl.container }));
        } else {
          const gl = groupLabel(group);
          push(Object.assign(base, {
            kind: type === 'radio' ? 'radio' : 'checkboxGroup', el, els: group, label: gl.text, container: gl.container,
            options: group.map(g => ({ text: optionText(g), value: g.value, el: g }))
          }));
        }
        continue;
      }
      if (!isVisible(el)) { seen.add(el); continue; }
      seen.add(el);
      if (tag === 'SELECT') {
        const options = Array.from(el.options)
          .filter(o => !o.disabled && o.value !== '' && o.text.trim() && !/^(select|choose|please select|--)/i.test(o.text.trim()))
          .map(o => ({ text: o.text.trim(), value: o.value, el: o }));
        push(Object.assign(base, { kind: 'select', el, label: labelForControl(el, adapter), options, multiple: el.multiple }));
        continue;
      }
      if (tag === 'INPUT' && multiBox(el)) {
        push(Object.assign(base, { kind: 'multi', el, label: labelForControl(el, adapter) }));
        continue;
      }
      if (isCombobox(el) && tag === 'INPUT') {
        push(Object.assign(base, { kind: 'combobox', el, label: labelForControl(el, adapter) }));
        continue;
      }
      if (isAriaTextbox(el)) {
        push(Object.assign(base, { kind: 'textarea', el, label: labelForControl(el, adapter), ariaTextbox: true }));
        continue;
      }
      if (tag === 'TEXTAREA' || /^(text|email|tel|url|number|date|month|search)$/.test(type)) {
        if (type === 'search') continue;
        push(Object.assign(base, { kind: tag === 'TEXTAREA' ? 'textarea' : 'text', inputType: type, el, label: labelForControl(el, adapter) }));
      }
    }
    if (adapter && adapter.extraFields) adapter.extraFields(root, { push, seen, groupLabel, textOf, cleanLabel, climbLabel });
    if (deep) { // custom dropdowns: <button aria-haspopup="listbox"> / <div role="combobox"> without an <input> (best effort)
      for (const el of JAA.jobDetect.deepAll(root, 'button[aria-haspopup="listbox"], [role="combobox"]:not(input)')) {
        if (seen.has(el) || el.disabled || el.getAttribute('aria-disabled') === 'true' || !isVisible(el)) continue;
        if (el.querySelector('input, select, textarea') || el.closest('#jaa-host') || (el.tagName === 'BUTTON' && el.type === 'submit' && el.form)) continue;
        if (SUBMITTY.test(textOf(el))) continue;
        seen.add(el);
        push({ kind: 'listbutton', el, name: el.getAttribute('name') || '', idAttr: el.id || '', required: el.getAttribute('aria-required') === 'true', label: labelForControl(el, adapter) });
      }
    }
    return fields;
  }

  /* ---------------- current state ---------------- */
  function hasValue(f) {
    switch (f.kind) {
      case 'text': case 'textarea':
        if (f.ariaTextbox) return !!(f.el.innerText || f.el.textContent || '').trim();
        return !!f.el.value.trim();
      case 'select': return f.el.selectedIndex > 0 || (!!f.el.value && f.options.some(o => o.value === f.el.value));
      case 'radio': case 'checkboxGroup': return f.els.some(e => e.checked);
      case 'checkbox': return f.el.checked;
      case 'file': return !!(f.el.files && f.el.files.length);
      case 'combobox': {
        const c = comboControl(f.el);
        return !!(c && c.querySelector('[class*="single-value" i], [class*="singleValue"], [class*="multi-value" i], [class*="multiValue"]')) || !!f.el.value.trim();
      }
      case 'buttons': return f.options.some(o => o.el.getAttribute('aria-pressed') === 'true' || /active|selected/i.test(o.el.className));
      case 'listbutton': return !!readValue(f);
      case 'multi': return multiPicked(f.el).length > 0;
      default: return false;
    }
  }

  function comboValue(input) {
    const c = comboControl(input);
    const sv = c && c.querySelector('[class*="single-value" i], [class*="singleValue"]');
    if (sv) return textOf(sv);
    const mv = c ? Array.from(c.querySelectorAll('[class*="multi-value__label" i], [class*="multiValue"] > div:first-child')).map(textOf) : [];
    if (mv.length) return mv.join('; ');
    if (input.dataset && input.dataset.selected) return input.dataset.selected;
    // plain ARIA comboboxes keep the chosen text in the input (react-select clears it)
    return /select__input|react-select/.test(input.className + ' ' + (input.id || '')) ? '' : (input.value || '').trim();
  }
  // Current value of a field as text (what the user would see).
  function readValue(f) {
    switch (f.kind) {
      case 'text': case 'textarea':
        if (f.ariaTextbox) return (f.el.innerText || f.el.textContent || '').replace(/\s+/g, ' ').trim();
        return f.el.type === 'password' ? '' : f.el.value.trim();
      case 'select': { const o = f.el.selectedOptions && f.el.selectedOptions[0]; return o && o.value !== '' && !/^(select|choose|please select|--)/i.test(o.text.trim()) ? o.text.trim() : ''; }
      case 'radio': { const o = f.options.find(x => x.el.checked); return o ? o.text : ''; }
      case 'checkboxGroup': return f.options.filter(x => x.el.checked).map(x => x.text).join('; ');
      case 'checkbox': return f.el.checked ? 'Yes' : (f.question ? 'No' : '');
      case 'combobox': return comboValue(f.el);
      case 'multi': return multiPicked(f.el).join(', ');
      case 'buttons': { const o = f.options.find(x => x.el.getAttribute('aria-pressed') === 'true' || /active|selected|checked/i.test(x.el.className)); return o ? o.text : ''; }
      case 'listbutton': { const t = textOf(f.el); return /^(select( one| an option| an answer)?|choose( one| an option)?|please (select|choose)( one| an option)?|--+|-|none selected|no selection)\s*(\u2026|\.\.\.)?$/i.test(t) ? '' : t; }
      case 'file': return f.el.files && f.el.files.length ? f.el.files[0].name : '';
      default: return '';
    }
  }
  // Did the value we set actually stick? (React re-renders, masks and async lists can undo it.)
  function verify(f, shown) {
    const actual = readValue(f);
    if (f.kind === 'checkbox') return (shown === 'checked') === !!f.el.checked;
    if (!actual) return false;
    if (f.kind === 'multi') return true; // fill() only reports what it saw selected
    if (shown == null || shown === '') return true;
    const a = norm(actual), e = norm(shown);
    if (a === e || a.includes(e) || e.includes(a)) return true;
    const digits = x => String(x).replace(/\D/g, '');
    if (digits(shown).length >= 7 && digits(actual).endsWith(digits(shown).slice(-7))) return true;
    return similarity(actual, shown) >= 0.6;
  }

  /* ---------------- option choosing ---------------- */
  // "I don't wish to answer", "Decline to self-identify", "Prefer not to say", "I do not want to answer",
  // "Choose not to disclose", "Rather not say", "Not declared", … (on text already passed through norm()).
  const DECLINE = /\b(don t wish|dont wish|do not wish|not wish|prefer not|decline[ds]?|declining|choose not|chose not|rather not|(do not|don t|dont|not) want to (answer|say|disclose|self identify|identify|state|share|provide|specify)|not to (answer|say|disclose|self identify|identify|state|share|provide|specify)|wish to answer|no answer|not (declared|disclosed|specified)|undisclosed|not say)\b/;
  // Small closed lists (Yes/No, True/False, …): map free-text intent instead of inventing a value.
  function isClosedYesNo(options) {
    if (!options || options.length < 2 || options.length > 6) return false;
    const texts = options.map(o => norm(o.text));
    return texts.some(t => /^(yes|y)\b/.test(t)) && texts.some(t => /^(no|n)\b/.test(t));
  }
  // -> 'yes' | 'no' | null. Used only when the field's options are a Yes/No-style pair.
  function yesNoIntent(value) {
    const raw = String(value || '').trim();
    const v = norm(raw);
    if (!v) return null;
    if (/^(yes|y|true|1)$/.test(v)) return 'yes';
    if (/^(no|n|false|0)$/.test(v)) return 'no';
    // profile phrases: "Open to discussing", "Willing to relocate", …
    if (/\b(not |un|no )(open|willing|able|interested)\b/.test(v) || /^(unable|unwilling|cannot|can t|won t|will not)\b/.test(v)) return 'no';
    if (/^(open to|willing|able|happy to|i (am|would)|sure|ok|okay|depends|discuss)/.test(v)) return 'yes';
    if (/\b(open to|willing|able to|happy to)\b/.test(v) && !/\bnot\b/.test(v)) return 'yes';
    if (/^no\b|\b(not interested|prefer not)\b/.test(v)) return 'no';
    return null;
  }
  // `alts.strict` (set for voluntary self-identification fields): only an exact option, the form's own
  // decline wording, or one of the listed alternatives. Never a fuzzy guess: a wrong EEO answer is worse
  // than an empty one, which the user then picks.
  // How the last chooseOption() call matched: 'exact' | 'decline' | 'alt' | 'yesno' | 'prefix' | 'intent' |
  // 'fuzzy' | '' (no match). 'intent' and 'fuzzy' are guesses: the review panel lists them under "Check these".
  let lastMatch = '';
  function chooseOption(value, options, alts) {
    lastMatch = '';
    if (value == null || !options || !options.length) return null;
    const hit = (o, how) => { lastMatch = how; return o; };
    // schools: the same school written another way, never a different campus (lib/schools.js)
    if (alts && alts.school && !isClosedYesNo(options)) {
      const m = JAA.schools.match(value, options, alts.location) || (alts.last ? JAA.schools.other(options) : null);
      return m ? hit(options[m.index], m.level === 'same' ? 'exact' : 'fuzzy') : null;
    }
    const strict = !!(alts && alts.strict);
    const v = norm(value);
    const texts = options.map(o => norm(o.text));
    let i = texts.indexOf(v);
    if (i >= 0) return hit(options[i], 'exact');
    // A decline answer maps only to the form's decline option, before any alternative can match.
    if (DECLINE.test(v)) {
      i = texts.findIndex(t => DECLINE.test(t));
      if (i >= 0) return hit(options[i], 'decline');
      if (strict) return null;
    }
    for (const re of (alts || [])) {
      i = texts.findIndex(t => re.test(t));
      if (i >= 0) return hit(options[i], 'alt');
    }
    if (v === 'yes' || v === 'true') { i = texts.findIndex(t => /^yes\b/.test(t)); if (i >= 0) return hit(options[i], 'yesno'); }
    if (v === 'no' || v === 'false') { i = texts.findIndex(t => /^no\b/.test(t)); if (i >= 0) return hit(options[i], 'yesno'); }
    if (strict) {
      // the saved value written a little differently ("Asian" -> "Asian (Not Hispanic or Latino)"), whole words only
      if (v.length >= 3) {
        const re = new RegExp('^' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
        i = texts.findIndex(t => re.test(t) && !DECLINE.test(t));
        if (i >= 0) return hit(options[i], 'prefix');
      }
      return null;
    }
    // Yes/No (and similar) closed choices: map free text by intent, never invent a third value
    if (isClosedYesNo(options)) {
      const intent = yesNoIntent(value);
      if (intent === 'yes') { i = texts.findIndex(t => /^yes\b/.test(t)); if (i >= 0) return hit(options[i], 'intent'); }
      if (intent === 'no') { i = texts.findIndex(t => /^no\b/.test(t)); if (i >= 0) return hit(options[i], 'intent'); }
      return null; // no confident match → caller leaves it as needs-you
    }
    if (v.length >= 3) {
      i = texts.findIndex(t => t.length >= 3 && (t.startsWith(v) || v.startsWith(t)));
      if (i >= 0) return hit(options[i], 'prefix');
      i = texts.findIndex(t => t.length >= 3 && new RegExp('\\b' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(t));
      if (i >= 0) return hit(options[i], 'prefix');
    }
    let best = null, bestS = 0;
    options.forEach((o, k) => { const s = similarity(value, o.text); if (s > bestS) { bestS = s; best = options[k]; } });
    return bestS >= 0.6 ? hit(best, 'fuzzy') : null;
  }
  // What the user typed in the chat -> the option text(s) they mean: "select asian", "check Asian and White".
  // Self-ID questions never use a fuzzy match.
  function pickTyped(f, text, options) {
    const opts = options.map(t => ({ text: t }));
    const one = s => {
      const no = /^(no|not|non)\b/.test(norm(s));
      const alts = isEeoField(f) ? Object.assign(no ? [] : ETHNICITY_ALTS.filter(([re]) => re.test(norm(s))).map(([, alt]) => alt), { strict: true }) : undefined;
      const o = chooseOption(s, opts, alts);
      return o && o.text;
    };
    const said = String(text).trim().replace(/[.!]+$/, '');
    const bare = said.replace(/^(?:(?:please|can you|could you|just|ok|okay)\s+)*(?:select|choose|pick|check|tick|mark|click|put|set(?: it)? to|change(?: it)? to|fill(?: in)?|answer|i am|i'm|im|it's)\s+(?:(?:the|an|a|on|for me)\s+)*/i, '').replace(/\s+(?:please|for me|option|box|checkbox)$/i, '').replace(/^["“']|["”']$/g, '');
    const exact = options.find(t => norm(t) === norm(bare));
    if (exact) return exact;
    if (f.kind === 'checkboxGroup' && /,|;|&|\band\b/i.test(bare)) {
      const parts = bare.split(/\s*(?:,|;|&|\band\b)\s*/i).filter(Boolean).map(one);
      if (parts.length > 1 && parts.every(Boolean)) return Array.from(new Set(parts));
    }
    return (bare && one(bare)) || (bare !== said && one(said)) || null;
  }
  const GUESS = new Set(['intent', 'fuzzy', 'first']);

  /* ---------------- profile rules ---------------- */
  // Site wording for each race / ethnicity category. Used only to find the option for the value the user
  // saved; it never picks a category for someone who hasn't chosen one.
  const ETHNICITY_ALTS = [
    [/american indian|alaska/, /american indian|alaska native|indigenous|native american/],
    [/^asian/, /^asian\b/],
    [/black|african american/, /black|african american/],
    [/hispanic|latin/, /hispanic|latin[oax]/],
    [/middle eastern|north african|mena|swana/, /middle eastern|north african|\bmena\b|\bswana\b/],
    [/hawaiian|pacific islander/, /hawaiian|pacific islander/],
    [/^white/, /^white\b/],
    [/two or more|multiracial|mixed/, /two or more|multiracial|multi racial|mixed/]
  ];
  const ORIENTATION_ALTS = [
    [/heterosexual|straight/, /\b(heterosexual|straight)\b/],
    [/^gay\b/, /^gay\b/],
    [/lesbian/, /\blesbian\b/],
    [/bisexual/, /\bbisexual\b/],
    [/queer/, /\bqueer\b/],
    [/asexual/, /\basexual\b/]
  ];
  const yesAlt = [/^yes\b/], noAlt = [/^no\b/];
  const NON_US = /\b(canada|canadian|uk|united kingdom|britain|british|england|scotland|europe|european|eu|germany|german|india|indian|australia|australian|ireland|irish|mexico|mexican|brazil|france|french|spain|netherlands|dutch|singapore|singaporean|japan|japanese|israel|poland|philippines|ontario|quebec|london|china|chinese|hong kong|taiwan|korea|korean|switzerland|swiss|sweden|norway|denmark|finland|italy|portugal|belgium|austria|new zealand|uae|emirates|dubai|saudi|qatar|iraq|iraqi|turkey|egypt|nigeria|kenya|south africa|argentina|chile|colombia|peru|vietnam|thailand|malaysia|indonesia|pakistan|bangladesh|romania|czech|hungary|greece|ukraine|russia|costa rica|puerto rico|apac|emea|latam)\b/;
  const foreign = L => NON_US.test(L) && !US.test(L);
  const US = /\b(united states|us|u s|usa|america|american)\b/;
  const today = (f) => {
    const d = new Date();
    const p = x => String(x).padStart(2, '0');
    return f && f.inputType === 'date' ? `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` : `${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()}`;
  };
  const hasYesNo = f => (f.options || []).some(o => /^(yes|no)\b/.test(norm(o.text)));

  /* v0.6: repeating sections (several schools or jobs on one form). Greenhouse uses ids like school--0 /
   * degree--1; Workday uses education-4--schoolName and workExperience-2--jobTitle. Entry 0 gets your
   * highest degree (then the rest of your education list in order) or your current job (then the rest
   * of your work history). Forms with one plain education block get the highest degree as before. */
  const EDU_IDX = /(?:^|[^a-z])(?:school|degree|discipline|field[-_]?of[-_]?study|major|start[-_]?(?:month|year|date)|end[-_]?(?:month|year|date))--(\d+)\b/i;
  const JOB_IDX = /(?:^|[^a-z])(?:company[-_]?name|employer|job[-_]?title|title|position)--(\d+)\b/i;
  function entryIndex(f, kind) {
    const s = String(f.idAttr || '') + ' ' + String(f.name || '');
    const wd = kind === 'edu' ? /\beducation-(\d+)--/i : /\bworkExperience-(\d+)--/i;
    let m = s.match(wd);
    if (m) {
      const doc = f.el && f.el.ownerDocument;
      const seen = [];
      if (doc) doc.querySelectorAll(kind === 'edu' ? '[id^="education-"]' : '[id^="workExperience-"]').forEach(el => { const x = el.id.match(wd); if (x && !seen.includes(x[1])) seen.push(x[1]); });
      return Math.max(0, seen.indexOf(m[1]));
    }
    m = s.match(kind === 'edu' ? EDU_IDX : JOB_IDX);
    return m ? +m[1] : -1;
  }
  const yearOf = v => (String(v || '').match(/(19|20)\d\d/) || [''])[0];
  function eduOrder(p) {
    const list = JAA.educationListOf ? JAA.educationListOf(p) : [];
    const top = JAA.highestEducation ? JAA.highestEducation(list) : list[0];
    return top ? [top].concat(list.filter(e => e !== top)) : list;
  }
  // value for an education field: the k-th entry on repeating forms, else the highest degree
  function eduVal(p, f, key) {
    const k = entryIndex(f, 'edu');
    const e = k < 0 ? null : eduOrder(p)[k];
    if (k < 0 || (k === 0 && !e)) {
      const one = p.education || {};
      return { school: one.school, degree: one.degree, field: one.field, startYear: one.startYear, endYear: one.endYear }[key] || '';
    }
    if (!e) return '';
    return { school: e.school, degree: e.degree, field: e.field, startYear: yearOf(e.start), endYear: yearOf(e.end) }[key] || '';
  }
  // "High school name" is not where your degree is from
  function highSchool(p) {
    const e = (JAA.educationListOf ? JAA.educationListOf(p) : []).find(x => x.degree === 'High School' || /\bhigh school\b/i.test(x.school || ''));
    return (e && e.school) || '';
  }
  // the k-th job on a repeating work-experience form (null when the field isn't part of one)
  function jobAt(p, f) {
    const k = entryIndex(f, 'job');
    if (k < 0) return null;
    return (p.workHistory || [])[k] || {};
  }
  // single "Current employer" / "Current title" questions: the first job marked current (its end date is
  // Present). With no current job, a question that says "current" is left for you; "most recent" or a plain
  // "Company" / "Job title" gets the first job in your list.
  function nowJob(p, f, key) {
    const j = jobAt(p, f); if (j) return j[key] || '';
    const list = Array.isArray(p.workHistory) ? p.workHistory : [];
    if (!list.length) return key === 'title' ? p.currentTitle : p.currentEmployer;
    const isNow = x => x && (x.current || (JAA.isPresentEnd ? JAA.isPresentEnd(x.end) : /^present$/i.test(String(x.end || '').trim())));
    const cur = list.find(isNow);
    const pick = cur || (/\bcurrent\b/.test(norm(f.label)) ? null : list[0]);
    if (!pick) return '';
    return key === 'title' ? String(pick.title || '').split(/\s+[·|•]\s+|\s+\/\s+/)[0] : pick.company || '';
  }
  const DEGREE_ALTS = v => ({
    Doctorate: [/\bph ?d\b|\bdoctor/], "Master's": [/\bmaster/, /\bm ?s\b|\bm ?a\b|\bmba\b/], "Bachelor's": [/\bbachelor/, /\bb ?s\b|\bb ?a\b/],
    "Associate's": [/\bassociate/], 'High School': [/high school|secondary|\bged\b/], Certificate: [/certificat/], Bootcamp: [/boot ?camp/, /certificat/]
  }[v] || []);

  // [key, label regex, value(profile, field), flags]. Order matters: specific before general.
  // flags.short: only when the label is short (avoids "...please share your email" in long custom questions)
  // flags.noLLM: if the profile value is empty, leave it for the user instead of asking the model.
  // Yes/No answers from "About you". Anything that isn't a plain yes/no question (or asks the opposite) goes to the AI.
  const yesNo = (f, v, L) => !v || f.kind === 'textarea' || (f.options && f.options.length && !hasYesNo(f)) ||
    /\b(describe|explain|how (many|much|often)|what|which|unable|concerns?|prevent|issues?|objection)\b/.test(L) ? null : v;
  const SKILLS_LABEL = /^((please )?(type to add|add|list|enter|select|your|key|core|relevant|technical|professional) )*skills?( (set|sets|list|and technologies|and tools))?( required| optional)?$/;
  const isSkills = f => SKILLS_LABEL.test(norm(f.label));
  // the skills saved in the profile, or else the "Skills" section of the resume
  function skillsOf(p) {
    let l = (p.skills || []).map(s => String(s).trim()).filter(Boolean);
    if (!l.length && p.resumeText) {
      const m = String(p.resumeText).match(/^[ \t]*(?:technical |key |core |relevant )?skills\b[^\n:]{0,30}:?[ \t]*([\s\S]*?)(?=\n[ \t]*(?:(?:work |professional )?experience|education|projects?|employment|certifications?|awards|activities|leadership|summary|interests)\b[^\n]{0,30}(?:\n|(?![\s\S]))|(?![\s\S]))/im);
      if (m) l = m[1].split('\n').slice(0, 12).flatMap(x => x.replace(/^[^:,]{2,40}:\s*/, '').split(/[,;|•·]/)).map(x => x.trim()).filter(x => x && x.length <= 40);
    }
    const seen = new Set();
    return l.filter(s => { const k = skillKey(s); return k && !seen.has(k) && seen.add(k); }).slice(0, 40);
  }
  // "React.js" = "React", "Python (Programming Language)" = "Python", but "C" is not "C++"
  const skillKey = s => String(s).toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/(\w)[. ]?js\b/g, '$1').replace(/[^a-z0-9+#]+/g, ' ').trim().replace(/([^s+#])s$/, '$1');
  const sameSkill = (want, text) => { const k = skillKey(want), inside = (String(text).match(/\(([^)]*)\)/) || [])[1]; return skillKey(text) === k || (!!inside && skillKey(inside) === k); };
  const RULES = [
    ['consent', /\b(consent|i agree|agree to|acknowledge|terms (and|&) conditions|privacy (policy|notice)|arbitrat\w*|text messages?|sms|ai policy|attest\w*|certif(y|ication))\b/, () => null, { never: true, why: 'Consent / agreement: read it and answer yourself.' }],
    ['botCheck', /\b(not a bot|auto ?apply|auto ?applying|encoded|decode|secret)\b/, () => null, { never: true, why: 'Anti-bot / skills check: answer this one yourself.' }],
    ['personal', /\b(pet|pets|dog s|cat s|spouse|wife|husband|children|kids|religio\w*|political)\b/, () => null, { never: true, why: 'Personal question unrelated to the job: answer it yourself (never stored).' }],
    ['ssn/dob', /\b(social security|ssn|date of birth|birth ?date|dob)\b/, () => null, { noLLM: true, never: true }],
    ['salary', /\b(salary|compensation|pay (expectation|range|requirement)|desired pay|expected pay|rate expectation)\b/, p => p.salaryExpectation, { noLLM: true }],
    ['preferredName', /\b(preferred (first )?name|nick ?name|goes by|like us to call you)\b/, p => p.preferredName || p.firstName],
    ['namePronunciation', /\bpronounc/, () => '', { noLLM: true }],
    ['firstName', /\b(first name|given name|legal first|firstname|first_name|fname)\b/, p => p.firstName, { short: true }],
    ['lastName', /\b(last name|surname|family name|legal last|lastname|last_name|lname)\b/, p => p.lastName, { short: true }],
    ['fullName', /^(full |legal |your )?name( full)?$|^(full|legal) name\b/, p => [p.firstName, p.lastName].filter(Boolean).join(' '), { short: true }],
    ['email', /\be ?mail\b|\bemail address\b/, p => p.email, { short: true }],
    ['phone', /\b(phone|mobile|cell|telephone)\b/, p => p.phone, { short: true, noLLM: true }],
    ['linkedin', /\blinked ?in\b/, p => p.linkedin, { short: true, noLLM: true }],
    ['github', /\bgit ?hub\b/, p => p.github, { short: true, noLLM: true }],
    ['portfolio', /\b(portfolio|personal (web ?site|site)|web ?site|blog)\b/, p => p.portfolio || p.website, { short: true, noLLM: true }],
    ['twitter', /\b(twitter|x com)\b/, () => '', { short: true, noLLM: true }],
    ['pronouns', /\bpronoun/, p => p.pronouns, { short: true, noLLM: true, eeo: true }],
    ['street', /^(street( address)?|address( line)?( 1)?|home address|mailing address|street address line 1)$/, p => p.street || null, { short: true }],
    ['zip', /\b(zip|postal)( code)?\b/, p => p.zip, { short: true, noLLM: true }],
    ['city', /^(current )?city\b/, p => p.city, { short: true, noLLM: true }],
    ['state', /^(state|province|state province|region)\b/, p => p.state, { short: true, noLLM: true }],
    ['country', /^(country|country of residence|current country)\b/, p => p.country, { short: true, noLLM: true }],
    ['location', /^(location|current location|your location|city state|where are you (located|based)|address|home address)\b|\bcandidate location\b/, (p, f) => { const j = jobAt(p, f); return j ? j.location || '' : p.location || [p.city, p.state].filter(Boolean).join(', '); }, { short: true, noLLM: true }],
    ['over18', /\b(18 years|over the age of 18|at least 18|age of majority|legal age)\b/, p => p.over18],
    ['sponsorship', /\b(sponsor|sponsorship|h ?1 ?b|visa (status|support|transfer))\b/, (p, f, L) => foreign(L) ? null : p.needsSponsorship],
    ['workAuth', /\b(authori[sz]ed to work|legally (authori[sz]ed|eligible|permitted|able)|right to work|eligible to work|work authori[sz]ation|employment eligibility|permitted to work)\b/,
      (p, f, L) => foreign(L) ? null : p.workAuthorizedUS],
    ['citizenship', /\b(citizen|citizenship|permanent resident)\b/, (p, f, L) => foreign(L) ? '' : (hasYesNo(f) || /^(are|is) you\b/.test(norm(f.label)))
      ? (/\bu\.?s\.?\b|united states|america/i.test(p.citizenship) ? 'Yes' : null) : p.citizenship],
    ['currentTitle', /\b(current (job )?title|current (role|position)|job title|^title$|most recent (job )?title)\b/, (p, f) => nowJob(p, f, 'title'), { short: true, noLLM: true }],
    ['currentEmployer', /\b(current (company|employer)|most recent (company|employer)|^company( name)?$|^employer$|^org(anization)?$)\b/, (p, f) => nowJob(p, f, 'company'), { short: true }],
    ['jobDescription', /^((role|job|position) )?description$|^(responsibilities|duties|role description|description of (duties|responsibilities))$/, (p, f) => { const j = jobAt(p, f); return j ? (j.bullets || []).map(b => '• ' + b).join('\n') : null; }, { short: true }],
    ['eduMonth', /\b(start|end)( date)? month\b/, () => '', { short: true, noLLM: true }],
    ['eduStartYear', /\bstart( date)? year\b|\bstart year\b|\bfirst year attended\b/, (p, f) => eduVal(p, f, 'startYear'), { short: true }],
    ['eduEndYear', /\b(end( date)? year|graduation (year|date)|year of graduation|grad year|last year attended)\b/, (p, f) => eduVal(p, f, 'endYear'), { short: true }],
    ['school', /\b(school|university|college|institution)( name)?\b/, (p, f, L) => (/\bhigh school\b/.test(L) && !/\b(universit|college)/.test(L) ? highSchool(p) : eduVal(p, f, 'school')), { school: true }],
    ['degree', /^(degree|highest (level of )?(education|degree)|education level|level of education)\b/, (p, f) => eduVal(p, f, 'degree'), { short: true, alts: DEGREE_ALTS }],
    ['discipline', /\b(discipline|field of study|major|area of study)\b/, (p, f) => eduVal(p, f, 'field'), { short: true }],
    ['skills', SKILLS_LABEL, (p, f) => { const s = skillsOf(p); return s.length ? (f.kind === 'multi' ? s : f.kind === 'text' || f.kind === 'textarea' ? s.join(', ') : null) : ''; }, { short: true }],
    ['yearsExperience', /\byears of (relevant |professional |work )?experience\b/, p => p.yearsExperience],
    ['availability', /\b(when can you start|earliest (possible )?(start|available)|available (start|to start)|start date|availability|notice period|how soon)\b/, p => p.availability || p.noticePeriod],
    ['relocate', /\brelocat/, p => p.willingToRelocate],
    ['backgroundCheck', /\bbackground (check|screening|investigation)\b/, (p, f, L) => yesNo(f, p.backgroundCheck, L)],
    ['driversLicense', /\bdriver s? ?licen[sc]e\b|\bdrivers licen[sc]e\b|\bdriving licen[sc]e\b/, (p, f, L) => yesNo(f, p.driversLicense, L)],
    ['nonCompete', /\bnon ?compete\b|\bnon ?solicitation\b|\brestrictive covenant/, (p, f, L) => yesNo(f, p.nonCompete, L)],
    ['clearance', /\bsecurity clearance\b/, (p, f, L) => /\b(obtain|eligible|able to)\b/.test(L) ? null : yesNo(f, p.securityClearance, L)],
    ['travel', /\b(willing|able|open|comfortable) to travel\b|\btravel (requirement|up to)\b/, (p, f, L) => yesNo(f, p.travel, L)],
    ['onsite', /\b(on ?site|hybrid|in person)\b|\b(in|from|at) (the |our |an )?(\w+ ){0,2}office\b/, (p, f, L) => yesNo(f, p.onsite, L)],
    ['hearAbout', /\b(how did you (hear|find|learn)|how you (heard|found|learned)|hear(d)? about|where did you (hear|find|see)|referral source|source of application)\b/, p => p.howDidYouHear],
    ['signature', /\b(signature|e ?sign|electronically sign|sign (your )?(full )?name|type your (full )?name)\b/, p => p.signature || [p.firstName, p.lastName].filter(Boolean).join(' ')],
    ['date', /^(date|today s date|todays date|signature date|date signed)$/, (p, f) => today(f)],
    // EEO (never sent to the model: if the option isn't there, the user picks it)
    ['transgender', /\btransgender\b|\btrans\b/, p => p.eeo.transgender, { eeo: true, alts: v => /^no/i.test(v) ? [/^no\b/, /\bnot transgender\b|\bcisgender\b/] : (/^yes/i.test(v) ? [/^yes\b/] : []) }],
    ['sexualOrientation', /\bsexual orientation\b/, p => p.eeo.sexualOrientation, { eeo: true, alts: v => ORIENTATION_ALTS.filter(([re]) => re.test(norm(v))).map(([, alt]) => alt) }],
    ['gender', /\b(gender|sex)\b/, p => p.eeo.gender, { eeo: true, alts: v => /^male$/i.test(v) ? [/^(male|man)\b/, /\bman\b/] : (/^female$/i.test(v) ? [/^(female|woman)\b/] : (/non ?binary/i.test(norm(v)) ? [/\bnon ?binary\b/] : [])) }],
    ['hispanic', /^(?!.*\b(race|racial)\b).*(\bhispanic|latin[oax]\b)/, p => p.eeo.hispanicLatino, { eeo: true, alts: v => /^no/i.test(v) ? [/^no\b/, /\bnot hispanic\b/] : (/^yes/i.test(v) ? [/^yes\b/] : []) }],
    ['ethnicity', /\b(race|ethnicity|ethnic|racial)\b/, p => p.eeo.ethnicity, { eeo: true, alts: v => ETHNICITY_ALTS.filter(([re]) => re.test(norm(v))).map(([, alt]) => alt) }],
    ['veteran', /\b(veteran|military|armed forces|protected veteran)\b/, p => p.eeo.veteran, { eeo: true, alts: v => /^(no|i am not)\b|\bnot a (protected )?veteran\b/i.test(norm(v)) ? [/\bnot a (protected )?veteran\b/, /\bno military\b/, /\b(never|have not|did not|not) served\b/, /^no\b/, /^i am not\b/]
      : (/^yes\b|\bidentify as (one or more|a (protected )?veteran)|^i am a (protected )?veteran\b/i.test(norm(v)) ? [/\bidentify as (one or more|a (protected )?veteran)/, /^i am a (protected )?veteran\b/, /^yes\b/] : []) }],
    ['disability', /\bdisabilit/, p => p.eeo.disability, { eeo: true, alts: v => /^no/i.test(v) ? [/^no\b/, /\b(do not|don t) have a disability\b/] : (/^yes/i.test(v) ? [/^yes\b/] : []) }]
  ];

  // autocomplete tokens are a strong signal on unknown sites (checked after the label, before name/id)
  const AUTOCOMPLETE_RULE = { 'given-name': 'firstName', 'family-name': 'lastName', name: 'fullName', email: 'email', tel: 'phone', 'tel-national': 'phone',
    'postal-code': 'zip', 'address-level2': 'city', 'address-level1': 'state', country: 'country', 'country-name': 'country', 'organization-title': 'currentTitle', organization: 'currentEmployer' };
  function ruleFor(f) {
    const L = norm(f.label);
    const meta = norm((f.name || '') + ' ' + (f.idAttr || ''))
      .replace(/\b(job application|answers attributes|text value|question|systemfield|cards|field\d*|\d+)\b/g, ' ')
      .replace(/\s+/g, ' ').trim();
    const short = L.split(' ').length <= 8;
    for (const [key, re, fn, flags = {}] of RULES) {
      if (L && re.test(L) && (!flags.short || short)) return { key, fn, flags, L };
    }
    const ac = AUTOCOMPLETE_RULE[String(f.autocomplete || '').replace(/^(section-\S+|shipping|billing)\s+/g, '')];
    if (ac) { const r = RULES.find(x => x[0] === ac); if (r) return { key: r[0], fn: r[2], flags: r[3] || {}, L: L || ac }; }
    if (meta) {
      for (const [key, re, fn, flags = {}] of RULES) {
        if (re.test(meta)) return { key, fn, flags, L: L || meta };
      }
    }
    return null;
  }

  // a field is voluntary self-ID if its question, description or option set says so
  function isEeoField(f) {
    if (!f) return false;
    const q = [f.label, f.question, f.desc, f.section].filter(Boolean).join(' ');
    return JAA.isEeoText(q, f.options);
  }

  function bankMatch(label, bank, min) {
    let best = null, bestS = 0;
    const lf = foreign(norm(label));
    for (const e of bank || []) {
      if (!e || !e.q || e.a == null || e.a === '') continue;
      if (lf !== foreign(norm(e.q))) continue; // "Singapore citizen?" must not reuse the "U.S. citizen?" answer
      const s = norm(e.q) === norm(label) ? 1 : similarity(label, e.q);
      if (s > bestS) { bestS = s; best = e; }
    }
    return bestS >= min ? { answer: best.a, score: bestS, q: best.q } : null;
  }

  // Tailored resume for this job, in a format the upload field accepts (PDF if it only takes PDF).
  function pickTailored(f, data, force) {
    const t = data.tailored;
    if (!t || !Array.isArray(t.files) || (!force && data.settings && data.settings.attachTailored === false)) return null;
    const pdf = t.files.find(x => /pdf/.test(x.mime)), docx = t.files.find(x => /word|officedocument/.test(x.mime));
    const accept = String((f.el && f.el.accept) || '').toLowerCase();
    const okPdf = !accept || /pdf|\*/.test(accept), okDocx = !accept || /docx|word|officedocument|\*/.test(accept);
    const pref = (data.settings && data.settings.preferredResumeFormat) || 'both';
    const order = pref === 'docx' ? [okDocx && docx, okPdf && pdf] : [okPdf && pdf, okDocx && docx];
    const pick = order.find(Boolean);
    return pick ? { name: pick.name, type: pick.mime, dataUrl: pick.dataUrl } : null;
  }

  // Alternatives for a rule's value; EEO rules get strict matching (see chooseOption).
  function altsFor(r, v) {
    const a = (r.flags.alts ? r.flags.alts(String(v)) : []).slice();
    if (r.flags.eeo) a.strict = true;
    if (r.flags.school) a.school = true;
    return a;
  }
  // A school question, whoever answers it (profile, saved answer, chat, AI): match by school name.
  function schoolAlts(f, value, alts, p) {
    if (typeof value !== 'string' || !JAA.schools || (alts && alts.strict)) return alts;
    const r = alts && alts.school ? null : ruleFor(f);
    if (!(alts && alts.school) && !(r && r.flags.school)) return alts;
    const a = (alts || []).slice(); a.school = true; a.location = alts && alts.location;
    if (p) { const e = (JAA.educationListOf ? JAA.educationListOf(p) : []).find(x => x.school === value); a.location = (e && e.location) || ''; }
    return a;
  }
  // -> {value, source, key, alts} | {missing:key, noLLM} | {skip:reason} | null (ask model)
  function resolve(f, data) {
    const p = data.profile;
    const on = k => !JAA.fieldOn || JAA.fieldOn(data.settings, k);
    const OFF = { skip: 'Turned off in Options → Fields to fill', off: true };
    if (f.kind === 'file') {
      const L = norm(f.label + ' ' + f.name + ' ' + f.idAttr);
      if (/cover/.test(L)) return on('coverLetter') ? { skip: 'Cover letter upload: write one with the assistant (Resume tab) or attach your own.', cover: true } : OFF;
      if (/resume|cv|curriculum/.test(L) || f.isOnlyFile) {
        if (!on('resume')) return OFF;
        const t = pickTailored(f, data);
        if (t) return { value: t, source: 'rule', key: 'resume', tailored: true };
        if (data.resume && JAA.resumeEmpty(data.resume)) return { missing: 'resume', noLLM: true, why: 'Your saved resume is empty (0 KB). Re-import it in Options → Resume' };
        return data.resume ? { value: data.resume, source: 'rule', key: 'resume' } : { missing: 'resume', noLLM: true };
      }
      return { skip: 'File upload: not sure what this one is for.' };
    }
    const label = f.label || '';
    if ((f.kind === 'textarea' || f.kind === 'text') && /\bcover (letter|note)\b/i.test(label) && !f.options) {
      return on('coverLetter') ? { skip: 'Cover letter: I can write one from your resume (fact-checked) — Resume tab, or the button below.', cover: true } : OFF;
    }
    const bankOn = on('bank');
    const r0 = ruleFor(f.kind === 'checkbox' && f.question ? Object.assign({}, f, { label: f.question }) : f) ||
      // "Please check one of the boxes below": the choices say it's the disability form
      ((f.options || []).filter(o => /\bdisabilit/.test(norm(o.text))).length >= 2 ? ruleFor(Object.assign({}, f, { label: 'Disability status' })) : null);
    if (r0 && !r0.flags.never && !on(r0.key)) return OFF;
    // Voluntary self-ID (EEO, pronouns): only the value the user saved in their profile is used.
    // Empty = "Not set": the field stays yellow for the user. Never the answer bank, never the model,
    // never a default such as "decline".
    if ((r0 && r0.flags.eeo) || isEeoField(f)) {
      const v = r0 && r0.flags.eeo ? r0.fn(p, f, r0.L) : '';
      if (v === '' || v == null) return { missing: r0 && r0.flags.eeo ? r0.key : 'eeo', noLLM: true, eeo: true, why: 'Voluntary self-identification: not set in your profile, so it\'s yours to answer (or set it in Settings → Profile).' };
      return { value: v, source: 'rule', key: r0.key, alts: altsFor(r0, v), eeo: true };
    }
    // consent worded in the answer choices ("Yes - I consent to receiving SMS…") is the user's to give too
    if ((f.options || []).some(o => /\b(i|we) (hereby |do not |don t |do )?(consent|agree|opt in|authorize)\b/.test(norm(o.text)))) return { skip: 'Consent / agreement: read it and answer yourself.' };
    const strong = bankOn && bankMatch(label, data.answerBank, 0.85);
    if (strong) return { value: strong.answer, source: 'bank', key: 'bank: ' + strong.q, alts: schoolAlts(f, strong.answer, undefined, p) };
    if (f.kind === 'checkbox' && !f.question) {
      // a lone checkbox is usually a consent/terms box: leave it for the user to read
      return { skip: 'Checkbox (consent/terms?): review and tick it yourself.' };
    }
    const r = r0;
    if (r) {
      if (r.flags.never) return { skip: r.flags.why || 'Sensitive (SSN / date of birth): fill this yourself.' };
      const v = r.fn(p, f, r.L);
      if (v === '' || v === undefined) return { missing: r.key, noLLM: true }; // not in profile: the user fills it
      if (v !== null) {
        return { value: v, source: 'rule', key: r.key, alts: schoolAlts(f, v, altsFor(r, v), p), eeo: !!r.flags.eeo };
      }
      // v === null: the rule chose not to answer (e.g. non-US work authorization); fall through
    }
    const weak = bankOn && bankMatch(label, data.answerBank, 0.6);
    if (weak) return { value: weak.answer, source: 'bank', key: 'bank: ' + weak.q, weak: true, bankQ: weak.q };
    return null;
  }

  /* ---------------- fill ---------------- */
  function fire(el, type, init) {
    const Ev = /^(focus|blur|focusin|focusout)$/.test(type) ? FocusEvent : (/^key/.test(type) ? KeyboardEvent : (/^mouse|click/.test(type) ? MouseEvent : Event));
    el.dispatchEvent(new Ev(type, Object.assign({ bubbles: true, cancelable: true }, init || {})));
  }
  function setNativeValue(el, v) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    desc.set.call(el, v);
  }
  function typeInto(el, v) {
    try { el.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
    fire(el, 'focusin');
    setNativeValue(el, v);
    fire(el, 'input');
    fire(el, 'change');
  }
  function leave(el) { fire(el, 'focusout'); fire(el, 'blur', { bubbles: false }); try { el.blur(); } catch (_) { /* ignore */ } }

  const SUBMITTY = /\b(submit|apply|send|finish|complete application|review application|next|continue)\b/i;
  // Only ever used on answer options (Yes/No buttons, dropdown options, radios, checkboxes).
  function safeClick(el) {
    const txt = textOf(el) || el.value || '';
    const isBtn = el.tagName === 'BUTTON' || (el.tagName === 'INPUT' && /submit|button|image/.test(el.type));
    if (isBtn && SUBMITTY.test(txt)) throw new Error('Refusing to click "' + txt + '"');
    el.click();
  }
  // While filling, swallow any form submit that our clicks could trigger by accident.
  // The guard is only armed while an autofill run is in progress, and is disarmed
  // synchronously when it ends, so the user's own Submit afterwards is never blocked.
  let filling = false;
  // the user's own input on the page (not in our panel): a submit right after it is theirs, never ours.
  let lastUserInput = 0;
  const noteUser = e => { if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return; if (e.isTrusted && !(e.target && e.target.closest && e.target.closest('#jaa-host'))) lastUserInput = Date.now(); };
  ['pointerdown', 'mousedown', 'keydown', 'touchstart'].forEach(t => window.addEventListener(t, noteUser, true));
  const blocker = e => {
    if (!filling) return;
    if (Date.now() - lastUserInput < 1500) return; // the user pressed Submit: let it through
    e.preventDefault(); e.stopImmediatePropagation();
    console.warn('[Job AI Fillout] blocked a form submit during autofill');
  };
  function blockSubmits(on) {
    filling = !!on;
    if (on) window.addEventListener('submit', blocker, true);
    else window.removeEventListener('submit', blocker, true);
  }
  const isFilling = () => filling;

  function comboControl(input) {
    return input.closest('[class*="select__control"], [class*="-control"], [class*="control" i]') || input.closest('[role="combobox"]') || input.parentElement;
  }
  function listOptions(input) {
    const doc = ownerDoc(input);
    const ids = ((input.getAttribute('aria-controls') || '') + ' ' + (input.getAttribute('aria-owns') || '')).split(/\s+/).filter(Boolean);
    let opts = [];
    for (const id of ids) {
      const lb = doc.getElementById(id);
      if (lb) opts = opts.concat(Array.from(lb.querySelectorAll('[role="option"]')));
    }
    if (!opts.length) {
      const scope = input.closest('[class*="select__container"], [class*="select-container"], .select, [class*="container"]') || doc;
      opts = Array.from(scope.querySelectorAll('[role="option"], [class*="select__option"], [class*="-option"]'));
      if (!opts.length) opts = Array.from(doc.querySelectorAll('[role="listbox"] [role="option"]'));
    }
    return opts.filter(isVisible).filter(o => !/no options|loading/i.test(textOf(o))).map(o => ({ text: textOf(o), el: o }));
  }
  async function waitOptions(input, ms) {
    const t0 = Date.now();
    let opts = [];
    while (Date.now() - t0 < ms) {
      opts = listOptions(input);
      if (opts.length) return opts;
      await sleep(120);
    }
    return opts;
  }
  // School search boxes filter by plain text ("University of California, Los Angeles" finds nothing when the list
  // says "University of California - Los Angeles"), so try several spellings until the same school shows up.
  async function searchSchool(input, value, alts) {
    let maybe = null, opts = [], any = [];
    const look = async (q, want, last) => {
      const before = listOptions(input).map(o => o.text).join('|');
      typeInto(input, q);
      fire(input, 'keyup', { key: 'a', code: 'KeyA', keyCode: 65 });
      let still = 0, prev = '';
      for (let t = 0; t < 2400; t += 150) {
        await sleep(150);
        opts = listOptions(input); if (opts.length) any = opts;
        const pick = chooseOption(value, opts, last ? Object.assign(alts.slice(), alts, { last: true }) : alts);
        if (pick && (lastMatch === 'exact' || (want && pick.text === want))) return { pick, how: lastMatch, opts };
        if (pick && !maybe) maybe = { q, text: pick.text };
        // the list has answered this search and isn't changing any more
        const now = opts.map(o => o.text).join('|');
        still = now === prev ? still + 1 : 0; prev = now;
        if (opts.length && still >= (now === before ? 7 : 4)) break;
      }
      return null;
    };
    for (const q of JAA.schools.queries(value)) { const r = await look(q); if (r) return r; }
    if (maybe) { const r = await look(maybe.q, maybe.text); if (r) return r; }
    // not in the list: the form's own "Other" / "School not listed", for you to check
    const none = await look('Other', '', true) || (opts.length ? (p => p && { pick: p, how: 'fuzzy', opts })(chooseOption(value, opts, Object.assign(alts.slice(), alts, { last: true }))) : null);
    return none || { pick: null, how: '', opts: any };
  }
  async function fillCombobox(f, value, alts) {
    const input = f.el;
    const ctl = comboControl(input);
    // 1) open the full menu and pick from all options
    try { input.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
    // Greenhouse's react-select only opens after the matching *up* event, so send pairs.
    if (ctl) { fire(ctl, 'mousedown', { button: 0 }); fire(ctl, 'mouseup', { button: 0 }); }
    let opts = await waitOptions(input, 500);
    if (!opts.length) {
      fire(input, 'keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 });
      fire(input, 'keyup', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 });
      opts = await waitOptions(input, 600);
    }
    let pick = chooseOption(value, opts, alts);
    let how = lastMatch;
    const school = !!(alts && alts.school) && !isClosedYesNo(opts);
    const seen = opts.length; // the full menu opened (so "No options appeared" would be wrong if typing filters it to nothing)
    if (school && (!pick || how !== 'exact')) {
      const r = await searchSchool(input, value, alts);
      pick = r.pick; how = r.how; if (r.opts.length) opts = r.opts;
    } else if (!pick) {
      // 2) type to search (async lists like school / location)
      typeInto(input, String(value).slice(0, 60));
      fire(input, 'keyup', { key: 'a', code: 'KeyA', keyCode: 65 });
      opts = await waitOptions(input, 2500);
      await sleep(250);
      opts = listOptions(input).length ? listOptions(input) : opts;
      pick = chooseOption(value, opts, alts); how = lastMatch;
      if (!pick && !(alts && alts.strict) && opts.length && similarity(value, opts[0].text) >= 0.4) { pick = opts[0]; how = 'first'; }
    }
    if (!pick) {
      typeInto(input, '');
      fire(input, 'keydown', { key: 'Escape', code: 'Escape', keyCode: 27 });
      leave(input);
      return { ok: false, school, why: opts.length || seen ? 'No matching option for "' + String(value).slice(0, 80) + '"' : 'No options appeared' };
    }
    fire(pick.el, 'mousedown', { button: 0 });
    fire(pick.el, 'mouseup', { button: 0 });
    safeClick(pick.el);
    await sleep(150);
    if (!comboValue(input) || !verify({ kind: 'combobox', el: input }, pick.text)) {
      // some comboboxes only commit on Enter: type the option text and press Enter on it
      typeInto(input, pick.text.slice(0, 60));
      await waitOptions(input, 1200);
      fire(input, 'keydown', { key: 'Enter', code: 'Enter', keyCode: 13 });
      fire(input, 'keyup', { key: 'Enter', code: 'Enter', keyCode: 13 });
      await sleep(150);
    }
    leave(input);
    return { ok: true, shown: pick.text, match: how, guessed: GUESS.has(how) };
  }

  // Workday-style dropdowns: a <button aria-haspopup="listbox"> that opens a popup list.
  function popupOptions(doc) {
    return Array.from(doc.querySelectorAll('[role="listbox"] [role="option"], [data-automation-id="promptOption"], [data-automation-id="menuItem"]'))
      .filter(isVisible).map(o => ({ text: textOf(o), el: o })).filter(o => o.text);
  }
  async function fillListButton(f, value, alts) {
    const doc = ownerDoc(f.el);
    safeClick(f.el);
    let opts = [];
    for (let t = 0; t < 12 && !opts.length; t++) { await sleep(120); opts = popupOptions(doc); }
    const pick = chooseOption(value, opts, alts && alts.school ? Object.assign(alts.slice(), alts, { last: true }) : alts);
    const how = lastMatch;
    if (!pick) { fire(f.el, 'keydown', { key: 'Escape', code: 'Escape', keyCode: 27 }); try { f.el.click(); } catch (_) { /* ignore */ } return { ok: false, school: !!(alts && alts.school), why: opts.length ? 'No matching option for "' + value + '"' : 'No options appeared' }; }
    fire(pick.el, 'mousedown', { button: 0 }); fire(pick.el, 'mouseup', { button: 0 });
    safeClick(pick.el);
    await sleep(200);
    return { ok: true, shown: pick.text, match: how, guessed: GUESS.has(how) };
  }

  // Search each value (Enter runs the search), then tick the matching result. Nothing close in the list = left out.
  async function fillMulti(f, value, alts) {
    const input = f.el, doc = ownerDoc(input), skills = isSkills(f);
    const wants = (Array.isArray(value) ? value : skills ? String(value).split(/\s*[,;\n|]\s*/) : [String(value)]).map(s => String(s).trim()).filter(Boolean);
    const key = k => ({ key: k, code: k, keyCode: k === 'Enter' ? 13 : 27, which: k === 'Enter' ? 13 : 27 });
    const opts = () => Array.from(doc.querySelectorAll('[data-automation-id="promptOption"], [role="listbox"] [role="option"]'))
      .filter(o => !o.closest('[data-automation-id="selectedItem"], [data-automation-id="selectedItemList"]') && isVisible(o))
      .map(o => ({ text: o.getAttribute('data-automation-label') || textOf(o), el: o })).filter(o => o.text);
    const find = (want, list) => { if (!skills) return chooseOption(want, list, alts); return list.find(o => norm(o.text) === norm(want) && sameSkill(want, o.text)) || list.find(o => sameSkill(want, o.text)); };
    const has = text => multiPicked(input).some(t => norm(t) === norm(text) || (skills && sameSkill(text, t)));
    const got = [], left = [];
    for (const want of wants) {
      if (has(want)) { got.push(want); continue; }
      let done = '';
      for (const q of (alts && alts.school ? JAA.schools.queries(want) : skills && /[^s]s$/i.test(want) ? [want, want.slice(0, -1)] : [want])) {
        const had = multiPicked(input), n0 = had.length, before = opts().map(o => o.text).join('|');
        typeInto(input, q);
        fire(input, 'keydown', key('Enter')); fire(input, 'keypress', key('Enter')); fire(input, 'keyup', key('Enter'));
        let pick = null, still = 0, prev = null;
        for (let t = 0; t < 4000 && !pick; t += 150) {
          await sleep(150);
          const now = multiPicked(input);
          if (now.length > n0) { done = now.find(x => skills ? sameSkill(want, x) : chooseOption(want, [{ text: x }], alts)) || '';
            // a single result gets picked by the site itself: take it off again when it's something else ("Go" → "Go to Market")
            if (!done) for (const li of multiBox(input).querySelectorAll('[data-automation-id="selectedItem"]')) if (!had.includes(textOf(li))) { const x = li.querySelector('[data-automation-id="DELETE_charm"], [data-automation-id*="delete" i], [aria-label*="remove" i], [aria-label*="delete" i]'); if (x) { safeClick(x); await sleep(250); } }
            break;
          }
          const list = opts(), sig = list.map(o => o.text).join('|');
          pick = find(want, list);
          still = sig === prev ? still + 1 : 0; prev = sig;
          if (!pick && list.length && sig !== before && still >= 4) break; // results are in, and it isn't there
        }
        if (pick) {
          const row = pick.el.closest('[data-automation-id="promptLeafNode"], [role="option"]') || pick.el;
          const box = row.querySelector('input[type="checkbox"], input[type="radio"]');
          if (!(box && box.checked)) safeClick(box || pick.el);
          for (let t = 0; t < 1200 && !has(pick.text); t += 100) await sleep(100);
          if (!has(pick.text) && box) { safeClick(pick.el); for (let t = 0; t < 1200 && !has(pick.text); t += 100) await sleep(100); }
          if (has(pick.text)) done = pick.text;
        }
        if (done) break;
      }
      if (done) got.push(done); else left.push(want);
      if (!skills && done) break;
    }
    if (input.value) { setNativeValue(input, ''); fire(input, 'input'); }
    fire(input, 'keydown', key('Escape')); leave(input);
    if (!got.length) return { ok: false, school: !!(alts && alts.school), why: skills ? 'None of your skills came up in this site\'s list' : `"${wants[0] || ''}" isn't in this site's list` };
    return { ok: true, shown: got.join(', '), left };
  }

  // Open a dropdown just to read its options (for chat quick-replies), then close it.
  async function peekOptions(f) {
    if (f.options && f.options.length) return f.options.map(o => o.text);
    if (f.kind !== 'combobox' && f.kind !== 'listbutton') return [];
    let opts = [];
    try {
      if (f.kind === 'listbutton') {
        safeClick(f.el);
        for (let t = 0; t < 10 && !opts.length; t++) { await sleep(120); opts = popupOptions(ownerDoc(f.el)); }
        fire(f.el, 'keydown', { key: 'Escape', code: 'Escape', keyCode: 27 });
        if (popupOptions(ownerDoc(f.el)).length) try { f.el.click(); } catch (_) { /* ignore */ }
      } else {
        const ctl = comboControl(f.el);
        try { f.el.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
        if (ctl) { fire(ctl, 'mousedown', { button: 0 }); fire(ctl, 'mouseup', { button: 0 }); }
        opts = await waitOptions(f.el, 600);
        if (!opts.length) { fire(f.el, 'keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 }); fire(f.el, 'keyup', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 }); opts = await waitOptions(f.el, 600); }
        fire(f.el, 'keydown', { key: 'Escape', code: 'Escape', keyCode: 27 });
        leave(f.el);
      }
    } catch (_) { /* ignore */ }
    return Array.from(new Set(opts.map(o => o.text))).slice(0, 60);
  }

  function dataUrlToFile(r) {
    const [meta, b64] = r.dataUrl.split(',');
    const mime = (meta.match(/data:([^;]+)/) || [])[1] || r.type || 'application/octet-stream';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], r.name || 'resume.pdf', { type: mime, lastModified: Date.now() });
  }

  // Lever (and similar): visible location text + hidden selectedLocation JSON. Typing alone is cleared on
  // blur unless a .dropdown-location suggestion is chosen (mousedown / Enter).
  function isLocationAutocomplete(el) {
    if (!el || el.tagName !== 'INPUT') return false;
    if (el.classList && el.classList.contains('location-input')) return true;
    if (el.id === 'location-input' || el.getAttribute('data-qa') === 'location-input') return true;
    const hid = ownerDoc(el).getElementById('selected-location');
    return !!(hid && (el.name === 'location' || /location/i.test(el.id || '')));
  }
  async function fillLocationAutocomplete(f, value) {
    const el = f.el;
    const doc = ownerDoc(el);
    const hid = doc.getElementById('selected-location');
    const clear = () => {
      setNativeValue(el, '');
      fire(el, 'input'); fire(el, 'change');
      if (hid) { setNativeValue(hid, ''); fire(hid, 'input'); fire(hid, 'change'); }
    };
    try { el.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
    fire(el, 'focusin'); fire(el, 'focus');
    clear();
    const v = String(value || '').slice(0, el.maxLength > 0 ? el.maxLength : 100);
    setNativeValue(el, v);
    fire(el, 'input');
    // Lever's retrieveLocations.js searches on keydown (not on input alone)
    fire(el, 'keydown', { key: 'Unidentified', code: '', keyCode: 0 });
    fire(el, 'keyup', { key: 'Unidentified', code: '', keyCode: 0 });
    let opts = [];
    const t0 = Date.now();
    while (Date.now() - t0 < 4500) {
      await sleep(200);
      opts = Array.from(doc.querySelectorAll('.dropdown-location')).filter(isVisible);
      if (opts.length) break;
    }
    if (!opts.length) {
      clear(); leave(el);
      return { ok: false, why: 'Location needs a suggestion from the list — type it on the page and pick one' };
    }
    const mapped = opts.map(o => ({ text: textOf(o), el: o }));
    let pick = chooseOption(v, mapped);
    if (!pick) {
      let best = null, bestS = 0;
      mapped.forEach(o => { const sc = similarity(v, o.text); if (sc > bestS) { bestS = sc; best = o; } });
      if (bestS >= 0.35) pick = best;
    }
    if (!pick) {
      clear(); leave(el);
      return { ok: false, why: 'No location suggestion matched "' + v.slice(0, 60) + '" — pick one on the page' };
    }
    // Lever binds mousedown (not click) on .dropdown-location
    fire(pick.el, 'mousedown', { button: 0 });
    fire(pick.el, 'mouseup', { button: 0 });
    await sleep(120);
    const shown = (el.value || '').trim();
    const selected = hid ? String(hid.value || '').trim() : 'ok';
    if (!shown || !selected) {
      clear(); leave(el);
      return { ok: false, why: 'Location suggestion didn\'t stick — pick it on the page' };
    }
    leave(el);
    return { ok: true, shown };
  }

  async function fill(f, value, alts) {
    alts = schoolAlts(f, value, alts);
    const last = alts && alts.school ? Object.assign(alts.slice(), alts, { last: true }) : alts; // the whole list is there: "Other" is allowed
    switch (f.kind) {
      case 'text': case 'textarea': {
        let v = Array.isArray(value) ? value.join(', ') : String(value);
        if (f.inputType === 'number') { const m = v.match(/-?\d+(\.\d+)?/); if (!m) return { ok: false, why: 'Not a number' }; v = m[0]; }
        if (f.inputType === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { ok: false, why: 'Needs a date (YYYY-MM-DD)' };
        if (f.el.maxLength > 0 && v.length > f.el.maxLength) v = v.slice(0, f.el.maxLength);
        if (f.ariaTextbox) {
          f.el.focus();
          f.el.textContent = v;
          fire(f.el, 'input'); fire(f.el, 'change'); leave(f.el);
          return { ok: true, shown: v };
        }
        if (isLocationAutocomplete(f.el)) return fillLocationAutocomplete(f, v);
        if (alts && alts.school && f.el.list) { // plain text box with suggestions: use the form's spelling
          const o = chooseOption(v, Array.from(f.el.list.options).map(x => ({ text: x.value || x.text })), alts);
          if (o) v = o.text;
        }
        typeInto(f.el, v); leave(f.el);
        return { ok: true, shown: v };
      }
      case 'select': {
        const o = chooseOption(Array.isArray(value) ? value[0] : value, f.options, last);
        if (!o) return { ok: false, school: !!(alts && alts.school), why: 'No matching option for "' + value + '"' };
        const how = lastMatch;
        setNativeValue(f.el, o.value);
        o.el.selected = true;
        fire(f.el, 'input'); fire(f.el, 'change'); leave(f.el);
        return { ok: true, shown: o.text, match: how, guessed: GUESS.has(how) };
      }
      case 'radio': case 'buttons': {
        const o = chooseOption(Array.isArray(value) ? value[0] : value, f.options, last);
        if (!o) return { ok: false, school: !!(alts && alts.school), why: 'No matching option for "' + value + '"' };
        const how = lastMatch;
        if (f.kind === 'radio') {
          if (!o.el.checked) safeClick(o.el);
          if (!o.el.checked) { o.el.checked = true; fire(o.el, 'input'); fire(o.el, 'change'); }
        } else {
          safeClick(o.el);
        }
        return { ok: true, shown: o.text, match: how, guessed: GUESS.has(how) };
      }
      case 'checkboxGroup': {
        const vals = Array.isArray(value) ? value : String(value).split(/\s*[;|]\s*/);
        const picked = [];
        for (const v of vals) {
          const o = chooseOption(v, f.options, alts);
          if (o && !picked.includes(o)) picked.push(o);
        }
        if (!picked.length) return { ok: false, why: 'No matching option for "' + vals.join(', ') + '"' };
        for (const o of f.options) if (o.el.checked !== picked.includes(o)) safeClick(o.el); // a new answer replaces the old one
        return { ok: true, shown: picked.map(o => o.text).join(', ') };
      }
      case 'checkbox': {
        const yes = /^(yes|true|y|1|checked|agree|i agree)$/i.test(String(value).trim());
        if (yes !== f.el.checked) safeClick(f.el);
        return { ok: true, shown: yes ? 'checked' : 'unchecked' };
      }
      case 'combobox':
        return fillCombobox(f, Array.isArray(value) ? value[0] : String(value), alts);
      case 'multi':
        return fillMulti(f, value, alts);
      case 'listbutton':
        return fillListButton(f, Array.isArray(value) ? value[0] : String(value), alts);
      case 'file': {
        if (!value || !value.dataUrl) return { ok: false, why: 'No file saved to attach' };
        const file = dataUrlToFile(value);
        // never attach an empty file (issue #9: a 0 KB resume was uploaded as if it were real)
        if (!file.size) return { ok: false, why: 'Your saved file is empty (0 KB). Re-import your resume in Options, then try again.' };
        const dt = new DataTransfer();
        dt.items.add(file);
        f.el.files = dt.files;
        fire(f.el, 'input'); fire(f.el, 'change');
        return { ok: true, shown: file.name };
      }
      default:
        return { ok: false, why: 'Unsupported field' };
    }
  }

  /* ---------------- highlight ---------------- */
  function ensureStyle(doc) {
    if (doc.getElementById('jaa-style')) return;
    const s = doc.createElement('style');
    s.id = 'jaa-style';
    s.textContent =
      // Outlines differ by line style as well as colour: solid = filled, double = check this, dashed = needs you.
      '.jaa-ok{outline:2px solid #22c55e!important;outline-offset:2px!important;background-color:rgba(34,197,94,.05)!important}' +
      '.jaa-you{outline:2px solid #059669!important;outline-offset:2px!important;background-color:rgba(5,150,105,.05)!important}' +
      '.jaa-ai,.jaa-check{outline:3px double #1d4ed8!important;outline-offset:2px!important;background-color:rgba(29,78,216,.06)!important}' +
      '.jaa-todo{outline:2px dashed #d97706!important;outline-offset:2px!important;background-color:rgba(245,158,11,.09)!important}' +
      '@keyframes jaaflash{0%,100%{box-shadow:0 0 0 0 rgba(29,78,216,0)}50%{box-shadow:0 0 0 6px rgba(29,78,216,.45)}}' +
      '.jaa-flash{animation:jaaflash .6s ease-in-out 3!important}' +
      '@media (prefers-reduced-motion: reduce){.jaa-flash{animation:none!important;box-shadow:0 0 0 4px rgba(29,78,216,.45)!important}}';
    (doc.head || doc.documentElement).appendChild(s);
  }
  function highlightTarget(f) {
    if (f.kind === 'combobox') return comboControl(f.el) || f.el;
    if (f.kind === 'listbutton') return f.el;
    if (f.kind === 'radio' || f.kind === 'checkboxGroup' || f.kind === 'buttons') return f.container || f.el.parentElement;
    if (f.kind === 'checkbox') return f.el.closest('label') || f.el.parentElement;
    if (f.kind === 'file') {
      const box = f.el.closest('[class*="upload" i], [class*="file" i], [class*="attach" i], .field, [class*="field" i]') || f.el.parentElement;
      // plain pages: the parent may be the whole form; then mark just the input
      const others = box ? Array.from(box.querySelectorAll(CONTROL_SEL)).filter(c => c !== f.el && c.type !== 'file' && isVisible(c)).length : 0;
      return others ? f.el : box;
    }
    return f.el;
  }
  function mark(f, cls) {
    const t = highlightTarget(f);
    if (!t) return;
    ensureStyle(ownerDoc(t));
    t.classList.remove('jaa-ok', 'jaa-ai', 'jaa-check', 'jaa-todo', 'jaa-you');
    if (cls) t.classList.add(cls);
    f.hl = t;
  }
  function clearMarks(doc) {
    (doc || document).querySelectorAll('.jaa-ok, .jaa-ai, .jaa-check, .jaa-todo, .jaa-you').forEach(e => e.classList.remove('jaa-ok', 'jaa-ai', 'jaa-check', 'jaa-todo', 'jaa-you'));
  }
  function flash(f) {
    const t = f.hl || highlightTarget(f);
    if (!t) return;
    ensureStyle(ownerDoc(t));
    try { t.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (_) { t.scrollIntoView(); }
    t.classList.remove('jaa-flash'); void t.offsetWidth; t.classList.add('jaa-flash');
    setTimeout(() => t.classList.remove('jaa-flash'), 2200);
  }

  JAA.core = { pickTyped, isSkills, skillsOf, isEeoField, pickTailored, readValue, verify, peekOptions, flash, describe, highlightTarget, comboControl, norm, similarity, cleanLabel, textOf, sleep, isVisible, collect, hasValue, chooseOption, isClosedYesNo, yesNoIntent, resolve, ruleFor, bankMatch, fill, mark, clearMarks, blockSubmits, isFilling, safeClick, isLocationAutocomplete, RULES, entryIndex, eduVal, jobAt };
})();

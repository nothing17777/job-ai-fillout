/* "Ask me first" mode: the AI's answer is shown next to the question and goes into the form only when
 * the user clicks "Use this". They can edit it first, or skip it. */
(function () {
  'use strict';
  if (window.__JAA_SUGGEST__) return;
  window.__JAA_SUGGEST__ = true;
  const JAA = window.JAA;
  const CSS = `
    :host{all:initial;display:block}
    .card{margin:8px 0;padding:10px 12px;border:1px solid #bfd0fb;border-radius:10px;background:#f5f7ff;color:#1e293b;font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
    b{display:block;font-size:12px;color:#1e40af;margin-bottom:6px}
    textarea{box-sizing:border-box;width:100%;min-height:34px;resize:vertical;border:1px solid #cbd5e1;border-radius:7px;background:#fff;color:#0f172a;padding:7px 9px;font:inherit}
    .pick{font-weight:600}
    .row{display:flex;gap:8px;margin-top:8px;align-items:center}
    button{font-family:inherit;font-weight:600;font-size:12.5px;line-height:1;font-family:inherit;border-radius:7px;padding:8px 12px;cursor:pointer;border:1px solid #cbd5e1;background:#fff;color:#334155}
    button.use{background:#1d4ed8;border-color:#1d4ed8;color:#fff}
    .err{color:#b91c1c;font-size:12px}`;

  function clear() { document.querySelectorAll('[data-jaa-suggest]').forEach(e => e.remove()); }

  // value: the answer (text, or an option / list of options). onUse(value) fills it and resolves to { ok, why }.
  function show(f, value, who, onUse) {
    const target = JAA.core.highlightTarget(f) || f.el;
    if (!target || !target.parentElement) return;
    const host = document.createElement('div');
    host.setAttribute('data-jaa-suggest', f.id);
    host.setAttribute('data-jaa-ui', '');
    const root = host.attachShadow({ mode: 'open' });
    const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    const style = make('style', '', CSS), card = make('div', 'card'), row = make('div', 'row');
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', 'Suggested answer');
    const choice = !!(f.options && f.options.length) || Array.isArray(value);
    let box;
    if (choice) box = make('div', 'pick', [].concat(value).join(', '));
    else { box = make('textarea'); box.value = String(value); box.rows = Math.min(8, Math.ceil(box.value.length / 70) || 1); box.setAttribute('aria-label', 'Suggested answer, editable'); }
    const use = make('button', 'use', 'Use this'), skip = make('button', '', 'Skip'), err = make('span', 'err');
    use.type = skip.type = 'button';
    err.setAttribute('role', 'alert');
    use.onclick = async () => {
      use.disabled = true; err.textContent = '';
      const r = await onUse(choice ? value : box.value.trim());
      if (r.ok) host.remove(); else { use.disabled = false; err.textContent = r.why || 'Could not fill this one. Copy it in by hand.'; }
    };
    skip.onclick = () => host.remove();
    // typing here must not trigger the page's own shortcuts
    ['keydown', 'keyup', 'keypress', 'input'].forEach(t => host.addEventListener(t, e => e.stopPropagation()));
    row.append(use, skip, err);
    card.append(make('b', '', `Suggested by ${who || 'AI'}`), box, row);
    root.append(style, card);
    target.insertAdjacentElement('afterend', host);
  }
  JAA.suggest = { show, clear };
})();

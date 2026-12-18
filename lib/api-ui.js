/* "API keys and local gateways" list, used by Settings and the setup page. The key goes straight to the background. */
(function (g) {
  'use strict';
  const JAA = g.JAA = g.JAA || {};
  const send = msg => new Promise(res => chrome.runtime.sendMessage(msg, r => { void chrome.runtime.lastError; res(r || {}); }));
  function mount(box, onChange) {
    const S = JAA.API_SERVICES;
    const el = (t, text, css) => { const e = document.createElement(t); if (text) e.textContent = text; if (css) e.style.cssText = css; return e; };
    const button = (text, fn, cls) => { const b = el('button', text); b.type = 'button'; b.className = cls || 'secondary'; b.style.width = 'auto'; b.onclick = fn; return b; };
    const BOX = 'box-sizing:border-box;margin:0;min-height:38px;padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;background:#fff;color:inherit;';
    const ROW = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 0';
    const list = el('div'), form = el('div', '', ROW + ';align-items:end'), note = el('p', '', 'margin:6px 0'), out = el('p', '', 'margin:6px 0;min-height:21px');
    note.className = 'muted'; out.setAttribute('role', 'status');
    const field = (label, node, width) => { const l = el('label', label, `display:flex;flex-direction:column;gap:4px;flex:1 1 ${width}px;min-width:0`); node.style.cssText = BOX + 'width:100%'; l.append(node); return l; };
    const pickBox = el('span', '', 'display:flex;gap:8px;align-items:center'), pick = el('select'), key = el('input'), url = el('input');
    [['Cloud services', x => !x.local && !x.custom], ['Running on this computer', x => x.local], ['Other', x => x.custom]].forEach(([title, f]) => {
      const og = document.createElement('optgroup'); og.label = title;
      Object.entries(S).filter(([, x]) => f(x)).forEach(([id, x]) => og.append(new Option(x.name, id)));
      pick.append(og);
    });
    key.type = 'password'; key.autocomplete = 'off'; key.spellcheck = false; url.type = 'url';
    const urlField = field('Address', url, 220), keyField = field('API key', key, 220);
    const show = () => {
      const s = S[pick.value];
      pickBox.replaceChildren(JAA.aiIcon(pick.value, s.name), pick);
      urlField.style.display = s.local || s.custom ? 'flex' : 'none'; url.value = s.url || ''; url.placeholder = 'https://example.com/v1';
      keyField.firstChild.textContent = s.local || s.custom ? 'API key (if it needs one)' : 'API key';
      note.textContent = s.note ? s.note + ' ' : '';
      if (s.help) { const a = el('a', s.local ? 'About ' + s.name : 'Get a key'); a.href = s.help; a.target = '_blank'; a.rel = 'noopener'; note.append(a); }
      out.textContent = '';
    };
    pick.onchange = show;
    const add = button('Connect', async () => {
      const id = pick.value, address = url.value.trim() || S[id].url;
      let origin; try { origin = new URL(address).origin; } catch (_) { out.className = 'bad'; out.textContent = 'Enter the address first'; return; }
      // Chrome asks the user to allow this one address
      const allowed = /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin) || await chrome.permissions.request({ origins: [origin + '/*'] }).catch(() => false);
      if (!allowed) { out.className = 'bad'; out.textContent = `Chrome needs your OK to contact ${origin}`; return; }
      add.disabled = true; out.className = 'muted'; out.textContent = 'Checking…';
      const r = await send({ type: 'api:connect', id, key: key.value, url: address });
      add.disabled = false; out.className = r.ok ? 'good' : 'bad';
      out.textContent = r.ok ? `${S[id].name} connected` : r.error || 'Could not connect';
      if (r.ok) { key.value = ''; changed(); }
    }, 'primary');
    const changed = async () => { await draw(); if (onChange) onChange(); };
    async function draw() {
      const { apis = [] } = await send({ type: 'api:list' });
      list.textContent = '';
      apis.forEach(c => {
        const row = el('div', '', ROW + ';border-bottom:1px solid #e2e8f0');
        const l = el('label', '', 'display:flex;flex-direction:row;gap:8px;align-items:center;min-width:150px;margin:0'), on = el('input'); on.type = 'checkbox'; on.checked = c.on; on.style.cssText = 'width:auto;margin:0';
        on.onchange = async () => { await send({ type: 'api:enable', id: c.id, on: on.checked }); changed(); };
        l.append(on, JAA.aiIcon(c.id, c.name), el('strong', c.name));
        const m = el('input', '', BOX + 'flex:1 1 200px;width:auto;min-width:0'), dl = el('datalist'), st = el('span');
        m.value = c.model; m.placeholder = 'Choose a model'; m.setAttribute('aria-label', `Model for ${c.name}`); dl.id = 'api-models-' + c.id; m.setAttribute('list', dl.id);
        c.models.forEach(x => dl.append(new Option(x)));
        st.setAttribute('role', 'status');
        if (!c.model) { st.className = 'bad'; st.textContent = 'Choose a model to use it'; }
        m.onchange = async () => { await send({ type: 'api:model', id: c.id, model: m.value }); changed(); };
        const test = button('Test', async () => {
          test.disabled = true; st.className = 'muted'; st.textContent = 'Asking…';
          const r = await send({ type: 'api:test', id: c.id });
          test.disabled = false; st.className = r.ok ? 'good' : 'bad'; st.textContent = r.ok ? 'Answered ✓' : r.error || 'No answer';
        });
        const del = button('Remove', async () => { await send({ type: 'api:remove', id: c.id }); changed(); });
        test.setAttribute('aria-label', `Test ${c.name}`); del.setAttribute('aria-label', `Remove ${c.name} and its key`);
        row.append(l, m, dl, test, del, st); list.append(row);
      });
    }
    const serviceField = field('Service', pick, 210); serviceField.append(pickBox);
    form.append(serviceField, urlField, keyField, add);
    ['input', 'change'].forEach(t => box.addEventListener(t, e => e.stopPropagation())); // saved at once, so no "Unsaved changes"
    box.append(list, form, note, out);
    show(); draw();
  }
  JAA.apiUI = { mount };
})(typeof self !== 'undefined' ? self : this);

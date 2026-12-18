/* Login status of each AI chat, with a Sign in button. Used by the popup and the setup page. */
(function (g) {
  'use strict';
  const JAA = g.JAA = g.JAA || {};
  const send = msg => new Promise(res => chrome.runtime.sendMessage(msg, r => { void chrome.runtime.lastError; res(r || {}); }));
  const TEXT = { in: 'Signed in', out: 'Signed out', blocked: 'Needs you: finish the check on the site', unknown: 'Not confirmed yet', off: '' };
  const COLOR = { in: '#15803d', out: '#b45309', blocked: '#b45309', unknown: '#64748b', off: '#64748b' };

  // opts.onCount(n): how many AIs can be used now; opts.check: look at every chat once when the page opens
  function mount(box, opts = {}) {
    let busy = false;
    const el = (tag, text, css) => { const e = document.createElement(tag); if (text) e.textContent = text; if (css) e.style.cssText = css; return e; };
    const list = el('div'), more = el('details'), moreList = el('div'), check = el('button', 'Check again');
    check.type = 'button'; check.className = 'secondary'; list.className = moreList.className = 'ai-list'; more.className = 'ai-more';
    list.setAttribute('role', 'status');
    more.append(el('summary', 'More AI chats'), moreList);
    let drawn = '';
    const draw = chats => {
      if (JSON.stringify(chats) === drawn) return; // keep keyboard focus when nothing changed
      drawn = JSON.stringify(chats);
      list.textContent = moreList.textContent = '';
      more.hidden = !(chats || []).some(c => c.state === 'off');
      (chats || []).forEach(c => {
        const row = el('div'), id = el('div'); row.className = 'ai-row ' + c.state; id.className = 'ai-id';
        id.append(el('strong', c.name)); if (TEXT[c.state]) id.append(el('span', TEXT[c.state], `color:${COLOR[c.state]}`));
        row.append(JAA.aiIcon(c.id, c.name), id);
        if (c.state === 'in') { const t = el('span', '✓'); t.className = 'ai-tick'; t.setAttribute('aria-hidden', 'true'); row.append(t); }
        if (c.state !== 'in') {
          const b = el('button', 'Sign in'); b.type = 'button'; b.className = 'secondary';
          b.setAttribute('aria-label', `Sign in to ${c.name}`);
          b.onclick = () => send({ type: 'webchat:signin', provider: c.id });
          row.append(b);
        }
        (c.state === 'off' ? moreList : list).append(row);
      });
    };
    const refresh = async (full) => {
      if (busy) return; busy = true;
      if (full) { check.disabled = true; check.textContent = 'Checking…'; }
      const r = await send({ type: 'webchat:logins', full: !!full, all: true });
      draw(r.chats);
      const n = (r.chats || []).filter(c => c.state === 'in').length + (r.apis || []).length;
      if (opts.onCount) opts.onCount(n);
      check.disabled = false; check.textContent = 'Check again'; busy = false;
    };
    check.onclick = () => refresh(true);
    box.append(list, more, check);
    // show the list at once, then look at each site
    if (opts.check) send({ type: 'webchat:logins', all: true }).then(r => { if (!drawn) draw(r.chats); }).then(() => refresh(true)); else refresh(false);
    setInterval(() => { if (!document.hidden) refresh(false); }, 3000); // notices a sign-in finished in another tab
  }
  JAA.logins = { mount };
})(typeof self !== 'undefined' ? self : this);

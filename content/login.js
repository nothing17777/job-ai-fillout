/* Shown on the application page when no AI chat is signed in: sign in, and filling continues by itself. */
(function () {
  'use strict';
  if (window.__JAA_LOGIN__) return;
  window.__JAA_LOGIN__ = true;
  const JAA = window.JAA;
  const send = msg => new Promise(res => { try { chrome.runtime.sendMessage(msg, r => { void chrome.runtime.lastError; res(r || {}); }); } catch (_) { res({}); } });
  const CSS = `
    :host{all:initial}
    .box{position:fixed;left:50%;top:24px;transform:translateX(-50%);z-index:2147483647;box-sizing:border-box;width:min(440px,calc(100vw - 32px));padding:18px 20px;border-radius:14px;background:#fff;color:#1e293b;border:1px solid #bfd0fb;box-shadow:0 18px 50px rgba(15,23,42,.28);font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
    h2{margin:0 0 4px;font-size:17px}p{margin:0 0 12px;color:#475569}
    .row{display:flex;flex-wrap:wrap;gap:8px}
    button{font:600 13px/1 system-ui,sans-serif;padding:10px 14px;border-radius:8px;border:1px solid #1d4ed8;background:#1d4ed8;color:#fff;cursor:pointer}
    button.quiet{background:#fff;color:#475569;border-color:#cbd5e1}
    button:focus-visible{outline:3px solid #93b0f5;outline-offset:2px}
    .ic{width:24px;height:24px;border-radius:6px;background:#fff;color:#111827;display:inline-grid;place-items:center;font-size:16px;margin-right:8px;vertical-align:middle}
    .st{margin:12px 0;color:#1e40af;min-height:21px}`;

  // Resolves to true once a chat is signed in, or false if the user goes on without one.
  async function ensure(settings) {
    if (!['auto', 'web'].includes(settings.aiEngine) || !(settings.chatProviders || []).length) return true;
    const first = await send({ type: 'webchat:logins', need: true });
    const ready = r => (r.apis && r.apis.length) || (r.chats && r.chats.some(c => c.state === 'in'));
    if (!first.chats || ready(first)) return true;
    return new Promise(resolve => {
      const host = document.createElement('div');
      host.id = 'jaa-login-host'; host.setAttribute('data-jaa-ui', '');
      const root = host.attachShadow({ mode: 'open' });
      const el = (t, text, cls) => { const e = document.createElement(t); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
      const box = el('div', '', 'box'), row = el('div', '', 'row'), st = el('div', '', 'st'), row2 = el('div', '', 'row');
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Sign in to an AI chat');
      st.setAttribute('role', 'status');
      let over = false;
      const finish = v => { if (over) return; over = true; clearInterval(timer); host.remove(); resolve(v); };
      first.chats.forEach(c => {
        const b = el('button', c.name); b.type = 'button';
        b.onclick = async () => { st.textContent = `Waiting for you to sign in to ${c.name}. Filling continues by itself.`; await send({ type: 'webchat:signin', provider: c.id }); };
        row.append(b);
        send({ type: 'ai:icon', id: c.id }).then(r => {
          const svg = r.svg && new DOMParser().parseFromString(r.svg, 'image/svg+xml').documentElement;
          if (svg && svg.nodeName === 'svg') { svg.setAttribute('aria-hidden', 'true'); const t = svg.querySelector('title'); if (t) t.remove(); const i = el('span', '', 'ic'); i.append(svg); b.prepend(i); }
        });
      });
      const skip = el('button', settings.aiEngine === 'web' ? 'Continue without AI answers' : 'Use my local AI instead', 'quiet');
      skip.type = 'button'; skip.onclick = () => finish(false);
      const more = el('button', 'More AI services', 'quiet'); more.type = 'button';
      more.onclick = () => { st.textContent = 'Connect one there. Filling continues by itself.'; send({ type: 'ai:setup' }); };
      row2.append(more, skip);
      box.append(el('h2', 'Sign in to an AI chat'), el('p', 'Your details are filled in. To answer the remaining questions, sign in to one of these:'), row, st, row2);
      const style = el('style', CSS);
      root.append(style, box);
      document.documentElement.append(host);
      let asking = false;
      const timer = setInterval(async () => {
        if (asking) return; asking = true;
        const r = await send({ type: 'webchat:logins', returnTo: true });
        asking = false;
        if (ready(r)) finish(true);
      }, 2500);
    });
  }
  // First use: the basics come from the user, not from an AI. Filling starts by itself once they're answered.
  function aboutYou(missing) {
    const old = document.getElementById('jaa-about-host'); if (old) old.remove();
    return new Promise(resolve => {
      const host = document.createElement('div');
      host.id = 'jaa-about-host'; host.setAttribute('data-jaa-ui', '');
      const root = host.attachShadow({ mode: 'open' });
      const el = (t, text, cls) => { const e = document.createElement(t); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
      const box = el('div', '', 'box'), row = el('div', '', 'row'), st = el('div', '', 'st');
      box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Tell us about you first');
      st.setAttribute('role', 'status');
      const finish = v => { chrome.storage.onChanged.removeListener(watch); host.remove(); resolve(v); };
      const watch = async (ch, area) => {
        if (area !== 'local' || !ch.questionnaire) return;
        if (!JAA.questions.missing((await JAA.loadAll()).profile).length) finish(true);
      };
      chrome.storage.onChanged.addListener(watch);
      const start = el('button', 'Set up my profile'), later = el('button', 'Not now', 'quiet');
      start.type = later.type = 'button';
      start.onclick = () => { st.textContent = 'Press Done there and this application starts filling.'; send({ type: 'questions:open' }); };
      later.onclick = () => finish(false);
      row.append(start, later);
      box.append(el('h2', 'Tell us about you first'), el('p', `Upload your resume and your AI fills in most of it. Answer the rest once. Still needed: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ` and ${missing.length - 4} more` : ''}.`), row, st);
      root.append(el('style', CSS), box);
      document.documentElement.append(host);
    });
  }
  JAA.login = { ensure, aboutYou };
})();

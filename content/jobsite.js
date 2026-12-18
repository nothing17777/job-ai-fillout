/* Runs only on the Find internships website (GitHub Pages and the local web/server.js). Gives that page the
 * resume saved in the extension (for match scores), and lets its Save and Tailor buttons use the extension's
 * tracker and tailoring page. Talks to the page with window.postMessage, only within this tab and origin. */
(function () {
  'use strict';
  if (!/\/jobs\/jobs\.html$/.test(location.pathname)) return;
  const send = msg => new Promise(res => { try { chrome.runtime.sendMessage(msg, r => { void chrome.runtime.lastError; res(r || null); }); } catch (_) { res(null); } });
  const post = data => window.postMessage(Object.assign({ source: 'jaa-ext' }, data), location.origin);
  const rows = t => ((t && t.rows) || []).map(a => ({ key: a.key || '', url: a.url || '', formUrl: a.formUrl || '', stage: a.stage || '' }));
  const str = (v, n) => String(v == null ? '' : v).slice(0, n || 300);
  // only plain job fields go to the extension
  function job(p) {
    p = p || {};
    const url = str(p.url, 2000);
    if (!/^https?:\/\//i.test(url)) return null;
    return { company: str(p.company), title: str(p.title), url, site: str(p.site), location: str(p.location, 500), salary: str(p.salary, 100), description: str(p.description, 20000), key: str(p.key, 300) };
  }

  async function hello() {
    const { resumeMaster, profile } = await chrome.storage.local.get(['resumeMaster', 'profile']);
    const resume = JAA.match.lib.resumeTextOf(profile || {}, resumeMaster || null);
    post({ type: 'hello', resume, tracked: rows(await send({ type: 'tracker:list', limit: 5000 })) });
  }

  window.addEventListener('message', async e => {
    if (e.source !== window || e.origin !== location.origin || !e.data || e.data.source !== 'jaa-page') return;
    const { id, type, payload } = e.data;
    if (type === 'hello') return hello();
    let result = null;
    if (type === 'save') { const j = job(payload); const r = j && await send({ type: 'tracker:bookmark', entry: { company: j.company, title: j.title, url: j.url, site: j.site, location: j.location, salary: j.salary } }); result = r ? { ok: !!r.ok, error: r.error || '' } : { ok: false, error: 'Bad job' }; }
    else if (type === 'tracked') result = rows(await send({ type: 'tracker:list', limit: 5000 }));
    else if (type === 'tailor') { const j = job(payload); const r = j && await send({ type: 'tailor:open', job: { title: j.title, company: j.company, description: j.description, url: j.url, site: j.site, key: j.key } }); result = { ok: !!(r && r.ok) }; }
    else return;
    post({ id, type, result });
  });

  // keep the page current when you edit your resume or tracker in the extension
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && (ch.resumeMaster || ch.profile || ch.applications)) hello(); });
  hello();
})();

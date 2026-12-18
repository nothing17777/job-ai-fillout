/* Direct connections: AI services reached with the user's own API key, or a gateway running on this computer
 * (OmniRoute, Free Claude Code, LM Studio). Runs in the background worker only.
 * Keys live in chrome.storage.local under `aiKeys`, apart from settings, so backups and exports never contain them. */
(function (root) {
  'use strict';
  const JAA = root.JAA = root.JAA || {};
  const { API_SERVICES } = JAA; // lib/defaults.js
  const CLAUDE = 'claude-opus-5-5';
  const NOT_CHAT = /embed|whisper|tts|audio|speech|image|dall-e|imagen|veo|sora|moderation|rerank|guard|transcri|realtime/i;
  const load = async () => (await chrome.storage.local.get('aiKeys')).aiKeys || {};
  const trim = u => String(u || '').trim().replace(/\/+$/, '');

  // a key must not travel unencrypted, except to this computer
  function checkUrl(u) {
    let x; try { x = new URL(u); } catch (_) { return 'That address is not valid'; }
    const here = ['localhost', '127.0.0.1'].includes(x.hostname);
    return x.protocol === 'https:' || (here && x.protocol === 'http:') ? '' : 'Use an https:// address, or http://localhost for an app on this computer';
  }
  function headers(id, key) {
    const h = { 'Content-Type': 'application/json' };
    if (API_SERVICES[id].claude) Object.assign(h, { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' });
    else if (key) h.Authorization = 'Bearer ' + key;
    return h;
  }
  async function why(id, res) {
    const name = API_SERVICES[id].name;
    if (res.status === 401 || res.status === 403) return `${name}: the key was not accepted`;
    if (res.status === 402) return `${name}: out of credit`;
    if (res.status === 429) return `${name}: rate limit or quota reached`;
    let m = ''; try { const j = await res.json(); const e = Array.isArray(j) ? j[0] : j; m = (e.error && (e.error.message || e.error)) || e.message || ''; } catch (_) { /* not JSON */ }
    return `${name}: ${String(m || 'error ' + res.status).slice(0, 160)}`;
  }
  const unreachable = id => `${API_SERVICES[id].name}: ${API_SERVICES[id].local ? 'not running on this computer' : 'could not be reached'}`;

  // Checks the key, saves it and returns the models it can use. Nothing is saved if the check fails.
  async function connect(id, key, url) {
    const s = API_SERVICES[id];
    if (!s) return { ok: false, error: 'Unknown service' };
    const base = trim(url || s.url); key = String(key || '').trim();
    const bad = checkUrl(base);
    if (bad) return { ok: false, error: bad };
    if (!key && !s.local && id !== 'custom') return { ok: false, error: 'Paste your API key first' };
    let models = [];
    try {
      const get = path => fetch(base + path, { headers: headers(id, key), signal: AbortSignal.timeout(15000) });
      if (s.keyCheck) { const r = await get(s.keyCheck); if (!r.ok) return { ok: false, error: await why(id, r) }; }
      const r = await get(s.claude ? '/models?limit=1000' : '/models');
      if (!r.ok) return { ok: false, error: await why(id, r) };
      const j = await r.json();
      models = (j.data || j.models || []).map(m => m.id || m.name).filter(m => m && !NOT_CHAT.test(m));
    } catch (_) { return { ok: false, error: unreachable(id) }; }
    const all = await load(), old = all[id] || {};
    const want = old.model || s.model || (s.claude ? CLAUDE : '');
    all[id] = { key, url: base, models: models.slice(0, 600), model: models.includes(want) || (s.model && want === s.model) ? want : models.length === 1 ? models[0] : '' };
    await chrome.storage.local.set({ aiKeys: all });
    await enable(id, true);
    return { ok: true };
  }
  async function enable(id, on) {
    const { settings } = await chrome.storage.local.get('settings');
    const s = settings || {}, rest = (s.apiProviders || []).filter(x => x !== id);
    await chrome.storage.local.set({ settings: Object.assign({}, s, { apiProviders: on ? rest.concat(id) : rest }) });
  }
  async function setModel(id, model) {
    const all = await load(); if (!all[id]) return { ok: false };
    all[id].model = String(model || '').trim(); await chrome.storage.local.set({ aiKeys: all }); return { ok: true };
  }
  async function remove(id) {
    const all = await load(); delete all[id]; await chrome.storage.local.set({ aiKeys: all }); await enable(id, false); return { ok: true };
  }
  // what the screens may see: never the key itself
  async function list(settings) {
    const all = await load();
    const on = settings.apiProviders || [];
    return Object.keys(all).filter(id => API_SERVICES[id]).sort((a, b) => on.indexOf(a) - on.indexOf(b))
      .map(id => ({ id, name: API_SERVICES[id].name, model: all[id].model, models: all[id].models || [], url: all[id].url, on: on.includes(id) }));
  }
  const ready = async settings => (await list(settings)).filter(c => c.on && c.model);

  async function askOne(id, c, messages, o) {
    const s = API_SERVICES[id], ctrl = new AbortController();
    let late = false;
    const timer = setTimeout(() => { late = true; ctrl.abort(); }, o.totalMs || 120000);
    const stop = () => ctrl.abort();
    if (o.signal) { if (o.signal.aborted) stop(); else o.signal.addEventListener('abort', stop); }
    let text = '';
    const add = d => { if (d) { text += d; if (o.onDelta) o.onDelta(d, text); } };
    try {
      const body = { model: c.model, stream: true };
      if (s.claude) {
        body.max_tokens = 16000;
        const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
        if (sys) body.system = sys;
        body.messages = messages.filter(m => m.role !== 'system').map(m => ({ role: m.role, content: m.content }));
      } else body.messages = messages.map(m => ({ role: m.role, content: m.content }));
      const res = await fetch(c.url + (s.claude ? '/messages' : '/chat/completions'), { method: 'POST', headers: headers(id, c.key), body: JSON.stringify(body), signal: ctrl.signal });
      if (!res.ok) return { ok: false, error: await why(id, res) };
      if (/application\/json/.test(res.headers.get('content-type') || '')) { // a gateway that ignores "stream"
        const j = await res.json();
        add(s.claude ? (j.content || []).map(b => b.text || '').join('') : j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content);
      } else {
        const reader = res.body.getReader(), dec = new TextDecoder();
        let buf = '', end = false;
        const line = l => {
          if (!l.startsWith('data:')) return;
          const d = l.slice(5).trim();
          if (d === '[DONE]') { end = true; return; }
          let j; try { j = JSON.parse(d); } catch (_) { return; }
          if (j.error) throw new Error(String(j.error.message || j.error).slice(0, 160));
          if (s.claude) {
            if (j.type === 'content_block_delta' && j.delta && j.delta.type === 'text_delta') add(j.delta.text);
            if (j.type === 'message_delta' && j.delta && j.delta.stop_reason === 'refusal') throw new Error('declined to answer');
            if (j.type === 'message_stop') end = true;
          } else add(j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content);
        };
        while (!end) {
          const { value, done } = await reader.read();
          buf += done ? '\n' : dec.decode(value, { stream: true });
          let nl;
          while (!end && (nl = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1); line(l); }
          if (done) break;
        }
        reader.cancel().catch(() => {});
      }
      return text.trim() ? { ok: true, text } : { ok: false, error: `${s.name} sent an empty answer` };
    } catch (e) {
      return { ok: false, error: late ? `${s.name} took too long` : ctrl.signal.aborted ? 'Stopped' : e instanceof TypeError ? unreachable(id) : `${s.name}: ${e.message}` };
    } finally { clearTimeout(timer); if (o.signal) o.signal.removeEventListener('abort', stop); }
  }
  // Connected services in order. `accept` lets the caller reject a reply in the wrong format and move on.
  async function ask(messages, o) {
    const all = await load(), errors = [];
    const ids = o.only ? [o.only] : (await ready(o.settings)).map(c => c.id);
    for (const id of ids) {
      if (!all[id] || !all[id].model) { errors.push('Choose a model first'); continue; }
      const r = await askOne(id, all[id], messages, o);
      if (r.ok && (!o.accept || o.accept(r.text))) return { ok: true, text: r.text, name: API_SERVICES[id].name };
      errors.push(r.ok ? `${API_SERVICES[id].name} replied in an unexpected format` : r.error);
      if (o.signal && o.signal.aborted) break;
    }
    return { ok: false, error: errors.join(' · ') };
  }
  JAA.api = { connect, enable, setModel, remove, list, ready, ask, checkUrl };
})(typeof globalThis !== 'undefined' ? globalThis : this);

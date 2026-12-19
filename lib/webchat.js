/* Web chat engine: asks the chatbots the user is already signed in to (ChatGPT, Claude, Gemini, ...)
 * by typing into their normal web page and reading the reply. No API keys, cookies or tokens are read.
 * Providers are tried in order; one that is signed out, out of messages or silent is skipped for a while.
 * It never tries to get past a sign-in page, a limit or an "are you human" check: it moves on.
 * Composer / send / stop selectors are adapted from ParkerCai/parallel-ai-extension (MIT, see NOTICE.md). */
(function (root) {
  'use strict';
  const JAA = root.JAA = root.JAA || {};

  const PROVIDERS = {
    chatgpt: {
      name: 'ChatGPT', url: 'https://chatgpt.com/',
      input: ['.ProseMirror[contenteditable="true"][data-composer-markdown]', '#prompt-textarea', 'form .ProseMirror[contenteditable="true"]'],
      send: ['button[data-testid="send-button"]', 'form button[type="submit"][aria-label^="Send"]', 'button[data-testid="composer-submit-button"]', '#composer-submit-button', 'button[aria-label="Send prompt"]', 'button[aria-label="Send message"]'],
      stop: ['button[data-testid="stop-button"]', 'form button[aria-label="Stop"]', 'button[aria-label="Stop streaming"]', 'button[aria-label="Stop generating"]'],
      reply: ['[data-chatgpt-assistant-response]', '[data-message-author-role="assistant"]']
    },
    claude: {
      name: 'Claude', url: 'https://claude.ai/new',
      input: ['.ProseMirror[role="textbox"]', 'div[contenteditable="true"].ProseMirror', 'div[contenteditable="true"]'],
      send: ['button[data-testid="chat-input-send"]', 'button[aria-label="Send message"]', 'button[aria-label="Send Message"]', 'button[aria-label="Send"]'],
      stop: ['button[aria-label="Stop response"]', 'button[aria-label="Stop generating"]', '[data-is-streaming="true"]'],
      reply: ['[data-is-streaming] [data-reply-words]', '[data-is-streaming]', '.font-claude-response', '.font-claude-message']
    },
    gemini: {
      name: 'Gemini', url: 'https://gemini.google.com/app',
      input: ['.ql-editor[contenteditable="true"]', 'rich-textarea [contenteditable="true"]'],
      send: ['button[aria-label="Send message"]', 'button.send-button', 'button[mattooltip="Send message"]'],
      stop: ['button[aria-label="Stop response"]', 'button[aria-label="Stop generating"]', 'button.send-button.stop'],
      reply: ['model-response message-content', 'model-response']
    },
    deepseek: {
      name: 'DeepSeek', url: 'https://chat.deepseek.com/',
      input: ['textarea#chat-input', 'textarea.ds-scroll-area', 'textarea'],
      send: ['button[aria-label="Send"]', 'button[type="submit"]'],
      stop: ['[aria-label*="stop" i][role="button"]', 'button[aria-label*="stop" i]'],
      reply: ['.ds-markdown'], skipInside: '.ds-think-content'
    },
    grok: {
      name: 'Grok', url: 'https://grok.com/',
      input: ['.ProseMirror[contenteditable="true"]', 'div[contenteditable="true"]'],
      send: ['button[type="submit"][aria-label^="Send"]', 'button[aria-label^="Send"]', 'button[type="submit"][aria-label="Submit"]'],
      stop: ['button[aria-label^="Stop"]'],
      reply: ['[data-testid="assistant-message"]', '.response-content-markdown']
    },
    copilot: {
      name: 'Copilot', url: 'https://copilot.microsoft.com/', origins: ['https://copilot.com', 'https://www.copilot.com', 'https://m365.cloud.microsoft'],
      input: ['textarea#userInput', '#m365-chat-editor-target-element', 'textarea', '[role="textbox"][contenteditable="true"]'],
      send: ['button[data-testid="submit-button"]', 'button[aria-label="Submit message"]', 'button[aria-label^="Send"]'],
      stop: ['button[data-testid="stop-button"]', 'button[aria-label^="Stop"]', 'button[aria-label^="Interrupt"]'],
      reply: ['[data-content="ai-message"]', '[data-testid="ai-message"]', '[data-testid="markdown-reply"]']
    },
    meta: {
      name: 'Meta AI', url: 'https://www.meta.ai/',
      input: ['textarea[placeholder*="Ask"]', '[role="textbox"][contenteditable="true"]', 'textarea', 'input[placeholder^="Ask"]'],
      send: ['button[aria-label="Send"]', '[role="button"][aria-label="Send"]', 'button[aria-label="Send message"]', 'button[type="submit"]'],
      stop: ['button[aria-label^="Stop"]', '[role="button"][aria-label^="Stop"]'],
      reply: ['[data-testid="assistant-message"]', '[data-message-type="assistant"]', '.markdown-content']
    },
    mistral: {
      name: 'Mistral', url: 'https://chat.mistral.ai/chat',
      input: ['.ProseMirror[contenteditable="true"]', 'textarea'],
      send: ['button[type="submit"][aria-label^="Send"]', 'button[aria-label^="Send"]'],
      stop: ['button[aria-label^="Stop"]'],
      reply: ['[data-message-author-role="assistant"]', '[data-testid="text-message-part"]']
    },
    perplexity: {
      name: 'Perplexity', url: 'https://www.perplexity.ai/',
      input: ['#ask-input', 'div[contenteditable="true"]', 'textarea'],
      send: ['button[data-testid="submit-button"]', 'button[aria-label="Submit"]', 'button[aria-label^="Send"]'],
      stop: ['button[data-testid="stop-generating-response-button"]', 'button[aria-label^="Stop"]'],
      reply: ['[id^="markdown-content"]', '.prose']
    },
    qwen: {
      name: 'Qwen', url: 'https://chat.qwen.ai/',
      input: ['textarea.message-input-textarea', 'textarea'],
      send: ['.message-input-right-button-send button', '.message-input-right-button-send', 'button.send-button'],
      stop: ['.stop-button', 'button[aria-label*="stop" i]'],
      reply: ['.qwen-chat-message-assistant .qwen-markdown', '.qwen-chat-message-assistant', '.response-message-content']
    },
    kimi: {
      name: 'Kimi', url: 'https://www.kimi.com/', origins: ['https://kimi.ai', 'https://www.kimi.ai'],
      input: ['.chat-input-editor[contenteditable="true"]', 'div[contenteditable="true"]'],
      send: ['.send-button-container:not(.disabled)'],
      stop: ['.send-button-container.stop', 'svg[name="stop"]'],
      reply: ['.segment-assistant .markdown', '.segment-assistant'], skipInside: '.thinking-container'
    },
    zai: {
      name: 'Z.ai', url: 'https://chat.z.ai/',
      input: ['textarea#chat-input', 'textarea'],
      send: ['#send-message-button', 'button[aria-label^="Send"]'],
      stop: ['button[aria-label^="Stop"]'],
      reply: ['.chat-assistant'], skipInside: '.thinking-chain-container'
    }
  };
  const ORDER = Object.keys(PROVIDERS);
  const originsOf = id => [new URL(PROVIDERS[id].url).origin].concat(PROVIDERS[id].origins || []);
  const COOLDOWN = { login: 10 * 60e3, blocked: 10 * 60e3, limit: 30 * 60e3, silent: 3 * 60e3, closed: 0 };
  const READY_MS = 20000, SILENT_MS = 45000, TOTAL_MS = 150000;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /* ---- these two run inside the chat page (serialized by chrome.scripting): no outside references ---- */
  function pageState(cfg) {
    const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const first = sels => { for (const s of sels) for (const el of document.querySelectorAll(s)) if (vis(el)) return el; return null; };
    let replies = [];
    for (const s of cfg.reply) {
      replies = Array.from(document.querySelectorAll(s)).filter(el => !(cfg.skipInside && el.closest(cfg.skipInside)));
      if (replies.length) break;
    }
    // the site changed its page: take any formatted text or code block that isn't the question itself
    if (!replies.length && cfg.echo) {
      const squash = s => (s || '').replace(/\s+/g, '');
      for (const s of ['[data-testid*="assistant" i]', '[data-testid*="reply" i]', '[class*="markdown" i]', '.prose', '[role="article"]', 'pre']) {
        replies = Array.from(document.querySelectorAll(s)).filter(el => vis(el) && !el.closest('[contenteditable="true"], form, nav, aside') && squash(el.textContent) && !squash(el.textContent).includes(cfg.echo) && !(cfg.skipInside && el.closest(cfg.skipInside)));
        if (replies.length) break;
      }
    }
    const last = replies[replies.length - 1];
    let text = '', code = '';
    if (last) {
      text = (last.innerText || last.textContent || '').trim().replace(/^(ChatGPT|Claude|Gemini|Grok|Copilot|DeepSeek|Perplexity|Kimi|Qwen|Meta AI|Le Chat) said:\s*/i, ''); // the page's screen-reader heading
      const pres = last.querySelectorAll('pre');
      const pre = pres[pres.length - 1];
      if (pre) { const c = pre.querySelector('code, .cm-content') || pre; code = (c.textContent || '').trim(); }
    }
    const input = first(cfg.input);
    const main = document.querySelector('main') || document.body;
    const around = ((main && main.innerText) || '').slice(-3000);
    const inputText = input ? (input.value != null ? input.value : input.innerText || '').trim() : '';
    return {
      url: location.href, hidden: document.hidden, ready: !!input, inputLen: inputText.length, count: replies.length, text, code,
      busy: !!first(cfg.stop),
      // some sites answer signed-out visitors too; a visible "Log in" button means nobody is signed in
      login: /\/(login|auth|sign_?in)\b|accounts\.google\.com|auth\.openai\.com/i.test(location.href) ||
        Array.from(document.querySelectorAll('button, a, [role="button"]')).some(b => /^(log ?in|sign in)$/i.test((b.textContent || '').trim()) && vis(b)),
      blocked: /just a moment|verify you are human|attention required/i.test(document.title + ' ' + (input ? '' : around.slice(0, 400))),
      limit: /(reached|hit|out of)\b.{0,40}\b(limit|messages|usage)|too many requests|limit (reached|resets)/i.test(around.replace(text, ''))
    };
  }
  async function pageSend(cfg, prompt) {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const vis = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const first = sels => { for (const s of sels) for (const el of document.querySelectorAll(s)) if (vis(el)) return el; return null; };
    const read = el => (el.value != null ? el.value : el.innerText || '').trim();
    const input = first(cfg.input);
    if (!input) return { ok: false, why: 'no message box' };
    input.focus();
    if (input.value != null) {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, prompt);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      const sel = getSelection(), range = document.createRange();
      range.selectNodeContents(input); sel.removeAllRanges(); sel.addRange(range);
      document.execCommand('insertText', false, prompt);
    }
    await wait(400);
    const squash = s => s.replace(/\s+/g, '');
    if (squash(read(input)).length < squash(prompt).length * 0.9) return { ok: false, why: 'the message box did not take the text' };
    const before = read(input).length;
    const sent = () => { const el = first(cfg.input); return !el || read(el).length < before / 2; };
    for (let i = 0; i < 20; i++) { // the button can take a moment to enable
      const b = first(cfg.send);
      if (b && !b.disabled && b.getAttribute('aria-disabled') !== 'true') { b.click(); break; }
      await wait(150);
    }
    for (let i = 0; i < 10 && !sent(); i++) await wait(200);
    if (!sent()) {
      const o = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
      (first(cfg.input) || input).dispatchEvent(new KeyboardEvent('keydown', o));
      for (let i = 0; i < 10 && !sent(); i++) await wait(200);
    }
    return sent() ? { ok: true } : { ok: false, why: 'could not press Send' };
  }

  /* ---- extension side ---- */
  function parses(s) { try { const v = JSON.parse(s); return !!v && typeof v === 'object'; } catch (_) { return false; } }
  // JSON replies are read from the code block, because the page's Markdown rendering eats backslashes
  function pickReply(st, wantJson) {
    if (!wantJson) return st.text;
    const body = st.code && st.code.includes('{') ? st.code : st.text;
    const m = body.match(/\{[\s\S]*\}/);
    return m ? m[0] : body;
  }
  function toPrompt(messages, wantJson) {
    const parts = (messages || []).map(m => m.role === 'system' ? m.content : m.role === 'assistant' ? 'You said earlier: ' + m.content : m.content);
    if (wantJson) parts.push('Put the JSON in one ```json code block and write nothing else. Do not browse, use tools or open a canvas/artifact.');
    return parts.join('\n\n');
  }
  function order(settings) {
    const want = Array.isArray(settings.chatProviders) ? settings.chatProviders : ORDER;
    return want.filter(id => PROVIDERS[id]);
  }

  const session = {
    async get(k) { return (await chrome.storage.session.get(k))[k] || {}; },
    async patch(k, p) { const v = Object.assign(await session.get(k), p); await chrome.storage.session.set({ [k]: v }); return v; }
  };
  async function run(tabId, func, args) {
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
    return r && r.result;
  }
  // One small unfocused window holds the chats. A visible window matters: chat pages stop drawing replies in hidden tabs.
  async function openChat(id) {
    const { tabId } = await session.get('webchatTab');
    const url = PROVIDERS[id].url;
    if (tabId) {
      try { await chrome.tabs.update(tabId, { url, active: true }); return tabId; } catch (_) { /* closed by the user */ }
    }
    const w = await chrome.windows.create({ url, type: 'normal', focused: false, width: 560, height: 720 });
    const t = w.tabs[0].id;
    await session.patch('webchatTab', { tabId: t });
    return t;
  }

  async function showWindow(tabId) {
    try { const t = await chrome.tabs.update(tabId, { active: true }); await chrome.windows.update(t.windowId, { state: 'normal' }); await chrome.windows.update(t.windowId, { focused: true }); } catch (_) { /* closed */ }
  }
  const fail = (reason, error) => ({ ok: false, reason, error });
  async function askOne(id, prompt, o) {
    const cfg = Object.assign({ echo: prompt.replace(/\s+/g, '').slice(0, 60) }, PROVIDERS[id]), t0 = Date.now();
    const overdue = () => Date.now() - t0 > o.totalMs;
    let tabId, st = null, base = 0;
    const poll = async () => {
      try { await chrome.tabs.get(tabId); } catch (_) { return { gone: true }; }
      try { return await run(tabId, pageState, [cfg]); } catch (_) { return null; } // page is navigating
    };
    tabId = await openChat(id);
    await sleep(800);
    for (;;) { // wait for an empty new chat
      st = await poll();
      if (st && st.gone) return fail('closed', `${cfg.name}: the chat window was closed`);
      if (st && st.blocked) return fail('blocked', `${cfg.name} wants to check you're human: open it and finish that yourself`);
      if (st && st.ready && !st.login && originsOf(id).includes(new URL(st.url).origin)) break;
      if (o.signal && o.signal.aborted) return fail('closed', 'Stopped');
      if (Date.now() - t0 > (st && st.login ? 6000 : READY_MS)) return fail('login', `${cfg.name}: sign in at ${cfg.url} first`);
      await sleep(500);
    }
    await sleep(700); // let the app attach its handlers
    base = ((await poll()) || {}).count || 0;
    const s = await run(tabId, pageSend, [cfg, prompt]);
    if (!s || !s.ok) {
      const now = await poll();
      return now && now.limit ? fail('limit', `${cfg.name}: message limit reached`) : fail('silent', `${cfg.name}: ${(s && s.why) || 'could not send'}`);
    }
    const sentAt = Date.now();
    let last = '', same = 0, shown = false;
    for (;;) {
      await sleep(700);
      if (o.signal && o.signal.aborted) return fail('closed', 'Stopped');
      st = await poll();
      if (st && st.gone) return fail('closed', `${cfg.name}: the chat window was closed`);
      // covered or minimized: the page stops drawing, so its answer never appears. Bring the window up, once
      if (st && st.hidden && !shown && Date.now() - sentAt > 3000) { shown = true; await showWindow(tabId); }
      const text = st && st.count > base ? pickReply(st, o.json) : '';
      if (text && text !== last) { if (o.onDelta) o.onDelta(text.startsWith(last) ? text.slice(last.length) : text, text); last = text; same = 0; }
      else if (text && !st.busy) same++;
      // finished: nothing is streaming and the text held still (longer when JSON is expected but incomplete)
      if (text && !st.busy && same >= (o.json && !parses(text) ? 6 : 2)) return { ok: true, text };
      if (!text && st && st.limit) return fail('limit', `${cfg.name}: message limit reached`);
      if (!text && !(st && st.busy) && Date.now() - sentAt > (o.silentMs || SILENT_MS)) return fail('silent', st && st.hidden ? `${cfg.name}: its window was covered or minimized. Leave it visible and try again` : `${cfg.name} didn't answer`);
      if (overdue()) return last && !o.json ? { ok: true, text: last } : fail('silent', `${cfg.name} took too long`);
    }
  }

  /* ---- who is signed in? Read from the page itself (message box vs. "Log in"), never from cookies. ---- */
  const stateOf = (id, st) => {
    if (!st) return '';
    if (st.blocked) return 'blocked';
    if (st.login) return 'out';
    return st.ready && originsOf(id).includes(new URL(st.url).origin) ? 'in' : '';
  };
  async function remember(id, state) {
    await session.patch('webchatLogin', { [id]: { state, at: Date.now() } });
    const name = PROVIDERS[id].name, cool = (await session.get('webchatCool'))[id];
    if (state === 'in') { if (cool && cool.reason === 'login') await session.patch('webchatCool', { [id]: null }); }
    else await session.patch('webchatCool', { [id]: { reason: 'login', until: Date.now() + COOLDOWN.login, error: `${name}: not signed in` } });
  }
  // tabs the user already has open there
  async function fromOpenTabs(id) {
    const { tabId } = await session.get('webchatTab');
    const origins = originsOf(id);
    const tabs = (await chrome.tabs.query({})).filter(t => origins.some(o => (t.url || '').startsWith(o + '/')));
    let found = '';
    for (const t of tabs) {
      if (t.discarded || t.status !== 'complete' || (t.id === tabId && busyNow)) continue;
      const look = async () => stateOf(id, await run(t.id, pageState, [PROVIDERS[id]]).catch(() => null));
      let s = await look();
      if (s === 'in') { await sleep(1500); s = await look(); } // a page still loading may not show "Log in" yet
      if (s === 'in') return s;
      found = found || s;
    }
    return found;
  }
  // no tab open: look in a background tab, then close it
  async function fromNewTab(id) {
    let t;
    try {
      t = await chrome.tabs.create({ url: PROVIDERS[id].url, active: false });
      let prev = '', same = 0;
      for (let i = 0; i < 24; i++) {
        await sleep(500);
        const s = stateOf(id, await run(t.id, pageState, [PROVIDERS[id]]).catch(() => null));
        same = s && s === prev ? same + 1 : 0;
        // "Log in" can appear a moment after the message box, so signed in has to hold for longer
        if (same >= (s === 'in' ? 6 : 1)) return s;
        prev = s;
      }
      return prev || 'unknown';
    } catch (_) { return 'unknown'; } finally { if (t) chrome.tabs.remove(t.id).catch(() => {}); }
  }
  const FRESH = 30 * 60e3;
  // full: check every chat. need: check in order until one is signed in. Neither: only what is known or open.
  async function logins(settings, { full, need, all } = {}) {
    const out = [];
    let have = false;
    const checked = {};
    if (full) await Promise.all(order(settings).map(async id => { checked[id] = (await fromOpenTabs(id)) || (await fromNewTab(id)); }));
    for (const id of order(settings)) {
      const known = (await session.get('webchatLogin'))[id];
      let state = checked[id] || await fromOpenTabs(id);
      if (!state && known && known.state === 'in' && Date.now() - known.at < FRESH) state = 'in';
      else if (!state && need && !have) state = await fromNewTab(id);
      if (state && state !== 'unknown' && (!known || known.state !== state || state !== 'in' || Date.now() - known.at > 60e3)) await remember(id, state);
      if (!state) state = (known && known.state) || 'unknown';
      have = have || state === 'in';
      out.push({ id, name: PROVIDERS[id].name, state });
    }
    // also list the chats that aren't in use yet, so they can be added
    if (all) { const on = order(settings); ORDER.filter(id => !on.includes(id)).forEach(id => out.push({ id, name: PROVIDERS[id].name, state: 'off' })); }
    return out;
  }
  // brings the chat's own page to the front; the user signs in there
  async function signIn(id) {
    const p = PROVIDERS[id];
    if (!p) return { ok: false };
    const { settings } = await JAA.loadAll();
    if (!order(settings).includes(id)) { // signing in to one adds it to the chats that get asked
      const st = (await chrome.storage.local.get('settings')).settings || {};
      await chrome.storage.local.set({ settings: Object.assign({}, st, { chatProviders: order(settings).concat(id) }) });
    }
    const t = await chrome.tabs.create({ url: p.url, active: true });
    await session.patch('webchatSignin', { tabId: t.id });
    return { ok: true };
  }
  async function signInTab() { return (await session.get('webchatSignin')).tabId || null; }
  async function signInDone() { await session.patch('webchatSignin', { tabId: null }); }

  let busyNow = false;
  let queue = Promise.resolve(); // one question at a time: they share one window
  function ask(messages, opts) {
    const o = Object.assign({ json: false, totalMs: TOTAL_MS }, opts);
    const job = queue.then(async () => {
      const cool = o.ignoreCooldown ? {} : await session.get('webchatCool');
      const prompt = toPrompt(messages, o.json);
      const errors = [];
      for (const id of o.providers || order(o.settings || {})) {
        if (cool[id] && cool[id].until > Date.now()) { errors.push(cool[id].error); continue; }
        let r;
        busyNow = true;
        try { r = await askOne(id, prompt, o); } catch (e) { r = fail('silent', `${PROVIDERS[id].name}: ${String(e && e.message || e)}`); } finally { busyNow = false; }
        if (r.ok || r.reason === 'login') await session.patch('webchatLogin', { [id]: { state: r.ok ? 'in' : 'out', at: Date.now() } });
        if (r.ok) { await session.patch('webchatCool', { [id]: null }); await session.patch('webchatLast', { id, name: PROVIDERS[id].name, at: Date.now() }); return Object.assign(r, { provider: id, name: PROVIDERS[id].name }); }
        errors.push(r.error);
        if (o.signal && o.signal.aborted) break;
        if (COOLDOWN[r.reason]) await session.patch('webchatCool', { [id]: { reason: r.reason, until: Date.now() + COOLDOWN[r.reason], error: r.error } });
      }
      return { ok: false, errors, error: errors.join(' · ') || 'No AI chat is switched on' };
    });
    queue = job.catch(() => {});
    return job;
  }

  JAA.webchat = { PROVIDERS, ORDER, logins, signIn, signInTab, signInDone, ask, order, pageState, pageSend, pickReply, toPrompt };
})(typeof globalThis !== 'undefined' ? globalThis : this);

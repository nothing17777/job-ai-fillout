# Job AI Fillout

A Chrome extension that fills job applications using the AI chats you already use. It asks them through your own signed-in session, so no API key is needed, and falls back to a local Llama model (Ollama). You can also connect API keys or a local gateway.

[![Job AI Fillout filling a practice application, refining an answer, showing the resume match, and leaving Submit to you](docs/demo.gif)](docs/demo.mp4)

*Recorded on the extension's built-in practice application, with a made-up person and sample AI answers. Click for the [video with sound](docs/demo.mp4) (40 seconds).*

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose this folder.
3. On the setup page, sign in to at least 3 AI services.
4. Add your resume. The AI sorts it into jobs, projects, schools and skills; check the result. You can also add what's on your LinkedIn in the settings (**LinkedIn**): read your own profile while signed in, or drop in its "Save to PDF" file.
5. Answer the rest of the "About you" questions once.

## Use

Open a job application. Two modes, switchable in the toolbar popup:

- **Automatic**: fills everything as soon as the application opens.
- **Ask me**: you press Fill, and each AI answer appears next to its question with *Use this* and *Skip*.

You always press Submit yourself.

## Find internships

Click **Find internships** in the toolbar popup. It collects internships in software, cybersecurity, AI/ML and electrical/hardware engineering, with the Los Angeles area ranked first, then remote. Press **Apply** and the extension fills the application. **Save** puts the job in your tracker, and **Tailor resume** makes a version of your resume for it.

Where it looks (all switchable under *Where it looks*):

- **Internship lists:** SimplifyJobs, vanshb03, SpeedyApply, InternAtlas, Zapply, Dreamwork and others on GitHub, which track thousands of internships at companies of every size, on any site
- **Companies:** about 850 California employers' job boards (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Workday, Eightfold, Oracle), plus Google, Apple, Amazon, Microsoft and Netflix's own career sites. You can paste any other company's careers page: the finder detects the job board behind it, or reads the page's job listings.
- **Job feeds:** Hacker News "Who is hiring", Himalayas, Jobicy, RemoteOK, Remotive, Arbeitnow, and Adzuna (with your free API key)

Not read: LinkedIn, Indeed and Handshake (their terms forbid automated reading), and sites that refuse automated requests (Meta, Tesla). Their internships usually still appear through the internship lists.

The first check reads every source and takes about 10 minutes, because Workday boards are read one at a time to avoid being rate-limited. Later checks only re-read sources older than a few hours.

### Shared site, updated daily

A GitHub Action (`.github/workflows/jobs.yml`) reads every source each morning and publishes the page with the day's listings on GitHub Pages, so anyone can use it from a link without installing anything. With the extension installed, the site uses the resume saved in it for match scores, **Save** goes into the extension's tracker (with each job's stage shown), **Tailor resume** opens the extension's tailoring page, and **Apply** links get filled. Without the extension, you can paste a resume on the page instead; it stays in that browser. To refresh it right away, open **Actions → Daily jobs → Run workflow**. To also include Adzuna, add the repository secrets `ADZUNA_APP_ID` and `ADZUNA_APP_KEY`.

### As a website on your computer

The same page also runs as a website, with a small server that fetches the job sources (browsers don't let a website read other sites' feeds). It needs [Deno](https://deno.com):

```bash
deno run --allow-net --allow-read --allow-env web/server.js
```

Then open http://127.0.0.1:8787. The website is for undergrads only: it always shows internships and leaves out ones that only take Master's, MBA or PhD students (the extension's page still shows everything). On the website, paste your resume on the page to get match scores, and install the extension so **Apply** links get filled. To let other people use it, run with `HOST=0.0.0.0 PUBLIC=1`: the server then only fetches known job sites, so it can't be used as an open proxy.

## How answers are found

1. Your "About you" answers, resume and saved answers (instant, no AI)
2. API connections, if you added any
3. AI chats, in the order set in Settings → AI
4. Ollama, with the model in Settings or whichever one is installed
5. Chrome's built-in AI, if selected

## AI you can connect

- **Chats (sign in):** ChatGPT, Claude, Gemini, DeepSeek, Grok, Copilot, Meta AI, Mistral, Perplexity, Qwen, Kimi, Z.ai
- **API keys:** OpenAI, Claude, Gemini, OpenRouter, Groq, xAI, Mistral, DeepSeek, Cerebras, Together, NVIDIA NIM, or any OpenAI-compatible address
- **On your computer:** Ollama, LM Studio, [OmniRoute](https://github.com/cheaper-inference/OmniRoute), [Free Claude Code](https://github.com/Alishahryar1/free-claude-code)

A chat that is signed out, out of messages or silent is skipped for a few minutes.

## Code

Plain JavaScript, no build step.

| File | What it does |
|---|---|
| `lib/webchat.js` | Talks to the AI chat sites. If a site changes its page, fix its selectors here. |
| `lib/api.js`, `lib/api-ui.js` | API keys and local gateways. Add a service in `API_SERVICES` (`lib/defaults.js`). |
| `background.js` | Prompts, fallback order (`streamAI`), tracker |
| `content/core.js`, `content/sites.js` | Finds and fills fields, per job site |
| `content/main.js` | Runs a fill |
| `lib/extract.js` | Reads the resume: the AI prompt (`wholePrompt`) and the checks on its answer (`fromWhole`) |
| `lib/questions.js` | The "About you" questions |
| `content/suggest.js` | "Ask me" cards |
| `lib/jobfeed.js` | Job finder: every job source's reader, internship/field/location filters, duplicate merging. If a source changes its format, fix its reader here. |
| `lib/jobpresets.js` | The California company list (generated, each board checked when it was added) |
| `jobs/` | The Find internships page (extension and website) |
| `lib/jobboards.js` | Extra company job boards that only the daily website run reads |
| `web/server.js` | The website's server: serves `jobs/` and fetches job sources for it |

See [NOTICE.md](NOTICE.md) for credits.

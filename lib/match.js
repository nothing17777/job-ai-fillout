/* Resume match score (v0.5). Deterministic and local: keywords come from a skills dictionary plus a
 * few unknown names that are written like a tool ("SystemVerilog"). Ordinary words never count. The score is the weighted share of those keywords found in your resume.
 * Optional: the AI can suggest extra keywords (only ones that appear in the description are kept). */
(function (g) {
  'use strict';
  const JAA = g.JAA = g.JAA || {};

  // canonical|alias|alias ... (matched case-insensitively on word boundaries)
  const SKILLS = (`python|py;java;javascript|js|ecmascript;typescript|ts;c++|cpp;c#|csharp|c sharp;go|golang;rust;ruby;php;kotlin;swift;scala;r|r language;matlab;perl;bash|shell scripting|shell;powershell;sql;nosql;graphql;html|html5;css|css3;sass|scss;
react|react.js|reactjs;react native;angular|angularjs;vue|vue.js|vuejs;svelte;next.js|nextjs;node.js|node|nodejs;express|express.js;django;flask;fastapi;spring|spring boot;rails|ruby on rails;.net|dotnet|asp.net;laravel;jquery;redux;tailwind|tailwind css;bootstrap;webpack;vite;
aws|amazon web services;azure|microsoft azure;gcp|google cloud|google cloud platform;lambda|aws lambda;ecs;eks;ec2;s3;cloudformation;terraform;ansible;puppet;chef;docker;kubernetes|k8s;helm;openshift;serverless;linux;unix;windows server;nginx;apache;
ci/cd|ci cd|continuous integration|continuous delivery|continuous deployment;jenkins;github actions;gitlab ci|gitlab;circleci;argo|argo cd|argocd;git;github;bitbucket;jira;confluence;
postgresql|postgres;mysql;sql server|mssql|t-sql;oracle;sqlite;mongodb|mongo;redis;cassandra;dynamodb;elasticsearch|elastic search|opensearch;snowflake;bigquery;redshift;databricks;spark|apache spark|pyspark;hadoop;hive;kafka|apache kafka;airflow|apache airflow;dbt;etl|elt;data pipelines|data pipeline;data warehouse|data warehousing;data lake;data modeling|data modelling;
pandas;numpy;scikit-learn|sklearn;tensorflow;pytorch;keras;jax;xgboost;machine learning|ml;deep learning;nlp|natural language processing;computer vision;llm|llms|large language models|large language model;generative ai|genai;rag|retrieval augmented generation;transformers;reinforcement learning|rlhf;statistics|statistical analysis;a/b testing|ab testing|experimentation|experiments;forecasting;time series;
tableau;power bi|powerbi;looker;metabase;excel|microsoft excel;google sheets;dax;vba;qlik;superset;
microservices;rest|rest api|restful|rest apis;grpc;api design|apis|api;distributed systems;system design;event-driven|event driven;websockets;oauth;sso|single sign-on;saml;
observability;monitoring;logging;prometheus;grafana;datadog;splunk;new relic;pagerduty;sentry;opentelemetry;
performance|performance tuning|performance optimization|profiling;latency;scalability|scalable;high availability;load balancing;caching;concurrency;multithreading;cuda;gpu|gpus;kernels;compilers;
security|information security|cybersecurity;iam;encryption;penetration testing;soc 2|soc2;gdpr;hipaa;pci|pci dss;
testing|unit testing|automated testing|test automation;tdd;selenium;cypress;playwright;jest;pytest;junit;qa|quality assurance;
agile;scrum;kanban;sdlc;devops;sre|site reliability;itil;servicenow;salesforce;hubspot;sap;workday;netsuite;zendesk;
figma;sketch;adobe xd;photoshop;illustrator;ux|user experience;ui|user interface;user research;wireframing|wireframes;prototyping;design systems;accessibility|wcag;
product management;roadmap|roadmaps|roadmapping;stakeholder management|stakeholders;project management;program management;okrs;kpis|kpi;go-to-market|gtm;market research;competitive analysis;
seo;sem;google analytics;content marketing;email marketing;crm;lead generation;copywriting;social media;
financial modeling|financial modelling;budgeting;forecast;accounting;gaap;fp&a;valuation;
communication|written communication|verbal communication;leadership;mentoring|mentorship;cross-functional|cross functional;collaboration;problem solving|problem-solving;ownership;customer support|customer service;technical support|help desk|helpdesk;troubleshooting;
ios;android;mobile;embedded;firmware;iot;blockchain;web3;solidity;
power apps|powerapps;power automate;power platform;dataverse;sharepoint;copilot studio;bash scripting;
openai;anthropic|claude;langchain;vector databases|vector database;pinecone;hugging face|huggingface;mlops;kubeflow;mlflow;sagemaker;vertex ai;
fpga|fpgas;verilog;systemverilog|system verilog;vhdl;rtl|rtl design;asic|asics;vlsi;uvm;synthesis;static timing analysis|timing closure;physical design;cadence|virtuoso;synopsys;altium|altium designer;kicad;ltspice|spice;pcb|pcb design|pcb layout|printed circuit board|printed circuit boards;schematic design|schematic capture|schematics|schematic;
analog design|analog circuits|analog circuit design|analog;mixed-signal|mixed signal;digital design|digital logic|digital circuits;circuit design|circuit analysis;power electronics|power systems|power supplies;rf|radio frequency;antennas|antenna;signal integrity;signal processing|dsp|digital signal processing;control systems|controls engineering|control theory;oscilloscope|oscilloscopes|logic analyzer|logic analyzers|multimeter;soldering;semiconductors|semiconductor;photonics|optics;simulink;labview;solidworks;autocad;ansys;
microcontrollers|microcontroller|stm32|arduino;rtos|freertos|real-time operating system;device drivers|device driver;i2c|spi|uart;can bus;arm;risc-v;computer architecture;operating systems|operating system;raspberry pi;
robotics;ros|ros2|ros 2;slam;motion planning|path planning;perception;sensor fusion;lidar;opencv;gazebo;simulation|simulations;autonomous systems|autonomous vehicles|autonomy;
algorithms|data structures;object-oriented programming|object oriented programming|object-oriented|oop;full stack|full-stack;frontend|front-end|front end;backend|back-end|back end;web development;game development;unity;unreal engine|unreal;opengl|vulkan|directx;networking|tcp/ip|network protocols;databases|database;cloud computing|cloud infrastructure|cloud services;embedded systems;version control;code reviews|code review;debugging;supabase;firebase;vercel;prisma;
incident response;threat modeling|threat detection|threat intelligence;vulnerability management|vulnerability assessment|vulnerabilities;siem;network security;application security|appsec;cloud security;cryptography;malware analysis|reverse engineering;wireshark;nmap;burp suite;nist;owasp;ctf|capture the flag;digital forensics|forensics;
data analysis|data analytics;data visualization;data science;data engineering;neural networks|neural network;recommendation systems|recommender systems;information retrieval;agents|ai agents|agentic;prompt engineering;model training|fine-tuning|fine tuning;inference;linear algebra;optimization;r studio|rstudio;sas;stata`)
    .split(';').map(x => x.trim()).filter(Boolean).map(x => { const parts = x.split('|').map(s => s.trim()); return { name: parts[0], forms: parts }; });

  // words that are everywhere in job ads (low idf), plus ordinary English
  const COMMON = new Set(('a about above across after again against all almost also always am among an and any are around as at be because been before being below between both but by can could did do does doing down during each either else ever every few for from further get gets getting give go going good great had has have having he her here hers him his how however i if in into is it its itself just keep know like made make makes making many may me might more most much must my need needs new no nor not now of off often on once one only or other our ours out over own part per please put rather really same see seem several shall she should since so some such take than that the their them then there these they thing things this those though through to too under until up upon us use used uses using very want was way we well were what when where whether which while who whom whose why will with within without work works would yet you your yours ' +
    'ability able responsibilities responsibility requirements required requirement qualifications qualification preferred plus bonus role roles position positions team teams company companies job jobs candidate candidates opportunity opportunities experience experienced years year day days strong excellent proven track record environment including include includes etc related relevant across help helping support supporting build building create creating develop developing development drive driving lead leading manage managing work working ensure ensuring provide providing deliver delivering partner partnering own owning looking join joining world business businesses customer customers people person employee employees benefits benefit salary pay equal employer applicants applicant disability veteran status gender race religion color national origin sexual orientation identity age law laws applicable policy policies office remote hybrid onsite location locations based full time full-time part-time contract us united states usa new york san francisco london mission values culture products product services service solutions solution impact high quality fast paced fast-paced growth growing ideal minimum degree bachelor bachelors master masters phd equivalent field computer science engineering engineer engineers knowledge skills skill understanding familiarity proficiency proficient hands hands-on deep solid demonstrated demonstrate passion passionate excited exciting love curious self-starter motivated detail-oriented attention details detail well-written written verbal communicate communicating communication collaborate collaborative').split(/\s+/));

  const norm = s => ' ' + String(s || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9+#./&'\- ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const formRe = f => new RegExp('(^|[^a-z0-9+#])' + escRe(f) + '(?=$|[^a-z0-9+#])', 'g');
  const RE_CACHE = new Map();
  function countForm(text, f) { let re = RE_CACHE.get(f); if (!re) { re = formRe(f); RE_CACHE.set(f, re); } re.lastIndex = 0; let n = 0; while (re.exec(text)) n++; return n; }
  // single letters / tiny tokens ("r", "go", "c#") only count in lists / with tech context, to avoid "Go to market"
  const AMBIGUOUS = new Set(['r', 'go', 'rust', 'swift', 'spring', 'express', 'chef', 'puppet', 'shell', 'ui', 'ml', 'ts', 'js', 'py', 'node', 'rest', 'api', 'sap', 'mobile', 'performance', 'security', 'testing', 'logging', 'monitoring', 'caching', 'latency', 'forecast', 'kernels', 'workday', 'ownership', 'collaboration', 'leadership', 'communication', 'agile', 'excel']);
  const STRONG_AMBIG = new Set(['r', 'go', 'ts', 'js', 'py', 'ui', 'ml', 'shell', 'node', 'rest', 'api', 'spring', 'express', 'chef', 'puppet', 'swift', 'rust', 'sap', 'workday', 'forecast', 'kernels', 'mobile']);

  // good to have anywhere, and in nearly every ad: they barely move the score
  const SOFT = new Set(['communication', 'leadership', 'mentoring', 'cross-functional', 'collaboration', 'problem solving', 'ownership', 'customer support', 'technical support', 'troubleshooting', 'stakeholder management', 'project management', 'program management', 'roadmap', 'kpis', 'okrs', 'valuation', 'budgeting', 'performance', 'scalability', 'testing', 'security', 'monitoring', 'logging', 'latency', 'mobile', 'prototyping', 'optimization', 'synthesis', 'simulation', 'debugging', 'qa', 'accessibility', 'forecast', 'social media', 'crm', 'perception', 'agile', 'experimentation', 'inference']);
  // words that are also ordinary English: they count only when written as the tool
  const AS_WRITTEN = {
    r: /(^|[\s,(/;])R(?=[\s,)/;.]|$)(?!\s*&)/m, go: /\bGolang\b|\bGo(?=\s*[,/);]|\s+(and|or|programming|language|services?|backend)\b)|[,/(]\s*(or |and )?Go\b(?!\s+(to|above|beyond|ahead|further|live|the)\b)/, rest: /\bREST\b|\bRESTful\b|\brest api/i,
    rust: /\bRust\b/, swift: /\bSwift\b|\bSwiftUI\b/, ruby: /\bRuby\b/, spring: /\bSpring\s?(Boot|MVC|Cloud|Framework)\b|Java[^.\n]{0,30}\bSpring\b(?!\s+20)/, express: /\bExpress(\.js|JS)\b|Node[^.\n]{0,25}\bExpress\b/i, chef: /\bChef\b/, puppet: /\bPuppet\b/, node: /\bNode\b/i,
    shell: /\b(shell|bash)[ -]script|\b(Bash|Shell)\s*[,/)]/i, excel: /\bExcel\b/, spark: /\b(Apache |Py)?Spark\b/, sketch: /\bSketch\b/, hive: /\bHive\b/, helm: /\bHelm\b/, jest: /\bJest\b/, looker: /\bLooker\b/, sentry: /\bSentry\b/, oracle: /\bOracle\b/, arm: /\bARM\b/, can: /\bCAN\b/, unity: /\bUnity\b/, less: /\bLESS\b/,
    ros: /\bROS ?2?\b/, rf: /\bRF\b|radio frequency/i, sap: /\bSAP\b/, sas: /\bSAS\b/, workday: /\bWorkday\b/, scala: /\bScala\b/, perl: /\bPerl\b/, argo: /\bArgo ?(CD)?\b/, express_: /$^/, lambda: /\bLambda\b/, flask: /\bFlask\b/, redis: /\bRedis\b/, cadence: /\bCadence\b(?! of)|\bVirtuoso\b/, dax: /\bDAX\b/, kernels: /\bkernel/i, anthropic: /\bAnthropic\b|\bClaude\b/, perception: /\bperception\b(?! of)/i, illustrator: /\bIllustrator\b/, slam: /\bSLAM\b/, sem: /\bSEM\b/, agents: /\b(AI|LLM|autonomous|intelligent) agents?\b|\bagentic\b/i,
    frontend: /(?<!(analog|rf|radio|optical)[ -])\bfront[- ]?end\b/i,
    security: /\bsecurity\b(?! (clearance|investigation|number|guard|deposit))/i,
    'github': /\bgit ?hub\b(?!\.com)/i
  };
  delete AS_WRITTEN.express_;
  const NOT_SKILL = new Set('usa usd ceo cto cfo coo eeo eoe ada gpa phd mba bsc msc est pst pdt edt cst faq pto dei llc inc ltd pdf url www com http https nyc sfo san los and the for you our are not all any may can must will job key new top one two who why how what with from this that itar ear usc ucla mit stem asap ote rsu ssn dod doe dol nasa jan feb mar apr jun jul aug sep sept oct nov dec mon tue wed thu fri linkedin youtube tiktok facebook instagram paypal doordash spacex openai nvidia amd ibm hpe kla tri aws gcp bytedance youll youre weve english usc iso lgbtq lgbtqia fmla ofccp coop summer fall winter spring interns'.split(' '));

  // requirement-ish sections weigh more than "about us"
  function sections(raw) {
    const lines = String(raw || '').split(/\n+/);
    let req = '', all = '', job = ''; // job: without the benefits / legal text at the end
    let inReq = false, legal = false;
    for (const l of lines) {
      if (/^\s*(what you('|’)ll (bring|need)|requirements|qualifications|you (have|bring|should have)|must have|minimum|preferred|nice to have|skills|what we('|’)re looking for|about you|who you are)\b/i.test(l)) inReq = true;
      else if (/^\s*(about (us|the company)|benefits|perks|what we offer|compensation|equal opportunity|our (mission|values))\b/i.test(l)) inReq = false;
      if (/^\s*((our |employee |total )?(benefits|perks|compensation|rewards)|what we offer|salary|pay (range|transparency)|equal (opportunity|employment)|eeo\b|commitment to (non|diversity|equal)|non-?discrimination|identity (statement|verification)|candidate (ai|privacy)|ai usage|work model|privacy|accommodations?)\b/i.test(l) && l.trim().length < 70) legal = true;
      else if (inReq || /^\s*(the (role|opportunity|job|position)|responsibilities|what you('|’)ll (do|work)|your role|job description|tech(nical)? stack)\b/i.test(l)) legal = false;
      if (inReq) req += l + '\n';
      if (!legal) job += l + '\n';
      all += l + '\n';
    }
    return { req: norm(req), all: norm(all), job: norm(job) };
  }

  function extract(jdText, opts) {
    opts = opts || {};
    const { req, all, job } = sections(jdText);
    if (all.length < 80) return [];
    const out = new Map();
    // 1) dictionary terms
    for (const s of SKILLS) {
      let tf = 0, inReq = 0;
      for (const f of s.forms) { tf += countForm(all, f); inReq += req.length > 2 ? countForm(req, f) : 0; }
      if (!tf) continue;
      if (SOFT.has(s.name) && !s.forms.some(f => countForm(job, f))) continue; // "collaboration" only in the company's policy text
      const written = AS_WRITTEN[s.name];
      if (written) { if (!written.test(String(jdText))) continue; }
      // the company's own name isn't a skill ("Anthropic", "Databricks", "Salesforce")
      if (opts.company && s.forms.some(f => String(opts.company).toLowerCase().replace(/[,.].*$/, '').trim() === f)) continue;
      if (!written && STRONG_AMBIG.has(s.name) && !/(language|stack|framework|experience with|proficien|tools?|such as|e\.g\.|including|,)/.test(all.slice(Math.max(0, all.search(formRe(s.forms[0])) - 60), all.search(formRe(s.forms[0])) + 60))) continue;
      const w = (1 + Math.log(tf)) * (inReq ? 1.6 : 1) * (SOFT.has(s.name) ? 0.25 : AMBIGUOUS.has(s.name) && !written ? 0.7 : 1.2);
      out.set(s.name, { term: s.name, forms: s.forms, weight: w, dict: true, soft: SOFT.has(s.name) });
    }
    // 2) tools the dictionary doesn't know, only when they are written like one: "ROS2", "SystemVerilog", "FreeRTOS".
    // Ordinary words ("summer", "students", "program") and company names say nothing about your skills.
    const rawText = String(jdText || '');
    const own = new Set((String(opts.company || '') + ' ' + String(opts.title || '')).toLowerCase().split(/[^a-z0-9+#]+/));
    const known = new Set(); SKILLS.forEach(v => v.forms.forEach(f => { known.add(f); f.split(/[ /-]/).forEach(x => known.add(x)); }));
    const reqRaw = req.length > 2 ? req : '';
    const cand = new Map();
    (rawText.match(/[A-Za-z][A-Za-z0-9+#]*/g) || []).forEach(w0 => {
      const w = w0.toLowerCase();
      if (w.length < 3 || w.length > 18 || known.has(w) || COMMON.has(w) || own.has(w) || NOT_SKILL.has(w) || !reqRaw.includes(' ' + w)) return;
      const camel = /^[A-Z]?[a-z]+[A-Z]+[A-Za-z]*$/.test(w0) || /^[A-Z]{2,}[a-z]{3,}$/.test(w0), digit = /^[A-Z][A-Za-z]+\d$/.test(w0);
      if (camel || digit) cand.set(w, { term: w, forms: [w], weight: 0.7, dict: false, technical: true });
    });
    Array.from(cand.values()).slice(0, opts.extra == null ? 4 : opts.extra).forEach(c => { if (!out.has(c.term)) out.set(c.term, c); });
    // AI suggestions (validated: must literally appear in the description)
    (opts.aiKeywords || []).forEach(k => {
      const f = String(k || '').toLowerCase().trim();
      if (!f || f.length > 40 || out.has(f) || !countForm(all, f)) return;
      const known2 = SKILLS.find(s => s.forms.includes(f));
      if (known2 && out.has(known2.name)) return;
      out.set(known2 ? known2.name : f, { term: known2 ? known2.name : f, forms: known2 ? known2.forms : [f], weight: 1.2, dict: !!known2, ai: true });
    });
    return eitherOr(Array.from(out.values()).sort((a, b) => b.weight - a.weight).slice(0, opts.max || 24), jdText, opts);
  }

  // "C++, JavaScript, Java, or Python": any one of them is enough. Those keywords share an `any` number, unless the
  // job also asks for one on its own elsewhere in its requirements or title.
  function eitherOr(kws, jdText, opts) {
    const alone = new Map(), groups = [];
    const title = norm(opts.title), hard = kws.filter(k => !k.soft);
    for (const part of String(jdText || '').split(/\n|;|•|(?<=[a-z)]{2}\.)\s+(?=[A-Z])/)) {
      const t = norm(part), at = [];
      for (const k of hard) for (const f of k.forms) {
        const re = formRe(f); let m;
        while ((m = re.exec(t))) { const s = m.index + m[1].length; at.push({ k, s, e: s + f.length }); }
      }
      at.sort((a, b) => a.s - b.s || b.e - a.e);
      const list = []; at.forEach(x => { const p = list[list.length - 1]; if (!p || x.s >= p.e) list.push(x); });
      // the text was normalised, so commas are gone: neighbours are separated by nothing, "/", "or" or "and"
      let run = [], or = false;
      const lead = i => /\b(one|any|either)( or more)? (of|in|with)\b[^.]{0,60}$|\bat least one\b[^.]{0,60}$/.test(t.slice(0, i));
      const close = () => {
        if (run.length) {
          const after = t.slice(run[run.length - 1].e);
          const ok = run.length > 1 && (or || lead(run[0].s) || /^[\s/]*or (similar|another|other|equivalent|comparable|related)\b/.test(after));
          if (ok) groups.push(Array.from(new Set(run.map(x => x.k))));
          else if (!/\b(preferred|a plus|bonus|nice)\b/.test(t)) run.forEach(x => alone.set(x.k, (alone.get(x.k) || 0) + 1));
        }
        run = []; or = false;
      };
      list.forEach((x, i) => {
        if (i) {
          const gap = t.slice(list[i - 1].e, x.s).trim();
          if (/^(\/|or|and\/or|\/ ?or|c|c or)?$/.test(gap)) { if (/or/.test(gap)) or = true; } else close();
        }
        run.push(x);
      });
      close();
    }
    let n = 0;
    groups.forEach(g => {
      const left = g.filter(k => !alone.has(k) && !k.any && !k.forms.some(f => countForm(title, f)));
      if (left.length === g.length && left.length > 1) { n++; left.forEach(k => { k.any = n; }); }
    });
    return kws;
  }

  // having one of these on your resume covers the broader skill the job names
  const COVERS = { frontend: ['react', 'angular', 'vue', 'svelte', 'next.js'], backend: ['django', 'flask', 'fastapi', 'node.js', 'express', 'spring', 'rails'], 'web development': ['react', 'angular', 'vue', 'next.js', 'django', 'node.js'],
    llm: ['openai', 'anthropic', 'langchain', 'rag', 'agents', 'generative ai'], 'generative ai': ['llm', 'openai', 'anthropic', 'langchain', 'rag', 'agents'], databases: ['sql', 'postgresql', 'mysql', 'mongodb', 'sqlite', 'sql server'], sql: ['postgresql', 'mysql', 'sql server', 'sqlite'],
    git: ['github', 'bitbucket', 'gitlab ci'], 'version control': ['git', 'github'], 'ci/cd': ['github actions', 'jenkins', 'gitlab ci', 'circleci'], 'cloud computing': ['aws', 'azure', 'gcp'], 'machine learning': ['pytorch', 'tensorflow', 'scikit-learn', 'deep learning'], 'deep learning': ['pytorch', 'tensorflow', 'keras'], javascript: ['typescript'], 'embedded systems': ['embedded', 'firmware', 'microcontrollers', 'rtos'] };
  const BY_NAME = new Map(SKILLS.map(s => [s.name, s]));
  const MIN_SKILLS = 3;
  function score(keywords, resumeText) {
    const R = norm(resumeText);
    const stemmed = f => f.length > 4 ? [f, f.replace(/s$/, ''), f + 's'] : [f];
    const onResume = (name, forms) => { const w = AS_WRITTEN[name]; return w ? w.test(String(resumeText)) : forms.some(f => stemmed(f).some(x => countForm(R, x))); };
    let have = 0, total = 0;
    const matched = [], missing = [], alsoOk = [], any = new Map();
    // general words ("communication") never outweigh the skills: together at most a fifth of them
    const sum = l => l.reduce((a, k) => a + k.weight, 0), groupMax = {};
    keywords.forEach(k => { if (k.any) groupMax[k.any] = Math.max(groupMax[k.any] || 0, k.weight * 1.5); });
    const hardSum = sum(keywords.filter(k => !k.soft && !k.any)) + Object.values(groupMax).reduce((a, b) => a + b, 0);
    const softScale = hardSum ? Math.min(1, 0.2 * hardSum / (sum(keywords.filter(k => k.soft)) || 1)) : 1;
    for (const k of keywords) {
      const weight = k.weight * (k.soft ? softScale : 1);
      const hit = onResume(k.term, k.forms) || (COVERS[k.term] || []).some(n => BY_NAME.has(n) && onResume(n, BY_NAME.get(n).forms));
      if (k.any) { // one requirement, met by any of its skills
        const g = any.get(k.any) || { weight: 0, hit: false, rest: [] }; any.set(k.any, g);
        g.weight = Math.max(g.weight, weight * 1.5);
        if (hit) { g.hit = true; matched.push(k.term); } else g.rest.push(k.term);
        continue;
      }
      total += weight;
      if (hit) { have += weight; matched.push(k.term); } else missing.push(k.term);
    }
    any.forEach(g => { total += g.weight; if (g.hit) { have += g.weight; alsoOk.push(...g.rest); } else missing.unshift(...g.rest); });
    // Too few real skills named: one lucky word must not read as a perfect match, so it can't score high.
    const hard = keywords.filter(k => !k.soft).length, thin = hard < MIN_SKILLS;
    const unsure = Math.max(0, 6 - hard) * 0.6; // 3 of 3 skills says less than 8 of 8
    let pct = total ? Math.round(100 * have / (total + unsure)) : 0;
    if (thin) pct = Math.min(pct, 50);
    return { thin, hard, score: pct, matched, missing, alsoOk, total: keywords.length - alsoOk.length, matchedCount: matched.length };
  }

  function analyze(jdText, resumeText, opts) {
    const kws = extract(jdText, opts);
    const s = score(kws, resumeText);
    opts = Object.assign({ resumeText }, opts);
    const out = Object.assign(s, { keywords: kws.map(k => ({ term: k.term, weight: Math.round(k.weight * 100) / 100, dict: k.dict, ai: !!k.ai })) });
    out.band = out.thin ? { key: 'decent', label: 'Few skills listed', tone: 'warn' } : band(out.score);
    out.insights = insights(out, opts || {});
    out.gaps = gaps(out, opts || {});
    // 0–10 style score for resume-customizer UI (same underlying %)
    out.score10 = Math.round(out.score) / 10;
    return out;
  }
  function band(pct) {
    if (pct >= 70) return { key: 'strong', label: 'Strong match', tone: 'ok' };
    if (pct >= 45) return { key: 'decent', label: 'Decent match', tone: 'warn' };
    return { key: 'low', label: 'Low match', tone: 'bad' };
  }
  // Short checklist next to the gauge (Jobright-style "why this score")
  function insights(m, opts) {
    const list = [];
    const b = m.band || band(m.score);
    list.push({ ok: m.score >= 45, text: `${m.matchedCount} of ${m.total} keywords covered` });
    if (m.matchedCount) list.push({ ok: true, text: m.score >= 70 ? 'Resume keywords align well' : 'Some core keywords already present' });
    if (m.missing.length) list.push({ ok: false, text: `${m.missing.length} keyword${m.missing.length > 1 ? 's' : ''} still missing` });
    else list.push({ ok: true, text: 'No critical keywords missing' });
    if ((opts.company || '').trim()) list.push({ ok: true, text: `Target: ${String(opts.company).trim().slice(0, 40)}` });
    if (b.key === 'low') list.push({ ok: false, text: 'Tailoring recommended before you apply' });
    else if (b.key === 'strong') list.push({ ok: true, text: 'Ready to fill — still review before Submit' });
    return list.slice(0, 5);
  }
  // Rows for the "See your difference" resume customizer table
  function gaps(m, opts) {
    opts = opts || {};
    const title = String(opts.title || '').trim();
    const rows = [];
    if (title) {
      const words = title.toLowerCase().split(/[^a-z0-9+#]+/).filter(w => w.length > 2 && !COMMON.has(w));
      const role = words.filter(w => !/^(intern|internship|summer|winter|fall|spring|university|student|co-?op|20\d\d|program|junior|senior)$/.test(w));
      const R = norm(opts.resumeText), hit = role.some(w => countForm(R, w) || countForm(R, w.replace(/s$/, '')) || (w.length > 5 && R.includes(' ' + w.slice(0, -2))));
      rows.push({ id: 'title', label: 'Job title', status: hit ? 'ok' : 'warn', job: title, resume: hit ? 'Your resume uses words from this title' : 'None of this title\'s words are in your resume' });
    }
    rows.push({
      id: 'keywords',
      label: `ATS job keywords (${m.matchedCount}/${m.total})`,
      status: m.score >= 70 ? 'ok' : m.score >= 45 ? 'warn' : 'bad',
      job: m.missing.slice(0, 12).join(', ') || '—',
      resume: m.matched.slice(0, 12).join(', ') || '—',
      alsoOk: (m.alsoOk || []).slice(),
      matched: m.matched.slice(),
      missing: m.missing.slice()
    });
    if (opts.hasSummary !== false) rows.push({
      id: 'summary',
      label: 'Summary',
      status: m.score >= 70 ? 'ok' : 'warn',
      job: 'Highlight alignment with this role',
      resume: m.score >= 70 ? 'Summary likely strong enough' : 'Summary may not showcase this job’s keywords'
    });
    return rows;
  }
  function hash(s) { let h = 5381; s = String(s || ''); for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36) + ':' + s.length; }
  // the text the match uses for your resume: the parsed master (if any) + skills + resume text in the profile
  function resumeTextOf(profile, master) {
    const parts = [];
    if (master && Array.isArray(master.blocks)) parts.push(master.blocks.map(b => b.text).join('\n'));
    if (profile) {
      if (profile.resumeText) parts.push(profile.resumeText);
      if (Array.isArray(profile.skills)) parts.push(profile.skills.join(', '));
      if (profile.summary) parts.push(profile.summary);
      (profile.workHistory || []).forEach(j => parts.push([j.title, j.company].concat(j.bullets || []).join('\n')));
      (profile.projects || []).forEach(x => parts.push([x.name, x.description, (x.tech || []).join(', ')].concat(x.bullets || []).join('\n')));
    }
    return parts.join('\n');
  }

  const api = { extract, score, analyze, band, insights, gaps, hash, resumeTextOf, SKILLS };
  JAA.match = Object.assign(JAA.match || {}, { lib: api });
  if (typeof module !== 'undefined') module.exports = api;
})(typeof self !== 'undefined' ? self : this);

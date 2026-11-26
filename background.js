// Service worker: run state, orchestration (Naukri), file/history access, LLM calls.
importScripts('lib/defaults.js', 'lib/db.js');
const JA = self.JA;

const JOB_TIMEOUT_MS = 5 * 60 * 1000;
const LIST_TIMEOUT_MS = 90 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);

// ---------- run state (serialised read-modify-write) ----------
let lock = Promise.resolve();
function withLock(fn) {
  const p = lock.then(fn);
  lock = p.catch(() => {});
  return p;
}
const setRun = (run) => chrome.storage.local.set({ run });
function mutate(fn) {
  return withLock(async () => {
    const run = await JA.getRun();
    if (!run) return null;
    await fn(run);
    await setRun(run);
    return run;
  });
}

async function updateBadge(text) {
  try {
    if (text === undefined) {
      const n = await JA.db.countApplied(JA.today());
      text = n ? String(n) : '';
    }
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });
  } catch (e) { /* ignore */ }
}

// ---------- helpers ----------
const slug = (s) => String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// wfhType codes per third-party docs (unofficial): 0 = office, 2 = remote, 3 = hybrid. Treated as a best-effort
// narrowing only – every job card is ALSO checked against your work modes / locations in JA.skipReason.
const WFH_CODE = { remote: '2', hybrid: '3' };
const REMOTE_LOC_RE = /^(remote|wfh|work from home|anywhere)$/i;

// loc = a city ('' for none); modes = work modes to put in the URL (only hybrid / remote can be expressed)
function naukriSearchUrl(title, loc, profile, modes) {
  const locs = Array.isArray(loc) ? loc : (loc ? [loc] : []);       // several cities = combined (experimental) search
  const titles = Array.isArray(title) ? title : [title];             // several titles = combined (experimental) search
  const path = titles.slice(0, 3).map(slug).join('-') + '-jobs' + (locs.length ? '-in-' + locs.slice(0, 4).map(slug).join('-') : '');
  // several titles use Boolean OR (Naukri's search supports Boolean operators): "python developer" OR "java developer"
  const q = new URLSearchParams({ k: titles.length > 1 ? titles.map((t) => `"${t}"`).join(' OR ') : titles[0] });
  if (locs.length) q.set('l', locs.join(', '));
  const exp = profile.work.totalExp;
  if (exp !== null && exp !== '' && !isNaN(exp)) q.set('experience', String(Math.round(exp)));
  for (const m of modes || []) if (WFH_CODE[m]) q.append('wfhType', WFH_CODE[m]);
  const age = [1, 3, 7, 15, 30].includes(Number(profile.preferences.jobAgeDays)) ? profile.preferences.jobAgeDays : 7;
  q.set('jobAge', String(age));
  return `https://www.naukri.com/${path}?${q.toString()}`;
}

// Work modes (office / hybrid / remote, any combination) x preferred cities.
//  - office or hybrid selected -> one search per city (so the LOCATION filter is real, not a remote search)
//  - remote selected           -> an extra "remote anywhere" search per title
function buildCombos(profile) {
  const p = profile.preferences;
  const modes = { office: p.workModeOffice !== false, hybrid: p.workModeHybrid !== false, remote: p.workModeRemote !== false };
  const cities = p.locations.filter((l) => l && !REMOTE_LOC_RE.test(l.trim()));
  const listedRemote = p.locations.some((l) => REMOTE_LOC_RE.test((l || '').trim())); // old-style "Remote" in the locations list
  const wantRemote = modes.remote || listedRemote;
  const wantOnsite = modes.office || modes.hybrid;
  const all3 = modes.office && modes.hybrid && wantRemote;
  const out = [];
  const fallbacks = {}; // combined URL -> the separate title x city URLs to use if the combined search finds nothing
  const add = (u) => { if (!out.includes(u)) out.push(u); };

  // search mode: 'separate' = one search per title x city (most reliable)
  //              'cities'   = one search per title covering all cities
  //              'all'      = ONE search for all titles and all cities
  const mode = p.naukriSearchMode || 'separate';
  const groups = mode === 'all' ? [p.titles] : p.titles.map((t) => [t]); // titles searched together
  // "office" can't be expressed in the URL; only narrow when office is NOT selected (hybrid and/or remote)
  const urlModes = modes.office || all3 ? [] : [modes.hybrid && 'hybrid'].filter(Boolean);
  const arg = (g) => (g.length === 1 ? g[0] : g);

  for (const g of groups) {
    if (!g.length) continue;
    if (wantOnsite) {
      const individual = [];
      for (const t of g) {
        if (cities.length) for (const c of cities) individual.push(naukriSearchUrl(t, c, profile, urlModes));
        else individual.push(naukriSearchUrl(t, '', profile, wantRemote || modes.office ? [] : urlModes));
      }
      const combineCities = cities.length > 1 && mode !== 'separate';
      const combineTitles = g.length > 1;
      if (combineCities || combineTitles) {
        const u = naukriSearchUrl(arg(g), combineCities ? cities : (cities[0] || ''), profile, cities.length || !(wantRemote || modes.office) ? urlModes : []);
        add(u);
        fallbacks[u] = individual;
        // (cities.length === 1 / 0 with several titles is covered by the same combined URL)
      } else individual.forEach(add);
    }
    if (wantRemote && (cities.length || !wantOnsite)) {
      const u = naukriSearchUrl(arg(g), '', profile, ['remote']);
      add(u);
      if (g.length > 1) fallbacks[u] = g.map((t) => naukriSearchUrl(t, '', profile, ['remote']));
    }
  }
  return { combos: out, fallbacks };
}

function inHours(settings) {
  const h = new Date().getHours();
  const s = Number(settings.hoursStart), e = Number(settings.hoursEnd);
  return h >= s && h < e;
}

function b64(buf) {
  const u8 = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

// Instahyre keeps both the recommended list and the search box (-> "Search Results" tab) on this one page.
// search=true opens the page directly on the Search Results view.
const INSTA_URLS = {
  search: 'https://www.instahyre.com/candidate/opportunities/?company_size=0&job_type=0&search=true',
  opps: 'https://www.instahyre.com/candidate/opportunities/?matching=true'
};

// Filtered search URL. Parameters as seen on Instahyre: company_size, job_type, job_functions, location, search, years.
function instaSearchUrl(profile, settings, loc) {
  const pasted = String(settings.instahyreUrl || '').trim();
  if (pasted) return pasted;
  const q = new URLSearchParams({ company_size: '0', job_type: '0', search: 'true' });
  const exp = profile.work.totalExp;
  if (exp !== null && exp !== '' && !isNaN(exp)) q.set('years', String(Math.round(exp)));
  if (loc && !/remote|wfh|work from home/i.test(loc)) q.set('location', loc);
  return `https://www.instahyre.com/candidate/opportunities/?${q.toString()}`;
}

// ---------- start / stop ----------
async function startRun({ site, tabId, tabUrl }) {
  const [profile, settings] = await Promise.all([JA.getProfile(), JA.getSettings()]);
  const existing = await JA.getRun();
  if (existing && existing.status === 'running') return { error: 'A run is already in progress. Stop it first.' };

  const appliedToday = await JA.db.countApplied(JA.today());
  if (appliedToday >= settings.dailyCap) return { error: `Daily cap (${settings.dailyCap}) already reached.` };
  if (!inHours(settings)) return { error: 'Outside your allowed hours (see Settings).' };

  const run = {
    status: 'running', site, startedAt: Date.now(), reason: '',
    applied: 0, skipped: 0, failed: 0, appliedToday,
    queue: [], busy: false, listTabId: null, jobTabId: null, currentJob: null,
    combos: [], comboIdx: 0, pages: 1, nextHref: null,
    phase: 'listing', listStartedAt: Date.now(), jobStartedAt: 0
  };

  if (site === 'naukri') {
    const isListUrl = tabId && tabUrl && /naukri\.com\/(?!job-listings)[^?#]+-jobs/i.test(tabUrl);
    if (isListUrl) {
      run.listTabId = tabId;
      await setRun(run);
      await chrome.tabs.reload(tabId);
    } else {
      const built = buildCombos(profile);
      run.combos = built.combos;
      run.fallbacks = built.fallbacks;
      if (!run.combos.length) return { error: 'Add at least one preferred job title in Options, or open a Naukri search page and press Start there.' };
      const tab = await chrome.tabs.create({ url: run.combos[0], active: true });
      run.listTabId = tab.id;
      await setRun(run);
    }
    drive();
  } else if (site === 'instahyre') {
    const onSite = tabId && tabUrl && /instahyre\.com\/(search-jobs|candidate\/opportunities)/i.test(tabUrl);
    // (in "use this page" mode the content script just processes whatever tab is open – e.g. Search Results)
    if (onSite) {
      // use exactly the page the user is on (their own search / tab / filters): no reload, no navigation
      run.listTabId = tabId;
      await setRun(run);
      try { await chrome.tabs.sendMessage(tabId, { type: 'RUN_NOW' }); }
      catch (e) {
        // no content script in that tab yet (page opened before the extension was installed/reloaded)
        if (/Receiving end|Could not establish/i.test(String(e && e.message || e))) await chrome.tabs.reload(tabId);
      }
    } else {
      const src = settings.instahyreSource;
      const pasted = String(settings.instahyreUrl || '').trim();
      if (pasted && !/^https:\/\/www\.instahyre\.com\/candidate\/opportunities/i.test(pasted)) {
        return { error: 'The Instahyre URL in Settings must start with https://www.instahyre.com/candidate/opportunities/ (or clear it).' };
      }
      const combos = [];
      if (src === 'search' || src === 'both') {
        // pasted URL: use it for every title. Otherwise one URL per location (filters: years, location).
        const locs = pasted ? [''] : (profile.preferences.locations.length ? profile.preferences.locations : ['']);
        for (const t of profile.preferences.titles) for (const l of locs) combos.push({ kind: 'search', title: t, url: instaSearchUrl(profile, settings, l) });
      }
      if (src === 'opportunities' || src === 'both') combos.push({ kind: 'opps', url: INSTA_URLS.opps });
      if (!combos.length) return { error: 'Add at least one preferred job title in Options (or open an Instahyre page and press Start there).' };
      run.combos = combos;
      const tab = await chrome.tabs.create({ url: combos[0].url, active: true });
      run.listTabId = tab.id;
      await setRun(run);
    }
  } else {
    return { error: 'Unknown site' };
  }
  await updateBadge();
  return { ok: true };
}

async function stopRun(reason) {
  const run = await mutate((r) => {
    if (r.status === 'running') {
      r.status = 'stopped';
      r.reason = reason || 'Stopped';
      r.endedAt = Date.now();
    }
  });
  if (run && run.jobTabId) chrome.tabs.remove(run.jobTabId).catch(() => {});
  await updateBadge();
}

// ---------- Naukri driver loop ----------
let driving = false;
async function drive() {
  if (driving) return;
  driving = true;
  try {
    while (true) {
      const run = await JA.getRun();
      if (!run || run.status !== 'running' || run.site !== 'naukri') break;
      const settings = await JA.getSettings();

      if (run.busy) {
        if (Date.now() - run.jobStartedAt > JOB_TIMEOUT_MS) await finishJob({ status: 'failed', reason: 'timed out' });
        else await sleep(1000);
        continue;
      }
      if (run.appliedToday >= settings.dailyCap) { await stopRun(`Daily cap of ${settings.dailyCap} reached`); break; }
      if (!inHours(settings)) { await stopRun('Outside allowed hours'); break; }

      if (run.phase === 'listing') {
        if (Date.now() - run.listStartedAt > LIST_TIMEOUT_MS) {
          await mutate((r) => { r.phase = 'applying'; r.queue = []; r.nextHref = null; });
        } else await sleep(1000);
        continue;
      }

      // phase === 'applying'
      if (run.queue.length) {
        // never apply twice: re-check history right before opening the job
        const head = run.queue[0];
        if (await JA.db.seen(`naukri:${head.id || head.url}`)) {
          await mutate((r) => { if (r.queue[0] && (r.queue[0].id || r.queue[0].url) === (head.id || head.url)) r.queue.shift(); });
          continue;
        }
        const dmin = Math.min(Number(settings.delayMin) || 5, 25), dmax = Math.min(Math.max(Number(settings.delayMax) || 15, dmin), 25);
        await mutate((r) => { r.busy = true; r.jobStartedAt = Date.now(); r.currentJob = r.queue.shift(); });
        await sleep(rand(dmin, dmax) * 1000);
        const cur = await JA.getRun();
        if (!cur || cur.status !== 'running') break;
        let tab = null, lastErr = '';
        for (let attempt = 0; attempt < 3 && !tab; attempt++) {
          try { tab = await chrome.tabs.create({ url: cur.currentJob.url, active: false }); }
          catch (e) { lastErr = String(e && e.message || e); await sleep(1500); }
        }
        if (tab) await mutate((r) => { r.jobTabId = tab.id; r.jobStartedAt = Date.now(); });
        else await finishJob({ status: 'failed', reason: 'could not open job tab: ' + lastErr });
        continue;
      }

      // queue drained -> next page / next search / done
      const next = await advanceList(run, settings);
      if (!next) break;
    }
  } catch (e) {
    console.error('drive error', e);
  } finally {
    driving = false;
  }
}

async function advanceList(run, settings) {
  let url = null;
  let newCombo = false;
  if (run.nextHref && run.pages < settings.maxPagesPerSearch) {
    url = run.nextHref;
  } else if (run.comboIdx + 1 < run.combos.length) {
    url = run.combos[run.comboIdx + 1];
    newCombo = true;
  }
  if (!url) { await stopRun('Finished all searches'); return false; }
  try {
    await mutate((r) => {
      r.phase = 'listing'; r.listStartedAt = Date.now(); r.nextHref = null;
      if (newCombo) { r.comboIdx++; r.pages = 1; } else r.pages++;
    });
    await chrome.tabs.update(run.listTabId, { url });
    return true;
  } catch (e) {
    await stopRun('Search tab was closed');
    return false;
  }
}

async function record(run, job, status, reason, answers, debug) {
  const rec = {
    key: `${run.site}:${job.id || job.url || job.title}`,
    site: run.site, title: job.title || '', company: job.company || '', location: job.location || '',
    url: job.url || '', status, reason: reason || '', answers: answers || [],
    debug: debug ? String(debug).slice(0, 12000) : '',
    externalUrl: job.externalUrl || '',   // company-site link when the page exposes one
    manualApplied: false,                 // for status "external": the user ticks this after applying themselves
    ts: Date.now(), date: JA.today()
  };
  await JA.db.addHistory(rec);
  return rec;
}

async function finishJob({ status, reason, answers, jobPatch, fatal, debug }) {
  const run0 = await JA.getRun();
  if (!run0) return;
  const job = { ...(run0.currentJob || {}), ...(jobPatch || {}) };
  if (run0.currentJob) await record(run0, job, status, reason, answers, debug);
  const tabId = run0.jobTabId;
  await mutate((r) => {
    r.busy = false; r.jobTabId = null; r.currentJob = null;
    if (status === 'applied') { r.applied++; r.appliedToday++; }
    else if (status === 'failed') r.failed++;
    else r.skipped++;
  });
  if (tabId) chrome.tabs.remove(tabId).catch(() => {});
  await updateBadge();
  if (fatal) await stopRun(reason);
}

// ---------- LLM fallback ----------
async function llmAnswer({ question, options, inputType: type }) {
  const [settings, profile] = await Promise.all([JA.getSettings(), JA.getProfile()]);
  const llm = settings.llm;
  if (!llm.enabled || (!llm.apiKey && !llm.geminiKey)) return null;
  // redacted resume excerpt: no email / phone / links
  const excerpt = String(profile.resume.text || '')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]')
    .replace(/(?:\+?\d[\d\s-]{8,14}\d)/g, '[phone]')
    .replace(/https?:\/\/\S+|(?:www\.)?(?:linkedin|github)\.com\/\S+/gi, '[link]')
    .slice(0, 3500);
  const names = [profile.personal.firstName, profile.personal.lastName].filter((n) => n && n.length > 1);
  const redacted = names.reduce((t, n) => t.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[name]'), excerpt);
  const facts = {
    totalExperienceYears: profile.work.totalExp,
    skillsWithYears: profile.skills.map((s) => ({ skill: s.name, years: s.years === '' || s.years === null || s.years === undefined ? profile.work.totalExp : s.years })),
    education: (profile.education || []).map((e) => ({ degree: e.degree, level: e.level, institute: e.institute, year: e.year, score: e.score })),
    recentRoles: (profile.resume.roles || []).slice(0, 4),
    resumeExcerpt: redacted,
    currentCTC_LPA: profile.work.currentCTC,
    expectedCTC_LPA: profile.work.expectedCTC,
    noticePeriodDays: profile.work.noticePeriodDays,
    willingToRelocate: profile.work.willingToRelocate,
    currentCity: profile.personal.city,
    currentTitle: profile.work.currentTitle,
    currentCompany: profile.work.currentCompany,
    preferredLocations: profile.preferences.locations
  };
  const system =
    'You answer job-application screening questions on behalf of a candidate. Use ONLY the candidate facts provided. ' +
    'Never invent experience, skills, salary or credentials. If the facts do not let you answer truthfully, return answer null and confidence 0. ' +
    'If options are given, the answer MUST be exactly one of the options (or for multi-select, a comma separated list of options). ' +
    'For numeric questions answer with just the number. Reply with JSON only: {"answer": string|null, "confidence": number between 0 and 1}.' +
    (llm.bestEffort !== false
      ? ' If the question asks whether the candidate HAS a specific credential, certificate, document, licence, tool, skill or experience that the facts do not show, ' +
        'the truthful answer is the negative ("No", "0" or "None" – exactly matching an option if options are given): answer that with confidence 0.8 instead of null. ' +
        'Use null only when even a negative answer cannot be derived from the facts (opinions, availability dates, personal details that were not provided).'
      : '');
  const user = `Candidate facts:\n${JSON.stringify(facts)}\n\nQuestion: ${question}\nInput type: ${type}\nOptions: ${options && options.length ? JSON.stringify(options) : 'none (free text)'}`;
  // Providers are tried in order: the selected one first, the other (if it has a key) as the fallback.
  const providers = {
    anthropic: {
      key: llm.apiKey,
      async call() {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': llm.apiKey, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({ model: llm.model || 'claude-haiku-5-5', max_tokens: 200, system, messages: [{ role: 'user', content: user }] })
        });
        if (!res.ok) throw new Error('anthropic ' + res.status);
        const data = await res.json();
        return (data.content || []).map((c) => c.text || '').join('');
      }
    },
    gemini: {
      key: llm.geminiKey,
      async call() {
        const model = encodeURIComponent(llm.geminiModel || 'gemini-2.5-flash');
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': llm.geminiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text: user }] }],
            generationConfig: { temperature: 0, maxOutputTokens: 1024, responseMimeType: 'application/json' }
          })
        });
        if (!res.ok) throw new Error('gemini ' + res.status);
        const data = await res.json();
        const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
        return parts.map((p) => p.text || '').join('');
      }
    }
  };
  const order = [llm.provider === 'gemini' ? 'gemini' : 'anthropic'];
  order.push(order[0] === 'gemini' ? 'anthropic' : 'gemini');

  let best = null, lastErr = '';
  for (const name of order) {
    const p = providers[name];
    if (!p.key) continue;
    try {
      const text = await p.call();
      const m = String(text).match(/\{[\s\S]*\}/);
      if (!m) continue;
      const out = JSON.parse(m[0]);
      if (out.answer === null || out.answer === undefined) continue;
      const r = { answer: String(out.answer), confidence: Number(out.confidence) || 0, provider: name };
      if (r.confidence >= 0.7) return r;       // good enough: stop here
      if (!best || r.confidence > best.confidence) best = r; // low confidence: let the other provider have a go
    } catch (e) {
      lastErr = `${name}: ${e && e.message}`;
      console.warn('[JobAutoApply] LLM provider failed:', name, e && e.message);
    }
  }
  // best = an answer (maybe low-confidence); otherwise report why there is none, so History can show it
  return best || (lastErr ? { error: lastErr } : { answer: null, confidence: 0 });
}

// ---------- files ----------
async function pickFile({ kind, jobTitle }) {
  const metas = (await JA.db.listFiles()).filter((f) => f.kind === kind);
  if (!metas.length) return null;
  const t = (jobTitle || '').toLowerCase();
  let chosen = metas.find((f) => (f.keywords || '').split(',').map((k) => k.trim().toLowerCase()).filter(Boolean).some((k) => t.includes(k)));
  if (!chosen) chosen = metas[0];
  const rec = await JA.db.getFile(chosen.id);
  if (!rec || !rec.blob) return null;
  return { name: rec.name, type: rec.type, b64: b64(await rec.blob.arrayBuffer()) };
}

// ---------- messaging ----------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender).then(sendResponse).catch((e) => { console.error(e); sendResponse({ error: String(e) }); });
  return true;
});

async function handle(msg, sender) {
  const tabId = sender.tab && sender.tab.id;
  switch (msg.type) {
    case 'START': return startRun(msg);
    case 'STOP': await stopRun('Stopped by user'); return { ok: true };

    case 'STATUS': {
      const run = await JA.getRun();
      const settings = await JA.getSettings();
      return { run, appliedToday: await JA.db.countApplied(JA.today()), cap: settings.dailyCap };
    }

    case 'WHOAMI': {
      const run = await JA.getRun();
      if (!run || run.status !== 'running') return { role: null };
      let role = null;
      if (tabId === run.listTabId) role = 'list';
      else if (tabId === run.jobTabId) role = 'job';
      else if (run.busy && !run.jobTabId && run.site === 'naukri') return { role: null, pending: true };
      if (!role) return { role: null };
      const [profile, settings, bank] = await Promise.all([JA.getProfile(), JA.getSettings(), JA.getAnswers()]);
      // never leak the API key into page context
      const safeSettings = { ...settings, llm: { enabled: settings.llm.enabled && !!(settings.llm.apiKey || settings.llm.geminiKey) } };
      return { role, run, profile, settings: safeSettings, bank };
    }

    case 'STATUS_RUN': {
      const run = await JA.getRun();
      return { status: run ? run.status : 'idle' };
    }

    case 'QUEUE_JOBS': {
      const fresh = [];
      for (const j of msg.jobs || []) if (!(await JA.db.seen(`naukri:${j.id || j.url}`))) fresh.push(j);
      // jobs rejected by your filters are logged too (status "filtered") so you can see exactly what was removed and why
      const runNow = await JA.getRun();
      if (runNow && tabId === runNow.listTabId) {
        for (const rj of (msg.rejected || []).slice(0, 80)) {
          const key = `naukri:${rj.id || rj.url}`;
          if (!(await JA.db.has(key))) await record(runNow, rj, 'filtered', rj.reason, []);
        }
      }
      await mutate((r) => {
        if (tabId !== r.listTabId) return;
        // experimental combined-cities search found nothing -> fall back to one search per city
        const fb = r.fallbacks && r.fallbacks[r.combos[r.comboIdx]];
        if (fb && msg.total === 0 && r.pages === 1) {
          r.combos.splice(r.comboIdx + 1, 0, ...fb);
          delete r.fallbacks[r.combos[r.comboIdx]];
        }
        const have = new Set(r.queue.map((q) => q.id || q.url));
        if (r.currentJob) have.add(r.currentJob.id || r.currentJob.url);
        for (const j of fresh) {
          const k = j.id || j.url;
          if (have.has(k)) continue;
          have.add(k); // also dedupes repeats inside the same page
          r.queue.push(j);
        }
        r.nextHref = msg.nextHref || null;
        r.phase = 'applying';
      });
      drive();
      return { ok: true, queued: fresh.length };
    }

    case 'JOB_RESULT': {
      const run = await JA.getRun();
      if (!run) return {};
      if (tabId === run.jobTabId) {
        await finishJob(msg);
        return { ok: true };
      }
      // Passive sites (Instahyre): just log and report whether to continue.
      const job = msg.job || {};
      // a job your filters reject is logged once, not on every run
      const already = msg.status === 'filtered' && (await JA.db.has(`${run.site}:${job.id || job.url || job.title}`));
      if (!already) await record(run, job, msg.status, msg.reason, msg.answers, msg.debug);
      const settings = await JA.getSettings();
      const updated = await mutate((r) => {
        if (msg.status === 'applied') { r.applied++; r.appliedToday++; }
        else if (msg.status === 'failed') r.failed++;
        else r.skipped++;
      });
      await updateBadge();
      const stop = updated && updated.appliedToday >= settings.dailyCap;
      if (stop) await stopRun(`Daily cap of ${settings.dailyCap} reached`);
      return { stop: !!stop };
    }

    case 'HAS_APPLIED': return { seen: await JA.db.seen(msg.key) };
    case 'DONE': {
      const run = await JA.getRun();
      if (run && msg.debug) await record(run, { id: 'diag:' + Date.now(), title: 'Instahyre page diagnostics' }, 'failed', msg.reason || '', [], msg.debug);
      await stopRun(msg.reason || 'Finished');
      return { ok: true };
    }

    // Instahyre: one preferred-title search (or the opportunities page) is finished -> go to the next one
    case 'COMBO_DONE': {
      const run0 = await JA.getRun();
      if (!run0 || run0.status !== 'running' || tabId !== run0.listTabId || msg.idx !== run0.comboIdx) return { ok: false };
      if (msg.debug) {
        const c = run0.combos[run0.comboIdx] || {};
        await record(run0, { id: 'diag:' + Date.now(), title: `Instahyre ${c.kind === 'opps' ? 'opportunities' : 'search "' + (c.title || '') + '"'}` }, 'failed', msg.reason || '', [], msg.debug);
      }
      const nextIdx = run0.comboIdx + 1;
      if (nextIdx >= run0.combos.length) { await stopRun('Finished all Instahyre searches'); return { ok: true }; }
      await mutate((r) => { r.comboIdx = nextIdx; });
      try { await chrome.tabs.update(run0.listTabId, { url: run0.combos[nextIdx].url || INSTA_URLS[run0.combos[nextIdx].kind] }); }
      catch (e) { await stopRun('Instahyre tab was closed'); }
      return { ok: true };
    }

    case 'GET_FILE': return pickFile(msg);
    case 'LLM': return llmAnswer(msg);

    case 'SAVE_ANSWER': {
      const bank = await JA.getAnswers();
      const q = String(msg.q || '').trim().slice(0, 300);
      if (!q) return {};
      const i = bank.findIndex((b) => b.q.toLowerCase() === q.toLowerCase());
      if (i >= 0) bank[i] = { ...bank[i], a: msg.a, source: 'user' };
      else bank.push({ q, a: msg.a, source: 'user' });
      await chrome.storage.local.set({ answers: bank });
      return { ok: true };
    }

    case 'NEED_ATTENTION': {
      if (tabId) {
        try {
          await chrome.tabs.update(tabId, { active: true });
          if (sender.tab.windowId) await chrome.windows.update(sender.tab.windowId, { focused: true });
        } catch (e) { /* ignore */ }
      }
      await chrome.action.setBadgeText({ text: '?' });
      await chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
      return { ok: true };
    }
    case 'ATTENTION_DONE': await updateBadge(); return { ok: true };
  }
  return {};
}

// ---------- lifecycle ----------
chrome.runtime.onInstalled.addListener((details) => {
  chrome.alarms.create('watchdog', { periodInMinutes: 1 });
  // first install: open the guide so the user knows where to start
  if (details && details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('guide.html') });
});
chrome.runtime.onStartup.addListener(async () => {
  chrome.alarms.create('watchdog', { periodInMinutes: 1 });
  const run = await JA.getRun();
  if (run && run.status === 'running') await stopRun('Browser restarted');
  updateBadge();
});
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== 'watchdog') return;
  const run = await JA.getRun();
  if (run && run.status === 'running' && run.site === 'naukri') drive();
});
chrome.tabs.onRemoved.addListener(async (id) => {
  const run = await JA.getRun();
  if (!run || run.status !== 'running') return;
  if (id === run.listTabId) await stopRun('Search tab was closed');
  else if (id === run.jobTabId && run.busy) await finishJob({ status: 'failed', reason: 'job tab closed' });
});

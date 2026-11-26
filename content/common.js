// Shared DOM + matching helpers for content scripts.
(function () {
  const JA = (self.JA = self.JA || {});

  JA.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  JA.rand = (a, b) => a + Math.random() * (b - a);
  JA.humanDelay = (min = 400, max = 1300) => JA.sleep(JA.rand(min, max));

  JA.norm = (s) =>
    String(s == null ? '' : s)
      .toLowerCase()
      .replace(/[^a-z0-9+#.\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  JA.$ = (sel, root = document) => root.querySelector(sel);
  JA.$$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  JA.text = (el) => ((el && (el.innerText || el.textContent)) || '').trim();
  JA.visible = (el) => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length) && getComputedStyle(el).visibility !== 'hidden';

  JA.waitFor = async (fn, timeout = 8000, interval = 250) => {
    const t = Date.now();
    while (Date.now() - t < timeout) {
      try { const v = fn(); if (v) return v; } catch (e) { /* retry */ }
      await JA.sleep(interval);
    }
    return null;
  };

  JA.findByText = (sel, re, root = document) =>
    JA.$$(sel, root).find((e) => JA.visible(e) && re.test(JA.text(e)));

  JA.click = (el) => {
    if (!el) return;
    try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
    for (const t of ['mouseover', 'mousedown', 'mouseup']) {
      el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window }));
    }
    el.click();
  };

  // Set a value in a way React/Angular/Vue controlled inputs notice.
  JA.setValue = (el, v) => {
    v = String(v);
    if (el.isContentEditable) {
      el.focus();
      document.execCommand('selectAll', false, null);
      const ok = document.execCommand('insertText', false, v);
      if (!ok || !el.textContent) el.textContent = v;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: v, inputType: 'insertText' }));
      return;
    }
    const proto =
      el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype :
      el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    el.focus();
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  };

  JA.send = (msg) =>
    new Promise((res) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; res(r); });
      } catch (e) { res(undefined); }
    });

  JA.makeFile = (rec) => {
    const bin = atob(rec.b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new File([arr], rec.name, { type: rec.type || 'application/pdf' });
  };
  JA.attachFile = (input, file) => {
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  // Compact, privacy-light DOM dump (tags, key attributes, short text) for debugging failed runs.
  JA.snapshot = (root, max = 5000) => {
    if (!root) return '';
    const SKIP = new Set(['SCRIPT', 'STYLE', 'SVG', 'PATH', 'IMG', 'NOSCRIPT', 'LINK', 'META']);
    let out = '';
    const walk = (n, depth) => {
      if (out.length > max || depth > 14) return;
      if (n.nodeType === 3) { const t = n.textContent.replace(/\s+/g, ' ').trim(); if (t) out += t.slice(0, 120); return; }
      if (n.nodeType !== 1 || SKIP.has(n.tagName.toUpperCase())) return;
      const attrs = ['id', 'class', 'role', 'type', 'name', 'contenteditable', 'aria-label', 'placeholder']
        .map((a) => (n.getAttribute(a) ? ` ${a}="${String(n.getAttribute(a)).slice(0, 90)}"` : '')).join('');
      const tag = n.tagName.toLowerCase();
      out += `<${tag}${attrs}${n.offsetWidth || n.offsetHeight ? '' : ' hidden'}>`;
      for (const c of n.childNodes) walk(c, depth + 1);
      out += `</${tag}>`;
    };
    walk(root, 0);
    return out.slice(0, max);
  };

  // ---------- job filtering ----------
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  JA.hasWord = (text, k) => {
    const w = JA.norm(k);
    if (!w) return false;
    return new RegExp('(^|\\s)' + esc(w) + '(\\s|$)').test(JA.norm(text));
  };

  // "3-6 Yrs" -> [3,6]; "5+ years" -> [5,99]; "2 yrs" -> [2,2]
  JA.parseExp = (s) => {
    s = String(s || '').toLowerCase();
    let m = s.match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)/);
    if (m) return [parseFloat(m[1]), parseFloat(m[2])];
    m = s.match(/(\d+(?:\.\d+)?)\s*(\+)?\s*(?:yrs?|years?)/);
    if (m) return [parseFloat(m[1]), m[2] ? 99 : parseFloat(m[1])];
    return null;
  };

  // ---------- title similarity ----------
  const PHRASES = [
    [/\bfull[\s-]?stack\b/g, 'fullstack'], [/\bfront[\s-]?end\b/g, 'frontend'], [/\bback[\s-]?end\b/g, 'backend'],
    [/\bmachine learning\b/g, 'ml'], [/\bartificial intelligence\b/g, 'ai'], [/\bdata scien(ce|tist)\b/g, 'datascience'],
    [/\b(dot ?net|\.net)\b/g, 'dotnet'], [/\bnode[\s.]?js\b/g, 'nodejs'], [/\breact[\s.]?js\b/g, 'react'],
    [/\bgenerative ai\b/g, 'genai'], [/\bsoftware development engineer in test\b/g, 'sdet']
  ];
  const SYN = { developer: 'dev', developers: 'dev', engineer: 'dev', engineers: 'dev', programmer: 'dev', sde: 'dev', swe: 'dev', dev: 'dev', js: 'javascript', golang: 'go', k8s: 'kubernetes' };
  const LEVEL = new Set(['senior', 'sr', 'junior', 'jr', 'lead', 'associate', 'staff', 'principal', 'i', 'ii', 'iii', 'iv', 'head', 'chief', 'urgent', 'hiring', 'opening', 'immediate', 'required', 'wanted']);
  const GENERIC = new Set(['dev', 'software', 'the', 'and', 'of', 'for', 'in', 'with', 'at', 'a', 'an', 'to', 'we', 'are', 'is', 'remote', 'hybrid', 'work', 'from', 'home', 'wfh']);

  function titleTokens(t) {
    let s = ' ' + String(t || '').toLowerCase() + ' ';
    for (const [re, to] of PHRASES) s = s.replace(re, to);
    return new Set(s.replace(/[^a-z0-9+#\s]/g, ' ').split(/\s+/).filter(Boolean).map((x) => SYN[x] || x).filter((x) => !LEVEL.has(x)));
  }

  // Words that are too common to judge a job by.
  const COMMON = new Set(['web', 'application', 'applications', 'platform', 'product', 'system', 'systems', 'cloud', 'mobile', 'data', 'tech', 'technology', 'technical', 'solutions', 'services', 'team', 'full', 'stack', 'immediate', 'joiner', 'joiners', 'openings', 'fresher', 'freshers', 'experienced', 'professional', 'executive', 'analyst', 'consultant', 'specialist', 'manager', 'architect', 'designer', 'tester', 'qa', 'intern', 'trainee', 'support', 'operations', 'engineering', 'development', 'programmer', 'new', 'job', 'jobs', 'position', 'role']);

  // Job-title words that nothing in the user's profile (skills, resume, preferred titles, current role) mentions.
  // Catches "Articulate Storyline Software Developer || SCORM" slipping past a generic preferred title like "Software Developer".
  JA.unknownTitleWords = (title, profile) => {
    const known = new Set();
    const add = (s) => titleTokens(s).forEach((t) => known.add(t));
    (profile.skills || []).forEach((s) => add(String(s.name || '').replace(/,/g, ' ')));
    (profile.preferences.titles || []).forEach(add);
    add(profile.work.currentTitle || '');
    String((profile.resume && profile.resume.text) || '').toLowerCase().replace(/[^a-z0-9+#\s]/g, ' ').split(/\s+/).forEach((w) => { if (w) known.add(SYN[w] || w); });
    if (known.size < 15) return []; // not enough profile information to judge
    return [...titleTokens(title)].filter((t) => !GENERIC.has(t) && !COMMON.has(t) && t.length >= 3 && !/^\d+$/.test(t) && !known.has(t));
  };

  // 0..1 – how well a job title matches the closest preferred title.
  JA.titleScore = (jobTitle, prefTitles) => {
    const jt = titleTokens(jobTitle);
    const jobKeys = new Set([...jt].filter((x) => !GENERIC.has(x)));
    let best = 0;
    for (const pref of prefTitles) {
      const pt = titleTokens(pref);
      const prefKeys = new Set([...pt].filter((x) => !GENERIC.has(x)));
      let s;
      if (!prefKeys.size) { // preferred title is purely generic (e.g. "Software Developer")
        const all = [...pt]; s = all.length ? all.filter((x) => jt.has(x)).length / all.length : 1;
      } else {
        const hit = [...prefKeys].filter((x) => jobKeys.has(x)).length / prefKeys.size;
        s = hit === 0 && jobKeys.size === 0 ? 0.5 : hit; // a generic job title ("Software Developer") is a neutral match
      }
      best = Math.max(best, s);
    }
    return best;
  };

  // ---------- location / work mode ----------
  const CITY_GROUPS = [
    ['bengaluru', 'bangalore'], ['gurgaon', 'gurugram'], ['mumbai', 'navi mumbai', 'thane', 'bombay'],
    ['delhi', 'new delhi', 'delhi ncr', 'ncr'], ['noida', 'greater noida'], ['hyderabad', 'secunderabad'],
    ['pune', 'pimpri chinchwad'], ['chennai', 'madras'], ['kolkata', 'calcutta'], ['kochi', 'cochin'],
    ['thiruvananthapuram', 'trivandrum'], ['mysuru', 'mysore'], ['vadodara', 'baroda']
  ];
  const FOREIGN_RE = /\b(bahrain|dubai|abu dhabi|sharjah|uae|united arab emirates|saudi|saudi arabia|riyadh|jeddah|qatar|doha|kuwait|oman|muscat|singapore|malaysia|kuala lumpur|usa|united states|new york|san francisco|seattle|texas|california|uk|united kingdom|london|germany|berlin|netherlands|amsterdam|canada|toronto|australia|sydney|melbourne|new zealand|philippines|manila|indonesia|jakarta|thailand|bangkok|vietnam|hong kong|japan|tokyo|china|ireland|dublin|france|paris|switzerland|zurich|sweden|poland|nigeria|kenya|south africa|egypt)\b/i;

  // 'remote' | 'hybrid' | 'office' from a job card's location text ("Hybrid - Bengaluru", "Remote", "Pune, Mumbai")
  JA.jobMode = (locText) => {
    const t = String(locText || '').toLowerCase();
    if (/remote|work from home|\bwfh\b/.test(t)) return 'remote';
    if (/hybrid/.test(t)) return 'hybrid';
    return 'office';
  };

  // does a job's location text mention any of the user's cities (aliases like Bangalore = Bengaluru handled)?
  JA.locationMatches = (locText, cities) => {
    const t = JA.norm(locText);
    return cities.some((c) => {
      const key = JA.norm(c);
      const group = CITY_GROUPS.find((g) => g.includes(key)) || [key];
      return group.some((alias) => JA.hasWord(t, alias));
    });
  };

  // ---------- experience mentioned inside a job description ----------
  const OPTIONAL_RE = /preferred|good to have|nice to have|\ba plus\b|is a plus|desirable|added advantage|advantageous|bonus|optional|plus point/i;
  const EXP_WORD = /experience|\bexp\b|expertise|hands[- ]on|years of (work|industry|professional)|work(ed|ing)? (as|in|with)/i;
  const COMPANY_BRAG = /\b(we|our|us|company|organi[sz]ation|firm|clients?|customers?|leader|founded|established)\b/i;
  const CANDIDATE_WORD = /\b(you|your|candidate|applicant|should|must|require[ds]?|requirement|looking for|need|minimum|at least|ideal)\b/i;

  // Finds "3+ years", "5-8 yrs", "minimum 8 years" ... that are REQUIREMENTS (not nice-to-haves, not company boasting).
  // Returns [{ min, max, plus, text }]
  JA.jdExperience = (text) => {
    const src = String(text || '');
    const out = [];
    const re = /(\d{1,2}(?:\.\d)?)\s*(\+|plus)?\s*(?:(?:-|–|—|to)\s*(\d{1,2}(?:\.\d)?)\s*(\+|plus)?)?\s*(?:years?|yrs?)\b/gi;
    let m;
    while ((m = re.exec(src))) {
      const a = parseFloat(m[1]), b = m[3] ? parseFloat(m[3]) : null;
      if (!(a >= 0) || a > 30 || (b !== null && (b > 40 || b < a))) continue;
      const before = src.slice(0, m.index), after = src.slice(m.index + m[0].length);
      const bm = before.match(/[\s\S]*(?:[\n•|;]|\.\s)/);
      const ae = after.search(/[\n•|;]|\.\s/);
      const sentence = (before.slice(bm ? bm[0].length : 0) + m[0] + after.slice(0, ae < 0 ? after.length : ae)).replace(/\s+/g, ' ').trim().slice(0, 300);
      if (/(up to|upto|max(imum)?( of)?|less than|under|below|within|not more than)\s*$/i.test(before.slice(-25))) continue; // an upper limit, not a requirement
      if (OPTIONAL_RE.test(sentence)) continue;
      if (!EXP_WORD.test(sentence)) continue;
      if (COMPANY_BRAG.test(sentence) && !CANDIDATE_WORD.test(sentence)) continue;
      out.push({ min: a, max: b, plus: !!(m[2] || m[4]), text: sentence.slice(0, 90) });
    }
    return out;
  };

  // Reason string if the description demands more experience than the user has (+ tolerance), else null.
  JA.jdExperienceReason = (text, profile) => {
    const total = Number(profile.work.totalExp);
    if (profile.work.totalExp === null || profile.work.totalExp === '' || isNaN(total)) return null;
    const tol = Number(profile.preferences.expTolerance) || 0;
    const worst = JA.jdExperience(text).filter((s) => s.min - tol > total).sort((x, y) => y.min - x.min)[0];
    return worst ? `description asks for ${worst.min}${worst.plus || worst.max === null ? '+' : '-' + worst.max} yrs ("${worst.text}") – you have ${total}` : null;
  };

  // Returns a reason string if the job should be skipped, else null.
  JA.skipReason = (job, profile) => {
    const p = profile.preferences, w = profile.work;
    const title = job.title || '';
    // work mode + location (from the job card text; skipped when the card gave no location)
    const loc = job.location || '';
    if (loc) {
      const mode = JA.jobMode(loc);
      const wanted = [p.workModeOffice !== false && 'office', p.workModeHybrid !== false && 'hybrid', p.workModeRemote !== false && 'remote'].filter(Boolean);
      if (wanted.length && !wanted.includes(mode)) return `work mode "${mode}" is not selected (${loc})`;
      const cities = p.locations.filter((l) => l && !/^(remote|wfh|work from home|anywhere)$/i.test(l.trim()));
      const inYourCity = cities.length > 0 && JA.locationMatches(loc, cities); // multi-city listing that includes one of yours
      if (p.skipOutsideIndia && FOREIGN_RE.test(loc) && !inYourCity && !p.locations.some((l) => FOREIGN_RE.test(l))) return `located outside India (${loc})`;
      if (mode !== 'remote' && cities.length && !JA.locationMatches(loc, cities)) return `location not in your list (${loc})`;
    }
    const minTitle = Number(p.titleMatchMin) || 0;
    if (minTitle > 0 && p.titles.length && title) {
      if (JA.titleScore(title, p.titles) < minTitle) return 'title not similar to your preferred titles';
      const unknown = JA.unknownTitleWords(title, profile);
      if (unknown.length >= 2) return `title is about things not in your profile (${unknown.slice(0, 4).join(', ')})`;
    }
    for (const k of p.excludeKeywords) if (JA.hasWord(title, k)) return 'excluded keyword in title: ' + k;
    for (const k of p.excludeDescKeywords) if (job.desc && JA.hasWord(job.desc, k)) return 'excluded keyword in description: ' + k;
    for (const c of p.excludeCompanies) if (c && JA.norm(job.company).includes(JA.norm(c))) return 'excluded company: ' + c;
    if (p.includeKeywords.length && !p.includeKeywords.some((k) => JA.hasWord(title, k))) return 'title lacks include keywords';
    const exp = JA.parseExp(job.exp);
    if (exp && w.totalExp !== null && w.totalExp !== '' && !isNaN(w.totalExp)) {
      const tol = Number(p.expTolerance) || 0;
      if (w.totalExp < exp[0] - tol) return `needs more experience (${job.exp})`;
      if (exp[1] < 99 && w.totalExp > exp[1] + tol + 2) return `experience above range (${job.exp})`;
    }
    if (p.jdExperienceCheck && job.desc) {
      const r = JA.jdExperienceReason(job.desc, profile);
      if (r) return r;
    }
    return null;
  };
})();

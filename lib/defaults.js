// Shared defaults + storage helpers. Classic script (works in service worker via
// importScripts, in content scripts, and in extension pages).
(function () {
  const JA = (self.JA = self.JA || {});

  JA.DEFAULT_PROFILE = {
    personal: {
      firstName: '', lastName: '', email: '', phone: '', city: '',
      linkedin: '', github: '', portfolio: ''
    },
    work: {
      totalExp: null,          // years
      currentCTC: null,        // LPA (lakhs per annum)
      expectedCTC: null,       // LPA
      noticePeriodDays: 30,
      willingToRelocate: true,
      currentCompany: '',
      currentTitle: ''
    },
    // name may hold comma-separated aliases, e.g. "JavaScript, JS"
    skills: [],                // [{ name, years }]
    preferences: {
      titles: [],              // search titles
      locations: [],           // cities to search/accept (office & hybrid jobs must be in one of these)
      workModeOffice: true,    // which work modes to apply to (any combination)
      workModeHybrid: true,
      workModeRemote: true,    // remote jobs are accepted from any city
      skipOutsideIndia: true,  // skip jobs located abroad (Bahrain, Dubai, Singapore, ...)
      naukriSearchMode: 'separate', // 'separate' (one search per title x city) | 'cities' (all cities per title) | 'all' (one search for everything)
      includeKeywords: [],     // job title must contain one of these (optional)
      excludeKeywords: [],     // reject if in job title
      excludeDescKeywords: [], // reject if in job description
      excludeCompanies: [],
      titleMatchMin: 0.5,      // 0 = off; 0.5 loose .. 1 strict: how close a job title must be to your preferred titles
      expTolerance: 1,         // years of slack on the job's experience range
      jdExperienceCheck: true, // also read the job description: skip if it asks for more years than you have
      jobAgeDays: 7
    },
    coverLetter: '',           // template: {company} {role} {name}
    // [{ degree, level: 'phd'|'master'|'bachelor'|'diploma'|'12th'|'10th', institute, year, score }]
    education: [],
    // Extracted from your resume (see Options > Resumes). text is used locally by the answer
    // engine; a redacted excerpt is sent to the AI fallback only if you enable it.
    resume: { text: '', roles: [], companies: [], source: '', extractedAt: null }
  };

  JA.DEFAULT_SETTINGS = {
    dailyCap: 30,
    delayMin: 6,               // seconds between applications
    delayMax: 18,
    hoursStart: 0,
    hoursEnd: 24,
    reviewMode: false,         // confirm each job before applying
    dryRun: false,             // run every filter but never click Apply; shows what WOULD be applied to
    unknownSkillPolicy: 'ask', // 'ask' | 'zero'
    askTimeoutSec: 120,
    maxPagesPerSearch: 5,
    instahyreUrl: '',          // optional: your own filtered Instahyre search URL, used as-is for every title
    instahyreSource: 'search', // 'search' = Jobs tab, one search per preferred title | 'both' | 'opportunities' = recommended only
    // provider = which one is tried first; the other is used as the fallback when it has a key
    // bestEffort: for "do you have <credential/skill>" questions your profile doesn't show, the AI answers No/0 instead of giving up
    llm: { enabled: false, provider: 'anthropic', apiKey: '', model: 'claude-haiku-5-5', geminiKey: '', geminiModel: 'gemini-2.5-flash', bestEffort: true }
  };

  const deep = (def, v) => {
    if (Array.isArray(def)) return Array.isArray(v) ? v : def;
    if (def && typeof def === 'object') {
      const o = {};
      for (const k in def) o[k] = deep(def[k], v && v[k]);
      return o;
    }
    return v === undefined ? def : v;
  };

  JA.getProfile = async () => deep(JA.DEFAULT_PROFILE, (await chrome.storage.local.get('profile')).profile);
  JA.getSettings = async () => deep(JA.DEFAULT_SETTINGS, (await chrome.storage.local.get('settings')).settings);
  JA.getAnswers = async () => (await chrome.storage.local.get('answers')).answers || [];
  JA.getRun = async () => (await chrome.storage.local.get('run')).run || null;
  JA.today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local time
})();

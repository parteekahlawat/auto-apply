// Resume text extraction (PDF via bundled pdf.js, DOCX via built-in unzip, TXT) and heuristic parsing.
// Runs in the options page only. Everything is local – nothing is uploaded.
(function () {
  const JA = (self.JA = self.JA || {});
  const norm = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9+#.\s]/g, ' ').replace(/\s+/g, ' ').trim();

  // ---------------------------------------------------------------- text extraction
  async function pdfText(buf) {
    if (!self.pdfjsLib) throw new Error('pdf.js is not loaded');
    pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/vendor/pdf.worker.min.js');
    const doc = await pdfjsLib.getDocument({ data: buf }).promise;
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      let out = '', lastY = null;
      for (const it of content.items) {
        const y = it.transform ? it.transform[5] : 0;
        if (lastY !== null && Math.abs(y - lastY) > 3) out += '\n';
        else if (out && !out.endsWith(' ') && !out.endsWith('\n') && it.str && !it.str.startsWith(' ')) out += ' ';
        out += it.str;
        if (it.hasEOL) out += '\n';
        lastY = y;
      }
      pages.push(out);
    }
    return pages.join('\n');
  }

  async function inflateRaw(u8) {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([u8]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function docxText(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Not a valid .docx file');
    const entries = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    for (let n = 0; n < entries; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + elen + clen;
      if (name !== 'word/document.xml') continue;
      const lnl = dv.getUint16(lho + 26, true), lel = dv.getUint16(lho + 28, true);
      const start = lho + 30 + lnl + lel;
      const raw = u8.subarray(start, start + csize);
      const xml = dec.decode(method === 8 ? await inflateRaw(raw) : raw);
      return xml
        .replace(/<\/w:p>/g, '\n').replace(/<w:tab\/>/g, '\t').replace(/<w:br[^>]*\/>/g, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
    }
    throw new Error('word/document.xml not found in .docx');
  }

  async function extractText(file) {
    const name = (file.name || '').toLowerCase();
    const buf = await file.arrayBuffer();
    if (name.endsWith('.pdf') || file.type === 'application/pdf') return pdfText(buf);
    if (name.endsWith('.docx')) return docxText(buf);
    if (name.endsWith('.txt')) return new TextDecoder().decode(buf);
    throw new Error('Unsupported file type. Use PDF, DOCX or TXT (old .doc files are not supported – paste the text instead).');
  }

  // ---------------------------------------------------------------- skill dictionary
  // [canonical, ...aliases]
  const SKILLS = [
    ['Python'], ['Java'], ['JavaScript', 'JS', 'ECMAScript'], ['TypeScript', 'TS'], ['C++', 'CPP'], ['C#', 'CSharp'],
    ['C Programming', 'C Language'], ['Golang', 'Go Lang'], ['Rust'], ['Kotlin'], ['Swift'], ['PHP'], ['Ruby'], ['Scala'],
    ['R Programming'], ['SQL'], ['PL/SQL', 'PLSQL'], ['Bash', 'Shell Scripting', 'Shell'], ['Perl'], ['MATLAB'], ['Dart'],
    ['React', 'ReactJS', 'React.js'], ['Angular', 'AngularJS'], ['Vue', 'Vue.js', 'VueJS'], ['Next.js', 'NextJS'],
    ['Node.js', 'NodeJS', 'Node'], ['Express', 'Express.js', 'ExpressJS'], ['Redux'], ['jQuery'], ['HTML', 'HTML5'], ['CSS', 'CSS3'],
    ['Tailwind', 'Tailwind CSS'], ['Bootstrap'], ['Sass', 'SCSS'], ['Webpack'],
    ['Django'], ['Flask'], ['FastAPI'], ['Spring Boot', 'Spring', 'Spring Framework'], ['Hibernate'], ['.NET', 'dotnet', 'ASP.NET', '.NET Core'],
    ['Laravel'], ['Ruby on Rails', 'Rails'], ['REST API', 'REST', 'RESTful', 'RESTful API'], ['GraphQL'], ['gRPC'], ['Microservices'],
    ['MySQL'], ['PostgreSQL', 'Postgres'], ['MongoDB', 'Mongo'], ['Redis'], ['Oracle', 'Oracle DB'], ['SQL Server', 'MSSQL'], ['SQLite'],
    ['Elasticsearch', 'Elastic Search'], ['Cassandra'], ['DynamoDB'], ['Kafka', 'Apache Kafka'], ['RabbitMQ'], ['Spark', 'PySpark', 'Apache Spark'],
    ['Hadoop'], ['Airflow'], ['Pandas'], ['NumPy'], ['Tableau'], ['Power BI', 'PowerBI'], ['Excel', 'MS Excel'], ['Snowflake'], ['BigQuery'],
    ['Data Structures', 'DSA'], ['Algorithms'], ['OOP', 'Object Oriented Programming', 'OOPS'], ['System Design'], ['Design Patterns'],
    ['Machine Learning', 'ML'], ['Deep Learning'], ['NLP', 'Natural Language Processing'], ['Computer Vision'], ['TensorFlow'], ['PyTorch'],
    ['scikit-learn', 'sklearn'], ['OpenCV'], ['LLM', 'LLMs', 'Large Language Models'], ['Generative AI', 'GenAI'], ['LangChain'], ['Data Science'], ['Data Analysis'],
    ['AWS', 'Amazon Web Services'], ['Azure', 'Microsoft Azure'], ['GCP', 'Google Cloud'], ['Docker'], ['Kubernetes', 'K8s'], ['Terraform'],
    ['Jenkins'], ['Git'], ['GitHub Actions'], ['GitLab CI'], ['CI/CD', 'CICD'], ['Linux'], ['Unix'], ['Ansible'], ['Prometheus'], ['Grafana'], ['DevOps'], ['Nginx'],
    ['Android'], ['iOS'], ['Flutter'], ['React Native'], ['Selenium'], ['JUnit'], ['Pytest'], ['Cypress'], ['Postman'], ['Jest'],
    ['Agile'], ['Scrum'], ['Jira'], ['Figma'], ['Embedded Systems', 'Embedded C'], ['RTOS'], ['Verilog'], ['VHDL'], ['Arduino'], ['Raspberry Pi'],
    ['SAP'], ['Salesforce'], ['ServiceNow'], ['Power Automate'], ['Blockchain'], ['Solidity'], ['Cyber Security', 'Cybersecurity'], ['Networking'],
    ['Unity'], ['Unreal Engine'], ['Manual Testing'], ['Automation Testing'], ['API Testing'], ['ETL'], ['Data Warehousing'], ['Power Apps']
  ];

  // ---------------------------------------------------------------- helpers
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
  const MON = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  const PRESENT = '(?:present|current|till date|till now|to date|now|ongoing|today)';
  const DATE = `(?:${MON}\\.?,?\\s*'?\\d{2,4}|\\d{1,2}[/-]\\d{4}|\\d{4})`;
  const RANGE_RE = new RegExp(`(${DATE})\\s*(?:-|–|—|to|until)\\s*(${DATE}|${PRESENT})`, 'gi');

  const cleanForMatch = (t) => ' ' + norm(String(t).replace(/\.(?=\s|$)/g, ' ')) + ' ';

  function toMonthIndex(s, isEnd) {
    s = String(s).toLowerCase().trim();
    if (new RegExp('^' + PRESENT + '$').test(s)) { const d = new Date(); return d.getFullYear() * 12 + d.getMonth(); }
    let m = s.match(new RegExp(`^(${MON})\\.?,?\\s*'?(\\d{2,4})$`, 'i'));
    if (m) {
      let y = parseInt(m[2], 10); if (y < 100) y += y > 50 ? 1900 : 2000;
      return y * 12 + MONTHS[m[1].slice(0, 3).toLowerCase()];
    }
    m = s.match(/^(\d{1,2})[/-](\d{4})$/);
    if (m) return parseInt(m[2], 10) * 12 + Math.min(11, Math.max(0, parseInt(m[1], 10) - 1));
    m = s.match(/^(\d{4})$/);
    if (m) return parseInt(m[1], 10) * 12 + 5; // year only -> mid-year
    return null;
  }

  function mergeIntervals(iv) {
    const s = iv.filter((x) => x[1] > x[0]).sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const x of s) {
      if (out.length && x[0] <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], x[1]);
      else out.push([x[0], x[1]]);
    }
    return out;
  }
  const monthsOf = (iv) => mergeIntervals(iv).reduce((a, x) => a + (x[1] - x[0]), 0);
  const round05 = (m) => Math.round((m / 12) * 2) / 2;
  const round1 = (m) => Math.round((m / 12) * 10) / 10;

  // split into sections by heading lines
  const HEADINGS = [
    ['experience', /^(professional |work |employment |relevant )?(experience|history)|^employment|^work history|^career/i],
    ['education', /^(education|academic|qualification|scholastic)/i],
    ['skills', /^(technical |key |core |it )?skills|^technologies|^tech stack|^competenc/i],
    ['projects', /^(academic |personal |key )?projects?/i],
    ['certifications', /^(certifications?|courses|licenses|training)/i],
    ['summary', /^(professional )?(summary|profile|objective|about)/i],
    ['other', /^(achievements?|awards?|hobbies|interests|languages|personal (details|information)|declaration|references?|extra[- ]?curricular|publications?)/i]
  ];
  function splitSections(text) {
    const lines = text.split('\n');
    const sections = { header: [] };
    let cur = 'header';
    for (const raw of lines) {
      const l = raw.trim();
      let matched = null;
      if (l && l.length <= 40) {
        const bare = l.replace(/[:\-–_|•]+$/g, '').trim();
        for (const [key, re] of HEADINGS) if (re.test(bare) && bare.split(/\s+/).length <= 5) { matched = key; break; }
      }
      if (matched) { cur = matched; (sections[cur] = sections[cur] || []); continue; }
      (sections[cur] = sections[cur] || []).push(raw);
    }
    return sections;
  }

  const TITLE_RE = /\b(engineer|developer|analyst|manager|consultant|lead|architect|designer|intern|scientist|administrator|specialist|associate|executive|officer|tester|qa|sde|programmer|trainee|director|head|researcher|coordinator|technician|support)\b/i;
  const COMPANY_RE = /\b(pvt|ltd|limited|inc|llc|llp|technologies|technology|solutions|systems|labs|corp|corporation|software|services|consulting|infotech|infosystems|softech|group|bank|university|institute)\b/i;

  // ---------------------------------------------------------------- parser
  function parse(rawText) {
    const text = String(rawText || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/ /g, ' ');
    const out = {
      contact: {}, totalExp: null, current: { title: '', company: '' },
      skills: [], education: [], roles: [], companies: [], textLength: text.length
    };
    if (!text.trim()) return out;

    // ---- contact
    const email = text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/);
    if (email) out.contact.email = email[0];
    const phone = text.match(/(?:\+?91[\s-]?)?\(?([6-9]\d{4})\)?[\s-]?(\d{5})\b/) || text.match(/\+?\d[\d\s-]{9,14}\d/);
    if (phone) out.contact.phone = phone[0].replace(/\s+/g, ' ').trim();
    const li = text.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[\w%-]+/i);
    if (li) out.contact.linkedin = /^https?:/i.test(li[0]) ? li[0] : 'https://' + li[0];
    const gh = text.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[\w-]+/i);
    if (gh) out.contact.github = /^https?:/i.test(gh[0]) ? gh[0] : 'https://' + gh[0];

    const firstLines = text.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 6);
    const nameLine = firstLines.find((l) => /^[A-Za-z][A-Za-z.' -]{2,40}$/.test(l) && l.split(/\s+/).length >= 2 && l.split(/\s+/).length <= 4 && !TITLE_RE.test(l) && !/resume|curriculum|vitae/i.test(l));
    if (nameLine) {
      const parts = nameLine.replace(/\s+/g, ' ').split(' ');
      out.contact.firstName = parts[0];
      out.contact.lastName = parts.slice(1).join(' ');
    }
    const head = text.slice(0, 700).toLowerCase();
    const CITIES = ['bengaluru', 'bangalore', 'hyderabad', 'pune', 'mumbai', 'navi mumbai', 'thane', 'delhi', 'new delhi', 'gurgaon', 'gurugram', 'noida', 'chennai', 'kolkata', 'ahmedabad', 'kochi', 'cochin', 'coimbatore', 'jaipur', 'indore', 'thiruvananthapuram', 'trivandrum', 'chandigarh', 'nagpur', 'vadodara', 'lucknow', 'bhubaneswar', 'mysore', 'mysuru', 'mangalore', 'visakhapatnam', 'surat', 'nashik'];
    const city = CITIES.find((c) => new RegExp('\\b' + c + '\\b').test(head));
    if (city) out.contact.city = city === 'bengaluru' ? 'Bengaluru' : city.replace(/\b\w/g, (ch) => ch.toUpperCase());

    // ---- sections
    const sections = splitSections(text);
    const expLines = sections.experience || null;
    const expText = expLines ? expLines.join('\n') : text.replace((sections.education || []).join('\n'), '');

    // ---- work date ranges (experience section only)
    const ranges = [];
    let m;
    RANGE_RE.lastIndex = 0;
    while ((m = RANGE_RE.exec(expText))) {
      const a = toMonthIndex(m[1]), b = toMonthIndex(m[2]);
      if (a === null || b === null) continue;
      if (b < a || b - a > 12 * 45) continue;
      ranges.push({ start: a, end: b, idxStart: m.index, idxEnd: m.index + m[0].length });
    }
    // ignore ranges that are plainly not employment (e.g. before age 16 – cannot know) - keep as is.

    // blocks of text per range
    const blocks = ranges.map((r, i) => {
      const next = ranges[i + 1];
      let blk = expText.slice(r.idxEnd, next ? next.idxStart : undefined);
      if (next) { const ls = blk.split('\n'); blk = ls.slice(0, Math.max(0, ls.length - 2)).join('\n'); }
      return blk;
    });

    // total experience
    const iv = ranges.map((r) => [r.start, r.end]);
    if (iv.length) out.totalExp = round1(monthsOf(iv));
    if (!out.totalExp) {
      const t = text.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)\s*(?:of)?\s*(?:professional |total |overall |work |industry |relevant )?experience/i);
      if (t) out.totalExp = parseFloat(t[1]);
    }

    // roles (title / company from lines around each range)
    const expAllLines = expText.split('\n');
    ranges.slice(0, 6).forEach((r, i) => {
      const upto = expText.slice(0, r.idxStart);
      const lineNo = upto.split('\n').length - 1;
      const sameLine = (expAllLines[lineNo] || '').replace(RANGE_RE, ' ').replace(/[|•·,–-]+/g, ' | ');
      const cand = [sameLine, expAllLines[lineNo - 1], expAllLines[lineNo - 2], expAllLines[lineNo + 1]]
        .flatMap((l) => String(l || '').split('|'))
        .map((s) => s.trim()).filter((s) => s && s.length <= 90);
      const title = cand.find((s) => TITLE_RE.test(s)) || '';
      const company = cand.find((s) => s !== title && COMPANY_RE.test(s)) || cand.find((s) => s !== title && !TITLE_RE.test(s) && /^[A-Za-z0-9&.' -]+$/.test(s)) || '';
      const fmt = (mi) => { const y = Math.floor(mi / 12), mo = mi % 12; return `${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][mo]} ${y}`; };
      const now = new Date().getFullYear() * 12 + new Date().getMonth();
      out.roles.push({ title, company, start: fmt(r.start), end: r.end >= now - 0 ? 'Present' : fmt(r.end), years: round1(r.end - r.start) });
      if (company && !out.companies.includes(company)) out.companies.push(company);
    });
    if (out.roles[0]) {
      // most recent role = the one with the latest end date
      let best = 0;
      ranges.slice(0, 6).forEach((r, i) => { if (r.end > ranges[best].end) best = i; });
      out.current = { title: out.roles[best].title, company: out.roles[best].company };
    }

    // ---- skills
    const full = cleanForMatch(text);
    const blockClean = blocks.map(cleanForMatch);
    for (const entry of SKILLS) {
      const names = entry.map((n) => norm(n)).filter(Boolean);
      const hasIn = (hay) => names.some((n) => hay.includes(' ' + n + ' '));
      if (!hasIn(full)) continue;
      let mentions = 0;
      for (const n of names) { let from = 0, idx; while ((idx = full.indexOf(' ' + n + ' ', from)) >= 0) { mentions++; from = idx + n.length + 1; } }
      const skillIv = [];
      blockClean.forEach((b, i) => { if (hasIn(b)) skillIv.push([ranges[i].start, ranges[i].end]); });
      const roleMonths = monthsOf(skillIv);
      out.skills.push({
        name: entry[0], aliases: entry.slice(1),
        years: roleMonths ? Math.max(0.5, round05(roleMonths)) : null,
        source: roleMonths ? 'roles' : 'listed', mentions
      });
    }
    out.skills.sort((a, b) => (b.years || 0) - (a.years || 0) || b.mentions - a.mentions);

    // ---- education
    const eduText = (sections.education && sections.education.length ? sections.education : text.split('\n')).join('\n');
    const eduLines = eduText.split('\n').map((s) => s.trim()).filter(Boolean);
    const LEVELS = [
      ['phd', /\b(ph\.?\s?d|doctorate|doctor of philosophy)\b/i],
      ['master', /\b(m\.?\s?tech|m\.?\s?e\b|master'?s?(?: of| in)?|m\.?\s?sc\b|m\.?\s?c\.?\s?a\b|mba|pgdm|m\.?\s?com|m\.?\s?s\b|post[- ]?graduat)/i],
      ['bachelor', /\b(b\.?\s?tech|b\.?\s?e\b|bachelor'?s?(?: of| in)?|b\.?\s?sc\b|b\.?\s?c\.?\s?a\b|bca|b\.?\s?com|bba|b\.?\s?a\b|b\.?\s?arch|undergraduate)/i],
      ['diploma', /\bdiploma|polytechnic\b/i],
      ['12th', /\b(12th|xii|hsc|higher secondary|intermediate|senior secondary|class 12)\b/i],
      ['10th', /\b(10th|x\b|ssc|sslc|matriculation|secondary school|class 10)\b/i]
    ];
    const INST_RE = /\b(university|institute|college|school|iit|nit|iiit|bits|academy|vidyalaya|polytechnic)\b/i;
    const seen = new Set();
    eduLines.forEach((line, i) => {
      for (const [level, re] of LEVELS) {
        if (!re.test(line)) continue;
        const ctx3 = [line, eduLines[i + 1], eduLines[i - 1]].filter(Boolean);
        // year / score: prefer this entry's own line; fall back to the next line only if that line is not another entry
        const nextL = eduLines[i + 1] || '';
        const nextIsEntry = LEVELS.some(([, r]) => r.test(nextL));
        const yearsOf = (s) => s.match(/\b(?:19|20)\d{2}\b/g) || [];
        const ys = yearsOf(line).length ? yearsOf(line) : (nextIsEntry ? [] : yearsOf(nextL));
        const yearM = ys.length ? [null, ys[ys.length - 1]] : null;
        const SCORE = /(?<![\d.])(\d(?:\.\d{1,2})?)\s*\/\s*10\b|cgpa\s*[:-]?\s*(\d(?:\.\d{1,2})?)|(?<![\d.])(\d(?:\.\d{1,2})?)\s*cgpa|(?<![\d.])(\d{2}(?:\.\d{1,2})?)\s*%/i;
        const scoreRaw = line.match(SCORE) || (nextIsEntry ? null : nextL.match(SCORE));
        const scoreM = scoreRaw ? { val: scoreRaw[1] || scoreRaw[2] || scoreRaw[3] || scoreRaw[4], pct: !!scoreRaw[4] } : null;
        // split "Class XII (HSC) - Some College - 2015 - 92%" style lines into parts, strip years/scores
        const segs = (l) => String(l || '').split(/\s+[-–—]\s+|\s*\|\s*/);
        const tidy = (s) => String(s || '')
          .replace(/\b(?:19|20)\d{2}\s*(?:[-–—]|to)\s*(?:(?:19|20)\d{2}|present)\b/gi, '')
          .replace(/\b(?:19|20)\d{2}\b/g, '')
          .replace(/cgpa\s*[:-]?\s*\d(?:\.\d+)?(?:\s*\/\s*10)?|(?<![\d.])\d(?:\.\d+)?\s*cgpa|(?<![\d.])\d(?:\.\d+)?\s*\/\s*10\b|(?<![\d.])\d{2}(?:\.\d+)?\s*%/gi, '')
          .replace(/\s+/g, ' ').replace(/^[\s,|–—-]+|[\s,|–—-]+$/g, '');
        const degSeg = segs(line).find((s) => re.test(s)) || line;
        const instLine = ctx3.find((l) => INST_RE.test(l)) || '';
        const instSeg = segs(instLine).find((s) => INST_RE.test(s)) || '';
        const inst = instSeg === degSeg ? '' : tidy(instSeg);
        const key = level + '|' + (yearM ? yearM[1] : '') + '|' + line.slice(0, 30);
        if (seen.has(key)) break;
        seen.add(key);
        out.education.push({
          degree: tidy(degSeg).slice(0, 110), level,
          institute: inst.slice(0, 110),
          year: yearM ? yearM[1] : '',
          score: scoreM ? scoreM.val + (scoreM.pct ? '%' : '') : ''
        });
        break;
      }
    });
    const rank = { phd: 6, master: 5, bachelor: 4, diploma: 3, '12th': 2, '10th': 1 };
    out.education.sort((a, b) => rank[b.level] - rank[a.level]);
    out.education = out.education.slice(0, 5);

    return out;
  }

  // Merge parsed data into a profile object (mutates). overwrite=false only fills blanks.
  function applyToProfile(profile, parsed, { overwrite = false, source = '', text = '', skillNames = null } = {}) {
    const blank = (v) => v === null || v === undefined || v === '';
    const put = (obj, key, val) => { if (!blank(val) && (overwrite || blank(obj[key]))) obj[key] = val; };
    for (const k of ['firstName', 'lastName', 'email', 'phone', 'city', 'linkedin', 'github']) put(profile.personal, k, parsed.contact[k]);
    put(profile.work, 'totalExp', parsed.totalExp);
    put(profile.work, 'currentTitle', parsed.current.title);
    put(profile.work, 'currentCompany', parsed.current.company);

    const aliasSet = (name) => String(name).split(',').map((s) => norm(s)).filter(Boolean);
    let added = 0, updated = 0;
    for (const s of parsed.skills) {
      if (skillNames && !skillNames.includes(s.name)) continue;
      const mine = new Set([norm(s.name), ...s.aliases.map(norm)]);
      const existing = profile.skills.find((e) => aliasSet(e.name).some((a) => mine.has(a)));
      if (existing) {
        if (overwrite && s.years !== null) { existing.years = s.years; updated++; }
      } else {
        // skills only *listed* on the resume (no dated job) default to the total experience
        const dflt = parsed.totalExp !== null && parsed.totalExp !== undefined ? parsed.totalExp : (blank(profile.work.totalExp) ? '' : profile.work.totalExp);
        profile.skills.push({ name: [s.name, ...s.aliases].join(', '), years: s.years === null ? dflt : s.years });
        added++;
      }
    }

    if (parsed.education.length && (overwrite || !profile.education.length)) profile.education = parsed.education;
    else {
      for (const e of parsed.education) {
        if (!profile.education.some((x) => norm(x.degree) === norm(e.degree))) profile.education.push(e);
      }
    }
    profile.resume = {
      text: String(text || '').slice(0, 15000),
      roles: parsed.roles, companies: parsed.companies, source, extractedAt: Date.now()
    };
    return { added, updated };
  }

  JA.resume = { extractText, parse, applyToProfile };
})();

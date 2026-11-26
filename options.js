const JA = self.JA;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

let profile, settings, answers;

const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o, p, v) {
  const ks = p.split('.');
  let a = o;
  for (const k of ks.slice(0, -1)) a = a[k] = a[k] || {};
  a[ks[ks.length - 1]] = v;
}

function writeControl(el, v) {
  if (el.type === 'checkbox') el.checked = !!v;
  else if (el.dataset.type === 'lines') el.value = (v || []).join('\n');
  else el.value = v === null || v === undefined ? '' : v;
}
function readControl(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.dataset.type === 'lines') return el.value.split('\n').map((s) => s.trim()).filter(Boolean);
  if (el.type === 'number') return el.value === '' ? null : Number(el.value);
  if (el.tagName === 'SELECT' && /^\d+$/.test(el.value) && el.dataset.path.endsWith('jobAgeDays')) return Number(el.value);
  return el.value;
}

// ---------- tabs ----------
$$('#tabs button').forEach((b) =>
  b.addEventListener('click', () => {
    $$('#tabs button').forEach((x) => x.classList.toggle('active', x === b));
    $$('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
    if (b.dataset.tab === 'history') renderHistory();
    if (b.dataset.tab === 'files') renderFiles();
  })
);

// ---------- skills ----------
function renderSkills() {
  const box = $('#skills');
  box.innerHTML = '';
  profile.skills.forEach((s, i) => {
    const row = document.createElement('div');
    row.className = 'skillrow';
    const name = Object.assign(document.createElement('input'), { value: s.name, placeholder: 'Skill (aliases: JavaScript, JS)' });
    const years = Object.assign(document.createElement('input'), { type: 'number', min: 0, step: 0.5, value: s.years === null || s.years === undefined ? '' : s.years, placeholder: profile.work.totalExp !== null && profile.work.totalExp !== '' ? `${profile.work.totalExp} (total)` : 'years?' });
    years.className = years.value === '' ? 'unknown' : '';
    const del = Object.assign(document.createElement('button'), { type: 'button', textContent: '×' });
    name.oninput = () => (profile.skills[i].name = name.value);
    years.oninput = () => {
      profile.skills[i].years = years.value === '' ? '' : Number(years.value);
      years.className = years.value === '' ? 'unknown' : '';
    };
    del.onclick = () => { profile.skills.splice(i, 1); renderSkills(); };
    row.append(name, years, del);
    box.append(row);
  });
}
$('#addSkill').onclick = () => { profile.skills.push({ name: '', years: 0 }); renderSkills(); };

// ---------- education ----------
const LEVELS = [['phd', 'PhD'], ['master', "Master's"], ['bachelor', "Bachelor's"], ['diploma', 'Diploma'], ['12th', '12th'], ['10th', '10th']];
function renderEducation() {
  const box = $('#education');
  box.innerHTML = '';
  profile.education.forEach((e, i) => {
    const row = document.createElement('div');
    row.className = 'edurow';
    const level = document.createElement('select');
    LEVELS.forEach(([v, t]) => level.append(Object.assign(document.createElement('option'), { value: v, textContent: t, selected: e.level === v })));
    const mk = (key, ph) => {
      const inp = Object.assign(document.createElement('input'), { value: e[key] || '', placeholder: ph });
      inp.oninput = () => (profile.education[i][key] = inp.value);
      return inp;
    };
    level.onchange = () => (profile.education[i].level = level.value);
    const del = Object.assign(document.createElement('button'), { type: 'button', textContent: '×' });
    del.onclick = () => { profile.education.splice(i, 1); renderEducation(); };
    row.append(level, mk('degree', 'Degree, e.g. B.Tech in Computer Science'), mk('institute', 'College / university'), mk('year', 'Year'), mk('score', 'CGPA / %'), del);
    box.append(row);
  });
}
$('#addEdu').onclick = () => { profile.education.push({ degree: '', level: 'bachelor', institute: '', year: '', score: '' }); renderEducation(); };

// ---------- answers bank ----------
function renderAnswers() {
  const tb = $('#ansTable tbody');
  tb.innerHTML = '';
  answers.forEach((a, i) => {
    const tr = document.createElement('tr');
    const q = Object.assign(document.createElement('input'), { value: a.q, placeholder: 'Question text' });
    const ans = Object.assign(document.createElement('input'), { value: a.a, placeholder: 'Answer' });
    q.oninput = () => (answers[i].q = q.value);
    ans.oninput = () => (answers[i].a = ans.value);
    const del = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Delete' });
    del.onclick = () => { answers.splice(i, 1); renderAnswers(); };
    [q, ans, del].forEach((c) => { const td = document.createElement('td'); td.append(c); tr.append(td); });
    tb.append(tr);
  });
}
$('#addAns').onclick = () => { answers.push({ q: '', a: '', source: 'user' }); renderAnswers(); };

// ---------- files ----------
const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB');
async function renderFiles() {
  const files = await JA.db.listFiles();
  const pick = $('#resumePick');
  pick.innerHTML = '';
  const resumes = files.filter((f) => f.kind === 'resume');
  if (!resumes.length) pick.append(Object.assign(document.createElement('option'), { value: '', textContent: '(no stored resume)' }));
  resumes.forEach((f) => pick.append(Object.assign(document.createElement('option'), { value: f.id, textContent: `${f.label} (${f.name})` })));
  const tb = $('#fileTable tbody');
  tb.innerHTML = '';
  for (const f of files) {
    const tr = document.createElement('tr');
    [f.label, f.kind === 'cover' ? 'Cover letter' : 'Resume', f.keywords || '', f.name, fmtSize(f.size)].forEach((t) => {
      const td = document.createElement('td'); td.textContent = t; tr.append(td);
    });
    const td = document.createElement('td');
    const del = Object.assign(document.createElement('button'), { textContent: 'Delete' });
    del.onclick = async () => { await JA.db.deleteFile(f.id); renderFiles(); };
    td.append(del); tr.append(td);
    tb.append(tr);
  }
}
$('#addFile').onclick = async () => {
  const file = $('#fileInput').files[0];
  if (!file) return alert('Choose a file first.');
  await JA.db.putFile({
    id: 'f' + Date.now(),
    label: $('#fileLabel').value || file.name,
    kind: $('#fileKind').value,
    keywords: $('#fileKeywords').value,
    name: file.name, type: file.type || 'application/pdf', size: file.size,
    blob: file
  });
  $('#fileInput').value = ''; $('#fileLabel').value = ''; $('#fileKeywords').value = '';
  renderFiles();
};

// ---------- resume intelligence ----------
let parsed = null, parsedText = '', parsedSource = '';

function foundRow(label, value) {
  const d = document.createElement('div');
  const b = Object.assign(document.createElement('b'), { textContent: label });
  d.append(b, document.createTextNode(value === null || value === undefined || value === '' ? '—' : String(value)));
  return d;
}

function renderResumeResult() {
  const c = parsed.contact, box = $('#resumeSummary');
  box.innerHTML = '';
  box.append(
    foundRow('Name', `${c.firstName || ''} ${c.lastName || ''}`.trim()),
    foundRow('Email / phone', [c.email, c.phone].filter(Boolean).join('  /  ')),
    foundRow('City', c.city),
    foundRow('Total experience', parsed.totalExp !== null ? parsed.totalExp + ' years (from job dates)' : null),
    foundRow('Current role', [parsed.current.title, parsed.current.company].filter(Boolean).join(' @ ')),
    foundRow('Recent roles', parsed.roles.map((r) => `${r.title || '?'} @ ${r.company || '?'} (${r.start}–${r.end})`).join('  •  ')),
    foundRow('Education', parsed.education.map((e) => `${e.degree}${e.year ? ' (' + e.year + ')' : ''}`).join('  •  '))
  );
  const tb = $('#resSkills tbody');
  tb.innerHTML = '';
  parsed.skills.forEach((s, i) => {
    const tr = document.createElement('tr');
    const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: true });
    const yrs = Object.assign(document.createElement('input'), { type: 'number', min: 0, step: 0.5, value: s.years === null ? '' : s.years, placeholder: parsed.totalExp !== null ? String(parsed.totalExp) : 'years?' });
    yrs.style.width = '90px';
    yrs.oninput = () => (parsed.skills[i].years = yrs.value === '' ? null : Number(yrs.value));
    cb.onchange = () => (parsed.skills[i]._skip = !cb.checked);
    const basis = document.createElement('span');
    basis.textContent = s.source === 'roles'
      ? `from your job dates (mentioned ${s.mentions}×)`
      : `listed only – defaults to your total experience${parsed.totalExp !== null ? ' (' + parsed.totalExp + ' yrs)' : ''}`;
    if (s.source !== 'roles') basis.className = 'amber';
    [cb, document.createTextNode(s.name), yrs, basis].forEach((n) => { const td = document.createElement('td'); td.append(n); tr.append(td); });
    tb.append(tr);
  });
  $('#resumeResult').hidden = false;
}

$('#analyzeBtn').onclick = async () => {
  const msg = $('#analyzeMsg');
  msg.textContent = 'Reading…';
  try {
    let text = '', source = '';
    const nowFile = $('#resumeFileNow').files[0];
    const pasted = $('#resumePaste').value.trim();
    if (nowFile) { text = await JA.resume.extractText(nowFile); source = nowFile.name; }
    else if (pasted) { text = pasted; source = 'pasted text'; }
    else {
      const id = $('#resumePick').value;
      if (!id) { msg.textContent = 'Upload a resume above, pick a file, or paste text.'; return; }
      const rec = await JA.db.getFile(id);
      text = await JA.resume.extractText(new File([rec.blob], rec.name, { type: rec.type }));
      source = rec.name;
    }
    if (text.trim().length < 80) { msg.textContent = 'Could not read text (scanned image?). Paste the resume text instead.'; return; }
    parsed = JA.resume.parse(text);
    parsedText = text; parsedSource = source;
    renderResumeResult();
    msg.textContent = `Read ${text.length.toLocaleString()} characters from ${source}.`;
  } catch (e) {
    msg.textContent = 'Could not analyse: ' + e.message;
  }
};

$('#applyResume').onclick = async () => {
  if (!parsed) return;
  collect(); // keep any unsaved edits in the form
  const names = parsed.skills.filter((s) => !s._skip).map((s) => s.name);
  const r = JA.resume.applyToProfile(profile, parsed, { overwrite: $('#resumeOverwrite').checked, source: parsedSource, text: parsedText, skillNames: names });
  bind(); renderSkills(); renderEducation();
  await save();
  flash(`Applied & saved: ${r.added} skills added${r.updated ? ', ' + r.updated + ' updated' : ''}. Review them on the Profile tab.`);
  $$('#tabs button').find((b) => b.dataset.tab === 'profile').click();
};

// ---------- history ----------
const csvCell = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
// Jobs that apply on the company's own website: the user applies there and ticks "I applied".
// (older rows were stored as "skipped" with this reason, so they are recognised too)
const isExternal = (r) => r.status === 'external' || /applies on (the )?company website/i.test(r.reason || '');
const statusLabel = (r) => (isExternal(r) ? (r.manualApplied ? 'external · applied by me' : 'external · to do') : r.status);
const statusClass = (r) => (isExternal(r) ? (r.manualApplied ? 'st-external-done' : 'st-external') : 'st-' + r.status);
function matchFilter(r, want) {
  if (want === 'all') return true;
  if (want === 'external-all') return isExternal(r);
  if (want === 'external-todo') return isExternal(r) && !r.manualApplied;
  if (want === 'external-done') return isExternal(r) && !!r.manualApplied;
  return r.status === want && !isExternal(r);
}

async function renderHistory() {
  const rows = (await JA.db.listHistory()).sort((a, b) => b.ts - a.ts);
  const counts = { applied: 0, dryrun: 0, filtered: 0, skipped: 0, failed: 0, extTodo: 0, extDone: 0 };
  rows.forEach((r) => {
    if (isExternal(r)) r.manualApplied ? counts.extDone++ : counts.extTodo++;
    else counts[r.status] = (counts[r.status] || 0) + 1;
  });
  $('#histSummary').textContent = `${rows.length} records – applied ${counts.applied}, external: ${counts.extTodo} to do / ${counts.extDone} done by me, would-apply (dry run) ${counts.dryrun}, filtered out ${counts.filtered}, skipped ${counts.skipped}, failed ${counts.failed}`;
  const tb = $('#histTable tbody');
  tb.innerHTML = '';
  const want = $('#histFilter').value;
  rows.filter((r) => matchFilter(r, want)).slice(0, 500).forEach((r) => {
    const tr = document.createElement('tr');
    const ans = (r.answers || []).map((a) => `${a.q} → ${a.a}`).join(' | ');
    const cells = [new Date(r.ts).toLocaleString(), r.site, r.title, r.company, statusLabel(r), [r.reason, ans].filter(Boolean).join(' — ')];
    cells.forEach((c, i) => {
      const td = document.createElement('td');
      if (i === 2 && r.url) {
        const a = Object.assign(document.createElement('a'), { href: r.url, target: '_blank', textContent: c || '(untitled)' });
        td.append(a);
      } else td.textContent = c;
      if (i === 4) td.className = statusClass(r);
      if (i === 5 && r.debug) {
        const b = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Copy debug', title: 'Copy a page snapshot to paste when reporting a problem' });
        b.style.marginLeft = '8px';
        b.onclick = async () => { await navigator.clipboard.writeText(`${r.reason}\n${r.url}\n\n${r.debug}`); b.textContent = 'Copied ✓'; };
        td.append(b);
      }
      tr.append(td);
    });

    // "My action" column: external-link jobs get an "I applied" tick box and an Open link
    const act = document.createElement('td');
    if (isExternal(r)) {
      const open = Object.assign(document.createElement('a'), { href: r.externalUrl || r.url, target: '_blank', rel: 'noopener', textContent: 'Open ↗' });
      open.style.marginRight = '12px';
      const lab = document.createElement('label');
      lab.className = 'check';
      lab.style.display = 'inline-flex';
      const cb = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !!r.manualApplied });
      cb.onchange = async () => {
        await JA.db.updateHistory(r.id, { manualApplied: cb.checked, manualAppliedAt: cb.checked ? Date.now() : null });
        renderHistory();
      };
      lab.append(cb, document.createTextNode(' I applied'));
      act.append(open, lab);
    }
    tr.append(act);
    tb.append(tr);
  });
}
$('#histFilter').onchange = renderHistory;
$('#csvBtn').onclick = async () => {
  const rows = (await JA.db.listHistory()).sort((a, b) => a.ts - b.ts);
  const head = ['time', 'site', 'title', 'company', 'location', 'url', 'status', 'reason', 'answers', 'external_url', 'applied_manually'];
  const lines = [head.join(',')].concat(rows.map((r) =>
    [new Date(r.ts).toISOString(), r.site, r.title, r.company, r.location, r.url, statusLabel(r), r.reason, (r.answers || []).map((a) => `${a.q} => ${a.a}`).join(' | '), r.externalUrl || '', isExternal(r) ? (r.manualApplied ? 'yes' : 'no') : ''].map(csvCell).join(',')));
  download('applications.csv', lines.join('\n'), 'text/csv');
};
$('#retryBtn').onclick = async () => {
  const rows = await JA.db.listHistory();
  for (const r of rows) if (r.status === 'failed') await JA.db.deleteHistory(r.id);
  renderHistory();
};
$('#clearHist').onclick = async () => {
  if (confirm('Delete all application history? Already-applied jobs may be applied to again.')) { await JA.db.clearHistory(); renderHistory(); }
};

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- backup ----------
$('#exportBtn').onclick = async () => {
  collect();
  const data = { profile, settings: { ...settings, llm: { ...settings.llm, apiKey: '', geminiKey: '' } }, answers, history: await JA.db.listHistory() };
  download('job-auto-apply-backup.json', JSON.stringify(data, null, 2), 'application/json');
};
$('#importInput').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    await chrome.storage.local.set({ profile: d.profile, settings: d.settings, answers: d.answers || [] });
    await JA.db.clearHistory();
    for (const r of d.history || []) { delete r.id; await JA.db.addHistory(r); }
    await load();
    flash('Backup imported (re-enter your API key if you use the AI fallback).');
  } catch (err) { alert('Invalid backup file: ' + err.message); }
};
$('#wipeBtn').onclick = async () => {
  if (!confirm('Delete ALL data (profile, settings, answers, files, history)? This cannot be undone.')) return;
  await chrome.storage.local.clear();
  await JA.db.clearHistory();
  await JA.db.clearFiles();
  await load();
  flash('All data deleted.');
};

// ---------- load / save ----------
function bind() {
  $$('[data-path]').forEach((el) => {
    const [root, ...rest] = el.dataset.path.split('.');
    writeControl(el, getPath(root === 'profile' ? profile : settings, rest.join('.')));
  });
}
function collect() {
  $$('[data-path]').forEach((el) => {
    const [root, ...rest] = el.dataset.path.split('.');
    setPath(root === 'profile' ? profile : settings, rest.join('.'), readControl(el));
  });
}
function flash(msg) {
  $('#saveMsg').textContent = msg;
  setTimeout(() => ($('#saveMsg').textContent = ''), 3500);
}

async function save() {
  collect();
  const cleanSkills = profile.skills.filter((s) => s.name.trim());
  const cleanEdu = profile.education.filter((e) => (e.degree || '').trim());
  await chrome.storage.local.set({
    profile: { ...profile, skills: cleanSkills, education: cleanEdu },
    settings,
    answers: answers.filter((a) => a.q.trim() && String(a.a).trim())
  });
  profile.skills = cleanSkills;
  profile.education = cleanEdu;
  renderSkills();
  renderEducation();
  renderSetup();
}
$('#saveBtn').onclick = async () => { await save(); flash('Saved ✓'); };

// ---------- setup checklist (top of the Profile tab) ----------
async function renderSetup() {
  if (!profile) return;
  collect(); // reflect unsaved edits
  let files = [];
  try { files = await JA.db.listFiles(); } catch (e) { /* storage unavailable: show the checklist without the file steps */ }
  const p = profile, pr = p.preferences;
  const has = (v) => v !== null && v !== undefined && v !== '';
  const items = [
    ['Name and email', has(p.personal.firstName) && has(p.personal.email), 'profile'],
    ['Total experience', has(p.work.totalExp), 'profile'],
    ['Expected CTC & notice period', has(p.work.expectedCTC) && has(p.work.noticePeriodDays), 'profile'],
    ['Skills added', p.skills.length > 0, 'profile'],
    ['Preferred job titles', pr.titles.length > 0, 'prefs'],
    ['Preferred cities', pr.locations.length > 0, 'prefs'],
    ['Resume uploaded', files.some((f) => f.kind === 'resume'), 'files'],
    ['Resume analysed (skills, education)', !!(p.resume && p.resume.extractedAt), 'files'],
    ['AI fallback key (optional)', !!(settings.llm.enabled && (settings.llm.apiKey || settings.llm.geminiKey)), 'settings']
  ];
  const done = items.filter((i) => i[1]).length;
  const box = $('#setup');
  box.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'head';
  const t = Object.assign(document.createElement('span'), { className: 'eyebrow', textContent: `Setup progress · ${done}/${items.length}` });
  const g = Object.assign(document.createElement('a'), { href: 'guide.html', target: '_blank', rel: 'noopener', textContent: 'Open guide' });
  g.style.cssText = 'font-size:12px;font-weight:600';
  head.append(t, g);
  const bar = document.createElement('div');
  bar.className = 'bar';
  const fill = document.createElement('i');
  fill.style.width = Math.round((done / items.length) * 100) + '%';
  bar.append(fill);
  const ul = document.createElement('ul');
  items.forEach(([label, ok, tab]) => {
    const li = document.createElement('li');
    if (ok) li.className = 'done';
    li.append(document.createTextNode(label));
    if (!ok && tab !== 'profile') {
      const a = Object.assign(document.createElement('a'), { href: '#', textContent: 'Set up' });
      a.onclick = (e) => { e.preventDefault(); $$('#tabs button').find((b) => b.dataset.tab === tab).click(); };
      li.append(a);
    }
    ul.append(li);
  });
  box.append(head, bar, ul);
}
let setupTimer;
document.addEventListener('input', () => { clearTimeout(setupTimer); setupTimer = setTimeout(renderSetup, 500); });

async function load() {
  profile = await JA.getProfile();
  settings = await JA.getSettings();
  answers = await JA.getAnswers();
  bind();
  renderSkills();
  renderEducation();
  renderAnswers();
  renderFiles();
  renderSetup();
}
load();

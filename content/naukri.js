// Naukri adapter. Two roles, decided by the background worker via WHOAMI:
//   list: scrape a search-results page, filter, hand jobs to the queue
//   job : open one job page, click Apply, answer the chatbot questions, report result
// NOTE: Naukri changes its markup often. All selectors live in SEL below; text-based
// fallbacks are used wherever possible.
(async function () {
  const JA = self.JA;
  if (window.__jaNaukri) return;
  window.__jaNaukri = true;

  let ctx;
  for (let i = 0; i < 4; i++) {
    ctx = await JA.send({ type: 'WHOAMI' });
    if (!ctx || !ctx.pending) break;
    await JA.sleep(700);
  }
  if (!ctx || !ctx.role || ctx.run.site !== 'naukri') return;

  JA.ui.badge(ctx.role === 'list' ? 'Auto-apply: scanning jobs…' : 'Auto-apply: applying…');

  const SEL = {
    cards: '.srp-jobtuple-wrapper, .cust-job-tuple, article.jobTuple',
    cardTitle: 'a.title',
    cardCompany: 'a.comp-name, .comp-name, .subTitle',
    cardExp: '.expwrap, .exp-wrap, .exp',
    cardLoc: '.locWdth, .loc-wrap, .location',
    applyBtn: '#apply-button',
    companySiteBtn: '#company-site-button',
    alreadyApplied: '#already-applied',
    jd: '[class*="dang-inner-html"], [class*="job-desc"], section[class*="JDC"]',
    botMsg: '[class*="botMsg"]',
    chatDrawer: '[class*="chatbot_Drawer"], [class*="chatbot_DrawerContentWrapper"]',
    // Structure: div.sendMsgbtn_container > div.send > div.sendMsg ("Save"). Click the INNERMOST one (.sendMsg):
    // a click on an outer wrapper never reaches the inner element that owns the handler.
    sendBtn: '.sendMsg'
  };
  const SUCCESS_RE = /successfully applied|applied successfully|application (has been |was )?(sent|submitted|received)|you have (successfully )?applied/i;

  // (the entry point runs at the very bottom of this file, after every const below is initialised)

  // =============== LIST PAGE ===============
  async function runList() {
    const cards = () => JA.$$(SEL.cards);
    await JA.waitFor(() => cards().length, 15000);
    for (let i = 0; i < 3; i++) { window.scrollBy(0, window.innerHeight); await JA.sleep(600); }
    window.scrollTo(0, 0);

    const jobs = cards().map(parseCard).filter(Boolean);
    const keep = [], rejected = [];
    for (const j of jobs) {
      const why = JA.skipReason(j, ctx.profile);
      if (why) rejected.push({ ...j, reason: why }); else keep.push(j);
    }
    await JA.send({ type: 'QUEUE_JOBS', jobs: keep, rejected, total: cards().length, nextHref: findNext() });
  }

  function parseCard(card) {
    const a = JA.$(SEL.cardTitle, card) || JA.$('a[href*="job-listings"]', card);
    if (!a || !a.href) return null;
    const m = a.href.match(/-(\d{8,})(?:\?|$|#)/);
    return {
      id: m ? m[1] : a.href.split('?')[0],
      url: a.href,
      title: JA.text(a),
      company: JA.text(JA.$(SEL.cardCompany, card)),
      exp: JA.text(JA.$(SEL.cardExp, card)),
      location: JA.text(JA.$(SEL.cardLoc, card))
    };
  }

  function findNext() {
    const scope = JA.$('[class*="pagination"]') || document;
    const a = JA.$$('a[href]', scope).find((x) => /^\s*next\b/i.test(JA.text(x)) && !x.classList.contains('disabled') && x.getAttribute('aria-disabled') !== 'true');
    return a ? a.href : null;
  }

  // =============== JOB PAGE ===============
  // function declarations (hoisted) – the try/catch above runs before this point
  function pageText() { return document.body.innerText || ''; }
  function loginBtn() { return JA.findByText('button, a', /^(login|register) to apply$|^login to apply/i); }

  async function runJob() {
    const result = await applyFlow(ctx.run.currentJob || {});
    await JA.send({ type: 'JOB_RESULT', ...result });
  }

  async function applyFlow(job) {
    const answers = [];
    const done = (status, reason, extra) => ({ status, reason: reason || '', answers, ...(extra || {}) });

    if (/myapply|saveapply/i.test(location.href)) return done('applied');

    const ready = await JA.waitFor(
      () => JA.$(SEL.applyBtn) || JA.$(SEL.companySiteBtn) || JA.$(SEL.alreadyApplied) || loginBtn() || SUCCESS_RE.test(pageText()),
      15000
    );
    if (!ready) return done('failed', 'apply button not found (page layout may have changed)');
    if (SUCCESS_RE.test(pageText())) return done('applied');
    if (loginBtn()) return done('failed', 'not logged in to Naukri', { fatal: true });
    if (JA.$(SEL.alreadyApplied)) return done('skipped', 'already applied');
    const btn = JA.$(SEL.applyBtn);
    if (!btn) {
      const ext = JA.$(SEL.companySiteBtn) || JA.findByText('button, a', /apply on company (site|website)/i);
      if (ext) {
        // status "external": shows in History's "External links" filter so you can apply yourself and tick "I applied"
        const href = (ext.tagName === 'A' ? ext.href : (ext.closest && ext.closest('a') && ext.closest('a').href)) || '';
        return done('external', 'applies on the company website – apply there yourself', { jobPatch: { title: job.title, company: job.company, externalUrl: href } });
      }
      return done('failed', 'apply button not found', { debug: buttonsDump() });
    }
    if (/^applied$/i.test(JA.text(btn))) return done('skipped', 'already applied');

    // prefer what the search list said (cleaner); fall back to the page
    const info = {
      title: job.title || JA.text(JA.$('h1')),
      company: job.company || JA.text(JA.$('[class*="comp-name"] a, [class*="comp-name"]')),
      desc: getJD()
    };
    const patch = { title: info.title, company: info.company };
    const why = JA.skipReason({ ...job, ...info }, ctx.profile);
    if (why) return done('filtered', why, { jobPatch: patch });

    const jobCtx = { ...ctx, job: { ...job, ...info } };

    // dry run: every filter has passed – report instead of applying
    if (ctx.settings.dryRun) return done('dryrun', 'DRY RUN – passed every filter, would apply', { jobPatch: patch });

    if (ctx.settings.reviewMode) {
      const ok = await JA.ui.confirm({ title: 'Review mode', text: `Apply to "${info.title}" at ${info.company}?`, seconds: ctx.settings.askTimeoutSec });
      if (!ok) return done('skipped', 'declined in review mode', { jobPatch: patch });
    }

    await JA.humanDelay(800, 2000);
    JA.click(btn);
    const r = await chatLoop(jobCtx, answers);
    return { ...r, answers, jobPatch: patch };
  }

  // Job description text for filtering. Uses the known containers; if those aren't found, falls back to the
  // page text from "Job highlights / Job description" up to the next section (so the "jobs you might like"
  // sidebar, which has other jobs' experience numbers, is not included).
  function getJD() {
    let t = JA.$$(SEL.jd).map((e) => JA.text(e)).filter(Boolean).join('\n');
    if (t.length < 200) {
      const body = JA.text(document.body);
      const s = body.search(/job highlights|job description/i);
      if (s >= 0) {
        t = body.slice(s);
        const e = t.slice(200).search(/jobs you might like|similar jobs|people also viewed|about company|company info|more jobs/i);
        if (e >= 0) t = t.slice(0, 200 + e);
      }
    }
    return t.slice(0, 8000);
  }

  // ---- chatbot helpers ----
  const SEND_LABELS = /^(save|send|submit|skip|close|cancel|next|continue|back|×|x)$/i;

  // one-line-per-control dump of everything clickable (for diagnosing a missing Apply button)
  function buttonsDump() {
    return JA.$$('button, a[id], [id*="apply" i], [class*="apply" i]')
      .filter(JA.visible)
      .slice(0, 40)
      .map((e) => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}${e.className && typeof e.className === 'string' ? '.' + e.className.split(' ').slice(0, 3).join('.') : ''}: ${JA.text(e).slice(0, 50)}`)
      .join('\n');
  }

  // The chat is a tall side drawer. Walk up from a message to the OUTERMOST ancestor that still
  // looks like that drawer (tall, narrower than the page) so the options and the Save button,
  // which live outside the message list, are inside the search scope.
  function findPanel(el) {
    let best = null, n = el;
    for (let d = 0; n && n !== document.body && n !== document.documentElement && d < 16; d++, n = n.parentElement) {
      const r = n.getBoundingClientRect();
      if (r.height >= window.innerHeight * 0.6 && r.width >= 250 && r.width <= window.innerWidth * 0.75) best = n;
    }
    return best || (el.parentElement && el.parentElement.parentElement) || document.body;
  }

  function chatRoot() {
    const msgs = JA.$$(SEL.botMsg).filter(JA.visible);
    if (msgs.length) return findPanel(msgs[msgs.length - 1]);
    const d = JA.$$(SEL.chatDrawer + ', [class*="chatbot" i], [class*="chat-bot" i], [id*="chatbot" i]').find((e) => JA.visible(e) && JA.text(e).length > 5);
    return d ? findPanel(d) : null;
  }

  function lastQuestion(chat) {
    const msgs = JA.$$(SEL.botMsg, chat).filter(JA.visible);
    if (msgs.length) return JA.text(msgs[msgs.length - 1]);
    // fallback when the bot-message class is unknown: last line that looks like a question
    const lines = JA.text(chat).split('\n').map((s) => s.trim()).filter((l) => l && !SEND_LABELS.test(l));
    return [...lines].reverse().find((l) => /\?\s*$/.test(l)) || lines[lines.length - 1] || '';
  }

  function labelFor(input) {
    const byFor = input.id && document.querySelector(`label[for="${CSS.escape(input.id)}"]`);
    const el = byFor || input.closest('label') || input.parentElement;
    return { el, label: JA.text(el) || input.value || '' };
  }

  function detectInput(chat) {
    const radios = JA.$$('input[type=radio]', chat);
    if (radios.length) return { kind: 'choice', inputs: radios, items: radios.map(labelFor) };
    const checks = JA.$$('input[type=checkbox]', chat);
    if (checks.length) return { kind: 'multi', inputs: checks, items: checks.map(labelFor) };
    // custom-styled radios: elements whose class says "radio" and that carry the option text
    const radioLike = JA.$$('[class*="radio" i]', chat).filter((e) => JA.visible(e) && JA.text(e) && JA.text(e).length <= 80);
    const leaf = radioLike.filter((e) => !radioLike.some((o) => o !== e && e.contains(o)));
    if (leaf.length >= 2) return { kind: 'choice', inputs: leaf, items: leaf.map((e) => ({ el: e, label: JA.text(e) })) };
    const chips = JA.$$('[class*="Chip"], [class*="chip"]', chat).filter((e) => JA.visible(e) && JA.text(e) && JA.text(e).length < 80);
    if (chips.length) return { kind: 'choice', inputs: chips, items: chips.map((c) => ({ el: c, label: JA.text(c) })) };
    const text =
      JA.$('[contenteditable]:not([contenteditable="false"])', chat) ||
      JA.$('[role="textbox"]', chat) ||
      JA.$$('input:not([type]), input[type=text], input[type=number], input[type=tel], input[type=email], textarea', chat).find(JA.visible);
    if (text) return { kind: 'text', textEl: text };
    // last resort: any short clickable element that is not a send/close control
    const btns = JA.$$('button, [role="button"], [role="option"], [role="radio"], [class*="option" i]', chat)
      .filter((e) => JA.visible(e) && JA.text(e) && JA.text(e).length <= 60 && !SEND_LABELS.test(JA.text(e)));
    if (btns.length) return { kind: 'choice', inputs: btns, items: btns.map((b) => ({ el: b, label: JA.text(b) })) };
    return null;
  }

  // The disabled look is often set on a wrapper (class / opacity), so check the element and its 3 nearest ancestors.
  function isDisabled(e) {
    let n = e;
    for (let i = 0; n && i < 4; i++, n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (n.disabled || n.getAttribute('aria-disabled') === 'true' || /\bdisabled\b/i.test(String(n.className)) || cs.pointerEvents === 'none' || parseFloat(cs.opacity) < 0.6) return true;
    }
    return false;
  }

  // What the drawer looks like when the answer did not go through: what is in the input, whether Save is enabled,
  // any validation / error text. This is what tells us WHY it is stuck.
  function stuckInfo(chat, input) {
    const lines = [];
    const el = input && input.textEl;
    if (el) lines.push(`input: <${el.tagName.toLowerCase()} type=${el.type || '-'} contenteditable=${el.isContentEditable}> value="${(el.isContentEditable ? el.textContent : el.value) || ''}" maxlength=${el.getAttribute('maxlength') || '-'} inputmode=${el.getAttribute('inputmode') || '-'} pattern=${el.getAttribute('pattern') || '-'}`);
    const send = JA.$$(SEL.sendBtn, chat).find(JA.visible) || JA.$$('button, [role="button"], div, span', chat).filter((e) => JA.visible(e) && e.children.length <= 1 && /^(save|send|submit|next|continue)$/i.test(JA.text(e))).pop();
    if (send) { const cs = getComputedStyle(send); lines.push(`save: <${send.tagName.toLowerCase()} class="${send.className}"> disabled=${isDisabled(send)} opacity=${cs.opacity} pointer-events=${cs.pointerEvents}`); }
    else lines.push('save: not found');
    const err = JA.$$('[class*="error" i], [class*="invalid" i], [class*="warn" i], [role="alert"]', chat).filter(JA.visible).map((e) => JA.text(e)).filter(Boolean);
    lines.push('errors: ' + (err.length ? err.join(' | ') : 'none visible'));
    return lines.join('\n');
  }

  // Type text key by key (keydown / beforeinput / insert / keyup) for inputs that ignore a programmatic value.
  async function typeInto(el, text) {
    el.focus();
    if (el.isContentEditable) { document.execCommand('selectAll', false, null); document.execCommand('delete', false, null); }
    else JA.setValue(el, '');
    let cur = '';
    for (const ch of String(text)) {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }));
      if (el.isContentEditable) {
        el.dispatchEvent(new InputEvent('beforeinput', { data: ch, inputType: 'insertText', bubbles: true, cancelable: true }));
        document.execCommand('insertText', false, ch);
      } else { cur += ch; JA.setValue(el, cur); }
      el.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true }));
      await JA.sleep(70);
    }
  }

  // Full pointer + mouse event sequence (some custom widgets ignore a bare .click()).
  function strongClick(el) {
    if (!el) return;
    try { el.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ }
    for (const t of ['pointerover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      const C = t.startsWith('pointer') && window.PointerEvent ? PointerEvent : MouseEvent;
      el.dispatchEvent(new C(t, { bubbles: true, cancelable: true, view: window, pointerType: 'mouse', isPrimary: true, button: 0 }));
    }
  }

  // Click the drawer's Save/Send button. It stays disabled until an answer is selected, so wait for it.
  async function sendChat(chat, textEl, strong) {
    const isSend = (e) => JA.visible(e) && e.children.length <= 1 && /^(save|send|submit|next|continue)$/i.test(JA.text(e));
    let send = null;
    for (let i = 0; i < 14; i++) {
      send = JA.$$(SEL.sendBtn, chat).find(JA.visible) || JA.$$('button, [role="button"], div, span, a', chat).filter(isSend).pop() || null;
      if (send && !isDisabled(send)) break;
      await JA.sleep(250);
    }
    if (send) { if (strong) strongClick(send); else JA.click(send); return; }
    if (textEl) {
      for (const t of ['keydown', 'keypress', 'keyup']) textEl.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    }
  }

  async function chatLoop(jobCtx, answers) {
    let lastSig = '', stalls = 0, noChat = 0, retries = 0, strong = false;

    for (let step = 0; step < 60; step++) {
      await JA.sleep(1500);
      if (SUCCESS_RE.test(pageText()) || /myapply|saveapply/i.test(location.href)) return { status: 'applied', reason: '' };
      // the job page behind the drawer may already say "Applied" even while the drawer is still showing
      const applyNow = JA.$(SEL.applyBtn);
      if (JA.$(SEL.alreadyApplied) || (applyNow && /^applied$/i.test(JA.text(applyNow)))) return { status: 'applied', reason: '' };

      const chat = chatRoot();
      if (!chat) {
        noChat++;
        const b = JA.$(SEL.applyBtn);
        if (JA.$(SEL.alreadyApplied) || (b && /^applied$/i.test(JA.text(b)))) return { status: 'applied', reason: '' };
        if (noChat >= 5) return { status: 'failed', reason: 'no confirmation after clicking Apply', debug: buttonsDump() + '\n---\n' + JA.text(document.body).slice(0, 1500) };
        continue;
      }
      noChat = 0;

      const q = lastQuestion(chat);
      const input = detectInput(chat);
      if (!q || !input) {
        if (++stalls >= 8) return { status: 'failed', reason: `chat did not show a ${!q ? 'question' : 'usable input'}`, debug: JA.snapshot(chat, 7000) };
        continue;
      }

      const sig = q + '|' + (input.items ? input.items.map((i) => i.label).join('/') : 'text');
      if (sig === lastSig) {
        stalls++;
        // The drawer did not move on after we answered. Naukri can be slow, so wait ~12 s before answering the same
        // question again (up to 2x, with stronger clicks / key-by-key typing), then give up after another ~15 s.
        if (stalls === 8 && retries < 2) { retries++; strong = true; lastSig = ''; stalls = 0; continue; }
        if (stalls >= 10) {
          const info = stuckInfo(chat, input);
          const page = (info.match(/errors: (.*)/) || [])[1];
          return {
            status: 'failed',
            reason: 'stuck on question: ' + q.slice(0, 120) + (page && page !== 'none visible' ? ` [drawer says: ${page.slice(0, 120)}]` : ''),
            debug: info + '\n---\n' + JA.snapshot(chat, 6500)
          };
        }
        continue;
      }
      stalls = 0;

      const ok = await answerOne(jobCtx, chat, q, input, answers, strong);
      if (ok !== true) return ok;
      lastSig = sig;
      await JA.sleep(1200);
    }
    return { status: 'failed', reason: 'too many chat steps' };
  }

  // Returns true on success, or a result object to abort the job.
  async function answerOne(jobCtx, chat, q, input, answers, strong) {
    const options = input.items ? input.items.map((i) => i.label) : [];
    const type = input.kind === 'text' ? (input.textEl.type === 'number' ? 'number' : 'text') : input.kind;
    const res = await JA.answers.get(q, { type, options, required: true }, jobCtx, answers);
    if (res.abort) return { status: 'skipped', reason: 'unanswered question: ' + q.slice(0, 140) };

    if (input.kind === 'text') {
      let v = res.value;
      if (type === 'number') v = String(v).replace(/[^\d.]/g, ''); // decimals like 1.5 are accepted by Naukri
      if (strong) await typeInto(input.textEl, v); // retry: type it key by key like a person
      else {
        JA.setValue(input.textEl, v);
        const got = input.textEl.isContentEditable ? input.textEl.textContent : input.textEl.value;
        if (!String(got || '').trim()) await typeInto(input.textEl, v); // value did not "take": type it instead
      }
      await JA.humanDelay(500, 1100);
      await sendChat(chat, input.textEl, strong);
      return true;
    }

    if (input.kind === 'choice') {
      let idx = JA.chooseOption(res.value, options, res.hint);
      if (idx < 0) {
        const again = await JA.ui.ask({ title: 'Pick an option', question: q, options, seconds: jobCtx.settings.askTimeoutSec });
        if (!again) return { status: 'skipped', reason: 'unanswered question: ' + q.slice(0, 140) };
        idx = JA.chooseOption(again.answer, options);
        if (again.remember) JA.send({ type: 'SAVE_ANSWER', q, a: again.answer });
        answers.push({ q, a: again.answer, source: 'user' });
      }
      if (idx < 0) return { status: 'skipped', reason: 'no matching option for: ' + q.slice(0, 140) };
      const chosen = input.items[idx].el;
      if (strong) strongClick(chosen); else JA.click(chosen);
      const realInput = input.inputs[idx].tagName === 'INPUT' ? input.inputs[idx] : chosen.querySelector && chosen.querySelector('input[type=radio], input[type=checkbox]');
      if (realInput && !realInput.checked) {
        realInput.click();
        if (!realInput.checked) strongClick(realInput); // still not selected: full event sequence on the input and its label
        const lbl = realInput.id && document.querySelector(`label[for="${CSS.escape(realInput.id)}"]`);
        if (!realInput.checked && lbl) strongClick(lbl);
      }
      await JA.humanDelay(500, 1100);
      await sendChat(chat, null, strong);
      return true;
    }

    // multi-select: choose every option that appears in the answer (comma separated) or matches a profile skill
    const wanted = String(res.value).split(',').map((s) => s.trim()).filter(Boolean);
    let picked = 0;
    input.items.forEach((it, i) => {
      const hit = wanted.some((w) => JA.norm(it.label) === JA.norm(w) || JA.hasWord(it.label, w));
      if (hit) { JA.click(it.el); if (!input.inputs[i].checked) input.inputs[i].click(); picked++; }
    });
    if (!picked) return { status: 'skipped', reason: 'no matching options for: ' + q.slice(0, 140) };
    await JA.humanDelay(500, 1100);
    await sendChat(chat, null);
    return true;
  }

  // =============== ENTRY POINT (must stay last) ===============
  try {
    if (ctx.role === 'list') await runList();
    else await runJob();
  } catch (e) {
    console.error('[JobAutoApply] error', e);
    if (ctx.role === 'job') await JA.send({ type: 'JOB_RESULT', status: 'failed', reason: 'script error: ' + e.message, debug: String(e.stack || '').slice(0, 1500) });
    else await JA.send({ type: 'QUEUE_JOBS', jobs: [], nextHref: null });
  }
})();

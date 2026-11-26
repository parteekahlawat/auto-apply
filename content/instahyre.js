// Instahyre adapter. Runs entirely inside one tab (opportunities / search page):
// walks the job cards, filters, clicks Apply, fills any modal questions, reports each result.
// NOTE: selectors are best-effort and text-based; Instahyre's markup may differ - see README.
(async function () {
  const JA = self.JA;
  if (window.__jaInsta) return;
  window.__jaInsta = true;

  // The page may already be open when Start is pressed ("use this page" mode): the popup then sends
  // RUN_NOW instead of reloading, so a search / tab you already set up is kept.
  let started = false;
  async function begin() {
    if (started) return;
    const c = await JA.send({ type: 'WHOAMI' });
    if (!c || c.role !== 'list' || c.run.site !== 'instahyre') return;
    started = true;
    try { await run(c); } finally { started = false; } // allow another Start later on the same page
  }
  chrome.runtime.onMessage.addListener((m, s, reply) => {
    if (m && m.type === 'RUN_NOW') { begin(); reply({ ok: true }); }
  });
  await begin();

  async function run(ctx) {
  JA.ui.badge('Auto-apply: Instahyre running…');

  const CARD_SEL = '.employer-block, [class*="opportunity-card"], [class*="job-card"], [id^="employer-"], [class*="employer-block"]';
  const APPLY_RE = /^\s*apply(\s+now)?\s*[»>]?\s*$/i;
  const VIEW_RE = /^\s*view\b/i;
  const processed = new Set();

  const modalRoot = () => JA.$$('.modal.in, .modal.show, .modal[style*="display: block"], [role="dialog"]').find(JA.visible) || null;

  function getCards() {
    let cards = JA.$$(CARD_SEL).filter(JA.visible);
    if (!cards.length) {
      // fallback: derive cards from Apply/View buttons
      const btns = JA.$$('button, a').filter((b) => JA.visible(b) && (APPLY_RE.test(JA.text(b)) || VIEW_RE.test(JA.text(b))));
      const set = new Set();
      btns.forEach((b) => {
        let n = b.parentElement;
        for (let i = 0; i < 6 && n && n !== document.body; i++, n = n.parentElement) {
          if (JA.text(n).length > 60) { set.add(n); break; }
        }
      });
      cards = Array.from(set);
    }
    return cards;
  }

  function parseCard(card) {
    const lines = JA.text(card).split('\n').map((s) => s.trim()).filter(Boolean);
    const titleEl = JA.$('.employer-job-name, [class*="job-title"], [class*="job-name"], h2, h3, h4', card);
    const compEl = JA.$('.employer-company-name, [class*="company"]', card);
    const title = JA.text(titleEl) || lines[0] || '';
    const company = JA.text(compEl) || lines[1] || '';
    const blob = lines.join(' ');
    const expM = blob.match(/(\d+(?:\.\d+)?\s*(?:-|–|to)\s*\d+(?:\.\d+)?\s*(?:yrs?|years?))|(\d+\+?\s*(?:yrs?|years?))/i);
    return {
      id: `${JA.norm(title)}|${JA.norm(company)}`.slice(0, 160),
      url: location.href,
      title, company,
      exp: expM ? expM[0] : '',
      desc: lines.join('\n').slice(0, 3000),
      location: ''
    };
  }

  async function closeModal() {
    const m = modalRoot();
    if (m) {
      const x = JA.$('.close, button[aria-label="Close"], [data-dismiss="modal"], [class*="close"]', m);
      if (x) JA.click(x);
      else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
      await JA.sleep(600);
    }
  }

  async function handleCard(card) {
    const job = parseCard(card);
    const out = (status, reason, answers) => ({ job, status, reason: reason || '', answers: answers || [] });
    if (!job.title) return null;

    const seen = await JA.send({ type: 'HAS_APPLIED', key: `instahyre:${job.id}` });
    if (seen && seen.seen) return null; // silently ignore known jobs

    const why = JA.skipReason(job, ctx.profile);
    if (why) return out('filtered', why);
    if (ctx.settings.dryRun) return out('dryrun', 'DRY RUN – passed every filter, would apply');

    if (ctx.settings.reviewMode) {
      const ok = await JA.ui.confirm({ title: 'Review mode', text: `Apply to "${job.title}" at ${job.company}?`, seconds: ctx.settings.askTimeoutSec });
      if (!ok) return out('skipped', 'declined in review mode');
    }

    const jobCtx = { ...ctx, job };
    const answers = [];

    // 1) find an Apply button inside the card, or open the card via "View" first
    let apply = JA.findByText('button, a, input[type=submit]', APPLY_RE, card);
    if (!apply) {
      const view = JA.findByText('button, a', VIEW_RE, card);
      if (view) {
        JA.click(view);
        await JA.humanDelay(1200, 2200);
        apply = await JA.waitFor(() => JA.findByText('button, a, input[type=submit]', APPLY_RE, modalRoot() || document), 6000);
      }
    }
    if (!apply) {
      const dbg = JA.snapshot(card, 3500);
      await closeModal();
      return { ...out('failed', 'Apply button not found', answers), debug: dbg };
    }

    await JA.humanDelay(600, 1500);
    JA.click(apply);
    await JA.sleep(1800);

    // 2) answer any questions that appear (modal / inline form), up to a few steps
    for (let step = 0; step < 6; step++) {
      const root = modalRoot();
      const hasControls = root && JA.$$('input:not([type=hidden]), select, textarea', root).some(JA.visible);
      if (!hasControls) break;
      const filled = await JA.forms.fillForm(root, jobCtx, answers);
      if (!filled.ok) { await closeModal(); return out(/skipped/.test(filled.reason) ? 'skipped' : 'failed', filled.reason, answers); }
      const submit = JA.findByText('button, input[type=submit], a.btn', /^\s*(submit|apply|send|next|continue|save|done)\b/i, root);
      if (!submit) break;
      JA.click(submit);
      await JA.sleep(1800);
    }

    // 3) outcome check (best effort)
    const text = document.body.innerText;
    const confirmed = /applied|application (sent|submitted)|thank you|we have shared/i.test(JA.text(card)) || /application (sent|submitted)|successfully applied|applied successfully/i.test(text) || !document.contains(card);
    await closeModal();
    return out('applied', confirmed ? '' : 'clicked Apply (no explicit confirmation seen)', answers);
  }

  async function loadMore() {
    const before = getCards().length;
    const more = JA.findByText('button, a', /^\s*(load more|show more|view more)/i);
    if (more) JA.click(more); else window.scrollTo(0, document.body.scrollHeight);
    await JA.sleep(2000);
    return getCards().length > before;
  }

  // ---------- which page / search are we on? ----------
  const OPPS_URL = 'https://www.instahyre.com/candidate/opportunities/?matching=true';
  const SEARCH_URL = 'https://www.instahyre.com/candidate/opportunities/?company_size=0&job_type=0&search=true';
  const combos = ctx.run.combos || [];
  const comboIdx = ctx.run.comboIdx || 0;
  const combo = combos[comboIdx] || null; // null = "use the page I'm on" mode

  async function finish(reason, debug) {
    if (combo) await JA.send({ type: 'COMBO_DONE', idx: comboIdx, reason, debug });
    else await JA.send({ type: 'DONE', reason: reason || 'Finished processing Instahyre jobs', debug });
  }

  function findSearchInput() {
    return JA.$$('input')
      .filter((i) => JA.visible(i) && !['hidden', 'checkbox', 'radio', 'file', 'submit', 'button'].includes(i.type))
      .find((i) => /search|title|skill|role|keyword|designation/i.test([i.placeholder, i.name, i.id, i.getAttribute('aria-label'), i.type].join(' ')));
  }

  // Type the preferred title into the Jobs-tab search box (like a user would) and submit.
  async function runSearch(title) {
    const marker = `${comboIdx}|${title}`;
    try { if (sessionStorage.getItem('jaInstaSearched') === marker) return true; } catch (e) { /* ignore */ }
    const input = await JA.waitFor(findSearchInput, 12000);
    if (!input) return false;
    input.focus();
    JA.setValue(input, title);
    await JA.sleep(1300);
    // autocomplete suggestion list? prefer an exact / first-word match, otherwise press Enter
    const sug = JA.$$('[role="option"], .dropdown-menu li, .ui-select-choices-row, .typeahead li, [class*="suggest" i] li, [class*="autocomplete" i] li').filter(JA.visible);
    const want = sug.find((s) => JA.norm(JA.text(s)) === JA.norm(title)) || sug.find((s) => JA.hasWord(JA.text(s), title.split(/\s+/)[0]));
    if (want) JA.click(want);
    else {
      const btn = JA.findByText('button, input[type=submit], a.btn, .btn', /^\s*search\s*$/i);
      if (btn) JA.click(btn);
      else for (const t of ['keydown', 'keypress', 'keyup']) input.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    }
    await JA.sleep(2500);
    try { sessionStorage.setItem('jaInstaSearched', marker); } catch (e) { /* ignore */ }
    return true;
  }

  // Go to the next page of results (pagination link / button), within the page limit.
  let pagesVisited = 1;
  async function nextPage() {
    if (pagesVisited >= (Number(ctx.settings.maxPagesPerSearch) || 5)) return false;
    const cand = JA.$$('a, button, li').filter(JA.visible).find((e) => {
      const t = JA.text(e).trim();
      const off = /disabled/i.test(`${e.className} ${e.parentElement ? e.parentElement.className : ''}`) || e.getAttribute('aria-disabled') === 'true' || e.disabled;
      return !off && (/^(next|next page|›|»|>)$/i.test(t) || /\bnext\b/i.test(e.getAttribute('aria-label') || ''));
    });
    if (!cand) return false;
    JA.click(cand.tagName === 'LI' ? cand.querySelector('a, button') || cand : cand);
    pagesVisited++;
    await JA.sleep(3000);
    return true;
  }

  // The page has tabs: "Recommended jobs N | Applied jobs N | Not interested N | Search Results N".
  // Find a tab by its label (innermost matching element) and read its count badge.
  function tabEl(re) {
    return JA.$$('a, li, button, span, div')
      .filter((e) => JA.visible(e) && JA.text(e).length < 40 && re.test(JA.text(e).replace(/\s+/g, ' ').trim()))
      .sort((a, b) => JA.text(a).length - JA.text(b).length)[0] || null;
  }
  function tabCount(re) {
    const t = tabEl(re), m = t && JA.text(t).replace(/\s+/g, ' ').match(/(\d+)\s*$/);
    return m ? parseInt(m[1], 10) : null;
  }
  async function openTab(re) {
    const t = tabEl(re);
    if (!t) return false;
    JA.click(t);
    await JA.sleep(1800);
    return true;
  }
  const EMPTY_RE = /no matching (opportunities|jobs)|no (jobs|results|opportunities) found/i;
  const RESULTS_TAB = /^search results\b/i, RECO_TAB = /^recommended jobs\b/i;

  if (combo && !/\/candidate\/opportunities/.test(location.pathname)) {
    // wrong page (e.g. bounced to the login page): try once, then stop instead of redirect-looping
    let last = 0;
    try { last = Number(sessionStorage.getItem('jaInstaNav') || 0); } catch (e) { /* ignore */ }
    if (Date.now() - last < 30000) {
      await JA.send({ type: 'DONE', reason: `Instahyre redirected to "${location.pathname}" instead of the opportunities page – are you logged in?` });
      return;
    }
    try { sessionStorage.setItem('jaInstaNav', String(Date.now())); } catch (e) { /* ignore */ }
    location.href = combo.url || (combo.kind === 'search' ? SEARCH_URL : OPPS_URL);
    return;
  }

  if (combo && combo.kind === 'search') {
    JA.ui.badge(`Auto-apply: searching "${combo.title}"…`);
    if (!(await runSearch(combo.title))) {
      await finish(`could not find the search box on Instahyre's Opportunities page (search "${combo.title}")`, JA.snapshot(document.body, 6000));
      return;
    }
    await openTab(RESULTS_TAB);
    // wait until the Search Results count is known (>0) or the page says there is nothing
    await JA.waitFor(() => (tabCount(RESULTS_TAB) || 0) > 0 || (EMPTY_RE.test(document.body.innerText) && tabCount(RESULTS_TAB) === 0), 9000, 500);
    if (!tabCount(RESULTS_TAB)) { await finish(`no search results for "${combo.title}"`); return; }
  } else if (combo && combo.kind === 'opps') {
    await openTab(RECO_TAB);
    await JA.sleep(1500);
    if (tabCount(RECO_TAB) === 0 || (EMPTY_RE.test(document.body.innerText) && !getCards().length)) { await finish('no recommended jobs right now'); return; }
  }

  // ---------- main loop ----------
  if (!(await JA.waitFor(() => getCards().length, 15000))) {
    if (EMPTY_RE.test(document.body.innerText)) { await finish('no jobs on this page'); return; }
    await finish('no job cards found on the page', JA.snapshot(document.body, 6000));
    return;
  }
  while (true) {
    const st = await JA.send({ type: 'STATUS_RUN' });
    if (!st || st.status !== 'running') break;

    const card = getCards().find((c) => !processed.has(c));
    if (!card) {
      if (await loadMore()) continue;
      if (await nextPage()) continue;
      break;
    }
    processed.add(card);

    let res;
    try { res = await handleCard(card); }
    catch (e) { console.error('[JobAutoApply]', e); res = null; }

    if (res) {
      const r = await JA.send({ type: 'JOB_RESULT', ...res });
      if (r && r.stop) break;
      const dmin = Number(ctx.settings.delayMin) || 5, dmax = Math.max(Number(ctx.settings.delayMax) || 15, dmin);
      await JA.sleep(JA.rand(dmin, dmax) * 1000);
    } else {
      await JA.sleep(400);
    }
  }
  await finish(combo ? `finished "${combo.title || 'recommended opportunities'}"` : 'Finished processing the Instahyre page');
  } // end run()
})();

// Generic form filler for ordinary HTML forms / modals (used by Instahyre and as a Naukri fallback).
(function () {
  const JA = (self.JA = self.JA || {});

  function labelOf(el) {
    const parts = [];
    const aria = el.getAttribute('aria-label');
    if (aria) parts.push(aria);
    if (el.id) {
      const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l) parts.push(JA.text(l));
    }
    const wrapLabel = el.closest('label');
    if (wrapLabel) parts.push(JA.text(wrapLabel));
    if (!parts.length) {
      // nearest preceding text-ish sibling / parent heading
      let n = el.parentElement;
      for (let depth = 0; n && depth < 3 && !parts.length; depth++, n = n.parentElement) {
        const lab = n.querySelector('label, legend, .control-label, [class*="label"], [class*="question"], h5, h6, p');
        if (lab && !lab.contains(el)) parts.push(JA.text(lab));
      }
    }
    if (el.placeholder) parts.push(el.placeholder);
    return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  }

  function radioLabel(r) {
    const byFor = r.id && document.querySelector(`label[for="${CSS.escape(r.id)}"]`);
    const el = byFor || r.closest('label') || r.parentElement;
    return { el, label: JA.text(el) || r.value };
  }

  function groupQuestion(radios) {
    const first = radios[0];
    const anc = first.closest('fieldset, [role="radiogroup"], .form-group, [class*="question"], [class*="field"]') || first.parentElement.parentElement;
    const lines = JA.text(anc).split('\n').map((s) => s.trim()).filter(Boolean);
    return lines[0] || labelOf(first);
  }

  function setSelect(sel, idx) {
    sel.selectedIndex = idx;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function template(str, ctx) {
    const p = ctx.profile.personal;
    return String(str || '')
      .replace(/\{company\}/gi, (ctx.job && ctx.job.company) || 'your company')
      .replace(/\{role\}/gi, (ctx.job && ctx.job.title) || 'this role')
      .replace(/\{name\}/gi, `${p.firstName} ${p.lastName}`.trim());
  }

  JA.forms = {
    labelOf,

    // Fills every unfilled, visible control inside `root`.
    // Returns { ok: true } or { ok: false, reason }.
    async fillForm(root, ctx, log) {
      const all = JA.$$('input, select, textarea', root).filter((e) => {
        if (['hidden', 'submit', 'button', 'image', 'reset', 'search'].includes(e.type)) return false;
        if (e.disabled || e.readOnly) return false;
        if (e.type === 'radio' || e.type === 'checkbox' || e.type === 'file') return true;
        return JA.visible(e);
      });

      const doneRadios = new Set();
      for (const el of all) {
        const required = el.required || el.getAttribute('aria-required') === 'true';

        // ---- file upload ----
        if (el.type === 'file') {
          const label = labelOf(el) + ' ' + JA.text(el.parentElement);
          const kind = /cover/i.test(label) ? 'cover' : 'resume';
          const f = await JA.send({ type: 'GET_FILE', kind, jobTitle: ctx.job && ctx.job.title });
          if (f && f.b64) { JA.attachFile(el, JA.makeFile(f)); await JA.humanDelay(); }
          else if (required) return { ok: false, reason: `no ${kind} file stored for upload` };
          continue;
        }

        // ---- radio group ----
        if (el.type === 'radio') {
          if (!el.name || doneRadios.has(el.name)) continue;
          doneRadios.add(el.name);
          const radios = JA.$$(`input[type=radio][name="${CSS.escape(el.name)}"]`, root);
          if (radios.some((r) => r.checked)) continue;
          const items = radios.map(radioLabel);
          const q = groupQuestion(radios);
          const res = await JA.answers.get(q, { type: 'choice', options: items.map((i) => i.label), required }, ctx, log);
          if (res.abort) return { ok: false, reason: 'question skipped: ' + q };
          if (res.skip) continue;
          let idx = JA.chooseOption(res.value, items.map((i) => i.label), res.hint);
          if (idx < 0) {
            const again = await JA.ui.ask({ title: 'Pick an option', question: q, options: items.map((i) => i.label), seconds: ctx.settings.askTimeoutSec });
            if (!again) return { ok: false, reason: 'question skipped: ' + q };
            idx = JA.chooseOption(again.answer, items.map((i) => i.label));
            if (again.remember) JA.send({ type: 'SAVE_ANSWER', q, a: again.answer });
          }
          if (idx >= 0) { JA.click(items[idx].el); if (!radios[idx].checked) radios[idx].click(); await JA.humanDelay(300, 700); }
          continue;
        }

        // ---- checkbox: only consent-style boxes ----
        if (el.type === 'checkbox') {
          const label = labelOf(el);
          if (!el.checked && /agree|consent|terms|declare|certify|accept|authori[sz]e/i.test(label)) { JA.click(el); if (!el.checked) el.click(); }
          continue;
        }

        // ---- select ----
        if (el.tagName === 'SELECT') {
          if (el.selectedIndex > 0 && el.value) continue;
          const opts = Array.from(el.options).filter((o) => o.value !== '' && !/^(select|choose|--)/i.test(o.text.trim()));
          if (!opts.length) continue;
          const q = labelOf(el);
          const res = await JA.answers.get(q, { type: 'choice', options: opts.map((o) => o.text.trim()), required }, ctx, log);
          if (res.abort) return { ok: false, reason: 'question skipped: ' + q };
          if (res.skip) continue;
          const idx = JA.chooseOption(res.value, opts.map((o) => o.text.trim()), res.hint);
          if (idx >= 0) setSelect(el, Array.from(el.options).indexOf(opts[idx]));
          else if (required) return { ok: false, reason: 'no matching option for: ' + q };
          continue;
        }

        // ---- text-like ----
        if (el.value && el.value.trim()) continue;
        const q = labelOf(el);
        if (!q) continue;
        if (el.tagName === 'TEXTAREA' && /cover letter|why (do you|are you)|about yourself|introduce|message to|note to/i.test(q) && ctx.profile.coverLetter) {
          JA.setValue(el, template(ctx.profile.coverLetter, ctx));
          if (log) log.push({ q, a: '(cover letter template)', source: 'profile' });
          continue;
        }
        const numeric = el.type === 'number' || /^(tel)$/.test(el.type);
        const res = await JA.answers.get(q, { type: numeric ? 'number' : 'text', required }, ctx, log);
        if (res.abort) return { ok: false, reason: 'question skipped: ' + q };
        if (res.skip) continue;
        let v = res.value;
        if (el.type === 'number') v = String(v).replace(/[^\d.]/g, '');
        JA.setValue(el, v);
        await JA.humanDelay(250, 600);
      }
      return { ok: true };
    },

    template
  };
})();

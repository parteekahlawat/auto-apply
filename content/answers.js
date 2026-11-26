// Answer engine: bank -> profile rules -> LLM (optional) -> ask the user.
(function () {
  const JA = (self.JA = self.JA || {});

  const STOP = new Set('the a an of in on for to your you are is do does have has please with and or if any what how many much'.split(' '));
  const tokens = (s) => new Set(JA.norm(s).split(' ').filter((t) => t && !STOP.has(t)));
  const jaccard = (a, b) => {
    if (!a.size || !b.size) return 0;
    let i = 0;
    for (const t of a) if (b.has(t)) i++;
    return i / (a.size + b.size - i);
  };

  const isYesNo = (opts) => {
    if (!opts || !opts.length) return false;
    const n = opts.map(JA.norm);
    return n.includes('yes') && n.includes('no');
  };
  const yn = (b) => (b ? 'yes' : 'no');

  // A skill with blank years defaults to the user's total experience (null only if that isn't set either).
  function findSkill(nq, skills, totalExp) {
    const list = [];
    const dflt = totalExp === '' || totalExp === null || totalExp === undefined || isNaN(totalExp) ? null : Number(totalExp);
    for (const s of skills || []) {
      for (const alias of String(s.name || '').split(',')) {
        const a = JA.norm(alias);
        const unknown = s.years === '' || s.years === null || s.years === undefined;
        if (a) list.push({ alias: a, years: unknown ? dflt : Number(s.years) || 0 });
      }
    }
    list.sort((x, y) => y.alias.length - x.alias.length);
    return list.find((s) => JA.hasWord(nq, s.alias)) || null;
  }

  // Returns { value, hint? } or null.
  function ruleAnswer(q, o, ctx) {
    const nq = JA.norm(q);
    const P = ctx.profile, w = P.work, per = P.personal;
    const options = o.options || [];
    const yesNoQ = isYesNo(options) || /^(do|have|are|can|did|has|will|is|would)\b/.test(nq);
    const thresholdMatch = nq.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:years|yrs|year)/);
    const threshold = thresholdMatch ? parseFloat(thresholdMatch[1]) : null;
    const expWord = /experience|\bexp\b|years|yrs|worked|working|hands on|proficien|familiar/.test(nq);

    // --- identity / contact ---
    if (/\b(first name|given name)\b/.test(nq)) return { value: per.firstName };
    if (/\b(last name|surname|family name)\b/.test(nq)) return { value: per.lastName };
    if (/\b(full name|your name|candidate name)\b/.test(nq)) return { value: `${per.firstName} ${per.lastName}`.trim() };
    if (/\bemail\b|e mail/.test(nq)) return { value: per.email };
    if (/\b(mobile|phone|contact number|contact no|whatsapp)\b/.test(nq)) return { value: per.phone };
    if (/linkedin/.test(nq)) return { value: per.linkedin };
    if (/github/.test(nq)) return { value: per.github };
    if (/portfolio|personal website|website/.test(nq)) return { value: per.portfolio };

    // --- compensation ---
    const isCTC = /\b(ctc|salary|compensation|package|lpa|lakh)\b/.test(nq);
    if (isCTC) {
      const expected = /expect|desired|looking for|asking/.test(nq);
      const cur = /current|present|last drawn|existing/.test(nq);
      let lpa = expected ? w.expectedCTC : cur ? w.currentCTC : null;
      if (lpa === null || lpa === '' || isNaN(lpa)) return null;
      lpa = Number(lpa);
      if (/lakh|lpa|\blac\b/.test(nq)) return { value: String(lpa) };
      if (/\bmonth/.test(nq)) return { value: String(Math.round((lpa * 100000) / 12)) };
      if (/inr|rupee|\brs\b|annual|per annum|absolute|in rupees/.test(nq)) return { value: String(Math.round(lpa * 100000)) };
      return { value: String(lpa), hint: 'lpa' };
    }

    // --- notice / joining / relocation / location ---
    if (/immediate(ly)? (join|joiner|available)|join immediately|can you join (immediately|within)/.test(nq)) {
      return { value: yn(Number(w.noticePeriodDays) <= 15) };
    }
    if (/\bnotice\b/.test(nq) && !/negotiable|serving|buy ?out/.test(nq)) {
      return { value: String(w.noticePeriodDays), hint: 'days' };
    }
    if (/relocat/.test(nq)) return { value: yn(w.willingToRelocate) };
    if (/current (location|city)|currently (located|residing|based)|where are you (currently )?(located|based)|your (current )?location|city of residence/.test(nq)) {
      return { value: per.city };
    }
    if (/current (company|employer|organi[sz]ation)/.test(nq)) return { value: w.currentCompany };
    if (/current (designation|title|role)|job title/.test(nq) && !/preferred|desired/.test(nq)) return { value: w.currentTitle };

    // --- education (from resume / profile) ---
    const edu = (P.education || []).filter((e) => e && e.degree);
    if (edu.length) {
      const rank = { phd: 6, master: 5, bachelor: 4, diploma: 3, '12th': 2, '10th': 1 };
      const top = edu.filter((e) => (rank[e.level] || 0) >= 3).sort((a, b) => rank[b.level] - rank[a.level])[0] || edu[0];
      const isDegreeWord = /\b(bachelor|master|b\.? ?tech|m\.? ?tech|graduate|graduation|degree|mba|mca|phd|doctorate|post ?graduate|engineering)\b/.test(nq);
      if (/^(do|have|are|did|has|is)\b/.test(nq) && isDegreeWord && !expWord) {
        const need = /phd|doctorate/.test(nq) ? 'phd' : /master|m\.? ?tech|mba|mca|post ?graduate/.test(nq) ? 'master' : 'bachelor';
        return { value: yn((rank[top.level] || 0) >= rank[need]) };
      }
      if (/graduation year|passing year|pass ?out year|year of (graduation|passing|completion)|completion year|when did you (graduate|complete)|\bbatch\b/.test(nq) && top.year) {
        return { value: String(top.year) };
      }
      if (/(college|university|institute|school) name|name of (your |the )?(college|university|institute)|which (college|university|institute)|alma mater|institution/.test(nq) && top.institute) {
        return { value: top.institute };
      }
      if (/\b(cgpa|gpa|percentage|aggregate|marks)\b/.test(nq) && top.score) {
        return { value: String(top.score).replace('%', '') };
      }
      if (/(highest|latest|last|educational|your)\s*(education|qualification|degree)|\bqualification\b|\bdegree\b/.test(nq) && !yesNoQ) {
        return { value: top.degree, hint: 'degree:' + top.level };
      }
    }

    // --- experience ---
    if (expWord) {
      const skill = findSkill(nq, P.skills, w.totalExp);
      if (skill) {
        if (skill.years === null) {
          // on the profile but years unknown: can still say "yes", otherwise fall through to LLM / ask
          if (yesNoQ && isYesNo(options)) return { value: 'yes' };
          return null;
        }
        if (yesNoQ && isYesNo(options)) return { value: yn(threshold !== null ? skill.years >= threshold : skill.years > 0) };
        return { value: String(skill.years), hint: 'years' };
      }
      // not a listed skill: if the resume text mentions it, a yes/no "do you have experience with X" is "yes"
      const resumeText = P.resume && P.resume.text ? ' ' + JA.norm(String(P.resume.text).replace(/\.(?=\s|$)/g, ' ')) + ' ' : '';
      if (resumeText && yesNoQ && isYesNo(options)) {
        const mt = nq.match(/(?:experience|exp|worked|working|familiar|proficien\w*)\s+(?:in|with|on|of|using)\s+([a-z0-9+#.]+)/);
        const tok = mt && mt[1];
        if (tok && tok.length > 2 && !/^(total|overall|relevant|work|this|that|software|the|any|our)$/.test(tok) && resumeText.includes(' ' + tok + ' ')) {
          return { value: 'yes' };
        }
      }
      // "experience in <X>": X names something specific unless it is a generic phrase.
      const m = nq.match(/(?:experience|exp)\s+(?:in|with|on|of|using)\s+(.+)/);
      const target = m ? m[1].trim() : '';
      const genericTarget = !target || /^(total|overall|relevant|work|professional|industry|years|the field|this|that|software|it|the role|the position|your field)\b/.test(target);
      const specific = !!target && !genericTarget;
      if (w.totalExp !== null && w.totalExp !== '' && !isNaN(w.totalExp) && !specific) {
        if (yesNoQ && isYesNo(options) && threshold !== null) return { value: yn(Number(w.totalExp) >= threshold) };
        return { value: String(w.totalExp), hint: 'years' };
      }
      if (specific && ctx.settings.unknownSkillPolicy === 'zero') {
        return { value: isYesNo(options) ? 'no' : '0', hint: 'years' };
      }
    }
    return null;
  }

  function bankAnswer(q, ctx) {
    const nq = JA.norm(q);
    const tq = tokens(q);
    let best = null, bestScore = 0;
    for (const b of ctx.bank || []) {
      const nb = JA.norm(b.q);
      if (nb === nq) return b.a;
      const s = jaccard(tq, tokens(b.q));
      if (s > bestScore) { best = b; bestScore = s; }
    }
    return best && bestScore >= 0.85 ? best.a : null;
  }

  // ---------- option matching ----------
  function parseRange(label) {
    const l = String(label).toLowerCase();
    let m = l.match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)/);
    if (m) return [parseFloat(m[1]), parseFloat(m[2])];
    m = l.match(/(?:more than|above|over|greater than|at least)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:\+|and above|or more|plus|and more)/);
    if (m) return [parseFloat(m[1] || m[2]), Infinity];
    m = l.match(/(?:less than|under|below|up to|upto|within|max(?:imum)?)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:or less|and below|or fewer)/);
    if (m) return [0, parseFloat(m[1] || m[2])];
    m = l.match(/(\d+(?:\.\d+)?)/);
    if (m) return [parseFloat(m[1]), parseFloat(m[1])];
    return null;
  }

  function optionDays(label) {
    const l = String(label).toLowerCase();
    if (/immediate|no notice|0 day/.test(l)) return 0;
    const m = l.match(/(\d+(?:\.\d+)?)\s*(day|week|month)/);
    if (!m) return null;
    const n = parseFloat(m[1]);
    return m[2] === 'month' ? n * 30 : m[2] === 'week' ? n * 7 : n;
  }

  // Returns the index of the best option for `value`, or -1.
  const DEGREE_PATTERNS = {
    phd: /ph\.?\s?d|doctor/i,
    master: /m\.?\s?tech|master|post[- ]?graduat|\bpg\b|mba|\bmca\b|m\.?\s?sc\b|m\.?\s?com|\bm\.?\s?e\b/i,
    bachelor: /b\.?\s?tech|\bb\.?\s?e\b|bachelor|b\.?\s?sc\b|\bbca\b|b\.?\s?com|\bbba\b|\bb\.?\s?a\b|under[- ]?graduat|\bgraduat(e|ion)\b/i,
    diploma: /diploma|polytechnic/i,
    '12th': /12|xii|hsc|intermediate|higher secondary/i,
    '10th': /\b10\b|10th|\bx\b|ssc|matric/i
  };

  JA.chooseOption = function (value, options, hint) {
    const v = JA.norm(value);
    const labels = options.map(JA.norm);
    if (!v) return -1;
    let i = labels.indexOf(v);
    if (i >= 0) return i;

    if (hint && String(hint).startsWith('degree:')) {
      const lvl = String(hint).slice(7);
      const re = DEGREE_PATTERNS[lvl];
      if (re) {
        i = options.findIndex((o) => re.test(o) && (lvl !== 'bachelor' || !/post|master|m\.?\s?tech|doctor|ph\.?d/i.test(o)));
        if (i >= 0) return i;
      }
    }

    if (v === 'yes' || v === 'no') {
      i = labels.findIndex((l) => l === v || l.startsWith(v + ' ') || l.startsWith(v + '.'));
      if (i >= 0) return i;
    }

    if (/^\d+(\.\d+)?$/.test(v)) {
      const num = parseFloat(v);
      if (hint === 'days') {
        const cand = options.map((o, idx) => ({ idx, d: optionDays(o) })).filter((c) => c.d !== null && !/serving|currently/.test(labels[c.idx]));
        const up = cand.filter((c) => c.d >= num).sort((a, b) => a.d - b.d)[0];
        if (up) return up.idx;
        const max = cand.sort((a, b) => b.d - a.d)[0];
        if (max) return max.idx;
      }
      let bestIdx = -1, bestWidth = Infinity;
      options.forEach((o, idx) => {
        const r = parseRange(o);
        if (r && num >= r[0] && num <= r[1]) {
          const width = r[1] - r[0];
          if (width < bestWidth) { bestWidth = width; bestIdx = idx; }
        }
      });
      if (bestIdx >= 0) return bestIdx;
      // pick the closest numeric option
      let closest = -1, dist = Infinity;
      options.forEach((o, idx) => {
        const r = parseRange(o);
        if (!r) return;
        const d = num < r[0] ? r[0] - num : num > r[1] ? num - r[1] : 0;
        if (d < dist) { dist = d; closest = idx; }
      });
      if (closest >= 0 && dist <= 1) return closest;
    }

    i = labels.findIndex((l) => l && (l.includes(v) || (l.length > 2 && v.includes(l))));
    if (i >= 0) return i;

    const tv = tokens(v);
    let best = -1, bestScore = 0;
    labels.forEach((l, idx) => {
      const s = jaccard(tv, tokens(l));
      if (s > bestScore) { bestScore = s; best = idx; }
    });
    return bestScore >= 0.5 ? best : -1;
  };

  // ---------- main entry ----------
  // o: { type: 'text'|'number'|'choice'|'multi', options?: string[], required?: boolean }
  // Returns { value, source, hint? } | { skip: true } (optional + unknown) | { abort: true } (user skipped / timed out)
  JA.answers = {
    async get(q, o, ctx, log) {
      q = String(q || '').trim();
      o = o || {};
      const record = (value, source) => { if (log) log.push({ q, a: value, source }); };

      const fromBank = bankAnswer(q, ctx);
      if (fromBank !== null && fromBank !== undefined && fromBank !== '') { record(fromBank, 'bank'); return { value: fromBank, source: 'bank' }; }

      const rule = ruleAnswer(q, o, ctx);
      if (rule && rule.value !== '' && rule.value !== null && rule.value !== undefined) { record(rule.value, 'profile'); return { ...rule, source: 'profile' }; }

      if (ctx.settings.llm && ctx.settings.llm.enabled) {
        const r = await JA.send({ type: 'LLM', question: q, options: o.options || [], inputType: o.type || 'text' });
        if (r && r.answer && r.confidence >= 0.7) { record(r.answer, 'llm'); return { value: r.answer, source: 'llm' }; }
        // say in History why the AI did not settle it (error / not confident / nothing)
        if (log) {
          if (r && r.error) log.push({ q, a: 'AI error: ' + r.error, source: 'llm-error' });
          else if (r && r.answer) log.push({ q, a: `AI not confident (said "${r.answer}", confidence ${r.confidence})`, source: 'llm-low' });
          else log.push({ q, a: 'AI could not answer this from your profile', source: 'llm-none' });
        }
      } else if (log) {
        log.push({ q, a: 'AI fallback is off', source: 'llm-off' });
      }

      if (o.required === false) return { skip: true };

      const res = await JA.ui.ask({
        title: ctx.job && ctx.job.title ? `${ctx.job.title}${ctx.job.company ? ' @ ' + ctx.job.company : ''}` : 'Screening question',
        question: q,
        options: o.options || [],
        multi: o.type === 'multi',
        seconds: ctx.settings.askTimeoutSec
      });
      if (!res) return { abort: true };
      if (res.remember) {
        JA.send({ type: 'SAVE_ANSWER', q, a: res.answer });
        (ctx.bank = ctx.bank || []).push({ q, a: res.answer, source: 'user' });
      }
      record(res.answer, 'user');
      return { value: res.answer, source: 'user' };
    }
  };
})();

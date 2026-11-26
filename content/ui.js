// On-page UI in a shadow root: status badge, "ask the user" panel, review-mode confirm.
(function () {
  const JA = (self.JA = self.JA || {});
  let host, root;

  // warm cream theme (matches the popup / options pages)
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: "Inter", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif; }
    .wrap { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647; display: flex; flex-direction: column; gap: 10px; align-items: flex-end; max-width: 372px; }
    .badge { display: flex; gap: 10px; align-items: center; color: #2a2520; font-size: 12.5px; font-weight: 600;
      padding: 7px 8px 7px 13px; border-radius: 999px; background: #fffdf8; border: 1px solid #d3c6ad;
      box-shadow: 0 2px 4px rgba(70, 52, 28, .08), 0 10px 26px rgba(70, 52, 28, .18); }
    .badge::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: #3c7a52; animation: p 1.8s infinite; }
    @keyframes p { 0% { box-shadow: 0 0 0 0 rgba(60, 122, 82, .5); } 70% { box-shadow: 0 0 0 8px rgba(60, 122, 82, 0); } 100% { box-shadow: 0 0 0 0 rgba(60, 122, 82, 0); } }
    .badge button { background: #f6e4da; color: #a63f2c; border: 1px solid #e7c3b0; border-radius: 999px; font-size: 12px; font-weight: 650; padding: 3px 12px; cursor: pointer; }
    .badge button:hover { background: #f2d3c2; }
    .panel { width: 352px; padding: 18px; color: #2a2520; border-radius: 16px; position: relative;
      background: #fffdf8; border: 1px solid #d3c6ad;
      box-shadow: 0 2px 4px rgba(70, 52, 28, .08), 0 18px 46px rgba(70, 52, 28, .24); }
    .panel::before { content: "Your input is needed"; position: absolute; top: -10px; left: 16px; padding: 2px 11px; border-radius: 99px; font-size: 11px; font-weight: 650; letter-spacing: .3px; color: #fffdf8; background: #3e5c4b; }
    .panel h4 { margin: 4px 0 6px; font-size: 12px; font-weight: 600; color: #7b6f60; }
    .panel p { margin: 0 0 12px; font: 600 16px/1.4 "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif; color: #2a2520; }
    .opts { display: flex; flex-direction: column; gap: 6px; max-height: 210px; overflow: auto; margin-bottom: 10px; }
    .opts label { font-size: 13px; display: flex; gap: 9px; align-items: center; cursor: pointer; padding: 8px 11px; border-radius: 9px; background: #f4eee2; border: 1px solid #e4dac7; }
    .opts label:hover { border-color: #3e5c4b; }
    .opts input { accent-color: #3e5c4b; }
    input[type=text] { width: 100%; padding: 9px 12px; color: #2a2520; background: #fffefb; border: 1px solid #d3c6ad; border-radius: 9px; font-size: 14px; margin-bottom: 10px; outline: none; }
    input[type=text]:focus { border-color: #3e5c4b; box-shadow: 0 0 0 3px rgba(62, 92, 75, .15); }
    .row { display: flex; gap: 8px; align-items: center; justify-content: space-between; }
    .btns { display: flex; gap: 8px; }
    button.pri { background: #3e5c4b; color: #fffdf8; border: 1px solid #3e5c4b; border-radius: 9px; padding: 8px 17px; font-weight: 650; font-size: 13px; cursor: pointer; }
    button.pri:hover { background: #324d3e; }
    button.sec { background: #fffdf8; color: #2a2520; border: 1px solid #d3c6ad; border-radius: 9px; padding: 8px 14px; font-size: 13px; cursor: pointer; }
    button.sec:hover { background: #f4eee2; }
    .small { font-size: 12px; color: #7b6f60; }
    .rem { font-size: 12.5px; display: flex; gap: 6px; align-items: center; color: #4b4339; }
    .rem input { accent-color: #3e5c4b; }
  `;

  function ensure() {
    if (host && document.documentElement.contains(host)) return;
    host = document.createElement('div');
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style><div class="wrap"><div id="panel"></div><div id="badge"></div></div>`;
    document.documentElement.appendChild(host);
  }

  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    Object.assign(e, props);
    kids.forEach((k) => e.append(k));
    return e;
  }

  JA.ui = {
    badge(text) {
      ensure();
      const b = root.getElementById('badge');
      b.innerHTML = '';
      const stop = el('button', { textContent: 'Stop' });
      stop.onclick = async () => { await JA.send({ type: 'STOP' }); b.innerHTML = ''; };
      b.append(el('div', { className: 'badge' }, el('span', { textContent: text }), stop));
    },

    // Resolves { answer, remember } or null (skipped / timed out).
    ask({ title, question, options = [], multi = false, seconds = 120 }) {
      ensure();
      JA.send({ type: 'NEED_ATTENTION' });
      return new Promise((resolve) => {
        const panel = root.getElementById('panel');
        let timer, left = seconds;
        const done = (val) => { clearInterval(timer); panel.innerHTML = ''; JA.send({ type: 'ATTENTION_DONE' }); resolve(val); };

        const wrap = el('div', { className: 'panel' });
        wrap.append(el('h4', { textContent: title || 'Question' }), el('p', { textContent: question }));

        let getValue;
        if (options.length) {
          const box = el('div', { className: 'opts' });
          const name = 'ja' + Date.now();
          const inputs = options.map((o) => {
            const i = el('input', { type: multi ? 'checkbox' : 'radio', name, value: o });
            box.append(el('label', {}, i, document.createTextNode(o)));
            return i;
          });
          wrap.append(box);
          getValue = () => inputs.filter((i) => i.checked).map((i) => i.value).join(', ');
        } else {
          const t = el('input', { type: 'text', placeholder: 'Your answer' });
          wrap.append(t);
          setTimeout(() => t.focus(), 50);
          t.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit.click(); });
          getValue = () => t.value.trim();
        }

        const remember = el('input', { type: 'checkbox', checked: true });
        const info = el('span', { className: 'small', textContent: `${left}s` });
        const submit = el('button', { className: 'pri', textContent: 'Answer' });
        const skip = el('button', { className: 'sec', textContent: 'Skip job' });
        submit.onclick = () => { const v = getValue(); if (v) done({ answer: v, remember: remember.checked }); };
        skip.onclick = () => done(null);

        wrap.append(
          el('div', { className: 'row' },
            el('label', { className: 'rem' }, remember, document.createTextNode('Remember')),
            info),
          el('div', { className: 'row', style: 'margin-top:8px' }, el('div'), el('div', { className: 'btns' }, skip, submit))
        );
        panel.innerHTML = '';
        panel.append(wrap);

        timer = setInterval(() => {
          left--;
          info.textContent = `${left}s`;
          if (left <= 0) done(null);
        }, 1000);
      });
    },

    // Review mode: resolves true (apply) / false (skip).
    confirm({ title, text, seconds = 120 }) {
      ensure();
      JA.send({ type: 'NEED_ATTENTION' });
      return new Promise((resolve) => {
        const panel = root.getElementById('panel');
        let left = seconds;
        const done = (v) => { clearInterval(timer); panel.innerHTML = ''; JA.send({ type: 'ATTENTION_DONE' }); resolve(v); };
        const info = el('span', { className: 'small', textContent: `${left}s` });
        const ok = el('button', { className: 'pri', textContent: 'Apply' });
        const no = el('button', { className: 'sec', textContent: 'Skip' });
        ok.onclick = () => done(true);
        no.onclick = () => done(false);
        const wrap = el('div', { className: 'panel' },
          el('h4', { textContent: title }), el('p', { textContent: text }),
          el('div', { className: 'row' }, info, el('div', { className: 'btns' }, no, ok)));
        panel.innerHTML = '';
        panel.append(wrap);
        const timer = setInterval(() => { left--; info.textContent = `${left}s`; if (left <= 0) done(false); }, 1000);
      });
    }
  };
})();

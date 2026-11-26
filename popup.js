const $ = (s) => document.querySelector(s);
const CIRC = 2 * Math.PI * 40; // gauge circumference (r = 40)

async function refresh() {
  const s = await chrome.runtime.sendMessage({ type: 'STATUS' });
  if (!s) return;
  const run = s.run;
  const running = run && run.status === 'running';

  const el = $('#status');
  el.className = 'state ' + (running ? 'running' : run && run.status === 'stopped' ? 'stopped' : 'idle');
  $('#statusText').textContent = running
    ? `${run.site}${run.busy ? ' · applying' : ' · scanning'}`
    : run && run.status === 'stopped' ? (run.reason || 'Stopped') : 'Idle';
  el.title = $('#statusText').textContent;

  $('#appliedToday').textContent = s.appliedToday;
  $('#cap').textContent = s.cap;
  $('#skipped').textContent = run ? run.skipped : 0;
  $('#failed').textContent = run ? run.failed : 0;
  const frac = s.cap ? Math.min(1, s.appliedToday / s.cap) : 0;
  $('#ring').style.strokeDashoffset = String(CIRC * (1 - frac));

  $('#startBtns').hidden = !!running;
  $('#stop').hidden = !running;
}

async function start(site) {
  $('#msg').textContent = '';
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const r = await chrome.runtime.sendMessage({ type: 'START', site, tabId: tab && tab.id, tabUrl: tab && tab.url });
  if (r && r.error) $('#msg').textContent = r.error;
  refresh();
}

$('#startNaukri').onclick = () => start('naukri');
$('#startInsta').onclick = () => start('instahyre');
$('#stop').onclick = async () => { await chrome.runtime.sendMessage({ type: 'STOP' }); refresh(); };
$('#opts').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
$('#guide').onclick = (e) => { e.preventDefault(); chrome.tabs.create({ url: chrome.runtime.getURL('guide.html') }); };

refresh();
setInterval(refresh, 1500);

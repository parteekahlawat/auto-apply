// Guide page: highlight the current section in the contents list, and the "open options" button.
document.getElementById('openOptions').addEventListener('click', () => {
  if (chrome && chrome.runtime && chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
});

const links = Array.from(document.querySelectorAll('#toc a'));
const byId = new Map(links.map((a) => [a.getAttribute('href').slice(1), a]));
const sections = Array.from(document.querySelectorAll('main section'));

const io = new IntersectionObserver((entries) => {
  entries.forEach((e) => {
    if (e.isIntersecting) {
      links.forEach((a) => a.classList.remove('active'));
      const a = byId.get(e.target.id);
      if (a) a.classList.add('active');
    }
  });
}, { rootMargin: '-25% 0px -65% 0px' });

sections.forEach((s) => io.observe(s));

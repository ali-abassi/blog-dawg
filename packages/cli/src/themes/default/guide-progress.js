(() => {
  const rail = document.querySelector('.bk-reading-progress');
  const slider = rail?.querySelector('input');
  const track = rail?.querySelector('.bk-reading-progress-ticks');
  if (!rail || !slider || !track) return;
  const links = [...document.querySelectorAll('.bk-guide-rail a[href^="#"]')];
  const targets = new Map(links.map(link => {
    const fragment = link.hash.slice(1);
    let id = fragment;
    try { id = decodeURIComponent(fragment); } catch {}
    return [link, document.getElementById(id) || document.getElementById(fragment)];
  }));
  const sections = [...new Set(targets.values())]
    .filter(Boolean).sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  const position = document.createElement('span');
  position.className = 'bk-reading-position';
  position.setAttribute('aria-hidden', 'true');
  rail.append(position);
  let chapter = null;
  let ticks = [];
  let active = -1;
  let queued = false;
  const extent = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const clamp = value => Math.max(0, Math.min(100, value));

  function update() {
    queued = false;
    let current = null;
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= 140) current = section;
    }
    if (current !== chapter) {
      chapter = current;
      for (const link of links) {
        if (chapter && targets.get(link) === chapter) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      }
    }
    const end = extent();
    rail.hidden = end <= 1;
    if (rail.hidden || !rail.clientHeight) return;
    const count = Math.max(12, Math.min(120, Math.floor(rail.clientHeight / 7)));
    if (ticks.length !== count) {
      ticks = Array.from({ length: count }, () => document.createElement('span'));
      track.replaceChildren(...ticks);
      active = -1;
    }
    const percent = clamp(window.scrollY / end * 100);
    const value = String(Math.round(percent));
    position.textContent = `${value}%`;
    position.style.top = `${percent}%`;
    slider.value = value;
    slider.setAttribute('aria-valuetext', `${value}% through page`);
    const next = Math.round(percent / 100 * (count - 1));
    if (next === active) return;
    active = next;
    ticks.forEach((tick, index) => {
      const distance = Math.abs(index - active);
      tick.className = distance === 0 ? 'is-current' : distance === 1 ? 'is-near' : distance === 2 ? 'is-adjacent' : '';
    });
  }

  function schedule() {
    if (!queued) { queued = true; requestAnimationFrame(update); }
  }
  function seek(value) {
    window.scrollTo({ top: extent() * clamp(value) / 100, behavior: 'instant' });
    schedule();
  }
  slider.addEventListener('input', () => seek(Number(slider.value)));
  slider.addEventListener('keydown', event => {
    const value = Number(slider.value);
    const keys = { ArrowDown: value + 1, ArrowRight: value + 1, ArrowUp: value - 1, ArrowLeft: value - 1, PageDown: value + 10, PageUp: value - 10, Home: 0, End: 100 };
    if (!Object.prototype.hasOwnProperty.call(keys, event.key)) return;
    event.preventDefault();
    slider.value = String(clamp(keys[event.key]));
    seek(Number(slider.value));
  });
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  window.addEventListener('pageshow', schedule);
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(schedule);
    observer.observe(document.body);
    observer.observe(rail);
  }
  document.fonts?.ready.then(schedule);
  update();
})();

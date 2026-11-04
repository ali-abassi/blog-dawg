(() => {
  const tools = document.querySelector('.bk-article-tools');
  if (!tools) return;

  const copy = tools.querySelector('[data-copy-prompt]');
  const prompt = tools.querySelector('[data-ai-prompt]');
  const copyStatus = tools.querySelector('[data-copy-status]');
  if (copy && prompt && copyStatus) {
    copy.hidden = false;
    copy.addEventListener('click', async () => {
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(prompt.value);
        copyStatus.textContent = 'Prompt copied.';
      } catch {
        copyStatus.textContent = 'Select and copy the prompt below.';
      }
    });
  }

  const audio = tools.querySelector('[data-audio]');
  if (!audio) return;
  const listen = audio.querySelector('[data-listen]');
  const stop = audio.querySelector('[data-stop]');
  const speed = audio.querySelector('[data-speed]');
  const status = audio.querySelector('[data-audio-status]');
  if (!listen || !stop || !speed || !status) return;
  audio.hidden = false;
  function unavailable(message) {
    listen.hidden = true;
    stop.hidden = true;
    speed.hidden = true;
    const speedLabel = speed.closest('label');
    if (speedLabel && !speedLabel.contains(status)) speedLabel.hidden = true;
    status.textContent = message;
  }
  const synth = window.speechSynthesis;
  if (!synth || typeof window.SpeechSynthesisUtterance !== 'function'
    || !['speak', 'cancel', 'pause', 'resume'].every(method => typeof synth[method] === 'function')) {
    unavailable('Listening is unavailable in this browser. You can read the article below.');
    return;
  }
  let data;
  try { data = JSON.parse(document.getElementById('bk-listen-data')?.textContent || ''); }
  catch { unavailable('Listening is unavailable for this article.'); return; }
  if (!data || typeof data.text !== 'string' || !data.text.trim()) {
    unavailable('Listening is unavailable for this article.');
    return;
  }

  const text = [typeof data.title === 'string' ? data.title : '', data.text]
    .filter(Boolean).join('. ').replace(/\s+/gu, ' ').trim();
  const chunks = [];
  let remaining = text;
  while (remaining) {
    let end = Math.min(240, remaining.length);
    if (end < remaining.length) {
      const boundary = remaining.lastIndexOf(' ', end);
      if (boundary > 80) end = boundary;
      else if (/[\uD800-\uDBFF]/u.test(remaining[end - 1])) end -= 1;
    }
    chunks.push(remaining.slice(0, end));
    remaining = remaining.slice(end).trimStart();
  }
  let state = 'idle';
  let index = 0;
  let generation = 0;
  let current = null;
  const rates = new Set(['0.8', '1', '1.2', '1.5']);
  const rate = () => rates.has(speed.value) ? Number(speed.value) : 1;
  function update(message) {
    listen.textContent = state === 'playing' ? 'Pause' : state === 'paused' ? 'Resume' : 'Listen';
    listen.setAttribute('aria-label', state === 'playing' ? 'Pause article audio' : state === 'paused' ? 'Resume article audio' : 'Listen to article with browser voice');
    stop.hidden = state !== 'playing' && state !== 'paused';
    status.textContent = message;
  }
  function cancel() {
    generation += 1;
    current = null;
    synth.cancel();
  }
  function fail() {
    cancel();
    state = 'idle';
    index = 0;
    update('Browser voice could not read this article. Try Listen again or read below.');
  }
  function speak() {
    if (state !== 'playing') return;
    if (index >= chunks.length) {
      state = 'idle';
      index = 0;
      current = null;
      update('Finished reading with browser voice.');
      return;
    }
    const token = ++generation;
    const utterance = new window.SpeechSynthesisUtterance(chunks[index]);
    current = utterance;
    utterance.rate = rate();
    if (typeof data.lang === 'string' && data.lang.trim()) utterance.lang = data.lang;
    utterance.onend = () => {
      if (token !== generation || current !== utterance) return;
      current = null;
      index += 1;
      if (state === 'playing') speak();
    };
    utterance.onerror = () => {
      if (token === generation && current === utterance) fail();
    };
    try { synth.resume(); synth.speak(utterance); } catch { fail(); }
  }
  listen.addEventListener('click', () => {
    try {
      if (state === 'playing') {
        state = 'paused';
        synth.pause();
        update('Paused. Audio uses your browser voice.');
      } else if (state === 'paused') {
        state = 'playing';
        update('Reading with your browser voice.');
        if (current) synth.resume(); else speak();
      } else {
        cancel();
        index = 0;
        state = 'playing';
        update('Reading with your browser voice.');
        speak();
      }
    } catch { fail(); }
  });
  stop.addEventListener('click', () => {
    cancel();
    state = 'idle';
    index = 0;
    update('Stopped. Audio uses your browser voice.');
  });
  speed.addEventListener('change', () => {
    if (state !== 'playing' && state !== 'paused') return;
    cancel();
    update(state === 'paused' ? 'Paused. New speed applies when resumed.' : 'Reading with your browser voice. Current passage restarted at the new speed.');
    if (state === 'playing') speak();
  });
  window.addEventListener('pagehide', () => {
    cancel();
    state = 'idle';
    index = 0;
    update('Audio uses your browser voice.');
  });
  update('Audio uses your browser voice.');
})();

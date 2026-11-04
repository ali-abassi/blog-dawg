import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../src/themes/default/article-tools.js', import.meta.url), 'utf8');
type Handler = () => void | Promise<void>;
class Element {
  hidden = false;
  textContent = '';
  value = '1';
  attrs = new Map<string, string>();
  events = new Map<string, Handler>();
  children = new Map<string, Element>();
  querySelector(selector: string) { return this.children.get(selector) || null; }
  closest() { return null; }
  setAttribute(key: string, value: string) { this.attrs.set(key, value); }
  addEventListener(event: string, handler: Handler) { this.events.set(event, handler); }
  fire(event: string) { return this.events.get(event)?.(); }
}
class Utterance {
  rate = 1;
  lang = '';
  onend: Handler | null = null;
  onerror: Handler | null = null;
  constructor(public text: string) {}
}
function runtime(options: { text?: string; unsupported?: boolean; invalid?: boolean; clipboardFails?: boolean; speakThrows?: boolean } = {}) {
  const tools = new Element(), audio = new Element(), listen = new Element(), stop = new Element(), speed = new Element(), status = new Element();
  const copy = new Element(), prompt = new Element(), copyStatus = new Element(), data = new Element();
  audio.hidden = true; copy.hidden = true;
  prompt.value = 'Summarize this guide: https://example.com/blog/guide/';
  data.textContent = options.invalid ? 'malformed' : JSON.stringify({ title: 'Useful guide', text: options.text ?? 'An evidence-backed article.', lang: 'en-GB' });
  tools.children.set('[data-audio]', audio);
  tools.children.set('[data-copy-prompt]', copy);
  tools.children.set('[data-ai-prompt]', prompt);
  tools.children.set('[data-copy-status]', copyStatus);
  for (const [name, element] of Object.entries({ listen, stop, speed })) audio.children.set(`[data-${name}]`, element);
  audio.children.set('[data-audio-status]', status);
  const spoken: Utterance[] = [], copied: string[] = [];
  let pauses = 0, resumes = 0, cancels = 0;
  const events = new Map<string, Handler>();
  const synth = {
    speak(utterance: Utterance) { if (options.speakThrows) throw new Error('engine unavailable'); spoken.push(utterance); },
    pause() { pauses += 1; }, resume() { resumes += 1; },
    cancel() { cancels += 1; spoken.at(-1)?.onerror?.(); },
  };
  runInNewContext(script, {
    document: { querySelector: () => tools, getElementById: () => data },
    navigator: { clipboard: { async writeText(value: string) { if (options.clipboardFails) throw new Error('denied'); copied.push(value); } } },
    window: { speechSynthesis: options.unsupported ? undefined : synth, SpeechSynthesisUtterance: Utterance, addEventListener(event: string, handler: Handler) { events.set(event, handler); } },
  });
  return { audio, listen, stop, speed, status, copy, copyStatus, copied, spoken, events, counts: () => ({ pauses, resumes, cancels }) };
}

it('starts only on request, pauses/resumes, and finishes a bounded long-article queue', () => {
  const app = runtime({ text: 'Concrete evidence and useful examples. '.repeat(60) });
  expect(app.spoken).toHaveLength(0);
  expect(app.audio.hidden).toBe(false);
  app.listen.fire('click');
  expect(app.listen.textContent).toBe('Pause');
  expect(app.stop.hidden).toBe(false);
  expect(app.spoken[0]!.lang).toBe('en-GB');
  app.listen.fire('click');
  expect(app.listen.textContent).toBe('Resume');
  app.listen.fire('click');
  expect(app.counts().pauses).toBe(1);
  expect(app.spoken).toHaveLength(1);
  let completed = 0;
  while (app.listen.textContent === 'Pause' && completed < 100) app.spoken[completed++]!.onend?.();
  expect(completed).toBeGreaterThan(1);
  expect(completed).toBeLessThan(100);
  expect(app.spoken.every(utterance => utterance.text.length <= 240 && utterance.text.length > 0)).toBe(true);
  expect(app.status.textContent).toContain('Finished');
  expect(app.stop.hidden).toBe(true);
});

it('ignores stale callbacks after speed changes, stop/restart, and pagehide', () => {
  const app = runtime({ text: 'Useful material. '.repeat(60) });
  app.listen.fire('click');
  const first = app.spoken[0]!;
  app.speed.value = '1.5'; app.speed.fire('change');
  expect(app.spoken[1]!.rate).toBe(1.5);
  expect(app.spoken[1]!.text).toBe(first.text);
  first.onend?.(); first.onerror?.();
  expect(app.spoken).toHaveLength(2);
  app.stop.fire('click');
  const old = app.spoken[1]!;
  app.listen.fire('click'); old.onend?.(); old.onerror?.();
  expect(app.spoken).toHaveLength(3);
  app.events.get('pagehide')?.();
  app.spoken[2]!.onend?.();
  expect(app.spoken).toHaveLength(3);
  expect(app.listen.textContent).toBe('Listen');
});

it('retains pause through a speed change and resumes the current passage', () => {
  const app = runtime();
  app.listen.fire('click'); app.listen.fire('click');
  app.speed.value = '0.8'; app.speed.fire('change');
  expect(app.spoken).toHaveLength(1);
  expect(app.listen.textContent).toBe('Resume');
  app.listen.fire('click');
  expect(app.spoken[1]!.rate).toBe(0.8);
  expect(app.counts().resumes).toBeGreaterThan(1);
});

it('keeps prompt copying independent when audio is unsupported and gives honest clipboard failure', async () => {
  const app = runtime({ unsupported: true });
  expect(app.audio.hidden).toBe(false);
  expect(app.copy.hidden).toBe(false);
  expect(app.listen.hidden).toBe(true);
  expect(app.speed.hidden).toBe(true);
  expect(app.status.textContent).toContain('unavailable');
  await app.copy.fire('click');
  expect(app.copied).toEqual(['Summarize this guide: https://example.com/blog/guide/']);
  expect(app.copyStatus.textContent).toBe('Prompt copied.');
  const denied = runtime({ clipboardFails: true });
  await denied.copy.fire('click');
  expect(denied.copyStatus.textContent).toBe('Select and copy the prompt below.');
});

it('fails visibly for malformed data and speech errors without restarting automatically', () => {
  const invalid = runtime({ invalid: true });
  expect(invalid.listen.hidden).toBe(true);
  const app = runtime();
  app.listen.fire('click'); app.spoken[0]!.onerror?.();
  expect(app.listen.textContent).toBe('Listen');
  expect(app.status.textContent).toContain('could not');
  expect(app.spoken).toHaveLength(1);
  const broken = runtime({ speakThrows: true });
  broken.listen.fire('click');
  expect(broken.status.textContent).toContain('could not');
});

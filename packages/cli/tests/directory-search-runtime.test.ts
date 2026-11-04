import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

it('searches JSON listings repeatedly with scope and facet counts intact', async () => {
  class NodeCount { textContent: string | number = '0'; }
  class Node {
    textContent = ''; className = ''; hidden = false; checked = false; value = ''; href = '';
    dataset: Record<string, string> = {}; children: Node[] = []; parentElement: Node = this;
    listeners: Record<string, Function> = {}; count = new NodeCount();
    addEventListener(name: string, handler: Function) { this.listeners[name] = handler; }
    setAttribute() {} removeAttribute() {} focus() {}
    append(...nodes: Node[]) { this.children.push(...nodes); }
    replaceChildren(...nodes: Node[]) { this.children = nodes; }
    querySelector(selector: string): any { return selector === '[data-facet-count]' ? this.count : null; }
  }
  const input = new Node(), status = new Node(), original = new Node(), list = new Node(), more = new Node(), active = new Node();
  const form = new Node(), results = new Node(), root = new Node(), check = new Node();
  status.textContent = '3 listings'; check.value = 'free'; check.dataset = { facet: 'price', label: 'Free' }; check.count.textContent = '2';
  root.dataset = { directoryIndex: '/index.json', pageSize: '10', category: 'tools' };
  form.querySelector = (selector: string) => ({ 'input[type="search"]': input, '[data-directory-active]': active } as Record<string, Node>)[selector];
  (form as any).querySelectorAll = (selector: string) => selector === '[data-facet]' ? [check] : [];
  results.querySelector = (selector: string) => selector === 'ul' ? list : more;
  root.querySelector = (selector: string) => ({ form, '[role="status"]': status, '[data-directory-static]': original, '[data-directory-results]': results } as Record<string, Node>)[selector];
  const rows = [
    { title: 'Café Studio', description: 'Video maker', label: 'Tools', type: '', pricing: '', bestFor: '', tags: ['Vancouver'], keywords: ['remote editing'], locations: [], category: 'tools', facets: { price: ['free'] }, url: '/cafe/' },
    { title: 'Studio Pro', description: 'Video maker', label: 'Tools', type: '', pricing: '', bestFor: '', tags: ['Vancouver'], keywords: [], locations: [], category: 'tools', facets: { price: ['paid'] }, url: '/pro/' },
    { title: 'Café Other', description: 'Video maker', label: '', type: '', pricing: '', bestFor: '', tags: [], keywords: [], locations: [], category: 'other', facets: { price: ['free'] }, url: '/other/' },
  ];
  let fetches = 0;
  runInNewContext(readFileSync(new URL('../src/themes/default/directory.js', import.meta.url), 'utf8'), {
    document: { querySelector: () => root, createElement: () => new Node() },
    window: { addEventListener() {} }, location: { pathname: '/tools/', search: '', hash: '' }, history: { replaceState() {} },
    fetch: async () => { fetches++; return { ok: true, json: async () => rows }; }, URLSearchParams, setTimeout, clearTimeout,
  });
  const search = async (value: string) => {
    input.value = value; form.listeners.submit({ preventDefault() {} });
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  await search('VANCOUVER VIDEO');
  expect(status.textContent).toBe('2 matching listings');
  expect(list.children.map(item => item.children[0]!.href)).toEqual(['/cafe/', '/pro/']);
  check.checked = true;
  await search('café REMOTE');
  expect(status.textContent).toBe('1 matching listing');
  expect(list.children[0]!.children[0]!.href).toBe('/cafe/');
  expect(check.count.textContent).toBe(1);
  await search('cafe');
  expect(status.textContent).toContain('No matching listings');
  expect(fetches).toBe(1);
});

it('retries a Pagefind result after a temporary load-more failure', async () => {
  class Node {
    textContent = ''; className = ''; hidden = false; checked = false; value = ''; href = ''; disabled = false;
    dataset: Record<string, string> = {}; children: Node[] = []; listeners: Record<string, Function> = {};
    addEventListener(name: string, handler: Function) { this.listeners[name] = handler; }
    setAttribute() {} removeAttribute() {} focus() {}
    append(...nodes: Node[]) { this.children.push(...nodes); }
    replaceChildren(...nodes: Node[]) { this.children = nodes; }
    querySelector(): any { return null; }
  }
  const input = new Node(), status = new Node(), original = new Node(), list = new Node(), more = new Node(), active = new Node();
  const form = new Node(), results = new Node(), root = new Node();
  status.textContent = '2 listings';
  root.dataset = { directoryIndex: '', searchProvider: 'pagefind', pagefindPath: '/pagefind/', pageSize: '1' };
  form.querySelector = (selector: string) => ({ 'input[type="search"]': input, '[data-directory-active]': active } as Record<string, Node>)[selector];
  (form as any).querySelectorAll = () => [];
  results.querySelector = (selector: string) => selector === 'ul' ? list : more;
  root.querySelector = (selector: string) => ({ form, '[role="status"]': status, '[data-directory-static]': original, '[data-directory-results]': results } as Record<string, Node>)[selector];
  let attempts = 0;
  const record = (title: string) => ({ url: `/${title}/`, meta: { title, description: 'A listing.' } });
  let rejectSlow: (reason: Error) => void = () => {};
  const engine = { options: async () => {}, search: async (query: string) => query === 'slow' ? ({ results: [
    { data: async () => record('slow-first') },
    { data: () => new Promise((_resolve, reject) => { rejectSlow = reject; }) },
  ] }) : ({ results: [
    { data: async () => record('first') },
    { data: async () => { if (++attempts === 1) throw new Error('temporary failure'); return record('second'); } },
  ] }) };
  const source = readFileSync(new URL('../src/themes/default/directory.js', import.meta.url), 'utf8').replace('import(`${root.dataset.pagefindPath', 'loadPagefind(`${root.dataset.pagefindPath');
  runInNewContext(source, {
    document: { querySelector: () => root, createElement: () => new Node() },
    window: { addEventListener() {} }, location: { pathname: '/tools/', search: '', hash: '' }, history: { replaceState() {} },
    loadPagefind: async () => engine, URLSearchParams, setTimeout, clearTimeout,
  });
  input.value = 'listing'; form.listeners.submit({ preventDefault() {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(list.children).toHaveLength(1);
  await more.listeners.click();
  expect(status.textContent).toContain('Could not load more');
  await more.listeners.click();
  expect(attempts).toBe(2);
  expect(list.children).toHaveLength(2);
  expect(status.textContent).toBe('2 matching listings');
  input.value = 'slow'; form.listeners.submit({ preventDefault() {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  const previous = more.listeners.click();
  expect(more.disabled).toBe(true);
  input.value = 'new'; form.listeners.submit({ preventDefault() {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(more.disabled).toBe(false);
  expect(status.textContent).toBe('2 matching listings · Showing 1');
  rejectSlow(new Error('old request failed'));
  await previous;
  expect(status.textContent).toBe('2 matching listings · Showing 1');
  await more.listeners.click();
  expect(status.textContent).toBe('2 matching listings');
});

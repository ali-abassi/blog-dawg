(() => {
  const root = document.querySelector('[data-directory-index]');
  if (!root) return;
  const form = root.querySelector('form'), input = form.querySelector('input[type="search"]'), status = root.querySelector('[role="status"]'), original = root.querySelector('[data-directory-static]'), results = root.querySelector('[data-directory-results]'), list = results.querySelector('ul'), more = results.querySelector('button'), active = form.querySelector('[data-directory-active]');
  const checks = [...form.querySelectorAll('[data-facet]')], singular = root.dataset.singular || 'listing', plural = root.dataset.plural || 'listings';
  const initial = status.textContent, pageSize = Number(root.dataset.pageSize), category = root.dataset.category, letter = root.dataset.letter, collection = root.dataset.collection;
  const initialCounts = checks.map(check => check.parentElement.querySelector('[data-facet-count]').textContent);
  let pending, matches = [], limit = pageSize, timer, sequence = 0;
  form.hidden = false;
  const element = (tag, text, className) => { const node = document.createElement(tag); node.textContent = text; if (className) node.className = className; return node; };
  const selected = () => checks.reduce((facets, check) => { if (check.checked) (facets[check.dataset.facet] ||= []).push(check.value); return facets; }, {});
  const inScope = row => (!category || row.category === category) && (!letter || row.letter === letter) && (!collection || row.collections?.includes(collection));
  const facetMatch = (row, facets, except = '') => Object.entries(facets).every(([key, values]) => key === except || values.some(value => row.facets?.[key]?.includes(value)));
  const searchText = new WeakMap();
  const searchable = row => {
    let text = searchText.get(row);
    if (text === undefined) { text = `${row.title} ${row.description} ${row.label} ${row.type} ${row.pricing} ${row.bestFor} ${(row.tags || []).join(' ')} ${(row.keywords || []).join(' ')} ${(row.locations || []).join(' ')}`.toLocaleLowerCase(); searchText.set(row, text); }
    return text;
  };
  const queryProvider = async (query, facets) => {
    if (root.dataset.searchProvider === 'pagefind') {
      pending ||= import(`${root.dataset.pagefindPath.replace(/\/$/, "")}/pagefind.js`).then(async engine => { await engine.options({ baseUrl: "/" }); if (checks.length) await engine.filters(); return engine; }).catch(error => { pending = undefined; throw error; });
      const engine = await pending, scope = root.dataset.family ? { family: root.dataset.family } : {};
      if (category) scope.category = category;
      if (letter) scope.letter = letter;
      if (collection) scope.collection = collection;
      const filters = except => ({ ...scope, ...Object.fromEntries(Object.entries(facets).filter(([key]) => key !== except).map(([key, values]) => [`facet.${key}`, { any: values }])) });
      const response = await engine.search(query || null, { filters: filters('') }), counts = {};
      await Promise.all([...new Set(checks.map(check => check.dataset.facet))].map(async key => {
        const result = facets[key]?.length ? await engine.search(query || null, { filters: filters(key) }) : response;
        counts[key] = result.filters?.[`facet.${key}`] || {};
      }));
      return { rows: response.results.map(result => ({ load: async () => { const data = await result.data(); return { ...data.meta, url: data.url }; } })), counts };
    }
    pending ||= fetch(root.dataset.directoryIndex).then(response => { if (!response.ok) throw new Error('Unavailable'); return response.json(); }).catch(error => { pending = undefined; throw error; });
    const rows = await pending, words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const candidates = rows.filter(row => inScope(row) && words.every(word => searchable(row).includes(word)));
    const counts = {};
    for (const key of new Set(checks.map(check => check.dataset.facet))) {
      counts[key] = {};
      for (const row of candidates) if (facetMatch(row, facets, key)) for (const value of row.facets?.[key] || []) counts[key][value] = (counts[key][value] || 0) + 1;
    }
    return { rows: candidates.filter(row => facetMatch(row, facets)), counts };
  };
  const updateCounts = counts => checks.forEach((check, index) => { check.parentElement.querySelector('[data-facet-count]').textContent = counts ? counts[check.dataset.facet]?.[check.value] || 0 : initialCounts[index]; });
  const updateActive = () => {
    const buttons = checks.filter(check => check.checked).map(check => {
      const button = element('button', `${check.dataset.label} ×`); button.type = 'button'; button.setAttribute('aria-label', `Remove ${check.dataset.label} filter`);
      button.addEventListener('click', () => { check.checked = false; search(); }); return button;
    });
    if (input.value.trim()) {
      const button = element('button', `Search: ${input.value.trim()} ×`); button.type = 'button'; button.setAttribute('aria-label', 'Clear search text'); button.addEventListener('click', () => { input.value = ''; search(); input.focus(); }); buttons.unshift(button);
    }
    active.replaceChildren(...buttons); active.hidden = !buttons.length;
    for (const label of form.querySelectorAll('[data-facet-selected]')) { const count = checks.filter(check => check.dataset.facet === label.dataset.facetSelected && check.checked).length; label.textContent = count ? ` (${count})` : ''; }
  };
  const show = async () => {
    const current = sequence, rows = await Promise.all(matches.slice(0, limit).map(row => row.load ? (row.cached ||= row.load().catch(error => { row.cached = undefined; throw error; })) : row));
    if (current !== sequence) return;
    list.replaceChildren(...rows.map(row => {
      const item = element('li', '', 'bk-directory-item'), link = element('a', ''), bottom = element('span', '', 'bk-directory-bottom'), arrow = element('span', '→');
      link.href = row.url; arrow.setAttribute('aria-hidden', 'true'); bottom.append(element('span', row.location || row.pricing || row.type || 'View details'), arrow);
      link.append(element('span', row.label || singular, 'bk-directory-label'), element('h2', row.title), element('p', row.description), bottom); item.append(link); return item;
    }));
    more.hidden = matches.length <= limit;
    status.textContent = matches.length ? `${matches.length} matching ${matches.length === 1 ? singular : plural}${matches.length > limit ? ` · Showing ${limit}` : ''}` : `No matching ${plural}. Remove a filter or clear your search to broaden the results.`;
  };
  const search = async () => {
    const query = input.value.trim(), facets = selected(), current = ++sequence, params = new URLSearchParams();
    more.disabled = false;
    if (query) params.set('q', query);
    for (const [key, values] of Object.entries(facets)) for (const value of values) params.append(`f.${key}`, value);
    history.replaceState(null, '', `${location.pathname}${location.search}${params.size ? `#${params}` : ''}`); updateActive();
    if (!params.size) { original.hidden = false; results.hidden = true; status.textContent = initial; root.removeAttribute('aria-busy'); updateCounts(); return; }
    original.hidden = true; results.hidden = false; more.hidden = true; list.replaceChildren(); status.textContent = `Searching ${plural}…`; root.setAttribute('aria-busy', 'true');
    try {
      const response = await queryProvider(query, facets);
      if (current !== sequence) return;
      matches = response.rows; limit = pageSize; updateCounts(response.counts); await show();
    } catch { if (current === sequence) { original.hidden = false; results.hidden = true; status.textContent = `Search is unavailable. Browse the ${plural} below, or clear your search and try again.`; } }
    finally { if (current === sequence) root.removeAttribute('aria-busy'); }
  };
  form.addEventListener('submit', event => { event.preventDefault(); clearTimeout(timer); search(); });
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 150); });
  checks.forEach(check => check.addEventListener('change', () => { clearTimeout(timer); search(); }));
  form.addEventListener('reset', event => { event.preventDefault(); clearTimeout(timer); input.value = ''; checks.forEach(check => { check.checked = false; }); search(); input.focus(); });
  more.addEventListener('click', async () => { const current = sequence, previous = limit; limit += pageSize; more.disabled = true; try { await show(); if (current === sequence) list.children[previous]?.querySelector('a')?.focus(); } catch { if (current === sequence) { status.textContent = 'Could not load more results. Try again.'; limit = previous; } } finally { if (current === sequence) more.disabled = false; } });
  const restore = () => {
    clearTimeout(timer); const params = new URLSearchParams(location.hash.slice(1)); input.value = (params.get('q') || '').slice(0, 200);
    checks.forEach(check => { check.checked = params.getAll(`f.${check.dataset.facet}`).includes(check.value); }); search();
  };
  window.addEventListener('hashchange', restore);
  if (location.hash.startsWith('#q=') || location.hash.startsWith('#f.')) restore();
})();

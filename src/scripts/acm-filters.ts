import { matchesProblemFilters, readProblemFilters, writeProblemFilters } from '../lib/acm-search';
import type { ProblemFilters, ProblemSearchRecord } from '../lib/acm-search';

function enhanceProblemList(root: HTMLElement) {
  const form = root.querySelector<HTMLFormElement>('[data-acm-filter-controls]');
  const query = form?.querySelector<HTMLInputElement>('[name="q"]');
  const tag = form?.querySelector<HTMLSelectElement>('[name="tag"]');
  const status = form?.querySelector<HTMLSelectElement>('[name="status"]');
  const platform = form?.querySelector<HTMLSelectElement>('[name="platform"]');
  const count = root.querySelector<HTMLElement>('[data-acm-result-count]');
  const empty = root.querySelector<HTMLElement>('[data-acm-no-results]');
  if (!form || !query || !tag || !status || !platform || !count || !empty) return;

  const records = [...root.querySelectorAll<HTMLElement>('[data-acm-problem]')].map((element) => ({
    element,
    record: {
      searchText: element.dataset.acmSearch ?? '',
      tags: JSON.parse(element.dataset.acmTags ?? '[]') as string[],
      status: element.dataset.acmStatus as ProblemSearchRecord['status'],
      platform: element.dataset.acmPlatform ?? ''
    } satisfies ProblemSearchRecord
  }));

  function selectValue(select: HTMLSelectElement, value: string) {
    select.querySelectorAll('[data-query-option]').forEach((option) => option.remove());
    if (value && ![...select.options].some((option) => option.value === value)) {
      const option = new Option(`${value}（当前列表无此项）`, value);
      option.dataset.queryOption = '';
      select.add(option);
    }
    select.value = value;
  }

  function setControls(filters: ProblemFilters) {
    query!.value = filters.q;
    selectValue(tag!, filters.tag);
    selectValue(status!, filters.status);
    selectValue(platform!, filters.platform);
  }

  function apply(filters: ProblemFilters, syncUrl: boolean) {
    let visible = 0;
    for (const { element, record } of records) {
      const matches = matchesProblemFilters(record, filters);
      element.hidden = !matches;
      if (matches) visible++;
    }
    count!.textContent = `${visible} / ${records.length} 道题目`;
    empty!.hidden = records.length === 0 || visible > 0;
    if (syncUrl) {
      const url = new URL(window.location.href);
      url.search = writeProblemFilters(filters, url.search);
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }

  function update() {
    apply({ q: query!.value, tag: tag!.value, status: status!.value, platform: platform!.value }, true);
  }

  const initial = readProblemFilters(window.location.search);
  setControls(initial);
  apply(initial, false);
  form.hidden = false;
  query.addEventListener('input', update);
  form.addEventListener('change', update);
  form.addEventListener('submit', (event) => { event.preventDefault(); update(); });
  form.addEventListener('reset', (event) => {
    event.preventDefault();
    setControls({ q: '', tag: '', status: '', platform: '' });
    update();
  });
  window.addEventListener('popstate', () => {
    const filters = readProblemFilters(window.location.search);
    setControls(filters);
    apply(filters, false);
  });
}

document.querySelectorAll<HTMLElement>('[data-acm-index]').forEach(enhanceProblemList);

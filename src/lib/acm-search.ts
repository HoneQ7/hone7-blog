import type { ProblemMetadata } from './acm-schema.ts';

export interface ProblemFilters {
  q: string;
  tag: string;
  status: string;
  platform: string;
}

export interface ProblemSearchRecord {
  searchText: string;
  tags: readonly string[];
  status: ProblemMetadata['status'];
  platform: string;
}

export function normalizeSearch(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en').trim();
}

export function createProblemSearchRecord(problem: ProblemMetadata, platformLabel = problem.platform): ProblemSearchRecord {
  return {
    searchText: normalizeSearch([
      problem.problem.title, problem.problem.id, problem.contest.name,
      problem.contest.id, problem.platform, platformLabel, ...problem.tags
    ].join(' ')),
    tags: problem.tags,
    status: problem.status,
    platform: problem.platform
  };
}

export function readProblemFilters(search: string): ProblemFilters {
  const params = new URLSearchParams(search);
  return {
    q: (params.get('q') ?? '').trim(), tag: params.get('tag') ?? '',
    status: params.get('status') ?? '', platform: params.get('platform') ?? ''
  };
}

export function writeProblemFilters(filters: ProblemFilters, search = ''): string {
  const params = new URLSearchParams(search);
  for (const key of ['q', 'tag', 'status', 'platform'] as const) {
    const value = key === 'q' ? filters[key].trim() : filters[key];
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

export function matchesProblemFilters(record: ProblemSearchRecord, filters: ProblemFilters): boolean {
  if (filters.tag && !record.tags.includes(filters.tag)) return false;
  if (filters.status && record.status !== filters.status) return false;
  if (filters.platform && record.platform !== filters.platform) return false;
  const tokens = normalizeSearch(filters.q).split(/\s+/).filter(Boolean);
  return tokens.every((token) => record.searchText.includes(token));
}

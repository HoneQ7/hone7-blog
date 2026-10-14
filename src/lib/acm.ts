import type { CollectionEntry } from 'astro:content';
import type { ProblemMetadata } from './acm-schema.ts';

export { getProblemAssetBase, resolveProblemResourceUrl } from './acm-paths.ts';
export type { ProblemMetadata, ProblemResource, ProblemRelation, ProblemDifficulty } from './acm-schema.ts';
export type ProblemEntry = CollectionEntry<'problems'>;

/** Build-time query. All other helpers accept entry.data and perform no I/O. */
export async function getPublicProblems(): Promise<ProblemEntry[]> {
  const { getCollection } = await import('astro:content');
  // Keep filesystem metadata parsing/schema code out of graph client bundles.
  const { mergeProblemResources } = await import('./acm-resources.ts');
  const [problems, sidecars] = await Promise.all([getCollection('problems'), getCollection('problemResources')]);
  const merged = mergeProblemResources(problems.map(entry => entry.data), sidecars.map(entry => entry.data));
  return problems.map((entry, index) => ({ ...entry, data: merged[index] }))
    .filter(entry => !entry.data.draft).sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

export function getPlatformRoute(problem: ProblemMetadata): string {
  return `/acm/${problem.platform}/`;
}

export function getContestRoute(problem: ProblemMetadata): string {
  return `${getPlatformRoute(problem)}${problem.contest.id}/`;
}

export function getProblemRoute(problem: ProblemMetadata): string {
  return `${getContestRoute(problem)}${problem.problem.id}/`;
}

function groupBy<T>(items: Iterable<T>, keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

export function groupProblemsByPlatform<T extends ProblemMetadata>(problems: Iterable<T>): Map<string, T[]> {
  return groupBy(problems, (problem) => problem.platform);
}

/** Keys include the platform so different OJs can reuse a contest ID. */
export function groupProblemsByContest<T extends ProblemMetadata>(problems: Iterable<T>): Map<string, T[]> {
  return groupBy(problems, (problem) => `${problem.platform}/${problem.contest.id}`);
}

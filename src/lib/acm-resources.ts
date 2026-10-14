import { problemDocumentSchema, problemSchema, resourceSidecarSchema } from './acm-schema.ts';
import type { ProblemMetadata, ResourceSidecar } from './acm-schema.ts';

export function getResourceSidecarId(sidecar: ResourceSidecar): string {
  return `${sidecar.problemId}/${sidecar.resource.id}`;
}

export function assertResourceSidecarPath(sidecar: ResourceSidecar, relativeFile: string): string {
  const id = getResourceSidecarId(sidecar);
  if (relativeFile.replaceAll('\\', '/') !== `${id}.json`) {
    throw new Error(`Sidecar ${sidecar.problemId} / ${sidecar.resource.id}: expected src/content/problem-resources/${id}.json; got ${relativeFile}.`);
  }
  return id;
}

/** One pure merge for Astro, validator and importer. Validate drafts before filtering. */
export function mergeProblemResources(documents: readonly unknown[], sidecars: readonly ResourceSidecar[]): ProblemMetadata[] {
  const problems = documents.map(value => problemDocumentSchema.parse(value));
  const index = new Map(problems.map(problem => [problem.id, problem]));
  if (index.size !== problems.length) throw new Error('Duplicate Problem ID while merging resource sidecars.');
  const groups = new Map<string, ResourceSidecar[]>();
  for (const raw of sidecars) {
    const sidecar = resourceSidecarSchema.parse(raw);
    if (!index.has(sidecar.problemId)) throw new Error(`Orphan sidecar ${getResourceSidecarId(sidecar)}: unknown Problem ${sidecar.problemId}.`);
    const group = groups.get(sidecar.problemId) ?? [];
    group.push(sidecar); groups.set(sidecar.problemId, group);
  }
  return problems.map(problem => {
    const resources = [...problem.resources];
    const ids = new Set(resources.map(resource => resource.id));
    const extra = [...(groups.get(problem.id) ?? [])].sort((a, b) =>
      a.resource.id < b.resource.id ? -1 : a.resource.id > b.resource.id ? 1 : 0);
    for (const sidecar of extra) {
      if (ids.has(sidecar.resource.id)) throw new Error(`Problem ${problem.id}: duplicate Resource ID ${sidecar.resource.id} (main metadata/sidecar conflict): src/content/problem-resources/${getResourceSidecarId(sidecar)}.json.`);
      ids.add(sidecar.resource.id); resources.push(sidecar.resource);
    }
    return problemSchema.parse({ ...problem, resources });
  });
}

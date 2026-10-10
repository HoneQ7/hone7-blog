import type { ProblemMetadata, ProblemRelation } from './acm-schema.ts';
import { parseRelationEndpoint } from './acm-schema.ts';
import { getProblemRoute, resolveProblemResourceUrl } from './acm.ts';
import { getTagUrl, RELATION_LABELS } from './acm-ui.ts';

export type GraphNodeKind = 'problem' | 'resource' | 'tag' | 'problem-reference';
export type GraphEdgeType = ProblemRelation['type'] | 'has-resource' | 'has-tag';
export const GRAPH_EDGE_LABELS = {
  ...RELATION_LABELS, 'has-resource': '资料', 'has-tag': '知识点'
} satisfies Record<GraphEdgeType, string>;

export interface ProblemGraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  href: string;
  description?: string;
}
export interface ProblemGraphEdge {
  id: string;
  source: string;
  target: string;
  type: GraphEdgeType;
  label: string;
  implicit: boolean;
}
export interface ProblemGraphData {
  rootId: string;
  nodes: ProblemGraphNode[];
  edges: ProblemGraphEdge[];
  /** Missing/private targets are deliberately omitted, without publishing their identity. */
  omittedRelations: number;
}

export const problemNodeId = (id: string): string => `problem:${id}`;
export const tagNodeId = (tag: string): string => `tag:${tag}`;
export const graphEdgeId = (source: string, target: string, type: GraphEdgeType): string =>
  `edge:${JSON.stringify([source, target, type])}`;
export const getGlobalGraphUrl = (problemId?: string): string =>
  `/acm/graph/${problemId ? `?problem=${encodeURIComponent(problemId)}` : ''}`;

/** Pure metadata projection. The caller supplies its public collection, never a second graph dataset. */
export function buildProblemGraph(problem: ProblemMetadata, publicProblems: readonly ProblemMetadata[] = []): ProblemGraphData {
  const rootId = problemNodeId(problem.id);
  const nodes = new Map<string, ProblemGraphNode>();
  const edges = new Map<string, ProblemGraphEdge>();
  const publicIndex = new Map(publicProblems.filter((item) => !item.draft).map((item) => [item.id, item]));
  nodes.set(rootId, {
    id: rootId, kind: 'problem', label: `${problem.problem.id.toUpperCase()} · ${problem.problem.title}`,
    href: getProblemRoute(problem), description: problem.contest.name
  });
  function addEdge(source: string, target: string, type: GraphEdgeType, implicit: boolean) {
    // A tuple prevents delimiter collisions; IDs are independent of array ordering and labels.
    const id = graphEdgeId(source, target, type);
    edges.set(id, { id, source, target, type, label: GRAPH_EDGE_LABELS[type], implicit });
  }
  for (const resource of problem.resources) {
    const id = `resource:${problem.id}:${resource.id}`;
    nodes.set(id, { id, kind: 'resource', label: resource.title,
      href: resolveProblemResourceUrl(problem, resource), description: resource.description });
    addEdge(rootId, id, 'has-resource', true);
  }
  for (const tag of problem.tags) {
    const id = tagNodeId(tag);
    nodes.set(id, { id, kind: 'tag', label: tag, href: getTagUrl(tag) });
    addEdge(rootId, id, 'has-tag', true);
  }
  function resolveEndpoint(value: string): string | undefined {
    const endpoint = parseRelationEndpoint(value);
    if (endpoint.kind !== 'problem') {
      const id = endpoint.kind === 'resource' ? `resource:${problem.id}:${endpoint.id}` : `tag:${endpoint.id}`;
      if (!nodes.has(id)) throw new Error(`Unknown graph endpoint in ${problem.id}: ${value}`);
      return id;
    }
    if (endpoint.id === problem.id) return rootId;
    return publicIndex.has(endpoint.id) ? `problem:${endpoint.id}` : undefined;
  }
  let omittedRelations = 0;
  for (const relation of problem.relations) {
    const source = resolveEndpoint(relation.from);
    const target = resolveEndpoint(relation.to);
    if (!source || !target) { omittedRelations++; continue; }
    for (const id of [source, target]) {
      if (nodes.has(id)) continue;
      const referenced = publicIndex.get(id.slice('problem:'.length))!;
      nodes.set(id, { id, kind: 'problem-reference', label: `${referenced.id} · ${referenced.problem.title}`,
        href: getProblemRoute(referenced), description: referenced.contest.name });
    }
    // A generic association (or Problem uses Tag) already expressed by membership adds no information.
    // Keep genuinely different semantic edges, e.g. Resource explains Problem or Problem implements Resource.
    const membership = source === rootId && (target.startsWith(`resource:${problem.id}:`) || target.startsWith('tag:'));
    if (membership && (relation.type === 'related' || (target.startsWith('tag:') && relation.type === 'uses'))) continue;
    addEdge(source, target, relation.type, false);
  }
  const compare = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  return { rootId, nodes: [...nodes.values()].sort(compare), edges: [...edges.values()].sort(compare), omittedRelations };
}

/** Safe inside a raw-text application/json script, including hostile metadata labels. */
export function serializeProblemGraph(graph: Pick<ProblemGraphData, 'nodes' | 'edges'>): string {
  return JSON.stringify(graph).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

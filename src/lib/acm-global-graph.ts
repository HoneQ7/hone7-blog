import type { ProblemMetadata } from './acm-schema.ts';
import { parseRelationEndpoint } from './acm-schema.ts';
import { getProblemRoute } from './acm.ts';
import { getTagUrl, sortProblems, STATUS_LABELS, formatDifficulty } from './acm-ui.ts';
import { createProblemSearchRecord } from './acm-search.ts';
import { problemNodeId, tagNodeId, graphEdgeId, GRAPH_EDGE_LABELS } from './acm-graph.ts';
import type { ProblemGraphNode, ProblemGraphEdge } from './acm-graph.ts';

export interface GlobalProblemNode extends ProblemGraphNode {
  kind: 'problem';
  problemId: string;
  shortId: string;
  platform: string;
  contestId: string;
  contestName: string;
  contestKey: string;
  status: ProblemMetadata['status'];
  statusLabel: string;
  difficulty: ProblemMetadata['difficulty'];
  difficultyLabel: string;
  tags: string[];
  searchText: string;
}
export interface GlobalTagNode extends ProblemGraphNode { kind: 'tag' }
export type GlobalGraphNode = GlobalProblemNode | GlobalTagNode;
export interface GlobalGraphData { nodes: GlobalGraphNode[]; edges: ProblemGraphEdge[] }

/** Public metadata only. No resources, inferred relations, I/O or Cytoscape instance. */
export function buildGlobalProblemGraph(problems: readonly ProblemMetadata[]): GlobalGraphData {
  const publicProblems = sortProblems(problems.filter((problem) => !problem.draft));
  const ids = new Set(publicProblems.map((problem) => problem.id));
  const tags = new Map<string, GlobalTagNode>();
  const edges = new Map<string, ProblemGraphEdge>();
  const nodes: GlobalProblemNode[] = publicProblems.map((problem) => ({
    id: problemNodeId(problem.id), kind: 'problem', problemId: problem.id, shortId: problem.problem.id,
    label: `${problem.problem.id.toUpperCase()} · ${problem.problem.title}`, href: getProblemRoute(problem),
    platform: problem.platform, contestId: problem.contest.id, contestName: problem.contest.name,
    contestKey: `${problem.platform}/${problem.contest.id}`, description: problem.contest.name,
    status: problem.status, statusLabel: STATUS_LABELS[problem.status],
    difficulty: problem.difficulty ? { ...problem.difficulty } : null,
    difficultyLabel: formatDifficulty(problem.difficulty), tags: [...problem.tags].sort(),
    searchText: createProblemSearchRecord({ ...problem, tags: [...problem.tags].sort() }).searchText
  }));
  function addEdge(source: string, target: string, type: ProblemGraphEdge['type'], implicit: boolean) {
    const id = graphEdgeId(source, target, type);
    edges.set(id, { id, source, target, type, label: GRAPH_EDGE_LABELS[type], implicit });
  }
  for (const problem of publicProblems) {
    for (const tag of problem.tags) {
      const id = tagNodeId(tag);
      tags.set(id, { id, kind: 'tag', label: tag, href: getTagUrl(tag) });
      addEdge(problemNodeId(problem.id), id, 'has-tag', true);
    }
    for (const relation of problem.relations) {
      const from = parseRelationEndpoint(relation.from), to = parseRelationEndpoint(relation.to);
      // Only explicit public Problem ↔ Problem semantics belong in this global view.
      if (from.kind !== 'problem' || to.kind !== 'problem' || !ids.has(from.id) || !ids.has(to.id)) continue;
      addEdge(problemNodeId(from.id), problemNodeId(to.id), relation.type, false);
    }
  }
  const compare = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  return { nodes: [...nodes, ...[...tags.values()].sort(compare)], edges: [...edges.values()].sort(compare) };
}

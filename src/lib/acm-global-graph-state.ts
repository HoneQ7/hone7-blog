import type { GlobalGraphData, GlobalProblemNode } from './acm-global-graph.ts';
import { matchesProblemFilters, readProblemFilters, writeProblemFilters } from './acm-search.ts';
import type { ProblemFilters } from './acm-search.ts';
import type { ProblemGraphNode } from './acm-graph.ts';

/** Canvas-only summary: preserve the complete metadata label in data, details and text links. */
export function getGlobalNodeLabel(node: Pick<ProblemGraphNode, 'kind' | 'label'>): string {
  const characters = [...node.label];
  const limit = node.kind === 'tag' ? 12 : 36;
  return characters.length > limit ? `${characters.slice(0, limit - 1).join('')}…` : node.label;
}

export interface GlobalGraphState extends ProblemFilters { contest: string; problem: string }
export function emptyGlobalGraphState(): GlobalGraphState {
  return { q: '', platform: '', status: '', tag: '', contest: '', problem: '' };
}
export function globalProblems(graph: GlobalGraphData): GlobalProblemNode[] {
  return graph.nodes.filter((node): node is GlobalProblemNode => node.kind === 'problem');
}
export function normalizeGlobalGraphState(state: GlobalGraphState, graph: GlobalGraphData): GlobalGraphState {
  const problems = globalProblems(graph);
  return {
    q: state.q.trim(),
    platform: problems.some(p => p.platform === state.platform) ? state.platform : '',
    status: ['todo', 'in-progress', 'solved', 'reviewed'].includes(state.status) ? state.status : '',
    tag: graph.nodes.some(n => n.kind === 'tag' && n.label === state.tag) ? state.tag : '',
    contest: problems.some(p => p.contestKey === state.contest) ? state.contest : '',
    problem: problems.some(p => p.problemId === state.problem) ? state.problem : ''
  };
}
export function readGlobalGraphState(search: string, graph: GlobalGraphData): GlobalGraphState {
  const params = new URLSearchParams(search);
  return normalizeGlobalGraphState({ ...readProblemFilters(search), contest: params.get('contest') ?? '', problem: params.get('problem') ?? '' }, graph);
}
export function writeGlobalGraphState(state: GlobalGraphState, search = ''): string {
  const params = new URLSearchParams(writeProblemFilters(state, search));
  for (const key of ['contest', 'problem'] as const) {
    if (state[key]) params.set(key, state[key]); else params.delete(key);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** An induced, one-hop view of the original graph. Filters are intersections, never data deletion. */
export function selectGlobalGraph(graph: GlobalGraphData, state: GlobalGraphState): GlobalGraphData {
  const eligible = globalProblems(graph).filter(p => matchesProblemFilters(p, state) && (!state.contest || p.contestKey === state.contest));
  let visible = eligible;
  if (state.problem) {
    const root = eligible.find(p => p.problemId === state.problem);
    if (!root) return { nodes: [], edges: [] };
    const neighborhood = new Set([root.id]);
    for (const edge of graph.edges) {
      if (edge.implicit) continue;
      if (edge.source === root.id) neighborhood.add(edge.target);
      if (edge.target === root.id) neighborhood.add(edge.source);
    }
    visible = eligible.filter(p => neighborhood.has(p.id));
  }
  const tags = new Set<string>();
  const focus = visible.find(p => p.problemId === state.problem);
  for (const problem of focus ? [focus] : visible) {
    for (const tag of problem.tags) if (!state.tag || state.tag === tag) tags.add(`tag:${tag}`);
  }
  const ids = new Set([...visible.map(p => p.id), ...tags]);
  return {
    nodes: graph.nodes.filter(n => ids.has(n.id)),
    edges: graph.edges.filter(e => ids.has(e.source) && ids.has(e.target))
  };
}

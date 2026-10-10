import type { ProblemGraphData } from '../lib/acm-graph';
import { createGraphRuntime, observeGraphs } from './acm-graph-runtime';

async function initializeGraph(section: HTMLElement) {
  const status = section.querySelector<HTMLElement>('[data-graph-status]');
  const dataElement = section.querySelector<HTMLScriptElement>('[data-graph-data]');
  if (!status || !dataElement) return;
  status.textContent = '正在加载关系图…';
  try {
    const graph = JSON.parse(dataElement.textContent ?? '') as ProblemGraphData;
    const links = new Map(graph.nodes.map(node => [node.id, node.href]));
    await createGraphRuntime(section, graph, {
      layout: { name: 'breadthfirst', roots: [graph.rootId], directed: true, circle: false,
        padding: 24, spacingFactor: 1.15, avoidOverlap: true, nodeDimensionsIncludeLabels: true, animate: false },
      onNode: id => {
        const href = links.get(id);
        if (!href) return;
        if (/^https?:\/\//i.test(href)) window.open(href, '_blank', 'noopener,noreferrer');
        else window.location.assign(href);
      }
    });
    status.textContent = `${graph.nodes.length} 个节点 · ${graph.edges.length} 条关系`;
  } catch (error) {
    status.textContent = '关系图暂时无法加载，请使用下方文本链接或题目资源列表。';
    console.error('ACM graph initialization failed:', error);
  }
}
observeGraphs('[data-problem-graph]', initializeGraph);

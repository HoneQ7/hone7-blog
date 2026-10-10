import type { Core } from 'cytoscape';
import type { GlobalGraphData, GlobalGraphNode } from '../lib/acm-global-graph';
import { emptyGlobalGraphState, globalProblems, getGlobalNodeLabel, normalizeGlobalGraphState, readGlobalGraphState,
  selectGlobalGraph, writeGlobalGraphState } from '../lib/acm-global-graph-state';
import { createGraphRuntime, observeGraphs } from './acm-graph-runtime';

async function initializeGlobalGraph(section: HTMLElement) {
  const data = section.querySelector<HTMLScriptElement>('[data-graph-data]');
  const form = section.querySelector<HTMLFormElement>('[data-global-filters]');
  const status = section.querySelector<HTMLElement>('[data-graph-status]');
  const detail = section.querySelector<HTMLElement>('[data-global-detail]');
  const content = section.querySelector<HTMLElement>('[data-global-detail-content]');
  if (!data || !form || !status || !detail || !content) return;
  const graph = JSON.parse(data.textContent ?? '') as GlobalGraphData;
  if (!globalProblems(graph).length) return;
  let state = readGlobalGraphState(location.search, graph);
  const nodeIndex = new Map(graph.nodes.map(node => [node.id, node]));
  let cy: Core;
  let declutter: () => void;
  let focusedNode: GlobalGraphNode | undefined;
  status.textContent = '正在加载知识图谱…';

  function controlsFromState() {
    for (const key of ['q', 'platform', 'status', 'tag', 'contest'] as const) {
      const control = form!.elements.namedItem(key) as HTMLInputElement | HTMLSelectElement;
      control.value = state[key];
    }
  }
  function showDetail(view: GlobalGraphData) {
    content!.replaceChildren();
    const selected = state.problem ? nodeIndex.get(`problem:${state.problem}`) : state.tag ? nodeIndex.get(`tag:${state.tag}`) : undefined;
    focusedNode = selected && view.nodes.some(node => node.id === selected.id) ? selected : undefined;
    const text = (tag: 'p' | 'h3', value: string) => {
      const element = document.createElement(tag); element.textContent = value; content!.append(element);
    };
    if (!focusedNode) { text('p', view.nodes.length ? '点击节点或下方聚焦按钮查看详情。' : '没有匹配的题目，请调整筛选或重置图谱。'); return; }
    text('h3', focusedNode.label);
    if (focusedNode.kind === 'problem') {
      text('p', `${focusedNode.platform} · ${focusedNode.contestName}`);
      text('p', `状态：${focusedNode.statusLabel} · ${focusedNode.difficultyLabel}`);
      text('p', `知识点：${focusedNode.tags.join('、') || '未标注'}`);
    } else {
      text('p', `相关题目：${globalProblems(view).filter(problem => problem.tags.includes(focusedNode!.label)).length}`);
    }
    const link = document.createElement('a');
    link.className = 'acm-button'; link.href = focusedNode.href;
    link.textContent = focusedNode.kind === 'problem' ? '打开题目' : '查看筛选结果';
    content!.append(link);
  }
  function render(updateUrl = true) {
    state = normalizeGlobalGraphState(state, graph);
    const view = selectGlobalGraph(graph, state);
    const columns = Math.max(1, Math.ceil(Math.sqrt(view.nodes.length)));
    cy.batch(() => {
      cy.elements().remove();
      cy.add([...view.nodes.map((node, i) => ({ data: { ...node, viewLabel: getGlobalNodeLabel(node) }, position: { x: i % columns * 240, y: Math.floor(i / columns) * 160 } })),
        ...view.edges.map(edge => ({ data: { ...edge } }))]);
      if (state.problem || state.tag) cy.nodes().addClass('emphasis');
    });
    if (view.nodes.length) cy.layout({ name: 'cose', randomize: false, animate: false, fit: true, padding: 24,
      nodeDimensionsIncludeLabels: true, nodeRepulsion: () => 6000, idealEdgeLength: () => 110,
      componentSpacing: 80, numIter: view.nodes.length > 300 ? 100 : 300 }).run();
    declutter();
    controlsFromState();
    const ids = new Set(view.nodes.map(node => node.id)), edgeIds = new Set(view.edges.map(edge => edge.id));
    const visibleProblems = globalProblems(view);
    section.querySelectorAll<HTMLElement>('[data-global-problem-id]').forEach(item => { item.hidden = !ids.has(item.dataset.globalProblemId!); });
    section.querySelectorAll<HTMLElement>('[data-global-tag-id]').forEach(item => {
      const node = nodeIndex.get(item.dataset.globalTagId!);
      item.hidden = !ids.has(item.dataset.globalTagId!);
      const count = item.querySelector('[data-global-tag-count]');
      if (count && node) count.textContent = String(visibleProblems.filter(problem => problem.tags.includes(node.label)).length);
    });
    section.querySelectorAll<HTMLElement>('[data-global-edge-id]').forEach(item => { item.hidden = !edgeIds.has(item.dataset.globalEdgeId!); });
    status!.textContent = view.nodes.length ? `${visibleProblems.length} 道题目 · ${view.nodes.length} 个节点 · ${view.edges.length} 条关系` : '没有匹配的题目。';
    showDetail(view);
    if (updateUrl) {
      const query = writeGlobalGraphState(state, location.search);
      history.replaceState(history.state, '', `${location.pathname}${query}${location.hash}`);
    }
  }
  function focus(id: string) {
    const node = nodeIndex.get(id);
    if (!node) return;
    if (node.kind === 'problem') state.problem = state.problem === node.problemId ? '' : node.problemId;
    else { state.problem = ''; state.tag = state.tag === node.label ? '' : node.label; }
    render();
  }
  function reset() { state = emptyGlobalGraphState(); render(); }
  try {
    const runtime = await createGraphRuntime(section, graph, {
      layout: { name: 'preset', fit: false }, declutter: true, labelForNode: getGlobalNodeLabel, onNode: focus, onReset: reset
    });
    cy = runtime.cy; declutter = runtime.declutter;
    form.hidden = false; detail.hidden = false;
    section.querySelectorAll<HTMLButtonElement>('[data-global-focus]').forEach(button => { button.hidden = false; });
    const onInput = () => {
      for (const key of ['q', 'platform', 'status', 'tag', 'contest'] as const) {
        const control = form.elements.namedItem(key) as HTMLInputElement | HTMLSelectElement;
        state[key] = control.value;
      }
      render();
    };
    form.addEventListener('input', onInput, { signal: runtime.signal });
    form.addEventListener('submit', event => event.preventDefault(), { signal: runtime.signal });
    form.addEventListener('reset', event => { event.preventDefault(); reset(); }, { signal: runtime.signal });
    section.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLButtonElement>('[data-global-focus]');
      if (button) focus(button.dataset.globalFocus!);
    }, { signal: runtime.signal });
    window.addEventListener('popstate', () => { state = readGlobalGraphState(location.search, graph); render(false); }, { signal: runtime.signal });
    render();
  } catch (error) {
    status.textContent = '知识图谱暂时无法加载，请使用下方题目与知识点链接。';
    console.error('ACM global graph initialization failed:', error);
  }
}
observeGraphs('[data-global-graph]', initializeGlobalGraph);

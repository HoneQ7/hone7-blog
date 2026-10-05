import type { Core, StylesheetJson } from 'cytoscape';
import type { ProblemGraphData } from '../lib/acm-graph';

function graphStyles(host: HTMLElement): StylesheetJson {
  const css = getComputedStyle(host);
  const color = (name: string) => css.getPropertyValue(name).trim();
  return [
    { selector: 'node', style: {
      label: 'data(label)', color: color('--text'), 'background-color': color('--surface-muted'),
      'border-color': color('--border'), 'border-width': 2, 'font-family': 'system-ui, sans-serif',
      'font-size': 14, 'text-wrap': 'wrap', 'text-max-width': '140px',
      'text-valign': 'center', 'text-halign': 'center', width: 160, height: 68
    } },
    { selector: 'node[kind="problem"]', style: {
      shape: 'round-rectangle', width: 180, height: 84, 'font-weight': 700,
      'border-width': 3, 'border-color': color('--accent'), 'background-color': color('--accent-soft')
    } },
    { selector: 'node[kind="resource"]', style: { shape: 'rectangle', width: 140, height: 60 } },
    { selector: 'node[kind="tag"]', style: { shape: 'ellipse', width: 110, height: 62, 'text-max-width': '90px', 'border-color': color('--cyan') } },
    { selector: 'node[kind="problem-reference"]', style: { shape: 'round-rectangle', 'border-style': 'dashed' } },
    { selector: 'edge', style: {
      label: 'data(label)', width: 2, 'curve-style': 'bezier', 'target-arrow-shape': 'triangle',
      'line-color': color('--text-muted'), 'target-arrow-color': color('--text-muted'),
      color: color('--text-muted'), 'font-size': 11, 'text-background-color': color('--surface'),
      'text-background-opacity': 1, 'text-background-padding': '3px'
    } },
    { selector: 'edge[?implicit]', style: { width: 1.5, 'line-style': 'dashed' } },
    { selector: 'edge[!implicit]', style: { width: 2.5, color: color('--accent-strong'), 'line-color': color('--accent'), 'target-arrow-color': color('--accent') } }
  ];
}

async function initializeGraph(section: HTMLElement) {
  const canvas = section.querySelector<HTMLElement>('[data-graph-canvas]');
  const status = section.querySelector<HTMLElement>('[data-graph-status]');
  const dataElement = section.querySelector<HTMLScriptElement>('[data-graph-data]');
  const controls = section.querySelector<HTMLElement>('[data-graph-controls]');
  if (!canvas || !status || !dataElement || !controls) return;
  let cy: Core | undefined;
  let resizeObserver: ResizeObserver | undefined;
  let themeObserver: MutationObserver | undefined;
  let resizeFrame = 0;
  const listeners = new AbortController();
  status.textContent = '正在加载关系图…';
  try {
    // Server-generated JSON only; metadata is never injected into HTML by this script.
    const graph = JSON.parse(dataElement.textContent ?? '') as ProblemGraphData;
    const { default: cytoscape } = await import('cytoscape');
    canvas.hidden = false;
    const links = new Map(graph.nodes.map((node) => [node.id, node.href]));
    cy = cytoscape({
      container: canvas,
      elements: [...graph.nodes.map((data) => ({ data })), ...graph.edges.map((data) => ({ data }))],
      style: graphStyles(section),
      layout: { name: 'breadthfirst', roots: [graph.rootId], directed: true, circle: false,
        padding: 24, spacingFactor: 1.15, avoidOverlap: true, nodeDimensionsIncludeLabels: true, animate: false },
      minZoom: .15, maxZoom: 3, boxSelectionEnabled: false
    });
    const instance = cy;
    instance.on('tap', 'node', (event) => {
      const href = links.get(event.target.id());
      if (!href) return;
      if (/^https?:\/\//i.test(href)) window.open(href, '_blank', 'noopener,noreferrer');
      else window.location.assign(href);
    });
    section.querySelector<HTMLButtonElement>('[data-graph-reset]')?.addEventListener('click', () => instance.fit(undefined, 24), { signal: listeners.signal });
    section.querySelectorAll<HTMLButtonElement>('[data-graph-zoom]').forEach((button) => {
      button.addEventListener('click', () => {
        const factor = button.dataset.graphZoom === 'in' ? 1.25 : .8;
        instance.zoom({ level: Math.max(instance.minZoom(), Math.min(instance.maxZoom(), instance.zoom() * factor)),
          renderedPosition: { x: instance.width() / 2, y: instance.height() / 2 } });
      }, { signal: listeners.signal });
    });
    themeObserver = new MutationObserver(() => instance.style(graphStyles(section)).update());
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    let width = canvas.clientWidth;
    let height = canvas.clientHeight;
    resizeObserver = new ResizeObserver(() => {
      if (canvas.clientWidth === width && canvas.clientHeight === height) return;
      width = canvas.clientWidth; height = canvas.clientHeight;
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => { instance.resize(); instance.fit(undefined, 24); });
    });
    resizeObserver.observe(canvas);
    controls.hidden = false;
    section.dataset.graphReady = 'true';
    status.textContent = `${graph.nodes.length} 个节点 · ${graph.edges.length} 条关系`;
    window.addEventListener('pagehide', (event) => {
      if (event.persisted) return; // Keep the live graph intact in the browser's back/forward cache.
      listeners.abort(); resizeObserver?.disconnect(); themeObserver?.disconnect();
      cancelAnimationFrame(resizeFrame); instance.destroy();
    }, { once: true });
  } catch (error) {
    listeners.abort(); resizeObserver?.disconnect(); themeObserver?.disconnect();
    cy?.destroy(); canvas.hidden = true; controls.hidden = true;
    status.textContent = '关系图暂时无法加载，请使用下方文本链接或题目资源列表。';
    console.error('ACM graph initialization failed:', error);
  }
}

const sections = document.querySelectorAll<HTMLElement>('[data-problem-graph]');
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      void initializeGraph(entry.target as HTMLElement);
    }
  }, { rootMargin: '200px' });
  sections.forEach((section) => observer.observe(section));
} else sections.forEach((section) => { void initializeGraph(section); });

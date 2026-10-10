import type { Core, StylesheetJson, LayoutOptions } from 'cytoscape';
import type { ProblemGraphNode, ProblemGraphEdge } from '../lib/acm-graph';

export function buildCytoscapeStyle(host: HTMLElement, compactLabels = false): StylesheetJson {
  const css = getComputedStyle(host);
  const color = (name: string) => css.getPropertyValue(name).trim();
  return [
    { selector: 'node', style: {
      label: compactLabels ? 'data(viewLabel)' : 'data(label)', color: color('--text'), 'background-color': color('--surface-muted'),
      'border-color': color('--border'), 'border-width': 2, 'font-family': 'system-ui, sans-serif',
      'font-size': 14, 'text-wrap': 'wrap', 'text-max-width': '140px',
      'text-overflow-wrap': compactLabels ? 'anywhere' : 'whitespace',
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
    { selector: 'edge[!implicit]', style: { width: 2.5, color: color('--accent-strong'), 'line-color': color('--accent'), 'target-arrow-color': color('--accent') } },
    { selector: 'node.overview', style: { label: '' } },
    { selector: 'node.emphasis', style: { 'border-width': 4 } }
  ];
}


export interface GraphRuntimeOptions {
  layout: LayoutOptions;
  onNode: (id: string) => void;
  onReset?: () => void;
  declutter?: boolean;
  labelForNode?: (node: ProblemGraphNode) => string;
}

/** Shared browser-only graph setup. One theme observer and resize observer per live graph. */
export async function createGraphRuntime(section: HTMLElement, graph: { nodes: ProblemGraphNode[]; edges: ProblemGraphEdge[] }, options: GraphRuntimeOptions) {
  const canvas = section.querySelector<HTMLElement>('[data-graph-canvas]')!;
  const controls = section.querySelector<HTMLElement>('[data-graph-controls]')!;
  const { default: cytoscape } = await import('cytoscape');
  canvas.hidden = false;
  const columns = Math.max(1, Math.ceil(Math.sqrt(graph.nodes.length)));
  const cy = cytoscape({
    container: canvas,
    elements: [...graph.nodes.map((data, i) => ({ data: { ...data, viewLabel: options.labelForNode?.(data) ?? data.label }, position: { x: (i % columns) * 240, y: Math.floor(i / columns) * 160 } })), ...graph.edges.map(data => ({ data: { ...data } }))],
    style: buildCytoscapeStyle(section, Boolean(options.labelForNode)), layout: options.layout,
    minZoom: options.declutter ? .02 : .15, maxZoom: 3, boxSelectionEnabled: false
  });
  const listeners = new AbortController();
  cy.on('tap', 'node', event => options.onNode(event.target.id()));
  section.querySelector<HTMLButtonElement>('[data-graph-reset]')?.addEventListener('click', () => {
    if (options.onReset) options.onReset(); else cy.fit(undefined, 24);
  }, { signal: listeners.signal });
  section.querySelectorAll<HTMLButtonElement>('[data-graph-zoom]').forEach(button => {
    button.addEventListener('click', () => {
      const factor = button.dataset.graphZoom === 'in' ? 1.25 : .8;
      cy.zoom({ level: Math.max(cy.minZoom(), Math.min(cy.maxZoom(), cy.zoom() * factor)),
        renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
    }, { signal: listeners.signal });
  });
  function declutter() {
    if (!options.declutter) return;
    const hide = cy.nodes().length > 40 && cy.zoom() < .65;
    cy.nodes().toggleClass('overview', hide);
    cy.nodes('.emphasis').removeClass('overview');
  }
  if (options.declutter) cy.on('zoom', declutter);
  const themeObserver = new MutationObserver(() => cy.style(buildCytoscapeStyle(section, Boolean(options.labelForNode))).update());
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  let width = canvas.clientWidth, height = canvas.clientHeight, resizeFrame = 0;
  const resizeObserver = new ResizeObserver(() => {
    if (canvas.clientWidth === width && canvas.clientHeight === height) return;
    width = canvas.clientWidth; height = canvas.clientHeight;
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => { cy.resize(); cy.fit(undefined, 24); });
  });
  resizeObserver.observe(canvas);
  const destroy = () => {
    listeners.abort(); themeObserver.disconnect(); resizeObserver.disconnect();
    cancelAnimationFrame(resizeFrame); cy.destroy();
  };
  window.addEventListener('pagehide', event => { if (!event.persisted) destroy(); }, { signal: listeners.signal });
  controls.hidden = false;
  section.dataset.graphReady = 'true';
  declutter();
  return { cy, signal: listeners.signal, destroy, declutter };
}

export function observeGraphs(selector: string, initialize: (section: HTMLElement) => Promise<void>) {
  const sections = document.querySelectorAll<HTMLElement>(selector);
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        observer.unobserve(entry.target); void initialize(entry.target as HTMLElement);
      }
    }, { rootMargin: '200px' });
    sections.forEach(section => observer.observe(section));
  } else sections.forEach(section => { void initialize(section); });
}

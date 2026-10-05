import assert from 'node:assert/strict';
import { test } from 'node:test';
import { problemSchema } from '../src/lib/acm-schema.ts';
import { buildProblemGraph, serializeProblemGraph, GRAPH_EDGE_LABELS } from '../src/lib/acm-graph.ts';
import { getTagUrl } from '../src/lib/acm-ui.ts';

const identity = 'example/template/a';
const root = `problem:${identity}`;
const resourceId = `resource:${identity}:explanation`;
function resource(id = 'explanation', overrides = {}) {
  return { id, type: 'explanation', title: `Fixture ${id}`, path: `${id}.html`, description: 'Test only.', ...overrides };
}
function fixture(overrides = {}) {
  return problemSchema.parse({ id: identity, platform: 'example',
    contest: { id: 'template', name: 'Example / Template', url: 'https://example.com/contest' },
    problem: { id: 'a', title: 'Fixture Problem', url: 'https://example.com/problem' },
    status: 'todo', difficulty: null, tags: ['动态规划', '树 & 空格'], resources: [resource()], ...overrides });
}
function related(overrides = {}) {
  return fixture({ id: 'other/template/b', platform: 'other',
    problem: { id: 'b', title: 'Fixture Reference', url: 'https://example.com/b' }, ...overrides });
}
function deepFreeze(value) {
  Object.freeze(value);
  for (const child of Object.values(value)) if (child && typeof child === 'object') deepFreeze(child);
  return value;
}

test('graph center is the current Problem with a metadata-derived route and label', () => {
  const graph = buildProblemGraph(fixture());
  assert.equal(graph.rootId, root);
  assert.deepEqual(graph.nodes.find(n => n.id === root), { id: root, kind: 'problem', label: 'A · Fixture Problem',
    href: '/acm/example/template/a/', description: 'Example / Template' });
});
test('resource nodes use the existing resolver, including Chinese filenames', () => {
  const graph = buildProblemGraph(fixture({ resources: [resource('explanation', { path: '列队题解.html' })] }));
  const node = graph.nodes.find(n => n.kind === 'resource');
  assert.equal(node.id, resourceId);
  assert.equal(node.href, `/acm-assets/${identity}/${encodeURIComponent('列队题解.html')}`);
  assert.equal(node.description, 'Test only.');
});
test('tag nodes reuse the encoded ACM query helper', () => {
  const graph = buildProblemGraph(fixture());
  assert.equal(graph.nodes.find(n => n.id === 'tag:树 & 空格').href, getTagUrl('树 & 空格'));
});
test('resource membership is implicit and needs no metadata relation', () => {
  const graph = buildProblemGraph(fixture());
  assert.ok(graph.edges.some(e => e.source === root && e.target === resourceId && e.type === 'has-resource' && e.implicit));
});
test('each tag gets one implicit knowledge edge', () => {
  const graph = buildProblemGraph(fixture());
  assert.equal(graph.edges.filter(e => e.type === 'has-tag').length, 2);
  assert.ok(graph.edges.every(e => e.implicit));
});
test('same resource ID on different Problems cannot collide', () => {
  const a = buildProblemGraph(fixture());
  const b = buildProblemGraph(related());
  assert.notEqual(a.nodes.find(n => n.kind === 'resource').id, b.nodes.find(n => n.kind === 'resource').id);
});
test('explicit resource endpoints map to namespaced nodes', () => {
  const graph = buildProblemGraph(fixture({ relations: [{ from: 'resource:explanation', to: root, type: 'explains' }] }));
  assert.ok(graph.edges.some(e => e.source === resourceId && e.target === root && e.type === 'explains' && !e.implicit));
});
test('explicit tag endpoints map to current tags', () => {
  const graph = buildProblemGraph(fixture({ relations: [{ from: 'resource:explanation', to: 'tag:动态规划', type: 'uses' }] }));
  assert.ok(graph.edges.some(e => e.source === resourceId && e.target === 'tag:动态规划' && e.label === GRAPH_EDGE_LABELS.uses));
});
test('public related Problem endpoints get a title and public route', () => {
  const graph = buildProblemGraph(fixture({ relations: [{ from: root, to: 'problem:other/template/b', type: 'related' }] }), [related()]);
  assert.deepEqual(graph.nodes.find(n => n.kind === 'problem-reference'), { id: 'problem:other/template/b', kind: 'problem-reference',
    label: 'other/template/b · Fixture Reference', href: '/acm/other/template/b/', description: 'Example / Template' });
  assert.ok(graph.edges.some(e => e.target === 'problem:other/template/b'));
});
test('draft related Problem identity, title and route never enter serialized graph', () => {
  const graph = buildProblemGraph(fixture({ relations: [{ from: root, to: 'problem:other/template/b', type: 'related' }] }), [related({ draft: true })]);
  assert.equal(graph.omittedRelations, 1);
  assert.ok(!serializeProblemGraph(graph).includes('other/template/b'));
  assert.ok(!serializeProblemGraph(graph).includes('Fixture Reference'));
});
test('missing related Problem is omitted without a guessed URL', () => {
  const graph = buildProblemGraph(fixture({ relations: [{ from: root, to: 'problem:missing/template/b', type: 'related' }] }));
  assert.equal(graph.omittedRelations, 1);
  assert.equal(graph.nodes.length, 4);
});
test('private-to-public relation does not leave an orphan public node', () => {
  const graph = buildProblemGraph(fixture({ relations: [{ from: 'problem:missing/template/b', to: 'problem:other/template/b', type: 'related' }] }), [related()]);
  assert.ok(!graph.nodes.some(n => n.kind === 'problem-reference'));
});
test('node and edge IDs remain stable across input reordering and label changes', () => {
  const data = fixture({ resources: [resource(), resource('code')], relations: [
    { from: 'resource:code', to: 'resource:explanation', type: 'supports' },
    { from: 'resource:explanation', to: root, type: 'explains' }
  ] });
  const reordered = structuredClone(data);
  reordered.resources.reverse(); reordered.tags.reverse(); reordered.relations.reverse();
  assert.deepEqual(buildProblemGraph(data), buildProblemGraph(reordered));
  reordered.problem.title = 'A renamed fixture'; reordered.resources[0].title = 'Different label';
  assert.deepEqual(buildProblemGraph(data).nodes.map(n => n.id), buildProblemGraph(reordered).nodes.map(n => n.id));
  assert.deepEqual(buildProblemGraph(data).edges.map(e => e.id), buildProblemGraph(reordered).edges.map(e => e.id));
});
test('builder never mutates deeply frozen input or the public index', () => {
  const data = deepFreeze(fixture()); const index = deepFreeze([related()]); const before = JSON.stringify([data, index]);
  buildProblemGraph(data, index);
  assert.equal(JSON.stringify([data, index]), before);
});
for (const field of ['resources', 'tags', 'relations']) test(`empty ${field} is supported`, () => {
  const graph = buildProblemGraph(fixture({ [field]: [] }));
  assert.ok(graph.nodes.some(n => n.kind === 'problem'));
  if (field !== 'relations') assert.ok(!graph.nodes.some(n => n.kind === (field === 'resources' ? 'resource' : 'tag')));
});
test('empty metadata memberships yield a valid center-only graph', () => {
  const graph = buildProblemGraph(fixture({ resources: [], tags: [], relations: [] }));
  assert.equal(graph.nodes.length, 1); assert.deepEqual(graph.edges, []);
});
test('multiple resources and tags produce exactly one node and edge each', () => {
  const graph = buildProblemGraph(fixture({ resources: [resource(), resource('code'), resource('debug')], tags: ['a', 'b', 'c'] }));
  assert.equal(graph.nodes.length, 7); assert.equal(graph.edges.length, 6);
});
test('exact duplicate relations are deduplicated defensively without changing metadata validation', () => {
  const data = fixture(); const relation = { from: 'resource:explanation', to: root, type: 'explains' };
  data.relations = [relation, relation];
  assert.equal(buildProblemGraph(data).edges.filter(e => e.type === 'explains').length, 1);
});
test('redundant generic memberships do not duplicate implicit edges', () => {
  const graph = buildProblemGraph(fixture({ relations: [
    { from: root, to: 'resource:explanation', type: 'related' },
    { from: root, to: 'tag:动态规划', type: 'uses' },
    { from: root, to: 'tag:树 & 空格', type: 'related' }
  ] }));
  assert.equal(graph.edges.length, 3); assert.ok(graph.edges.every(e => e.implicit));
});
test('different semantics and reverse directions are retained', () => {
  const graph = buildProblemGraph(fixture({ relations: [
    { from: root, to: 'resource:explanation', type: 'explains' },
    { from: 'resource:explanation', to: root, type: 'explains' }
  ] }));
  assert.equal(graph.edges.filter(e => !e.implicit).length, 2);
});
test('a related Problem reused in relations creates one node, not its own resources or tags', () => {
  const graph = buildProblemGraph(fixture({ relations: [
    { from: root, to: 'problem:other/template/b', type: 'related' },
    { from: 'problem:other/template/b', to: 'resource:explanation', type: 'supports' }
  ] }), [related()]);
  assert.equal(graph.nodes.filter(n => n.kind === 'problem-reference').length, 1);
  assert.equal(graph.nodes.filter(n => n.kind === 'resource').length, 1);
});
for (const type of ['explains', 'supports', 'implements', 'debugs', 'uses', 'related', 'prerequisite']) test(`explicit ${type} has a stable edge and centralized label`, () => {
  const graph = buildProblemGraph(fixture({ relations: [{ from: 'resource:explanation', to: root, type }] }));
  const edge = graph.edges.find(e => !e.implicit);
  assert.equal(edge.type, type); assert.equal(edge.label, GRAPH_EDGE_LABELS[type]);
  assert.equal(edge.id, `edge:${JSON.stringify([resourceId, root, type])}`);
});
test('invalid or missing local endpoints fail instead of producing phantom nodes', () => {
  for (const from of ['resource:missing', 'tag:missing', 'javascript:alert(1)']) {
    const data = fixture(); data.relations = [{ from, to: root, type: 'related' }];
    assert.throws(() => buildProblemGraph(data));
  }
});
test('external and site-absolute resource URLs remain resolved, never executed', () => {
  for (const href of ['https://example.com/a?q=1', '/blog/welcome/']) {
    const graph = buildProblemGraph(fixture({ resources: [resource('explanation', { path: href })] }));
    assert.equal(graph.nodes.find(n => n.kind === 'resource').href, href);
  }
});
test('JSON serialization prevents closing-script injection and losslessly roundtrips metadata', () => {
  const data = fixture(); data.problem.title = '</script><script>alert(1)</script>&\u2028\u2029';
  const graph = buildProblemGraph(data); const serialized = serializeProblemGraph(graph);
  assert.ok(!serialized.includes('<')); assert.ok(!serialized.includes('&'));
  assert.deepEqual(JSON.parse(serialized), graph);
});

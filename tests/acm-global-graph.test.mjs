import assert from 'node:assert/strict';
import { test } from 'node:test';
import { problemSchema } from '../src/lib/acm-schema.ts';
import { buildGlobalProblemGraph } from '../src/lib/acm-global-graph.ts';
import { emptyGlobalGraphState, globalProblems, getGlobalNodeLabel, normalizeGlobalGraphState, readGlobalGraphState,
  selectGlobalGraph, writeGlobalGraphState } from '../src/lib/acm-global-graph-state.ts';
import { graphEdgeId, serializeProblemGraph, getGlobalGraphUrl } from '../src/lib/acm-graph.ts';
import { getTagUrl } from '../src/lib/acm-ui.ts';

function fixture(platform = 'example', contest = 'template', id = 'a', overrides = {}) {
  return problemSchema.parse({ id: `${platform}/${contest}/${id}`, platform,
    contest: { id: contest, name: `Example / Template ${contest}`, url: 'https://example.com/contest' },
    problem: { id, title: `Fixture ${id}`, url: 'https://example.com/problem' },
    status: 'reviewed', difficulty: null, tags: ['树状数组'],
    resources: [{ id: 'explanation', type: 'explanation', title: 'Fixture resource', path: 'explanation.html', description: '' }], ...overrides });
}
function fixtures() {
  return [
    fixture('example', 'template', 'a', { tags: ['树状数组', 'a-only'], relations: [{ from: 'problem:example/template/a', to: 'problem:example/template/b', type: 'related' }] }),
    fixture('example', 'template', 'b', { tags: ['树状数组', 'b-only'], status: 'solved', relations: [{ from: 'problem:example/template/b', to: 'problem:example/template/c', type: 'prerequisite' }] }),
    fixture('example', 'template', 'c', { draft: true, tags: ['PRIVATE TAG'], problem: { id: 'c', title: 'PRIVATE TITLE', url: 'https://example.com/private' } })
  ];
}
const state = values => ({ ...emptyGlobalGraphState(), ...values });
const view = (values, data = fixtures()) => selectGlobalGraph(buildGlobalProblemGraph(data), state(values));
function freezeDeep(value) {
  Object.freeze(value); for (const child of Object.values(value)) if (child && typeof child === 'object') freezeDeep(child); return value;
}

test('global empty collection yields empty nodes and edges', () => assert.deepEqual(buildGlobalProblemGraph([]), { nodes: [], edges: [] }));
test('one Problem works without resources or relations in the global view', () => {
  const graph = buildGlobalProblemGraph([fixture()]); assert.equal(graph.nodes.length, 2); assert.equal(graph.edges.length, 1);
  const problem = globalProblems(graph)[0];
  assert.equal(problem.id, 'problem:example/template/a'); assert.equal(problem.label, 'A · Fixture a');
  assert.equal(problem.href, '/acm/example/template/a/'); assert.equal(problem.statusLabel, '已复盘');
  assert.equal(problem.contestKey, 'example/template'); assert.deepEqual(problem.tags, ['树状数组']);
});
test('multi-Problem A/B public and C draft fixture has exactly two public Problems', () => assert.equal(globalProblems(buildGlobalProblemGraph(fixtures())).length, 2));
test('shared tag is one node, with separate per-Problem membership edges', () => {
  const graph = buildGlobalProblemGraph(fixtures()); assert.equal(graph.nodes.filter(n => n.id === 'tag:树状数组').length, 1);
  assert.equal(graph.edges.filter(e => e.target === 'tag:树状数组').length, 2);
});
test('global metadata excludes every resource and resource URL', () => {
  const graph = buildGlobalProblemGraph(fixtures()); const json = serializeProblemGraph(graph);
  assert.ok(!graph.nodes.some(n => n.kind === 'resource')); assert.ok(!json.includes('Fixture resource')); assert.ok(!json.includes('explanation.html'));
});
test('private Problem identity, metadata, route and tag are never serialized', () => {
  const json = serializeProblemGraph(buildGlobalProblemGraph(fixtures()));
  for (const privateValue of ['example/template/c', 'PRIVATE TAG', 'PRIVATE TITLE', '/private']) assert.ok(!json.includes(privateValue));
});
test('explicit public A → B relation is retained with centralized label', () => {
  const edge = buildGlobalProblemGraph(fixtures()).edges.find(e => !e.implicit);
  assert.equal(edge.type, 'related'); assert.equal(edge.label, '相关'); assert.equal(edge.target, 'problem:example/template/b');
});
test('reverse direction and different relation types remain separate', () => {
  const data = fixtures(); data[1].relations.push({ from: 'problem:example/template/b', to: 'problem:example/template/a', type: 'related' }, { from: 'problem:example/template/a', to: 'problem:example/template/b', type: 'supports' });
  assert.equal(buildGlobalProblemGraph(data).edges.filter(e => !e.implicit).length, 3);
});
test('duplicate triple declared by multiple metadata files creates one global edge', () => {
  const data = fixtures(); data[1].relations.push({ ...data[0].relations[0] });
  assert.equal(buildGlobalProblemGraph(data).edges.filter(e => !e.implicit).length, 1);
});
test('missing and draft Problem targets never produce phantom public nodes or edges', () => {
  const data = fixtures(); data[0].relations.push({ from: 'problem:example/template/a', to: 'problem:missing/template/z', type: 'related' });
  const graph = buildGlobalProblemGraph(data); assert.equal(graph.edges.filter(e => !e.implicit).length, 1);
  assert.ok(!serializeProblemGraph(graph).includes('missing/template/z'));
});
test('relations declared only on a private Problem do not leak even between public endpoints', () => {
  const data = fixtures(); data[0].relations = []; data[2].relations = [{ from: 'problem:example/template/a', to: 'problem:example/template/b', type: 'related' }];
  assert.ok(buildGlobalProblemGraph(data).edges.every(e => e.implicit));
});
test('Resource/Tag explicit relations are excluded from global edge semantics', () => {
  const data = fixture(undefined, undefined, undefined, { relations: [{ from: 'resource:explanation', to: 'tag:树状数组', type: 'uses' }, { from: 'tag:树状数组', to: 'problem:example/template/a', type: 'uses' }] });
  assert.equal(buildGlobalProblemGraph([data]).edges.length, 1);
});
test('stable node IDs and edge tuple IDs survive label updates', () => {
  const data = fixtures(); const before = buildGlobalProblemGraph(data); data[0].problem.title = 'Renamed';
  const after = buildGlobalProblemGraph(data); assert.deepEqual(before.nodes.map(n => n.id), after.nodes.map(n => n.id));
  assert.deepEqual(before.edges.map(e => e.id), after.edges.map(e => e.id));
  assert.ok(before.edges.some(e => e.id === graphEdgeId('problem:example/template/a', 'problem:example/template/b', 'related')));
});
test('node and edge sorting is independent of collection, tag and relation order', () => {
  const a = fixtures(); const b = structuredClone(a).reverse(); for (const p of b) { p.tags.reverse(); p.relations.reverse(); }
  const first = buildGlobalProblemGraph(a), second = buildGlobalProblemGraph(b);
  assert.deepEqual(first, second);
});
test('deeply frozen metadata and arrays remain unchanged', () => {
  const input = freezeDeep(fixtures()); const before = JSON.stringify(input); buildGlobalProblemGraph(input); assert.equal(JSON.stringify(input), before);
});
test('natural Problem order is platform, contest and numeric Problem ID', () => {
  const graph = buildGlobalProblemGraph(['10', '2', '1'].map(id => fixture('example', 'template', id)));
  assert.deepEqual(globalProblems(graph).map(n => n.shortId), ['1', '2', '10']);
});
test('Unicode tag identity is preserved and tag URL uses the existing encoder', () => {
  const tag = '动态规划 & 空格'; const node = buildGlobalProblemGraph([fixture(undefined, undefined, undefined, { tags: [tag] })]).nodes.find(n => n.kind === 'tag');
  assert.equal(node.id, `tag:${tag}`); assert.equal(node.href, getTagUrl(tag));
});
test('same short Problem ID across contests and platforms never collides', () => {
  const graph = buildGlobalProblemGraph([fixture(), fixture('example', 'second'), fixture('other')]);
  assert.equal(new Set(globalProblems(graph).map(n => n.id)).size, 3);
});
test('same resource IDs on many Problems do not affect global counts', () => assert.equal(buildGlobalProblemGraph([fixture(), fixture('example', 'second')]).nodes.length, 3));
test('platform filtering removes Problems, their edges and orphan tags', () => {
  const graph = view({ platform: 'other' }, [...fixtures(), fixture('other', 'template', 'd', { tags: ['other-only'] })]);
  assert.deepEqual(graph.nodes.map(n => n.id), ['problem:other/template/d', 'tag:other-only']); assert.equal(graph.edges.length, 1);
});
test('status filtering keeps only the intersection with existing public data', () => assert.deepEqual(globalProblems(view({ status: 'reviewed' })).map(p => p.shortId), ['a']));
test('tag focus shows just the selected tag and its Problems, not other tags', () => {
  const graph = view({ tag: '树状数组' }); assert.equal(graph.nodes.length, 3); assert.equal(graph.edges.length, 3);
  assert.equal(graph.nodes.filter(n => n.kind === 'tag').length, 1);
});
for (const q of ['Fixture a', 'a', 'Example / Template', 'example', '树状数组', 'ＦＩＸＴＵＲＥ']) test(`search covers metadata field: ${q}`, () => assert.ok(globalProblems(view({ q })).length > 0));
test('search mismatch yields no orphan tags or edges', () => assert.deepEqual(view({ q: 'nonexistent' }), { nodes: [], edges: [] }));
test('combined query/platform/status/tag/contest filters form an intersection', () => {
  const graph = view({ q: 'Fixture a', platform: 'example', status: 'reviewed', tag: '树状数组', contest: 'example/template' });
  assert.equal(globalProblems(graph).length, 1); assert.equal(graph.nodes.length, 2);
});
test('contest filtering separates same contest IDs across platforms', () => {
  const graph = view({ contest: 'other/template' }, [...fixtures(), fixture('other')]); assert.equal(globalProblems(graph).length, 1); assert.equal(globalProblems(graph)[0].platform, 'other');
});
test('query parser supports combinations and encoded Problem focus', () => {
  const graph = buildGlobalProblemGraph(fixtures()); const result = readGlobalGraphState('?q=fixture+&platform=example&status=reviewed&tag='+encodeURIComponent('树状数组')+'&contest=example%2Ftemplate&problem=example%2Ftemplate%2Fa', graph);
  assert.deepEqual(result, state({ q: 'fixture', platform: 'example', status: 'reviewed', tag: '树状数组', contest: 'example/template', problem: 'example/template/a' }));
});
test('invalid query values fall back safely without exposing private focus IDs', () => {
  const graph = buildGlobalProblemGraph(fixtures()); assert.deepEqual(readGlobalGraphState('?status=bad&platform=bad&tag=bad&contest=bad&problem=example/template/c', graph), state({}));
});
test('query serializer encodes tags and focus, preserves unrelated params, and deletes defaults', () => {
  const s = state({ tag: '树 & 空格', problem: 'example/template/a' }); const query = writeGlobalGraphState(s, '?utm_source=test&tag=old&tag=duplicate'); const params = new URLSearchParams(query);
  assert.equal(params.get('tag'), s.tag); assert.equal(params.get('problem'), s.problem); assert.equal(params.get('utm_source'), 'test'); assert.equal(params.getAll('tag').length, 1);
  assert.equal(writeGlobalGraphState(state({}), query), '?utm_source=test'); assert.equal(getGlobalGraphUrl('example/template/a'), '/acm/graph/?problem=example%2Ftemplate%2Fa');
});
test('current Problem focus includes its tags and one-hop related public Problems', () => {
  const graph = view({ problem: 'example/template/a' }); assert.equal(globalProblems(graph).length, 2);
  assert.ok(graph.nodes.some(n => n.id === 'tag:a-only')); assert.ok(!graph.nodes.some(n => n.id === 'tag:b-only'));
});
test('focus respects active filters rather than expanding to hidden Platforms or statuses', () => {
  const graph = view({ problem: 'example/template/a', status: 'reviewed' }); assert.equal(globalProblems(graph).length, 1);
});
test('focus of a Problem excluded by search produces an empty view', () => assert.deepEqual(view({ q: 'Fixture b', problem: 'example/template/a' }), { nodes: [], edges: [] }));
test('clearing focus/query restores the original graph without input data loss', () => {
  const graph = freezeDeep(buildGlobalProblemGraph(fixtures())); const before = JSON.stringify(graph); selectGlobalGraph(graph, state({ q: 'Fixture a' }));
  assert.deepEqual(selectGlobalGraph(graph, state({})), graph); assert.equal(JSON.stringify(graph), before);
});
test('all seven explicit Problem relation types are retained', () => {
  const data = fixtures(); data[0].relations = ['explains','supports','implements','debugs','uses','related','prerequisite'].map(type => ({ from: 'problem:example/template/a', to: 'problem:example/template/b', type }));
  assert.equal(buildGlobalProblemGraph(data).edges.filter(e => !e.implicit).length, 7);
});
test('default graph without tags still includes public isolated Problems', () => {
  const graph = buildGlobalProblemGraph([fixture(undefined, undefined, undefined, { tags: [] })]); assert.equal(graph.nodes.length, 1); assert.equal(graph.edges.length, 0);
});

test('global display labels bound long text without altering full labels or splitting Unicode codepoints', () => {
  const node = { kind: 'problem', label: '中文😀'.repeat(30) };
  assert.equal([...getGlobalNodeLabel(node)].length, 36); assert.equal(node.label, '中文😀'.repeat(30));
  assert.equal([...getGlobalNodeLabel({ kind: 'tag', label: '知识点'.repeat(30) })].length, 12);
  assert.equal(getGlobalNodeLabel({ kind: 'problem', label: 'L · Activity Rehearsal' }), 'L · Activity Rehearsal');
});

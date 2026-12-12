import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, mkdir, open, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { problemSchema, segmentSchema, problemIdSchema, parseRelationEndpoint } from '../src/lib/acm-schema.ts';
import {
  getProblemAssetBase, getProblemRoute, getContestRoute, getPlatformRoute,
  groupProblemsByPlatform, groupProblemsByContest, resolveProblemResourceUrl
} from '../src/lib/acm.ts';
import { validateAcm, formatValidationError } from '../scripts/validate-acm.mjs';
import {
  naturalCompare, sortProblemsById, aggregatePlatforms, aggregateContests, getProblemStats,
  getTagUrl, getPlatformLabel, STATUS_LABELS, getResourceAction, isHtmlPreview
} from '../src/lib/acm-ui.ts';
import { createProblemSearchRecord, matchesProblemFilters, readProblemFilters, writeProblemFilters } from '../src/lib/acm-search.ts';
import { buildAcmUiFixture, fixtureTag, getUiFixtureMetadata } from './acm-ui-fixture.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const run = promisify(execFile);
const commandEnv = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' };
// Child CLIs must not inherit Node's test-runner reporting protocol.
delete commandEnv.NODE_TEST_CONTEXT;

function template(overrides = {}) {
  return {
    id: 'example-platform/template-contest/template-problem',
    platform: 'example-platform',
    contest: { id: 'template-contest', name: 'Fixture contest', url: 'https://example.com/contest' },
    problem: { id: 'template-problem', title: 'Fixture problem', url: 'https://example.com/problem' },
    status: 'todo', difficulty: null,
    ...overrides
  };
}

function resource(overrides = {}) {
  return { id: 'visualization', type: 'visualization', title: 'Fixture HTML', path: 'visualization.html', description: '', ...overrides };
}

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'hone7-acm-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function saveMetadata(directory, metadata, filename = `${metadata.id}.json`) {
  const file = path.join(directory, 'src/content/problems', filename);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(metadata));
  return file;
}

async function saveAsset(directory, metadata, filename = 'visualization.html') {
  const file = path.join(directory, 'public/acm-assets', metadata.id, filename);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, '<!doctype html><title>Test fixture</title>');
  return file;
}

test('defaults, nullable difficulty, and inferred model are accepted', () => {
  const problem = problemSchema.parse(template());
  assert.deepEqual(problem.tags, []);
  assert.deepEqual(problem.resources, []);
  assert.deepEqual(problem.relations, []);
  assert.equal(problem.draft, false);
  assert.equal(problemSchema.parse(template({ resources: [resource()] })).resources[0].display, 'link');
  assert.equal(problemSchema.parse(template({ difficulty: { system: 'fixture', label: 'test', value: 123 } })).difficulty.value, 123);
});

test('IDs, enum values, required descriptions, and misspelled fields fail', () => {
  // JavaScript's regex $ can match before a trailing newline; IDs must still reject it.
  assert.equal(segmentSchema.safeParse('g\n').success, false);
  assert.equal(problemIdSchema.safeParse('example-platform/template-contest/g\n').success, false);
  for (const metadata of [
    template({ id: 'example-platform/template-contest/wrong' }),
    template({ platform: 'ExamplePlatform' }),
    template({ status: 'accepted' }),
    template({ contest: { id: 'template-contest', name: 'Fixture', url: 'file:///tmp/contest' } }),
    template({ difficulty: { system: 'fixture', label: 'test', value: Infinity } }),
    template({ resources: [resource({ id: 'Bad_ID' })] }),
    template({ resources: [resource({ type: 'unknown' })] }),
    template({ resources: [resource({ format: 'unknown' })] }),
    template({ resources: [resource({ display: 'unknown' })] }),
    template({ resources: [resource({ description: undefined })] }),
    template({ resoruces: [] })
  ]) assert.equal(problemSchema.safeParse(metadata).success, false);
});

test('paths resolve without changing site or external links', () => {
  const problem = problemSchema.parse(template());
  const base = '/acm-assets/example-platform/template-contest/template-problem/';
  assert.equal(getProblemAssetBase(problem), base);
  assert.equal(resolveProblemResourceUrl(problem, resource()), `${base}visualization.html`);
  assert.equal(resolveProblemResourceUrl(problem, resource({ path: './assets/示例 图.html?mode=1#step' })), `${base}assets/${encodeURIComponent('示例 图.html')}?mode=1#step`);
  for (const url of ['/blog/dp-learning-note/#状态', 'https://example.com/doc?q=1#proof', 'http://example.com/doc']) {
    assert.equal(resolveProblemResourceUrl(problem, resource({ path: url })), url);
  }
  assert.equal(resolveProblemResourceUrl(problem, resource({ path: `${base}visualization.html` })), `${base}visualization.html`);
});

test('unsafe resource paths fail in both schema and resolver', async (t) => {
  const problem = problemSchema.parse(template());
  for (const unsafe of [
    '../outside.html', '../../outside.html', 'assets/../outside.html',
    '%2e%2e/outside.html', '%252e%252e/outside.html', 'assets%2f..%2foutside.html',
    '%2fhome/test.html', 'assets/%5c..%5coutside.html', 'assets\\..\\outside.html',
    'file:///tmp/a.html', 'ftp://example.com/a.html', 'javascript:alert(1)',
    'C:/tmp/a.html', 'C:\\tmp\\a.html', '/home/user/a.html', '/Users/user/a.html',
    '/tmp/a.html', '//example.com/a.html', 'https://', 'https://example.com\\a.html',
    '/blog/../outside.html', 'bad%encoding.html', '', ' visualization.html',
    '/acm-assets/other-platform/other-contest/other-problem/a.html'
  ]) {
    await t.test(unsafe || '(empty)', () => {
      assert.equal(problemSchema.safeParse(template({ resources: [resource({ path: unsafe })] })).success, false);
      assert.throws(() => resolveProblemResourceUrl(problem, resource({ path: unsafe })));
    });
  }
});

test('relations validate syntax, references, and exact duplicate triples', () => {
  const valid = template({
    tags: ['动态规划'], resources: [resource()],
    relations: [
      { from: 'resource:visualization', to: 'tag:动态规划', type: 'uses' },
      { from: 'problem:example-platform/template-contest/template-problem', to: 'resource:visualization', type: 'explains' }
    ]
  });
  assert.equal(problemSchema.safeParse(valid).success, true);
  assert.deepEqual(parseRelationEndpoint('tag:动态规划'), { kind: 'tag', id: '动态规划' });
  for (const metadata of [
    { ...valid, tags: ['动态规划', '动态规划'] },
    { ...valid, resources: [resource(), resource()] },
    { ...valid, relations: [valid.relations[0], valid.relations[0]] },
    { ...valid, relations: [{ from: 'resource:missing', to: 'tag:动态规划', type: 'uses' }] },
    { ...valid, relations: [{ from: 'resource:visualization', to: 'tag:missing', type: 'uses' }] },
    { ...valid, relations: [{ from: 'resource:visualization', to: 'unknown:thing', type: 'uses' }] },
    { ...valid, relations: [{ from: 'resource:visualization', to: 'problem:bad', type: 'related' }] }
  ]) assert.equal(problemSchema.safeParse(metadata).success, false);
  assert.equal(problemSchema.safeParse({ ...valid, relations: [valid.relations[0], { ...valid.relations[0], type: 'related' }] }).success, true);
});

test('routes and grouping preserve input and separate contests by platform', () => {
  const first = problemSchema.parse(template());
  const second = problemSchema.parse(template({ platform: 'other-platform', id: 'other-platform/template-contest/template-problem' }));
  const items = Object.freeze([first, second]);
  assert.equal(getPlatformRoute(first), '/acm/example-platform/');
  assert.equal(getContestRoute(first), '/acm/example-platform/template-contest/');
  assert.equal(getProblemRoute(first), '/acm/example-platform/template-contest/template-problem/');
  assert.deepEqual([...groupProblemsByPlatform(items).keys()], ['example-platform', 'other-platform']);
  assert.deepEqual([...groupProblemsByContest(items).keys()], ['example-platform/template-contest', 'other-platform/template-contest']);
  assert.deepEqual(items, [first, second]);
});

test('validator accepts an empty directory and valid draft metadata', async (t) => {
  const directory = await fixture(t);
  assert.deepEqual(await validateAcm(directory), { fileCount: 0, problemCount: 0, sidecarCount: 0, problems: [], errors: [] });
  const metadata = template({ draft: true, resources: [resource()], tags: ['Fixture topic'] });
  await saveMetadata(directory, metadata);
  await saveAsset(directory, metadata);
  assert.deepEqual((await validateAcm(directory)).errors, []);
});

test('validator reports broken JSON with its file', async (t) => {
  const directory = await fixture(t);
  const file = await saveMetadata(directory, template());
  await writeFile(file, '{ broken JSON');
  const result = await validateAcm(directory);
  assert.equal(result.errors[0].field, 'JSON');
  assert.match(result.errors[0].file, /template-problem\.json$/);
});

test('validator detects raw duplicate IDs and noncanonical metadata filenames', async (t) => {
  const directory = await fixture(t);
  const metadata = template();
  await saveMetadata(directory, metadata);
  await saveMetadata(directory, metadata, 'example-platform/template-contest/renamed.json');
  const result = await validateAcm(directory);
  assert.ok(result.errors.some((error) => /Duplicate Problem ID/.test(error.message)));
  assert.ok(result.errors.some((error) => error.field === 'metadata path'));
});

test('drafts must pass schema validation too', async (t) => {
  const directory = await fixture(t);
  await saveMetadata(directory, template({ draft: true, id: 'example-platform/template-contest/wrong' }));
  assert.ok((await validateAcm(directory)).errors.some((error) => error.field === 'id'));
});

test('contest names and URLs must agree across files', async (t) => {
  const directory = await fixture(t);
  await saveMetadata(directory, template());
  await saveMetadata(directory, template({
    id: 'example-platform/template-contest/second-problem',
    problem: { id: 'second-problem', title: 'Second fixture', url: 'https://example.com/second' },
    contest: { id: 'template-contest', name: 'Different fixture', url: 'https://example.com/different' }
  }));
  const fields = (await validateAcm(directory)).errors.map((error) => error.field);
  assert.ok(fields.includes('contest.name'));
  assert.ok(fields.includes('contest.url'));
});

test('cross-problem endpoints must resolve to valid metadata', async (t) => {
  const directory = await fixture(t);
  const metadata = template({ relations: [{
    from: 'problem:example-platform/template-contest/template-problem',
    to: 'problem:example-platform/template-contest/second-problem', type: 'related'
  }] });
  await saveMetadata(directory, metadata);
  assert.ok((await validateAcm(directory)).errors.some((error) => error.field === 'relations.0.to'));
  await saveMetadata(directory, template({
    id: 'example-platform/template-contest/second-problem',
    problem: { id: 'second-problem', title: 'Second fixture', url: 'https://example.com/second' }
  }));
  assert.deepEqual((await validateAcm(directory)).errors, []);
});

test('missing assets have Problem, file, field and resource context; query/hash are ignored for disk checks', async (t) => {
  const directory = await fixture(t);
  const metadata = template({ resources: [resource({ path: 'visualization.html?mode=1#step' })] });
  await saveMetadata(directory, metadata);
  const result = await validateAcm(directory);
  assert.equal(result.errors.length, 1);
  const formatted = formatValidationError(result.errors[0]);
  assert.match(formatted, /Problem: example-platform\/template-contest\/template-problem/);
  assert.match(formatted, /File: src\/content\/problems\//);
  assert.match(formatted, /Field: resources\.0\.path/);
  assert.match(formatted, /Resource: visualization/);
  assert.match(formatted, /Missing asset:\npublic\/acm-assets\/example-platform\/template-contest\/template-problem\/visualization\.html/);
  await saveAsset(directory, metadata);
  assert.deepEqual((await validateAcm(directory)).errors, []);
});

test('blog and external resource links need no local asset', async (t) => {
  const directory = await fixture(t);
  await saveMetadata(directory, template({ resources: [
    resource({ id: 'article', type: 'article', path: '/blog/example-template/#proof' }),
    resource({ id: 'external', path: 'https://example.com/resource' })
  ] }));
  assert.deepEqual((await validateAcm(directory)).errors, []);
});

test('absolute ACM asset URLs and Unicode filenames are checked on disk', async (t) => {
  const directory = await fixture(t);
  const filename = '示例 图.html';
  const metadata = template({ resources: [resource({
    path: `/acm-assets/example-platform/template-contest/template-problem/${encodeURIComponent(filename)}`
  })] });
  await saveMetadata(directory, metadata);
  await saveAsset(directory, metadata, filename);
  assert.deepEqual((await validateAcm(directory)).errors, []);
});

test('local resources must be files, not directories', async (t) => {
  const directory = await fixture(t);
  const metadata = template({ resources: [resource()] });
  await saveMetadata(directory, metadata);
  await mkdir(path.join(directory, 'public/acm-assets', metadata.id, 'visualization.html'), { recursive: true });
  assert.ok((await validateAcm(directory)).errors.some((error) => /not a regular file/.test(error.message)));
});

test('metadata directory symlinks are rejected instead of hiding entries from raw ID checks', async (t) => {
  const directory = await fixture(t);
  await saveMetadata(directory, template());
  await symlink(path.join(directory, 'src/content/problems/example-platform'), path.join(directory, 'src/content/problems/alias'));
  assert.ok((await validateAcm(directory)).errors.some((error) => /Metadata symlinks/.test(error.message)));
});

test('asset symlinks cannot escape the problem directory', async (t) => {
  const directory = await fixture(t);
  const metadata = template({ resources: [resource()] });
  await saveMetadata(directory, metadata);
  const outside = path.join(directory, 'outside.html');
  await writeFile(outside, 'Fixture outside resource');
  const base = path.join(directory, 'public/acm-assets', metadata.id);
  await mkdir(base, { recursive: true });
  await symlink(outside, path.join(base, 'visualization.html'));
  assert.ok((await validateAcm(directory)).errors.some((error) => /symlink traversal/.test(error.message)));
});

test('a symlinked problem directory cannot alias another problem', async (t) => {
  const directory = await fixture(t);
  const metadata = template({ resources: [resource()] });
  await saveMetadata(directory, metadata);
  const base = path.join(directory, 'public/acm-assets', metadata.platform, metadata.contest.id);
  await mkdir(path.join(base, 'other-problem'), { recursive: true });
  await writeFile(path.join(base, 'other-problem/visualization.html'), 'Fixture sibling asset');
  await symlink(path.join(base, 'other-problem'), path.join(base, metadata.problem.id));
  assert.ok((await validateAcm(directory)).errors.some((error) => /symlink traversal/.test(error.message)));
});

test('validator CLI returns a failure code for invalid fixture data', async (t) => {
  const directory = await fixture(t);
  await saveMetadata(directory, template({ resources: [resource()] }));
  await mkdir(path.join(directory, 'scripts'), { recursive: true });
  await symlink(path.join(root, 'src/lib'), path.join(directory, 'src/lib'));
  const script = path.join(directory, 'scripts/validate-acm.mjs');
  await writeFile(script, await readFile(path.join(root, 'scripts/validate-acm.mjs')));
  const errorLog = path.join(directory, 'stderr.log');
  const handle = await open(errorLog, 'w');
  let exitCode;
  try {
    exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--experimental-strip-types', script], {
        env: commandEnv, stdio: ['ignore', 'ignore', handle.fd]
      });
      child.once('error', reject);
      child.once('close', resolve);
    });
  } finally {
    await handle.close();
  }
  assert.equal(exitCode, 1);
  const output = await readFile(errorLog, 'utf8');
  assert.match(output, /\[ACM validation error\]/);
  assert.match(output, /Missing asset/);
});

test('Astro uses metadata IDs after file rename, recognizes blog, and filters public problems', async (t) => {
  const directory = await fixture(t);
  const publicMetadata = template();
  const draftMetadata = template({
    id: 'example-platform/template-contest/draft-problem', draft: true,
    problem: { id: 'draft-problem', title: 'Draft fixture', url: 'https://example.com/draft' }
  });
  await saveMetadata(directory, publicMetadata, 'example-platform/template-contest/renamed-fixture.json');
  await saveMetadata(directory, draftMetadata);
  await symlink(path.join(root, 'node_modules'), path.join(directory, 'node_modules'));
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ type: 'module' }));
  await writeFile(path.join(directory, 'astro.config.mjs'), "export default { cacheDir: './.cache/' };");
  await writeFile(path.join(directory, 'src/content.config.ts'), `export { collections } from ${JSON.stringify(path.join(root, 'src/content.config.ts'))};`);
  await mkdir(path.join(directory, 'src/content/blog'), { recursive: true });
  await writeFile(path.join(directory, 'src/content/blog/welcome.md'), await readFile(path.join(root, 'src/content/blog/welcome.md')));
  await mkdir(path.join(directory, 'src/pages'), { recursive: true });
  await writeFile(path.join(directory, 'src/pages/index.astro'), `---
import { getCollection } from 'astro:content';
import { getPublicProblems } from ${JSON.stringify(path.join(root, 'src/lib/acm.ts'))};
const all = await getCollection('problems');
const visible = await getPublicProblems();
const blog = await getCollection('blog');
const result = Buffer.from(JSON.stringify({ ids: all.map(p => p.id).sort(), visible: visible.map(p => p.id), blog: blog.map(p => p.id) })).toString('base64');
---
<pre>{result}</pre>`);
  await run(process.execPath, [path.join(root, 'node_modules/astro/bin/astro.mjs'), 'build', '--root', directory], {
    cwd: directory, env: commandEnv, timeout: 60000
  });
  const html = await readFile(path.join(directory, 'dist/index.html'), 'utf8');
  const match = html.match(/<pre>(.*?)<\/pre>/s);
  assert.ok(match, html);
  const result = JSON.parse(Buffer.from(match[1], 'base64').toString('utf8'));
  assert.deepEqual(result.ids, [draftMetadata.id, publicMetadata.id].sort());
  assert.deepEqual(result.visible, [publicMetadata.id]);
  assert.deepEqual(result.blog, ['welcome']);
});

test('natural sorting handles numeric problem IDs and does not mutate input', () => {
  const ids = ['10', '2', '1', 'a10', 'a2'];
  const problems = ids.map((id) => problemSchema.parse(template({
    id: `example-platform/template-contest/${id}`,
    problem: { id, title: 'Fixture', url: 'https://example.com/problem' }
  })));
  assert.deepEqual(sortProblemsById(Object.freeze(problems)).map((problem) => problem.problem.id), ['1', '2', '10', 'a2', 'a10']);
  assert.deepEqual(problems.map((problem) => problem.problem.id), ids);
  assert.equal(Math.sign(naturalCompare('a', 'A')), -Math.sign(naturalCompare('A', 'a')));
});

test('platform and contest aggregation counts recorded problems and separates OJs', () => {
  const problems = getUiFixtureMetadata().filter((problem) => !problem.draft).map((problem) => problemSchema.parse(problem));
  const stats = getProblemStats(problems);
  assert.equal(stats.total, 5);
  assert.equal(stats.platforms, 2);
  assert.equal(stats.contests, 3);
  assert.deepEqual(stats.statuses, { todo: 1, 'in-progress': 1, solved: 1, reviewed: 2 });
  assert.equal(stats.completed, 3);
  const platforms = aggregatePlatforms(problems);
  assert.equal(platforms[0].stats.total, 4);
  assert.equal(platforms[0].stats.contests, 2);
  const contests = aggregateContests(problems);
  assert.equal(contests.find((contest) => contest.key === 'example-platform/template-contest').stats.total, 3);
  assert.deepEqual(aggregatePlatforms([]), []);
  assert.deepEqual(aggregateContests([]), []);
  assert.equal(getProblemStats([]).total, 0);
});

test('tag URLs encode reserved characters and status labels are centralized', () => {
  const url = getTagUrl(fixtureTag);
  assert.equal(url, `/acm/?tag=${encodeURIComponent(fixtureTag)}`);
  assert.equal(new URL(url, 'https://example.com').searchParams.get('tag'), fixtureTag);
  assert.deepEqual(STATUS_LABELS, { todo: '待补', 'in-progress': '补题中', solved: '已解决', reviewed: '已复盘' });
  assert.equal(getPlatformLabel('nowcoder'), 'NowCoder');
  assert.equal(getPlatformLabel('example-platform'), 'example-platform');
});

test('resource actions only force local assets to download and only preview explicit HTML', () => {
  const problem = problemSchema.parse(getUiFixtureMetadata()[0]);
  const [html, code, external, source, article] = problem.resources;
  assert.equal(getResourceAction(problem, html).href, '#preview-visualization');
  assert.equal(getResourceAction(problem, code).download, true);
  assert.equal(getResourceAction(problem, external).download, false);
  assert.equal(getResourceAction(problem, external).opensNewTab, true);
  assert.equal(getResourceAction(problem, source).href, `${getProblemAssetBase(problem)}main.cpp`);
  assert.equal(isHtmlPreview(source), false);
  assert.equal(getResourceAction(problem, article).href, '/blog/welcome/');
});

test('search matches title, ID, contest, platform and tags; shareable filters combine', () => {
  const problem = problemSchema.parse(getUiFixtureMetadata()[0]);
  const record = createProblemSearchRecord(problem);
  const empty = { q: '', tag: '', status: '', platform: '' };
  for (const q of ['segment tree', 'ＳＥＧＭＥＮＴ', '1', 'template-contest', 'example-platform', '动态规划']) {
    assert.equal(matchesProblemFilters(record, { ...empty, q }), true, q);
  }
  assert.equal(matchesProblemFilters(record, { q: 'segment tree', tag: fixtureTag, status: 'todo', platform: 'example-platform' }), true);
  for (const filters of [{ tag: 'missing' }, { status: 'reviewed' }, { platform: 'missing' }, { q: 'nonexistent' }]) {
    assert.equal(matchesProblemFilters(record, { ...empty, ...filters }), false);
  }
  const filters = { q: 'segment tree', tag: fixtureTag, status: 'todo', platform: 'example-platform' };
  const query = writeProblemFilters(filters, '?utm_source=test&q=old&q=duplicate');
  assert.deepEqual(readProblemFilters(query), filters);
  assert.equal(new URLSearchParams(query).get('utm_source'), 'test');
  assert.equal(new URLSearchParams(query).getAll('q').length, 1);
  assert.equal(writeProblemFilters(empty), '');
  assert.equal(writeProblemFilters(empty, query), '?utm_source=test');
});

test('actual ACM pages generate only public hierarchy routes, resources and accessible markup', async (t) => {
  const directory = await fixture(t);
  await buildAcmUiFixture(directory);
  assert.deepEqual((await validateAcm(directory)).errors, []);
  const readPage = (route) => readFile(path.join(directory, 'dist', route, 'index.html'), 'utf8');
  const home = await readPage('acm');
  const platform = await readPage('acm/example-platform');
  const contest = await readPage('acm/example-platform/template-contest');
  const problem = await readPage('acm/example-platform/template-contest/1');
  await readPage('acm/example-platform/second-contest');
  await readPage('acm/second-platform/third-contest/z');
  for (const route of [
    'acm/example-platform/template-contest/draft-problem',
    'acm/example-platform/draft-only-contest', 'acm/draft-only-platform'
  ]) await assert.rejects(readPage(route), { code: 'ENOENT' });
  for (const html of [home, platform, contest, problem]) {
    assert.ok(!html.includes('Private fixture tag'));
    assert.ok(!html.includes('draft-only-platform'));
    assert.match(html, /aria-label="Breadcrumb"/);
    assert.match(html, /aria-current="page"/);
    assert.match(html, /<meta name="description" content="[^"]+"/);
  }
  assert.ok(!problem.includes('draft-problem'));
  const graph = JSON.parse(problem.match(/<script[^>]*data-graph-data[^>]*>([\s\S]*?)<\/script>/)[1]);
  assert.equal(graph.nodes.filter(node => node.kind === 'problem').length, 1);
  assert.equal(graph.nodes.filter(node => node.kind === 'resource').length, 5);
  assert.equal(graph.nodes.filter(node => node.kind === 'tag').length, 2);
  assert.ok(!graph.nodes.some(node => node.kind === 'problem-reference'));
  assert.equal(graph.omittedRelations, 1);
  assert.match(problem, /在全局知识图谱中查看/);
  assert.match(problem, /关系图需要 JavaScript/);
  assert.match(problem, /关系文本与节点链接/);
  assert.match(problem, /data-graph-reset[^>]*aria-label=/);
  assert.match(problem, /未公开的关联题目/);
  const cards = home.match(/<article\b[^>]*data-acm-problem[^>]*>/g) ?? [];
  assert.equal(cards.length, 5);
  assert.ok(cards.every((card) => !/\shidden(?:\s|=|>)/.test(card)));
  assert.match(home, /<noscript>/);
  assert.match(home, /id="acm-query"/);
  assert.match(home, /aria-live="polite"/);
  const ids = [...contest.matchAll(/data-acm-id="example-platform\/template-contest\/([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(ids, ['1', '2', '10']);
  assert.match(platform, /3 道已记录题目/);
  assert.match(platform, /已解决或复盘 2 \/ 3 道已记录题目/);
  assert.match(contest, /并非比赛官方总题数/);
  assert.ok(problem.includes(getTagUrl(fixtureTag).replaceAll('&', '&amp;')));
  assert.equal((problem.match(/<iframe\b/g) ?? []).length, 1);
  const frame = problem.match(/<iframe\b[^>]*>/)[0];
  assert.match(frame, /sandbox="allow-scripts"/);
  assert.match(frame, /loading="lazy"/);
  assert.match(frame, /title="[^"]+ HTML preview"/);
  assert.ok(!frame.includes('allow-same-origin'));
  const links = problem.match(/<a\b[^>]*>/g) ?? [];
  const codeLink = links.find((link) => link.includes('href="/acm-assets/example-platform/template-contest/1/main.cpp"') && /\sdownload(?:\s|=|>)/.test(link));
  assert.ok(codeLink);
  const external = links.find((link) => link.includes('href="https://example.com/code.cpp"'));
  assert.ok(!/\sdownload(?:\s|=|>)/.test(external));
  assert.match(external, /target="_blank"/);
  assert.match(external, /rel="noopener noreferrer"/);
  const noResource = await readPage('acm/example-platform/template-contest/2');
  assert.match(noResource, /尚未添加题目资源/);
  assert.ok(!noResource.includes('relations-title'));
  for (const html of [home, platform, contest, problem, await readPage('acm/graph')]) {
    const nav = html.match(/<nav class="site-nav"[^>]*>([\s\S]*?)<\/nav>/)[1];
    assert.match(nav, /<a href="\/acm\/" class="is-active">\s*ACM\s*<\/a>/);
    assert.equal((nav.match(/class="is-active"/g) ?? []).length, 1);
  }
});

test('actual ACM homepage builds successfully for an empty collection', async (t) => {
  const directory = await fixture(t);
  await buildAcmUiFixture(directory, { empty: true });
  const home = await readFile(path.join(directory, 'dist/acm/index.html'), 'utf8');
  const global = await readFile(path.join(directory, 'dist/acm/graph/index.html'), 'utf8');
  assert.match(global, /还没有公开题目，暂无可生成的知识图谱/);
  assert.ok(!global.includes('data-global-graph'));
  assert.ok(!global.includes('data-graph-data'));
  assert.match(home, /还没有公开的补题记录/);
  assert.equal((home.match(/data-acm-problem(?:\s|>)/g) ?? []).length, 0);
  await assert.rejects(readFile(path.join(directory, 'dist/acm/example-platform/index.html')), { code: 'ENOENT' });
});

test('global graph fixture renders shared tags, public A → B, and no private C data', async (t) => {
  const directory = await fixture(t);
  await buildAcmUiFixture(directory, { graphRelations: true });
  assert.deepEqual((await validateAcm(directory)).errors, []);
  const html = await readFile(path.join(directory, 'dist/acm/graph/index.html'), 'utf8');
  const graph = JSON.parse(html.match(/<script[^>]*data-graph-data[^>]*>([\s\S]*?)<\/script>/)[1]);
  assert.equal(graph.nodes.filter(n => n.kind === 'problem').length, 5);
  assert.equal(graph.nodes.filter(n => n.id === `tag:${fixtureTag}`).length, 1);
  assert.ok(!graph.nodes.some(n => n.kind === 'resource'));
  assert.equal(graph.edges.filter(e => !e.implicit).length, 1);
  assert.equal(graph.edges.find(e => !e.implicit).type, 'related');
  assert.ok(!html.includes('draft-problem')); assert.ok(!html.includes('Private fixture tag'));
  assert.match(html, /知识图谱需要 JavaScript/); assert.match(html, /name="contest"/);
  assert.match(html, /data-global-detail/); assert.match(html, /data-global-focus/);
  assert.ok(!html.includes('Fixture resource'));
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink, stat, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inspectImportSource, sha256, sameFilesystemPath } from '../scripts/acm-import-assets.mjs';
import { prepareAcmImport, executeAcmImport, readImportCatalog } from '../scripts/acm-importer.mjs';
import { parseImportArgs, runImportWizard, ImportCancelled } from '../scripts/add-acm.mjs';
import { validateAcm } from '../scripts/validate-acm.mjs';
import { buildProblemGraph } from '../src/lib/acm-graph.ts';
import { buildGlobalProblemGraph } from '../src/lib/acm-global-graph.ts';
import { buildAcmUiFixture } from './acm-ui-fixture.mjs';
import { mergeProblemResources, assertResourceSidecarPath } from '../src/lib/acm-resources.ts';
import { problemSchema, resourceSidecarSchema } from '../src/lib/acm-schema.ts';

const run = promisify(execFile);
// A real independent Node process, synchronized by awaited hooks (no sleeps).
const externalEdit = (file, asset) => run(process.execPath, ['--input-type=module', '-e', `
  import { readFile, writeFile } from 'node:fs/promises';
  const file = process.argv[1];
  const value = JSON.parse(await readFile(file, 'utf8'));
  value.status = 'in-progress'; value.tags.push('EXTERNAL_EDIT');
  await writeFile(file, JSON.stringify(value));
  if (process.argv[2]) await writeFile(process.argv[2], 'EXTERNAL_ASSET_EDIT');
`, file, ...(asset ? [asset] : [])]);
async function interceptLink(replacement, action) {
  const original = fs.promises.link;
  fs.promises.link = (from, to) => replacement(original, from, to);
  syncBuiltinESMExports();
  try { return await action(); }
  finally { fs.promises.link = original; syncBuiltinESMExports(); }
}
const project = fileURLToPath(new URL('../', import.meta.url));
const html = '<!doctype html><meta charset="utf-8"><title>Example / Template</title><p>测试</p>';
function metadata(id = 'a', overrides = {}) {
  return { id: `example/template/${id}`, platform: 'example',
    contest: { id: 'template', name: 'Example / Template', url: 'https://example.com/contest' },
    problem: { id, title: `Fixture ${id}`, url: `https://example.com/${id}` }, status: 'reviewed', difficulty: null,
    tags: ['树状数组', 'fixture tag'], ...overrides };
}
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'acm-import-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'input'));
  await writeFile(path.join(root, 'input/题解 Ω space.html'), html);
  return root;
}
const source = root => ({ file: path.join(root, 'input/题解 Ω space.html') });
const request = (root, overrides = {}) => ({ mode: 'create', problem: metadata(), source: source(root),
  resource: { id: 'explanation', type: 'explanation', title: 'Fixture explanation', description: '', display: 'link' }, ...overrides });
const planFor = (root, overrides) => prepareAcmImport(root, request(root, overrides));
async function seed(root) { const plan = await planFor(root); await executeAcmImport(plan, { confirmed: true }); return plan; }
async function noWrites(root) {
  assert.deepEqual((await readdir(root)).sort(), ['input']);
  assert.deepEqual((await readdir(path.join(root, 'input'))).sort(), ['题解 Ω space.html']);
}
async function save(root, problem) {
  const file = path.join(root, 'src/content/problems', `${problem.id}.json`);
  await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(problem)); return file;
}

test('importer creates a new Problem with schema defaults and a real single HTML entry', async t => {
  const root = await fixture(t), plan = await planFor(root), result = await executeAcmImport(plan, { confirmed: true });
  assert.equal(result.written, true); assert.equal(result.problemCount, 1);
  const value = JSON.parse(await readFile(plan.metadataFile, 'utf8'));
  assert.equal(value.id, 'example/template/a'); assert.equal(value.resources.length, 1);
  assert.equal(value.resources[0].display, 'link'); assert.equal(value.resources[0].format, 'html');
  assert.deepEqual(value.relations, []); assert.equal(value.draft, false);
  assert.ok(plan.url.endsWith('/' + encodeURIComponent('题解 Ω space.html')));
  assert.deepEqual((await validateAcm(root)).errors, []);
});
test('single-file import retains Chinese, Unicode and spaces and matches source SHA-256', async t => {
  const root = await fixture(t), before = await readFile(source(root).file), plan = await seed(root);
  assert.deepEqual(await readFile(source(root).file), before);
  const bytes = await readFile(path.join(plan.assetBase, '题解 Ω space.html'));
  assert.equal(sha256(bytes), sha256(before)); assert.equal(plan.source.files[0].hash, sha256(before));
});
test('reserved URL punctuation in actual filenames is encoded without renaming the file', async t => {
  const root = await fixture(t), name = '题解 # step.html'; await writeFile(path.join(root, 'input', name), html);
  const plan = await planFor(root, { source: { file: path.join(root, 'input', name) } });
  await executeAcmImport(plan, { confirmed: true });
  assert.ok(plan.url.endsWith(encodeURIComponent(name))); assert.equal(await readFile(path.join(plan.assetBase, name), 'utf8'), html);
});
test('directory import preserves CSS/JS/SVG/JSON/font/image and empty directory structure', async t => {
  const root = await fixture(t), dir = path.join(root, 'input/bundle'); await mkdir(path.join(dir, 'assets/nested'), { recursive: true });
  await mkdir(path.join(dir, 'empty'));
  await writeFile(path.join(dir, 'index.html'), '<link href="assets/style.css" rel="stylesheet"><script type="module" src="assets/app.js"></script><img src="assets/demo.svg">');
  await writeFile(path.join(dir, 'assets/style.css'), '@import "nested/extra.css"; .x{background:url("image.png")} @font-face{src:url("font.woff2")}');
  await writeFile(path.join(dir, 'assets/nested/extra.css'), '.x {background:url(../image.png)}');
  await writeFile(path.join(dir, 'assets/app.js'), 'import "./nested/lib.js"; fetch("./assets/data.json");');
  for (const [name, body] of Object.entries({ 'nested/lib.js': 'export const x = 1;', 'demo.svg': '<svg/>', 'data.json': '{}', 'image.png': 'fixture', 'font.woff2': 'fixture' })) await writeFile(path.join(dir, 'assets', name), body);
  const plan = await planFor(root, { source: { dir, entry: 'index.html' } });
  await executeAcmImport(plan, { confirmed: true });
  assert.equal(plan.source.files.length, 9); assert.equal(plan.metadata.resources.length, 1);
  for (const file of plan.source.files) assert.equal(sha256(await readFile(path.join(plan.assetBase, file.relative))), file.hash);
  assert.ok((await stat(path.join(plan.assetBase, 'empty'))).isDirectory());
});
test('directory import infers its single HTML and supports an explicit nested main entry', async t => {
  const root = await fixture(t), dir = path.join(root, 'input/bundle'); await mkdir(path.join(dir, 'docs'), { recursive: true });
  await writeFile(path.join(dir, 'docs/main.html'), html);
  assert.equal((await inspectImportSource({ dir }, root)).entry, 'docs/main.html');
  await writeFile(path.join(dir, 'other.html'), html);
  await assert.rejects(inspectImportSource({ dir }, root), /--entry/);
  assert.equal((await inspectImportSource({ dir, entry: 'docs/main.html' }, root)).files.length, 2);
});
test('append sidecar preserves main metadata bytes, existing resource ordering and fields', async t => {
  const root = await fixture(t), first = await seed(root);
  const original = JSON.parse(await readFile(first.metadataFile, 'utf8'));
  original.status = 'in-progress'; original.difficulty = { system: 'fixture', label: 'test', value: 3 };
  original.relations = [{ from: 'resource:explanation', to: 'tag:树状数组', type: 'uses' }]; delete original.draft;
  await writeFile(first.metadataFile, JSON.stringify(original)); await writeFile(path.join(root, 'input/second.html'), html);
  const plan = await planFor(root, { mode: 'append', problemId: original.id, source: { file: path.join(root, 'input/second.html') },
    resource: { id: 'proof', type: 'proof', title: 'Actual fixture proof', description: '', display: 'iframe' } });
  const before = await readFile(first.metadataFile);
  const operation = await executeAcmImport(plan, { confirmed: true });
  assert.equal(operation.written, true);
  assert.deepEqual(await readFile(first.metadataFile), before);
  assert.deepEqual((await readdir(first.assetBase)).sort(), ['resources', '题解 Ω space.html']);
  assert.ok(!(await readdir(root)).some(name => name.startsWith('.acm-import')));
  const result = (await readImportCatalog(root))[0];
  assert.deepEqual({ ...result, resources: result.resources.slice(0, -1) }, { ...original, draft: false });
  assert.deepEqual(result.resources.map(r => r.id), ['explanation', 'proof']);
  assert.equal(result.resources[1].display, 'iframe');
});
test('source code imports are real files and use source/download without fake resources', async t => {
  const root = await fixture(t); await writeFile(path.join(root, 'input/main.cpp'), 'int main(){}');
  const plan = await planFor(root, { source: { file: path.join(root, 'input/main.cpp') }, resource: { id: 'code', type: 'code', title: 'Fixture code', description: '', display: 'download' } });
  assert.equal(plan.resource.format, 'source'); await executeAcmImport(plan, { confirmed: true });
});
test('nonexistent input, wrong input type and absent append Problem stop before writes', async t => {
  const root = await fixture(t);
  await assert.rejects(planFor(root, { source: { file: path.join(root, 'missing.html') } }), /ENOENT/);
  await assert.rejects(planFor(root, { source: { dir: source(root).file } }), /类型/);
  await assert.rejects(planFor(root, { mode: 'append', problemId: 'example/template/missing' }), /找不到/);
  await noWrites(root);
});
test('invalid metadata is rejected by the existing schema before creating destinations', async t => {
  const root = await fixture(t);
  await assert.rejects(planFor(root, { problem: metadata('a', { platform: 'Bad_ID' }) }));
  await assert.rejects(planFor(root, { problem: metadata('a', { difficulty: { system: 'fixture' } }) }));
  await assert.rejects(planFor(root, { resource: { id: 'BAD', type: 'other', title: 'Fixture', description: '' } }));
  await noWrites(root);
});
test('creation rejects an existing Problem ID instead of switching modes or overwriting', async t => {
  const root = await fixture(t), existing = await seed(root), bytes = await readFile(existing.metadataFile);
  await assert.rejects(planFor(root), /Problem ID 已存在/); assert.deepEqual(await readFile(existing.metadataFile), bytes);
});
test('append rejects duplicate resource IDs even when the source has different content', async t => {
  const root = await fixture(t), first = await seed(root); await writeFile(path.join(root, 'input/different.html'), '<p>different</p>');
  await assert.rejects(planFor(root, { mode: 'append', problemId: first.metadata.id, source: { file: path.join(root, 'input/different.html') } }), /resource.id 已存在/);
});
test('exact and case-insensitive target file conflicts are refused without overwriting', async t => {
  const root = await fixture(t), first = await seed(root);
  await mkdir(path.join(first.assetBase, 'resources/NEW'), { recursive: true });
  await writeFile(path.join(root, 'input/NEW.HTML'), html); await writeFile(path.join(first.assetBase, 'resources/NEW/new.html'), 'keep');
  await assert.rejects(planFor(root, { mode: 'append', problemId: first.metadata.id, source: { file: path.join(root, 'input/NEW.HTML') }, resource: { id: 'new', type: 'note', title: 'New', description: '' } }), /Unregistered|冲突/);
  assert.equal(await readFile(path.join(first.assetBase, 'resources/NEW/new.html'), 'utf8'), 'keep');
});
test('same contest ID cannot introduce a conflicting name or URL', async t => {
  const root = await fixture(t); await seed(root);
  await assert.rejects(planFor(root, { problem: metadata('b', { contest: { id: 'template', name: 'Wrong', url: 'https://example.com/contest' } }) }), /比赛名称/);
});
test('dry-run and cancellation never create metadata, assets, staging or locks', async t => {
  const root = await fixture(t), plan = await planFor(root); await noWrites(root);
  assert.equal((await executeAcmImport(plan, { confirmed: true, dryRun: true })).reason, 'dry-run');
  assert.equal((await executeAcmImport(plan)).reason, 'cancelled'); await noWrites(root);
});
for (const reference of ['../outside.js', '../../secret.css', '%2e%2e/outside.js', 'file:///tmp/secret.js', 'C:\\Users\\example\\app.js', '/home/example/app.js', '//cdn.example.com/app.js']) {
  test(`unsafe HTML reference ${reference} is refused before writes`, async t => {
    const root = await fixture(t); await writeFile(source(root).file, `<script src="${reference}"></script>`);
    await assert.rejects(planFor(root)); await noWrites(root);
  });
}
test('missing local dependencies stop single-file import rather than silently skipping them', async t => {
  const root = await fixture(t); await writeFile(source(root).file, '<link href="./missing.css" rel="stylesheet">');
  await assert.rejects(planFor(root), /缺失本地依赖/); await noWrites(root);
});
test('safe root asset dependencies are checked and warned; missing ones stop', async t => {
  const root = await fixture(t); await mkdir(path.join(root, 'public'));
  await writeFile(path.join(root, 'public/demo.svg'), '<svg/>');
  await writeFile(source(root).file, '<img src="/demo.svg">');
  assert.ok((await planFor(root)).source.warnings.some(w => w.includes('站点根路径')));
  await writeFile(source(root).file, '<img src="/missing.svg">'); await assert.rejects(planFor(root));
});
test('external CDN and Storage are warned, link remains default, and JavaScript is never executed', async t => {
  const root = await fixture(t);
  await writeFile(source(root).file, '<script src="https://example.com/mathjax.js"></script><script>localStorage.getItem("x"); throw new Error("DO NOT EXECUTE");</script>');
  const plan = await planFor(root); assert.equal(plan.resource.display, 'link'); assert.equal(plan.source.warnings.length, 2);
  await executeAcmImport(plan, { confirmed: true });
});
test('dynamic fetch, script URL mutation and importmap stop when dependency boundaries are unknown', async t => {
  const root = await fixture(t);
  for (const body of ['<script>fetch(getPath())</script>', '<script>x.src=someUrl</script>', '<script type="importmap">{"imports":{}}</script>']) {
    await writeFile(source(root).file, body); await assert.rejects(planFor(root));
  }
  await noWrites(root);
});
test('main entry cannot escape its resource directory', async t => {
  const root = await fixture(t);
  for (const entry of ['../outside.html', '/index.html', 'https://example.com/index.html']) await assert.rejects(planFor(root, { source: { dir: path.join(root, 'input'), entry } }));
});
test('leaf, nested and ancestor source symlinks are rejected', async t => {
  const root = await fixture(t); await symlink(source(root).file, path.join(root, 'link.html'));
  await assert.rejects(planFor(root, { source: { file: path.join(root, 'link.html') } }), /符号链接/);
  await symlink(path.join(root, 'input'), path.join(root, 'linked-dir'));
  await assert.rejects(planFor(root, { source: { file: path.join(root, 'linked-dir/题解 Ω space.html') } }), /符号链接/);
  await symlink(source(root).file, path.join(root, 'input/dependency.html'));
  await assert.rejects(planFor(root, { source: { dir: path.join(root, 'input') } }), /符号链接/);
});
test('destination symlink cannot redirect assets outside the Problem directory', async t => {
  const root = await fixture(t); await mkdir(path.join(root, 'public'));
  await symlink(path.join(root, 'input'), path.join(root, 'public/acm-assets'));
  await assert.rejects(planFor(root), /符号链接|symlink/);
  assert.equal(await readFile(source(root).file, 'utf8'), html);
});
for (const name of ['.env', '.git', 'node_modules', 'credentials.json', 'cookies.txt', 'id_rsa', 'private.pem', 'Login Data', 'session.sqlite', 'bundle.zip']) {
  test(`sensitive or opaque file ${name} stops directory import`, async t => {
    const root = await fixture(t); await writeFile(path.join(root, 'input', name), 'fixture');
    await assert.rejects(planFor(root, { source: { dir: path.join(root, 'input') } }), /敏感|归档/);
  });
}
test('private keys and literal credential fields are detected without printing their value', async t => {
  const root = await fixture(t);
  for (const body of ['-----BEGIN PRIVATE KEY-----', '<script>const api_key="FIXTURE_NOT_A_REAL_SECRET"</script>']) {
    await writeFile(source(root).file, body);
    await assert.rejects(planFor(root), e => e.message.includes('疑似凭据') && !e.message.includes('FIXTURE_NOT_A_REAL_SECRET'));
  }
});
test('Windows input paths are native on Windows and fail explicitly, not mistranslated, on Linux', async t => {
  if (process.platform === 'win32') return;
  const root = await fixture(t); await assert.rejects(planFor(root, { source: { file: 'G:\\example\\main.html' } }), /Windows 主机/);
});
test('Windows path identity allows case-insensitive spelling without relaxing Linux checks', () => {
  assert.equal(sameFilesystemPath('C:\\ACM\\main.html', 'c:\\acm\\MAIN.html', 'win32'), true);
  assert.equal(sameFilesystemPath('/ACM/main.html', '/acm/main.html', 'linux'), false);
});
test('multiline module imports and dynamic attribute loading cannot bypass dependency checks', async t => {
  const root = await fixture(t);
  for (const body of ['<script type="module">import {\n item\n} from "../outside.js";</script>', '<script>x.setAttribute("src", dynamicPath)</script>', '<script>x["src"]=dynamicPath</script>']) {
    await writeFile(source(root).file, body); await assert.rejects(planFor(root));
  }
  await noWrites(root);
});
test('Worker fetch cannot use an HTML base to disguise a runtime directory escape', async t => {
  const root = await fixture(t), dir = path.join(root, 'input/bundle'); await mkdir(path.join(dir, 'pages'), { recursive: true });
  await writeFile(path.join(dir, 'pages/main.html'), '<script>new Worker("../worker.js")</script>');
  await writeFile(path.join(dir, 'worker.js'), 'fetch("../secret.json")'); await writeFile(path.join(dir, 'secret.json'), '{}');
  await assert.rejects(planFor(root, { source: { dir, entry: 'pages/main.html' } }), /运行时 URL 基准/);
});
test('resource directory case/Unicode filename collisions are rejected portably', async t => {
  const root = await fixture(t); await writeFile(path.join(root, 'input/A.js'), ''); await writeFile(path.join(root, 'input/a.js'), '');
  await assert.rejects(planFor(root, { source: { dir: path.join(root, 'input') } }), /文件名冲突/);
});
test('invalid existing metadata refuses every import rather than weakening the validator', async t => {
  const root = await fixture(t); await save(root, { ...metadata(), status: 'invalid' }); await assert.rejects(planFor(root), /现有 ACM 数据校验失败/);
});
test('source modification after preview is detected before publishing any files', async t => {
  const root = await fixture(t), plan = await planFor(root); await writeFile(source(root).file, '<p>Changed</p>');
  await assert.rejects(executeAcmImport(plan, { confirmed: true }), /预览后发生变化/); await noWrites(root);
});
test('append sidecar allows unrelated main metadata changes after preview', async t => {
  const root = await fixture(t), first = await seed(root); await writeFile(path.join(root, 'input/second.html'), html);
  const plan = await planFor(root, { mode: 'append', problemId: first.metadata.id, source: { file: path.join(root, 'input/second.html') }, resource: { id: 'second', type: 'other', title: 'Second', description: '' } });
  const changed = { ...plan.metadata, resources: plan.metadata.resources.slice(0, 1), status: 'todo' }; await writeFile(first.metadataFile, JSON.stringify(changed));
  assert.equal((await executeAcmImport(plan, { confirmed: true })).written, true);
  assert.equal(JSON.parse(await readFile(first.metadataFile, 'utf8')).status, 'todo');
});
test('Case A: independent Node edits main metadata during sidecar append without losing any bytes', async t => {
  const root = await fixture(t), first = await seed(root);
  await writeFile(path.join(root, 'input/second.html'), html);
  const plan = await planFor(root, { mode: 'append', problemId: first.metadata.id,
    source: { file: path.join(root, 'input/second.html') }, resource: { id: 'second', type: 'note', title: 'Second', description: '' } });
  let externalBytes;
  const result = await executeAcmImport(plan, { confirmed: true, onStep: async phase => {
    if (phase === 'before-metadata-publish') {
      await externalEdit(first.metadataFile); externalBytes = await readFile(first.metadataFile);
    }
  } });
  const current = JSON.parse(await readFile(first.metadataFile, 'utf8'));
  assert.equal(current.status, 'in-progress'); assert.ok(current.tags.includes('EXTERNAL_EDIT'));
  assert.equal(current.resources.length, 1); assert.equal(result.written, true);
  assert.deepEqual(await readFile(first.metadataFile), externalBytes);
  assert.equal((await readImportCatalog(root))[0].resources.length, 2);
  assert.deepEqual((await validateAcm(root)).errors, []);
  assert.equal(await readFile(path.join(plan.assetBase, 'second.html'), 'utf8'), html);
});
test('Case B: external Node edits during recovery survive and recovery snapshots do not alias public files', async t => {
  const root = await fixture(t), plan = await planFor(root), other = await save(root, metadata('other'));
  const otherBytes = await readFile(other), asset = path.join(plan.assetBase, plan.source.entry);
  let recoveryDirectory;
  await assert.rejects(executeAcmImport(plan, { confirmed: true, onStep: async phase => {
    if (phase === 'metadata-written') throw new Error('Injected failure before recovery');
    if (phase === 'recovery-required') await externalEdit(plan.metadataFile, asset);
  } }), error => {
    assert.equal(error.code, 'RECOVERY_REQUIRED');
    recoveryDirectory = error.recoveryDirectory;
    assert.match(error.message, /未删除或恢复任何正式路径/);
    return true;
  });
  const current = JSON.parse(await readFile(plan.metadataFile, 'utf8'));
  assert.equal(current.status, 'in-progress'); assert.ok(current.tags.includes('EXTERNAL_EDIT'));
  assert.equal(await readFile(asset, 'utf8'), 'EXTERNAL_ASSET_EDIT');
  assert.equal(await readFile(path.join(recoveryDirectory, '0'), 'utf8'), html);
  assert.deepEqual(JSON.parse(await readFile(path.join(recoveryDirectory, 'metadata.json'), 'utf8')), plan.metadata);
  const receipt = JSON.parse(await readFile(path.join(recoveryDirectory, 'recovery.json'), 'utf8'));
  assert.equal(receipt.files[0].sha256, sha256(Buffer.from(html)));
  assert.deepEqual(await readFile(other), otherBytes);
});
test('Case C: external Node creates metadata after the last check but before link; exclusive publication fails', async t => {
  const root = await fixture(t), plan = await planFor(root);
  let raced = false;
  const external = { ...plan.metadata, status: 'todo', tags: ['EXTERNAL_EDIT'], resources: [] };
  await interceptLink(async (original, from, to) => {
    if (to === plan.metadataFile) {
      raced = true;
      await run(process.execPath, ['--input-type=module', '-e',
        'import {writeFile} from "node:fs/promises"; await writeFile(process.argv[1], process.argv[2], {flag:"wx"});',
        to, JSON.stringify(external)]);
    }
    return original(from, to);
  }, async () => {
    await assert.rejects(executeAcmImport(plan, { confirmed: true }), error => error.code === 'RECOVERY_REQUIRED' && error.cause.code === 'EEXIST');
  });
  assert.equal(raced, true);
  assert.equal(await readFile(plan.metadataFile, 'utf8'), JSON.stringify(external));
});
test('resource creation after the last check cannot be overwritten or removed', async t => {
  const root = await fixture(t), plan = await planFor(root), target = path.join(plan.assetBase, plan.source.entry);
  await interceptLink(async (original, from, to) => {
    if (to === target) await writeFile(to, 'EXTERNAL RESOURCE', { flag: 'wx' });
    return original(from, to);
  }, () => assert.rejects(executeAcmImport(plan, { confirmed: true }), /EEXIST/));
  assert.equal(await readFile(target, 'utf8'), 'EXTERNAL RESOURCE');
  await assert.rejects(readFile(plan.metadataFile), /ENOENT/);
});
for (const code of ['EXDEV', 'ENOTSUP']) {
  test(`unsupported exclusive hard link (${code}) fails closed without a rename or copying fallback`, async t => {
    const root = await fixture(t), plan = await planFor(root);
    await interceptLink(async () => { throw Object.assign(new Error(code), { code }); },
      () => assert.rejects(executeAcmImport(plan, { confirmed: true }), error => error.cause.code === code && error.code === 'RECOVERY_REQUIRED'));
    await assert.rejects(readFile(plan.metadataFile), /ENOENT/);
    await assert.rejects(readFile(path.join(plan.assetBase, plan.source.entry)), /ENOENT/);
  });
}
test('source mutation after assets publish causes explicit failure and preserves source and recovery evidence', async t => {
  const root = await fixture(t), plan = await planFor(root);
  await assert.rejects(executeAcmImport(plan, { confirmed: true, onStep: async phase => {
    if (phase === 'assets-written') await writeFile(source(root).file, 'EXTERNALLY CHANGED SOURCE');
  } }), error => error.code === 'RECOVERY_REQUIRED' && /SHA-256/.test(error.message));
  assert.equal(await readFile(source(root).file, 'utf8'), 'EXTERNALLY CHANGED SOURCE');
  assert.equal(await readFile(path.join(plan.assetBase, plan.source.entry), 'utf8'), html);
});
test('append dry-run and cancellation create no proposal files, directories, assets or locks', async t => {
  const root = await fixture(t), first = await seed(root);
  await writeFile(path.join(root, 'input/second.html'), html);
  const plan = await planFor(root, { mode: 'append', problemId: first.metadata.id,
    source: { file: path.join(root, 'input/second.html') }, resource: { id: 'second', type: 'note', title: 'Second', description: '' } });
  const before = await readFile(first.metadataFile), listing = await readdir(root);
  assert.equal((await executeAcmImport(plan, { confirmed: true, dryRun: true })).reason, 'dry-run');
  assert.equal((await executeAcmImport(plan)).reason, 'cancelled');
  assert.deepEqual(await readFile(first.metadataFile), before);
  assert.deepEqual(await readdir(root), listing);
  assert.deepEqual(await readdir(first.assetBase), ['题解 Ω space.html']);
});
test('a competing replacement of the legacy lock is never deleted in failure cleanup', async t => {
  const root = await fixture(t), plan = await planFor(root), lock = path.join(root, '.acm-import.lock');
  await assert.rejects(executeAcmImport(plan, { confirmed: true, onStep: async phase => {
    if (phase === 'staged') { await writeFile(lock, 'EXTERNAL LOCK'); throw new Error('Injected'); }
  } }), /Injected/);
  assert.equal(await readFile(lock, 'utf8'), 'EXTERNAL LOCK');
});
for (const phase of ['staged', 'assets-written', 'metadata-written', 'validated']) {
  test(`failure at ${phase} cleans only private pre-publication staging or retains recovery evidence`, async t => {
    const root = await fixture(t), other = await save(root, metadata('other')), bytes = await readFile(other);
    const plan = await planFor(root);
    await assert.rejects(executeAcmImport(plan, { confirmed: true, onStep: name => { if (name === phase) throw new Error('Injected fixture failure'); } }), phase === 'staged' ? /未发布/ : /RECOVERY_REQUIRED/);
    assert.deepEqual(await readFile(other), bytes);
    assert.equal((await readImportCatalog(root)).length, ['metadata-written', 'validated'].includes(phase) ? 2 : 1);
    assert.equal((await validateAcm(root)).errors.length, 0);
    assert.equal((await readdir(root)).some(name => name.startsWith('.acm-import')), phase !== 'staged');
    assert.equal(await readFile(source(root).file, 'utf8'), html);
  });
}
test('append pre-publication failure never needs to restore main metadata or assets', async t => {
  const root = await fixture(t), first = await seed(root), before = await readFile(first.metadataFile);
  await writeFile(path.join(root, 'input/second.html'), html);
  const plan = await planFor(root, { mode: 'append', problemId: first.metadata.id, source: { file: path.join(root, 'input/second.html') }, resource: { id: 'second', type: 'other', title: 'Second', description: '' } });
  await assert.rejects(executeAcmImport(plan, { confirmed: true, onStep: name => { if (name === 'staged') throw new Error('Injected'); } }));
  assert.deepEqual(await readFile(first.metadataFile), before);
  assert.deepEqual(await readdir(first.assetBase), ['题解 Ω space.html']);
  assert.deepEqual((await validateAcm(root)).errors, []);
});
test('real post-import validator failure retains metadata and independent recovery snapshots', async t => {
  const root = await fixture(t), plan = await planFor(root);
  await assert.rejects(executeAcmImport(plan, { confirmed: true, onStep: async name => {
    if (name === 'metadata-written') await unlink(path.join(plan.assetBase, plan.source.entry));
  } }), /validator 失败/);
  assert.deepEqual(JSON.parse(await readFile(plan.metadataFile, 'utf8')), plan.metadata);
  const staging = (await readdir(root)).find(name => name.startsWith('.acm-import-'));
  assert.equal(await readFile(path.join(root, staging, '0'), 'utf8'), html);
  assert.ok((await validateAcm(root)).errors.length > 0); // Explicit failure, never a false success.
});
test('a target conflict created after confirmation is not overwritten or removed during rollback', async t => {
  const root = await fixture(t), plan = await planFor(root);
  const target = path.join(plan.assetBase, plan.source.entry);
  await assert.rejects(executeAcmImport(plan, { confirmed: true, onStep: async name => {
    if (name === 'staged') { await mkdir(plan.assetBase, { recursive: true }); await writeFile(target, 'Other user file'); }
  } }), /目标路径冲突/);
  assert.equal(await readFile(target, 'utf8'), 'Other user file');
  assert.equal((await readImportCatalog(root)).length, 0);
});
test('externally edited committed metadata is preserved with its assets and a manual recovery error', async t => {
  const root = await fixture(t), plan = await planFor(root);
  await assert.rejects(executeAcmImport(plan, { confirmed: true, onStep: async name => {
    if (name === 'metadata-written') { await writeFile(plan.metadataFile, JSON.stringify({ ...plan.metadata, status: 'todo' })); throw new Error('Injected external change'); }
  } }), /回滚需要人工处理/);
  assert.equal(JSON.parse(await readFile(plan.metadataFile, 'utf8')).status, 'todo');
  assert.equal(await readFile(path.join(plan.assetBase, plan.source.entry), 'utf8'), html);
});
test('URL credential parameters and disguised browser metadata are refused', async t => {
  const root = await fixture(t);
  await writeFile(source(root).file, '<script src="https://example.com/app.js?access_token=FIXTURE"></script>');
  await assert.rejects(planFor(root), /凭据参数/);
});
test('target parent directory case collisions are rejected before any write', async t => {
  const root = await fixture(t); await mkdir(path.join(root, 'Public'));
  await assert.rejects(planFor(root), /目标目录.*冲突/);
  assert.deepEqual((await readdir(root)).sort(), ['Public', 'input']);
});
test('same normalized directory spelling cannot hide different children during portable import', async t => {
  const root = await fixture(t);
  await mkdir(path.join(root, 'input/Assets')); await mkdir(path.join(root, 'input/assets'));
  await writeFile(path.join(root, 'input/Assets/a.js'), ''); await writeFile(path.join(root, 'input/assets/b.js'), '');
  await assert.rejects(planFor(root, { source: { dir: path.join(root, 'input') } }), /文件名冲突/);
});
test('an existing lock is never deleted or bypassed by another import', async t => {
  const root = await fixture(t), plan = await planFor(root); await writeFile(path.join(root, '.acm-import.lock'), 'other process');
  await assert.rejects(executeAcmImport(plan, { confirmed: true }), /EEXIST/);
  assert.equal(await readFile(path.join(root, '.acm-import.lock'), 'utf8'), 'other process');
});
test('cancellation after publication retains files for manual recovery instead of unsafe deletion', async t => {
  const root = await fixture(t), plan = await planFor(root), controller = new AbortController();
  await assert.rejects(executeAcmImport(plan, { confirmed: true, signal: controller.signal, onStep: name => { if (name === 'assets-written') controller.abort(); } }), /RECOVERY_REQUIRED/);
  assert.equal(await readFile(path.join(plan.assetBase, plan.source.entry), 'utf8'), html);
  await assert.rejects(readFile(plan.metadataFile), /ENOENT/);
});
const answers = confirmation => ['', '', 'example', '', 'template', 'Example / Template', 'https://example.com/contest', 'a', 'Fixture a', 'https://example.com/a', '', '', '', '', '', '', '', '', confirmation];
async function wizard(root, values, args = []) {
  const output = [], input = [...values];
  const result = await runImportWizard({ root, args: ['--file', source(root).file, ...args], output: s => output.push(s), ask: async () => { assert.ok(input.length, 'unexpected extra question'); return input.shift(); } });
  return { result, output };
}
test('wizard confirmation defaults to No and explicit cancel never writes', async t => {
  const root = await fixture(t); const { result, output } = await wizard(root, answers(''));
  assert.equal(result.written, false); assert.ok(output.some(s => s.includes('导入预览'))); await noWrites(root);
  await assert.rejects(wizard(root, [':cancel']), ImportCancelled); await noWrites(root);
});
test('wizard dry-run completes a real preflight without even asking for write confirmation', async t => {
  const root = await fixture(t), values = answers('y').slice(0, -1);
  assert.equal((await wizard(root, values, ['--dry-run'])).result.reason, 'dry-run'); await noWrites(root);
});
test('wizard re-prompts invalid input and imports only after explicit yes', async t => {
  const root = await fixture(t), values = answers('y'); values.splice(2, 0, 'INVALID');
  const { result, output } = await wizard(root, values);
  assert.equal(result.written, true); assert.ok(output.some(s => s.includes('输入无效')));
});
test('wizard reuses the existing platform and verified contest without asking for name or URL', async t => {
  const root = await fixture(t); await seed(root);
  const values = ['', '', '', 'b', 'Fixture b', 'https://example.com/b', '', '', '', '', '', '', '', '', 'y'];
  const { result } = await wizard(root, values);
  assert.equal(result.plan.metadata.id, 'example/template/b');
  assert.deepEqual(result.plan.metadata.contest, metadata().contest);
});
test('wizard reports sidecar, hashes and Problem URL while retaining the original main JSON', async t => {
  const root = await fixture(t), first = await seed(root); await writeFile(path.join(root, 'input/second.html'), html);
  const values = ['2', '', '', 'second', '', '', '', 'y'];
  const output = [], before = await readFile(first.metadataFile);
  const result = await runImportWizard({ root, args: ['--file', path.join(root, 'input/second.html')], output: s => output.push(s), ask: async () => values.shift() });
  assert.equal(result.written, true);
  assert.ok(output.some(s => s.includes('Sidecar:') && s.includes('/acm/example/template/a/')));
  assert.ok(output.some(s => s.includes('源 SHA-256:') && s.includes('目标 SHA-256:')));
  assert.ok(output.some(s => s.includes('导入成功')));
  assert.deepEqual(await readFile(first.metadataFile), before);
  await assert.rejects(readFile(path.join(first.assetBase, 'second.html')), /ENOENT/);
  assert.deepEqual(result.plan.metadata.resources.map(r => r.id), ['explanation', 'second']);
  assert.deepEqual(result.plan.metadata.tags, first.metadata.tags);
});
test('wizard accepts a directory argument and its selected main HTML', async t => {
  const root = await fixture(t), values = answers('y');
  const result = await runImportWizard({ root, args: ['--dir', path.join(root, 'input'), '--entry', '题解 Ω space.html'], output: () => {}, ask: async () => values.shift() });
  assert.equal(result.written, true); assert.equal(result.plan.resource.format, 'html');
});
test('argument parsing validates mutually exclusive, missing and unknown arguments', () => {
  assert.deepEqual(parseImportArgs(['--dir', 'bundle', '--entry', 'main.html', '--dry-run']), { dryRun: true, help: false, dir: 'bundle', entry: 'main.html' });
  for (const args of [['--file'], ['--yes'], ['--file', 'a', '--dir', 'b'], ['--entry', 'x'], ['--file', 'a', '--file', 'b']]) assert.throws(() => parseImportArgs(args));
});
test('noninteractive CLI exits clearly without waiting or writing; help remains available', async () => {
  const file = path.join(project, 'scripts/add-acm.mjs'), env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  await assert.rejects(run(process.execPath, ['--experimental-strip-types', file], { env, timeout: 3000 }), error => error.code === 1 && /交互终端/.test(error.stderr));
  assert.match((await run(process.execPath, ['--experimental-strip-types', file, '--help'], { env })).stdout, /--dry-run/);
});
test('imported metadata participates in both graph builders without a second graph dataset', async t => {
  const root = await fixture(t), plan = await seed(root), p = (await readImportCatalog(root))[0];
  const single = buildProblemGraph(p, [p]), global = buildGlobalProblemGraph([p]);
  assert.equal(single.nodes.length, 4); assert.equal(single.edges.length, 3);
  assert.equal(global.nodes.length, 3); assert.equal(global.edges.length, 2);
  assert.ok(single.nodes.find(n => n.kind === 'resource').href.endsWith(encodeURIComponent(plan.source.entry)));
});
test('CLI → metadata/assets → validator → real Astro build → Problem/single/global graphs', async t => {
  const root = await fixture(t); await buildAcmUiFixture(root, { empty: true });
  const { result } = await wizard(root, answers('y')); assert.equal(result.written, true);
  const env = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' }; delete env.NODE_TEST_CONTEXT;
  await run(process.execPath, [path.join(project, 'node_modules/astro/bin/astro.mjs'), 'build', '--root', root], { cwd: root, env, timeout: 60000 });
  assert.deepEqual((await validateAcm(root)).errors, []);
  const page = await readFile(path.join(root, 'dist/acm/example/template/a/index.html'), 'utf8');
  const single = JSON.parse(page.match(/<script[^>]*data-graph-data[^>]*>([\s\S]*?)<\/script>/)[1]);
  assert.equal(single.nodes.filter(n => n.kind === 'resource').length, 1);
  assert.match(page, /Fixture a/); assert.match(page, /题解/);
  const globalPage = await readFile(path.join(root, 'dist/acm/graph/index.html'), 'utf8');
  const global = JSON.parse(globalPage.match(/<script[^>]*data-graph-data[^>]*>([\s\S]*?)<\/script>/)[1]);
  assert.equal(global.nodes.length, 1); assert.equal(global.edges.length, 0);
  assert.equal(sha256(await readFile(path.join(root, 'dist/acm-assets/example/template/a/题解 Ω space.html'))), sha256(await readFile(source(root).file)));
});

const sidecar = (id = 'extra', overrides = {}) => ({ problemId: metadata().id,
  resource: { id, type: 'note', title: `Fixture ${id}`, description: '', path: 'https://example.com/fixture', format: 'link' }, ...overrides });
async function saveSidecar(root, value, relative = `${value.problemId}/${value.resource.id}.json`) {
  const file = path.join(root, 'src/content/problem-resources', relative);
  await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(value)); return file;
}
const appendPlan = (root, id = 'visualization') => planFor(root, { mode: 'append', problemId: metadata().id,
  resource: { id, type: 'visualization', title: `Fixture ${id}`, description: '', display: 'iframe' } });

test('sidecar merge retains legacy Problem behavior without sidecars', () => {
  assert.deepEqual(mergeProblemResources([metadata()], []), [problemSchema.parse(metadata())]);
});
test('sidecar schema strictly reuses resource fields and rejects unknown properties', () => {
  assert.equal(resourceSidecarSchema.parse(sidecar()).resource.display, 'link');
  for (const raw of [{ ...sidecar(), extra: true }, sidecar('bad_id'), sidecar('a', { problemId: 'bad' }),
    sidecar('a', { resource: { ...sidecar().resource, path: '../outside' } })]) assert.equal(resourceSidecarSchema.safeParse(raw).success, false);
});
test('multiple sidecars sort by stable resource ID after original resources without mutating frozen inputs', () => {
  const main = problemSchema.parse(metadata('a', { resources: [{ ...sidecar('original').resource }] }));
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
  const documents = freeze([main]), extra = freeze([resourceSidecarSchema.parse(sidecar('z')), resourceSidecarSchema.parse(sidecar('a'))]);
  const before = JSON.stringify([documents, extra]);
  const merged = mergeProblemResources(documents, extra)[0];
  assert.deepEqual(merged.resources.map(r => r.id), ['original', 'a', 'z']);
  assert.equal(JSON.stringify([documents, extra]), before);
  assert.deepEqual(mergeProblemResources(documents, [...extra].reverse()), [merged]);
});
test('duplicate resource IDs in sidecars or main metadata are rejected, never overwritten', () => {
  assert.throws(() => mergeProblemResources([metadata()], [sidecar(), sidecar()]), /duplicate Resource ID/);
  assert.throws(() => mergeProblemResources([metadata('a', { resources: [sidecar().resource] })], [sidecar()]), /duplicate Resource ID/);
});
test('orphan sidecars cannot synthesize missing Problems', () => {
  assert.throws(() => mergeProblemResources([], [sidecar()]), /Orphan sidecar/);
});
test('draft sidecar resources follow their owner and never enter the public global graph', () => {
  const merged = mergeProblemResources([metadata('a', { draft: true })], [sidecar()]);
  assert.equal(merged[0].resources.length, 1); assert.equal(merged[0].draft, true);
  assert.deepEqual(buildGlobalProblemGraph(merged), { nodes: [], edges: [] });
});
test('sidecar filenames match Problem/resource identity on POSIX and Windows', () => {
  assert.equal(assertResourceSidecarPath(sidecar(), 'example/template/a/extra.json'), 'example/template/a/extra');
  assert.equal(assertResourceSidecarPath(sidecar(), 'example\\template\\a\\extra.json'), 'example/template/a/extra');
  for (const file of ['example/template/a/wrong.json', '../extra.json', '/extra.json']) assert.throws(() => assertResourceSidecarPath(sidecar(), file), /expected/);
});
test('relations resolve sidecar resource endpoints only after final merge', () => {
  const main = metadata('a', { relations: [{ from: 'resource:extra', to: 'tag:树状数组', type: 'uses' }] });
  assert.equal(problemSchema.safeParse(main).success, false);
  const merged = mergeProblemResources([main], [sidecar()]);
  assert.equal(buildProblemGraph(merged[0]).edges.filter(e => !e.implicit).length, 1);
  assert.throws(() => mergeProblemResources([main], []), /Unknown resource/);
});
test('validator reports orphan sidecar file, Problem and Resource IDs', async t => {
  const root = await fixture(t); await saveSidecar(root, sidecar());
  const result = await validateAcm(root);
  assert.ok(result.errors.some(e => e.file.endsWith('/extra.json') && e.problemId === metadata().id && e.resource === 'extra' && /Orphan/.test(e.message)));
});
test('validator rejects sidecar path mismatch and malformed sidecar data', async t => {
  const root = await fixture(t); await save(root, metadata()); await saveSidecar(root, sidecar(), 'wrong.json');
  assert.ok((await validateAcm(root)).errors.some(e => /expected/.test(e.message)));
  await writeFile(path.join(root, 'src/content/problem-resources/wrong.json'), '{');
  assert.ok((await validateAcm(root)).errors.some(e => e.field === 'sidecar'));
});
test('validator rejects a duplicate main/sidecar ID with its source file and identity', async t => {
  const root = await fixture(t); await seed(root); await saveSidecar(root, sidecar('explanation'));
  assert.ok((await validateAcm(root)).errors.some(e => e.file.endsWith('explanation.json') && /explanation/.test(e.message)));
});
test('validator accepts a main relation that resolves to a sidecar', async t => {
  const root = await fixture(t); await save(root, metadata('a', { relations: [{ from: 'resource:extra', to: 'tag:树状数组', type: 'uses' }] }));
  await saveSidecar(root, sidecar()); assert.deepEqual((await validateAcm(root)).errors, []);
});
test('sidecar local missing assets report the sidecar file and resource', async t => {
  const root = await fixture(t); await save(root, metadata());
  await saveSidecar(root, sidecar('extra', { resource: { ...sidecar().resource, path: 'missing.html' } }));
  assert.ok((await validateAcm(root)).errors.some(e => e.file.endsWith('/extra.json') && e.resource === 'extra' && /Missing asset/.test(e.message)));
});
test('sidecar root and nested symlinks are rejected without weakening the validator', async t => {
  const root = await fixture(t); await save(root, metadata());
  await symlink(path.join(root, 'input'), path.join(root, 'src/content/problem-resources'));
  assert.ok((await validateAcm(root)).errors.some(e => /symlink/.test(e.message)));
});
test('sidecar appending the same Chinese source filename uses an isolated resource directory', async t => {
  const root = await fixture(t), first = await seed(root), before = await readFile(first.metadataFile);
  const plan = await appendPlan(root); const result = await executeAcmImport(plan, { confirmed: true });
  assert.equal(result.written, true);
  assert.ok(plan.metadataFile.endsWith('/problem-resources/example/template/a/visualization.json'));
  assert.ok(plan.resource.path.startsWith('resources/visualization/'));
  assert.equal(plan.problemUrl, '/acm/example/template/a/');
  assert.deepEqual(await readFile(first.metadataFile), before);
  assert.equal(sha256(await readFile(path.join(plan.assetBase, plan.source.entry))), plan.source.files[0].hash);
  const merged = (await readImportCatalog(root))[0];
  assert.deepEqual(merged.resources.map(r => r.id), ['explanation', 'visualization']);
  assert.equal(buildProblemGraph(merged).nodes.length, 5);
  assert.equal(buildGlobalProblemGraph([merged]).nodes.length, 3);
});
test('a previously published sidecar resource ID cannot be appended again', async t => {
  const root = await fixture(t); await seed(root);
  const plan = await appendPlan(root); await executeAcmImport(plan, { confirmed: true });
  const before = await readFile(plan.metadataFile);
  await assert.rejects(appendPlan(root), /resource.id 已存在/);
  assert.deepEqual(await readFile(plan.metadataFile), before);
});
test('two prepared CLI executions competing for one resource ID cannot share its namespace', async t => {
  const root = await fixture(t); await seed(root);
  const first = await appendPlan(root), second = await appendPlan(root);
  let ready, release;
  const arrived = new Promise(resolve => { ready = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const pending = executeAcmImport(first, { confirmed: true, onStep: async phase => {
    if (phase === 'staged') { ready(); await gate; }
  } });
  await arrived;
  try { assert.equal((await executeAcmImport(second, { confirmed: true })).written, true); }
  finally { release(); }
  await assert.rejects(pending, /冲突|EEXIST/);
  assert.deepEqual((await validateAcm(root)).errors, []);
  assert.equal((await readImportCatalog(root))[0].resources.length, 2);
});
test('sidecar publication race preserves the independent process document byte for byte', async t => {
  const root = await fixture(t); await seed(root); const plan = await appendPlan(root);
  const external = JSON.stringify({ ...plan.document, resource: { ...plan.resource, title: 'EXTERNAL_EDIT' } });
  await interceptLink(async (original, from, to) => {
    if (to === plan.metadataFile) await run(process.execPath, ['--input-type=module', '-e',
      'import {writeFile} from "node:fs/promises";await writeFile(process.argv[1],process.argv[2],{flag:"wx"});', to, external]);
    return original(from, to);
  }, () => assert.rejects(executeAcmImport(plan, { confirmed: true }), /EEXIST/));
  assert.equal(await readFile(plan.metadataFile, 'utf8'), external);
});
test('sidecar failure preserves later external edits instead of restoring or deleting it', async t => {
  const root = await fixture(t); await seed(root); const plan = await appendPlan(root);
  await assert.rejects(executeAcmImport(plan, { confirmed: true, onStep: async phase => {
    if (phase === 'metadata-written') {
      await writeFile(plan.metadataFile, JSON.stringify({ ...plan.document, resource: { ...plan.resource, title: 'EXTERNAL_EDIT' } }));
      throw new Error('Injected');
    }
  } }), error => error.code === 'RECOVERY_REQUIRED');
  assert.equal(JSON.parse(await readFile(plan.metadataFile, 'utf8')).resource.title, 'EXTERNAL_EDIT');
});
test('incomplete or modified resource bundles never get a sidecar published', async t => {
  const root = await fixture(t); await seed(root); const plan = await appendPlan(root);
  await assert.rejects(executeAcmImport(plan, { confirmed: true, onStep: async phase => {
    if (phase === 'assets-written') await writeFile(path.join(plan.assetBase, plan.source.entry), 'EXTERNAL_CHANGE');
  } }), error => error.code === 'RECOVERY_REQUIRED' && /SHA-256/.test(error.message));
  await assert.rejects(readFile(plan.metadataFile), /ENOENT/);
  assert.equal(await readFile(path.join(plan.assetBase, plan.source.entry), 'utf8'), 'EXTERNAL_CHANGE');
  assert.ok((await validateAcm(root)).errors.some(e => e.field === 'orphan resources'));
});
test('a crash-shaped isolated resource directory without its sidecar is detected for manual recovery', async t => {
  const root = await fixture(t); await seed(root); const plan = await appendPlan(root);
  await mkdir(plan.assetBase, { recursive: true }); await writeFile(path.join(plan.assetBase, 'partial.html'), html);
  const result = await validateAcm(root);
  assert.ok(result.errors.some(e => e.resource === 'visualization' && /RECOVERY_REQUIRED/.test(e.message)));
  assert.equal(await readFile(path.join(plan.assetBase, 'partial.html'), 'utf8'), html);
});
test('sidecar CLI append → validator → cached Astro rebuild → ResourceCard and graphs; removal clears cache', async t => {
  const root = await fixture(t); await buildAcmUiFixture(root, { empty: true });
  const first = await seed(root), before = await readFile(first.metadataFile);
  const draft = metadata('private', { draft: true, tags: ['PRIVATE_TAG'] });
  await save(root, draft); await saveSidecar(root, sidecar('secret', { problemId: draft.id, resource: { ...sidecar('secret').resource, title: 'PRIVATE_SIDECAR' } }));
  const values = ['2', '', '', 'visualization', 'Sidecar UI fixture', '', '2', 'y'];
  const result = await runImportWizard({ root, args: ['--dir', path.join(root, 'input'), '--entry', '题解 Ω space.html'], output: () => {}, ask: async () => values.shift() });
  assert.equal(result.written, true); assert.deepEqual(await readFile(first.metadataFile), before);
  const env = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' }; delete env.NODE_TEST_CONTEXT;
  const build = () => run(process.execPath, [path.join(project, 'node_modules/astro/bin/astro.mjs'), 'build', '--root', root], { cwd: root, env, timeout: 60000 });
  const graphIn = html => JSON.parse(html.match(/<script[^>]*data-graph-data[^>]*>([\s\S]*?)<\/script>/)[1]);
  await build();
  const page = await readFile(path.join(root, 'dist/acm/example/template/a/index.html'), 'utf8');
  assert.match(page, /Sidecar UI fixture/); assert.match(page, /resources\/visualization/); assert.match(page, /sandbox="allow-scripts"/);
  assert.equal(graphIn(page).nodes.filter(n => n.kind === 'resource').length, 2);
  const globalPage = await readFile(path.join(root, 'dist/acm/graph/index.html'), 'utf8');
  assert.equal(graphIn(globalPage).nodes.length, 3);
  assert.ok(!globalPage.includes('Sidecar UI fixture'));
  assert.ok(!globalPage.includes('PRIVATE_TAG')); assert.ok(!globalPage.includes('PRIVATE_SIDECAR'));
  await assert.rejects(readFile(path.join(root, 'dist/acm/example/template/private/index.html')), /ENOENT/);
  assert.deepEqual((await validateAcm(root)).errors, []);
  // Delete only fixture-owned sidecar/bundle; the directory is now empty but its cache was populated.
  await unlink(result.plan.metadataFile); await rm(result.plan.assetBase, { recursive: true });
  await unlink(path.join(root, 'src/content/problem-resources', `${draft.id}/secret.json`));
  await unlink(path.join(root, 'src/content/problems', `${draft.id}.json`));
  await build();
  const after = await readFile(path.join(root, 'dist/acm/example/template/a/index.html'), 'utf8');
  assert.equal(graphIn(after).nodes.filter(n => n.kind === 'resource').length, 1);
  assert.ok(!after.includes('Sidecar UI fixture'));
  // A direct Astro build also rejects an invalid merged dataset, independent of prebuild.
  const conflicting = await saveSidecar(root, sidecar('explanation'));
  await assert.rejects(build(), error => /duplicate Resource ID/.test(error.stdout + error.stderr));
  await unlink(conflicting);
  // No cached main Problem may survive removal of the final primary JSON.
  await unlink(first.metadataFile);
  await build();
  const emptyGlobal = await readFile(path.join(root, 'dist/acm/graph/index.html'), 'utf8');
  assert.ok(!emptyGlobal.includes('Fixture a'));
  const orphan = await saveSidecar(root, sidecar());
  await assert.rejects(build(), error => /Orphan sidecar/.test(error.stdout + error.stderr));
  await unlink(orphan);
});

test('independent importer Node processes race on one sidecar ID without overwriting each other', async t => {
  const root = await fixture(t); await seed(root);
  const moduleUrl = pathToFileURL(path.join(project, 'scripts/acm-importer.mjs')).href;
  const program = `import {prepareAcmImport,executeAcmImport} from ${JSON.stringify(moduleUrl)};
    import {once} from 'node:events';
    const plan = await prepareAcmImport(process.argv[1], JSON.parse(process.argv[2]));
    try {
      const result = await executeAcmImport(plan,{confirmed:true,onStep:async phase=>{
        if(phase==='staged'){process.send({phase});await once(process,'message');}
      }});
      process.send({done:true,written:result.written});
    } catch(error){process.send({done:true,written:false,code:error.code,message:error.message});}
    process.disconnect();`;
  const req = { mode: 'append', problemId: metadata().id, source: source(root), resource: { id: 'shared', type: 'note', title: 'Shared', description: '' } };
  function contender() {
    const child = spawn(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', program, root, JSON.stringify(req)], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    t.after(() => { if (child.exitCode === null) child.kill(); });
    let readyResolve, doneResolve, rejectReady, rejectDone, stderr = '';
    const ready = new Promise((resolve, reject) => { readyResolve = resolve; rejectReady = reject; });
    const done = new Promise((resolve, reject) => { doneResolve = resolve; rejectDone = reject; });
    child.stderr.on('data', bytes => { stderr += bytes; });
    child.on('message', message => { if (message.phase === 'staged') readyResolve(); if (message.done) doneResolve(message); });
    child.on('error', error => { rejectReady(error); rejectDone(error); });
    child.on('exit', code => { if (code) { const error = new Error(stderr || `child exit ${code}`); rejectReady(error); rejectDone(error); } });
    return { child, ready, done };
  }
  const a = contender(), b = contender();
  await Promise.all([a.ready, b.ready]);
  a.child.send('publish'); assert.equal((await a.done).written, true);
  const target = path.join(root, 'src/content/problem-resources/example/template/a/shared.json'), before = await readFile(target);
  b.child.send('publish'); const second = await b.done;
  assert.equal(second.written, false); assert.equal(second.code, 'RECOVERY_REQUIRED');
  assert.deepEqual(await readFile(target), before);
  assert.deepEqual((await validateAcm(root)).errors, []);
});

import { mkdir, mkdtemp, readdir, writeFile, link, rm } from 'node:fs/promises';
import path from 'node:path';
import { problemSchema, problemIdSchema, resourceSchema, resourceSidecarSchema } from '../src/lib/acm-schema.ts';
import { getResourceSidecarId } from '../src/lib/acm-resources.ts';
import { getProblemRoute } from '../src/lib/acm.ts';
import { getProblemAssetBase, resolveProblemResourceUrl } from '../src/lib/acm-paths.ts';
import { validateAcm, formatValidationError } from './validate-acm.mjs';
import { inspectImportSource, readSafeFile, checkPath, checkPublicContent, sha256, inside } from './acm-import-assets.mjs';

const prepared = new WeakSet();
/** @typedef {import('../src/lib/acm-schema.ts').ProblemMetadata} ProblemMetadata */
/** @typedef {import('../src/lib/acm-schema.ts').ProblemResource} ProblemResource */
/** @typedef {import('astro/zod').z.input<typeof import('../src/lib/acm-schema.ts').problemSchema>} ProblemInput */
/** @typedef {Omit<import('astro/zod').z.input<typeof import('../src/lib/acm-schema.ts').resourceSchema>, 'path' | 'format'>} ResourceInput */
/** @typedef {{file?: string, dir?: string, entry?: string}} ImportSource */
/** @typedef {({mode: 'create', problem: ProblemInput} | {mode: 'append', problemId: string}) & {source: ImportSource, resource: ResourceInput}} ImportRequest */
const immutable = value => {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) immutable(child); Object.freeze(value); }
  return value;
};
const describe = result => result.errors.map(formatValidationError).join('\n\n');
async function validRoot(root) {
  const info = await checkPath(root);
  if (!info?.isDirectory()) throw new Error('项目根目录必须为普通目录。');
  const result = await validateAcm(root);
  if (result.errors.length) throw new Error(`现有 ACM 数据校验失败，请先修复：\n${describe(result)}`);
  return result;
}

/** Includes draft metadata for local authoring; never used to publish a public graph.
 * @param {string} root
 * @returns {Promise<ProblemMetadata[]>}
 */
export async function readImportCatalog(root) {
  return (await validRoot(root)).problems;
}

function inferFormat(entry) {
  if (/\.html?$/i.test(entry)) return 'html';
  if (/\.(?:cpp|cc|c|h|hpp|py|rs|java|js|ts|txt)$/i.test(entry)) return 'source';
  if (/\.md$/i.test(entry)) return 'markdown';
  if (/\.pdf$/i.test(entry)) return 'pdf';
  return 'other';
}

/** Reject exact and portable filename conflicts, including collisions with existing directories. */
async function available(file) {
  await checkPath(file, { missing: true });
  const parent = path.dirname(file);
  if (!(await checkPath(parent, { missing: true }))) return;
  const key = path.basename(file).normalize('NFC').toLowerCase();
  if ((await readdir(parent)).some(name => name.normalize('NFC').toLowerCase() === key)) throw new Error(`目标路径冲突，禁止覆盖：${file}`);
}

async function checkDirectories(dir, root) {
  if (!inside(root, dir)) throw new Error('目标目录越出项目。');
  let current = root;
  for (const name of path.relative(root, dir).split(path.sep)) {
    const stat = await checkPath(current, { missing: true });
    if (!stat) return;
    const names = await readdir(current);
    const match = names.find(item => item.normalize('NFC').toLowerCase() === name.normalize('NFC').toLowerCase());
    if (match && match !== name) throw new Error(`目标目录存在跨平台文件名冲突：${path.join(current, name)}`);
    current = path.join(current, name);
    const next = await checkPath(current, { missing: true });
    if (next && !next.isDirectory()) throw new Error(`目标目录被文件占用：${current}`);
  }
}

/** Read-only preflight; JSON schema and metadata/catalog semantics remain the existing system's.
 * @param {string} rootDir
 * @param {ImportRequest} request
 */
export async function prepareAcmImport(rootDir, request) {
  const root = path.resolve(rootDir);
  const catalog = await readImportCatalog(root);
  if (!['create', 'append'].includes(request.mode)) throw new Error('操作必须是 create 或 append。');
  let original, previousHash, problem;
  if (request.mode === 'append') {
    const id = problemIdSchema.parse(request.problemId);
    const existing = catalog.find(item => item.id === id);
    if (!existing) throw new Error(`找不到已有 Problem：${id}`);
    const bytes = await readSafeFile(path.join(root, 'src/content/problems', `${id}.json`));
    original = JSON.parse(bytes.toString('utf8'));
    previousHash = sha256(bytes);
    problem = existing; // Catalog already contains all sidecar resources and final refinements.
  } else {
    problem = problemSchema.parse(request.problem);
    if (catalog.some(item => item.id === problem.id)) throw new Error(`Problem ID 已存在：${problem.id}；请选择追加模式。`);
    if (problem.resources.length || problem.relations.length) throw new Error('创建模式只登记本次真实入口，resources/relations 必须为空。');
  }
  const contest = catalog.find(item => item.platform === problem.platform && item.contest.id === problem.contest.id)?.contest;
  if (contest && (contest.name !== problem.contest.name || contest.url !== problem.contest.url)) throw new Error('比赛名称/URL 与已有 metadata 冲突。');
  const source = await inspectImportSource(request.source, root);
  const entryPath = source.entry.split('/').map(encodeURIComponent).join('/');
  const resource = resourceSchema.parse({ ...request.resource,
    path: request.mode === 'append' ? `resources/${request.resource.id}/${entryPath}` : entryPath, format: inferFormat(source.entry) });
  if (problem.resources.some(item => item.id === resource.id)) throw new Error(`resource.id 已存在：${resource.id}；禁止覆盖。`);
  // Preserve the raw existing object (including absent defaults), order and all unrelated values.
  const metadata = request.mode === 'append'
    ? { ...problem, resources: [...problem.resources, resource] }
    : { ...problem, resources: [resource] };
  const parsed = problemSchema.parse(metadata);
  checkPublicContent(Buffer.from(JSON.stringify(metadata)), 'Problem metadata');
  for (const url of [parsed.contest.url, parsed.problem.url]) {
    const value = new URL(url);
    if (value.username || value.password || [...value.searchParams.keys()].some(key => /^(?:token|access[_-]?token|api[_-]?key|password|secret|signature)$/i.test(key))) throw new Error('metadata URL 疑似含凭据，不能公开。');
  }
  const problemFile = path.join(root, 'src/content/problems', `${parsed.id}.json`);
  const document = request.mode === 'append' ? resourceSidecarSchema.parse({ problemId: parsed.id, resource }) : metadata;
  const metadataFile = request.mode === 'append'
    ? path.join(root, 'src/content/problem-resources', `${getResourceSidecarId(document)}.json`) : problemFile;
  const problemAssetBase = path.join(root, 'public', getProblemAssetBase(parsed));
  const assetBase = request.mode === 'append' ? path.join(problemAssetBase, 'resources', resource.id) : problemAssetBase;
  await checkDirectories(path.dirname(metadataFile), root);
  await checkDirectories(assetBase, root);
  await available(metadataFile);
  if (request.mode === 'append') await available(assetBase);
  await checkPath(assetBase, { missing: true });
  if (inside(assetBase, path.resolve(request.source.file ?? request.source.dir)) || (request.source.dir && inside(path.resolve(request.source.dir), assetBase))) throw new Error('源目录与该题目标资源目录不能重叠。');
  for (const dir of source.directories) {
    const target = path.join(assetBase, dir), info = await checkPath(target, { missing: true });
    await checkDirectories(target, root);
    if (info && !info.isDirectory()) throw new Error(`目标目录冲突：${target}`);
  }
  for (const file of source.files) await available(path.join(assetBase, file.relative));
  const plan = immutable({ root, mode: request.mode, request: structuredClone(request), metadata, document, metadataFile, problemFile,
    assetBase, previousHash, original, source, resource, problemUrl: getProblemRoute(parsed), url: resolveProblemResourceUrl(parsed, resource) });
  prepared.add(plan);
  return plan;
}

/** No portable filesystem CAS exists for an uncooperative editor. Both modes publish
 * only new documents via exclusive links, never deleting/restoring public paths.
 * Parent directories and the private staging namespace must remain trusted/stable.
 */
export async function executeAcmImport(plan, { confirmed = false, dryRun = false, signal, onStep } = {}) {
  if (!prepared.has(plan)) throw new Error('必须使用 prepareAcmImport 产生的导入计划。');
  if (dryRun) return { written: false, reason: 'dry-run', plan };
  if (!confirmed) return { written: false, reason: 'cancelled', plan };
  const abort = () => { if (signal?.aborted) throw new Error('导入已取消。'); };
  abort();
  async function step(name) { await onStep?.(name); abort(); }
  let staging, publicationStarted = false, completed = false;
  const createdDirs = [], published = [];
  async function directory(dir) {
    await checkDirectories(dir, plan.root);
    const info = await checkPath(dir, { missing: true });
    if (info) { if (!info.isDirectory()) throw new Error(`不是目录：${dir}`); return; }
    await directory(path.dirname(dir));
    try { await mkdir(dir); createdDirs.push(dir); }
    catch (error) { if (error.code !== 'EEXIST') throw error; await checkPath(dir); }
  }
  async function publish(snapshot, target) {
    await available(target);
    // The snapshot is a separate inode: an in-place edit of a published hard link
    // must not destroy the recovery copy. No EXDEV/unsupported-filesystem fallback.
    const candidate = path.join(staging, `publish-${published.length}`);
    await writeFile(candidate, await readSafeFile(snapshot), { flag: 'wx', mode: 0o644 });
    const sourceStat = await checkPath(candidate), parentStat = await checkPath(path.dirname(target));
    if (sourceStat.dev !== parentStat.dev) throw new Error(`不支持跨文件系统独占发布：${target}`);
    await step(target === plan.metadataFile ? 'before-metadata-publish' : 'before-asset-publish');
    await link(candidate, target); // Atomic no-replace; EEXIST always fails closed.
    published.push(target);
  }
  try {
    // Respect a legacy import's lock, but do not create/delete a shared lock path:
    // checking ownership then unlinking it would itself have the same TOCTOU race.
    if (await checkPath(path.join(plan.root, '.acm-import.lock'), { missing: true })) throw new Error('EEXIST：存在旧版导入锁，请先人工核查；不会删除或接管。');
    const fresh = await prepareAcmImport(plan.root, plan.request);
    // Unrelated main-file edits are permitted: append never publishes that snapshot.
    if (JSON.stringify(fresh.source) !== JSON.stringify(plan.source) || JSON.stringify(fresh.document) !== JSON.stringify(plan.document)) throw new Error('输入或 metadata 在预览后发生变化，请重新确认。');
    staging = await mkdtemp(path.join(plan.root, '.acm-import-'));
    for (const [index, file] of plan.source.files.entries()) {
      abort();
      const bytes = await readSafeFile(file.source);
      if (sha256(bytes) !== file.hash) throw new Error(`源文件在预览后变化：${file.relative}`);
      await writeFile(path.join(staging, String(index)), bytes, { flag: 'wx', mode: 0o644 });
    }
    const metadataBytes = Buffer.from(`${JSON.stringify(plan.document, null, 2)}\n`);
    const metadataHash = sha256(metadataBytes);
    const stagedMetadata = path.join(staging, 'metadata.json');
    await writeFile(stagedMetadata, metadataBytes, { flag: 'wx', mode: 0o644 });
    await writeFile(path.join(staging, 'recovery.json'), `${JSON.stringify({
      status: 'RECOVERY_SNAPSHOT', problemId: plan.metadata.id,
      metadata: { target: plan.metadataFile, snapshot: 'metadata.json', sha256: metadataHash },
      files: plan.source.files.map((file, index) => ({ target: path.join(plan.assetBase, file.relative),
        source: file.source, snapshot: String(index), sha256: file.hash, size: file.size })),
      instructions: '计划路径不等于本次拥有的路径。停止其他写入后逐项比对；不得盲目覆盖或删除。运行 validate:acm，再决定人工保留、合并或清理。'
    }, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    await step('staged');
    publicationStarted = true;
    if (plan.mode === 'append') {
      await directory(path.dirname(plan.assetBase));
      await available(plan.assetBase);
      // Claim the whole resource namespace exclusively, even for different filenames.
      await mkdir(plan.assetBase); createdDirs.push(plan.assetBase);
    }
    for (const dir of plan.source.directories) await directory(path.join(plan.assetBase, dir));
    for (const [index, file] of plan.source.files.entries()) {
      const target = path.join(plan.assetBase, file.relative);
      await directory(path.dirname(target)); await available(target); abort();
      await publish(path.join(staging, String(index)), target);
    }
    await step('assets-written');
    // Verify the complete resource bundle BEFORE exposing its metadata document.
    for (const file of plan.source.files) {
      if (sha256(await readSafeFile(file.source)) !== file.hash || sha256(await readSafeFile(path.join(plan.assetBase, file.relative))) !== file.hash) throw new Error(`SHA-256 不一致：${file.relative}`);
    }
    await directory(path.dirname(plan.metadataFile)); abort();
    await publish(stagedMetadata, plan.metadataFile);
    await step('metadata-written');
    const result = await validateAcm(plan.root);
    if (result.errors.length) throw new Error(`导入后 validator 失败：\n${describe(result)}`);
    for (const file of plan.source.files) {
      if (sha256(await readSafeFile(file.source)) !== file.hash || sha256(await readSafeFile(path.join(plan.assetBase, file.relative))) !== file.hash) throw new Error(`SHA-256 不一致：${file.relative}`);
    }
    if (sha256(await readSafeFile(plan.metadataFile)) !== metadataHash) throw new Error('导入后 metadata 被修改。');
    await step('validated');
    completed = true;
    return { written: true, plan, problemCount: result.problemCount,
      hashes: plan.source.files.map(file => ({ file: file.relative, source: file.hash, target: file.hash })) };
  } catch (error) {
    if (publicationStarted) {
      // No hash/inode check can make a later public-path unlink safe. Retain even
      // unchanged files. This also protects edits arriving DURING failure handling.
      let hookError;
      try { await onStep?.('recovery-required'); } catch (failure) { hookError = failure.message; }
      const failure = new Error(`${error.message}\nRECOVERY_REQUIRED：回滚需要人工处理；未删除或恢复任何正式路径。\n恢复快照：${staging}\n请先停止并发写入，对照 recovery.json、原文件和当前目标逐项合并，再运行 npm run validate:acm。完成核查后才可人工清理该快照目录。${hookError ? `\n恢复通知失败：${hookError}` : ''}`, { cause: error });
      Object.assign(failure, { code: 'RECOVERY_REQUIRED', recoveryDirectory: staging, published: [...published], createdDirectories: [...createdDirs] });
      throw failure;
    }
    throw new Error(`${error.message}\n未发布正式文件。`, { cause: error });
  } finally {
    // Never remove the only recovery evidence after a partial publication.
    if (staging && (!publicationStarted || completed)) await rm(staging, { recursive: true, force: true });
  }
}

import { readdir, readFile, realpath, stat, lstat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { problemDocumentSchema, resourceSidecarSchema, parseRelationEndpoint } from '../src/lib/acm-schema.ts';
import { mergeProblemResources, assertResourceSidecarPath } from '../src/lib/acm-resources.ts';
import { getProblemAssetBase, parseResourcePath, resolveProblemResourceUrl } from '../src/lib/acm-paths.ts';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const posixPath = (value) => value.split(path.sep).join('/');
const messageOf = (error) => error instanceof Error ? error.message : String(error);

function isInside(base, target) {
  const relative = path.relative(base, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** Validate raw files before the Astro loader can overwrite duplicate IDs. No writes. */
export async function validateAcm(rootDir = projectRoot) {
  const root = path.resolve(rootDir);
  const metadataRoot = path.join(root, 'src/content/problems');
  const sidecarRoot = path.join(root, 'src/content/problem-resources');
  const errors = [];
  const entries = [];
  const files = [];
  const ids = new Map();
  const contests = new Map();
  const sidecarFiles = [], sidecars = [], resourceFiles = new Map();

  function report(file, problemId, field, message, resource) {
    errors.push({ file: posixPath(path.relative(root, file)), problemId, field, message, resource });
  }

  async function collect(directory, output = files) {
    let children;
    try {
      // Reject symlinked metadata roots and ancestors as well as nested entries.
      let current = root;
      for (const segment of path.relative(root, directory).split(path.sep)) {
        current = path.join(current, segment);
        if ((await lstat(current)).isSymbolicLink()) throw new Error('Metadata symlinks are not allowed.');
      }
      children = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if ([metadataRoot, sidecarRoot].includes(directory) && error.code === 'ENOENT') return;
      report(directory, '(unknown)', 'metadata', `Cannot read metadata directory: ${messageOf(error)}`);
      return;
    }
    for (const child of children.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const file = path.join(directory, child.name);
      if (child.isSymbolicLink()) {
        report(file, '(unknown)', 'metadata', 'Metadata symlinks are not allowed.');
      } else if (child.isDirectory()) {
        await collect(file, output);
      } else if (child.isFile() && child.name.endsWith('.json')) {
        output.push(file);
      }
    }
  }

  await collect(metadataRoot);
  await collect(sidecarRoot, sidecarFiles);
  for (const file of sidecarFiles) {
    let raw;
    try {
      raw = JSON.parse(await readFile(file, 'utf8'));
      const data = resourceSidecarSchema.parse(raw);
      assertResourceSidecarPath(data, posixPath(path.relative(sidecarRoot, file)));
      sidecars.push({ file, data });
    } catch (error) {
      report(file, raw?.problemId ?? '(unknown)', 'sidecar', messageOf(error), raw?.resource?.id);
    }
  }
  for (const file of files) {
    let raw;
    try {
      raw = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      report(file, '(unknown)', 'JSON', `Cannot parse/read JSON: ${messageOf(error)}`);
      continue;
    }
    const problemId = typeof raw?.id === 'string' ? raw.id : '(unknown)';
    if (problemId !== '(unknown)') {
      if (ids.has(problemId)) {
        report(file, problemId, 'id', `Duplicate Problem ID; first declared in ${posixPath(path.relative(root, ids.get(problemId)))}.`);
      } else {
        ids.set(problemId, file);
      }
    }
    const result = problemDocumentSchema.safeParse(raw);
    if (!result.success) {
      for (const issue of result.error.issues) {
        const field = issue.path.map(String).join('.') || 'metadata';
        const index = issue.path[0] === 'resources' && typeof issue.path[1] === 'number' ? issue.path[1] : undefined;
        const resource = index === undefined ? undefined : raw?.resources?.[index]?.id;
        report(file, problemId, field, issue.message, typeof resource === 'string' ? resource : undefined);
      }
      continue;
    }

    const problem = result.data;
    entries.push({ file, problem });
    const expectedFile = `${problem.id}.json`;
    const actualFile = posixPath(path.relative(metadataRoot, file));
    if (actualFile !== expectedFile) {
      report(file, problem.id, 'metadata path', `Expected src/content/problems/${expectedFile}.`);
    }
    const contestKey = `${problem.platform}/${problem.contest.id}`;
    const previous = contests.get(contestKey);
    if (previous) {
      for (const field of ['name', 'url']) {
        if (previous.problem.contest[field] !== problem.contest[field]) {
          report(file, problem.id, `contest.${field}`, `Inconsistent contest ${contestKey}; compare ${posixPath(path.relative(root, previous.file))}.`);
        }
      }
    } else {
      contests.set(contestKey, { file, problem });
    }
  }

  const validIds = new Set(entries.map(({ problem }) => problem.id));
  for (const { file, data } of sidecars) {
    if (!validIds.has(data.problemId)) report(file, data.problemId, 'problemId', 'Orphan sidecar: unknown or invalid Problem.', data.resource.id);
    const key = `${data.problemId}/${data.resource.id}`;
    if (resourceFiles.has(key)) report(file, data.problemId, 'resource.id', `Duplicate sidecar; compare ${resourceFiles.get(key)}.`, data.resource.id);
    resourceFiles.set(key, file);
  }
  for (const entry of entries) {
    const extra = sidecars.filter(sidecar => sidecar.data.problemId === entry.problem.id);
    try {
      [entry.problem] = mergeProblemResources([entry.problem], extra.map(sidecar => sidecar.data));
    } catch (error) {
      if (error.issues) {
        const orderedExtra = [...extra].sort((a, b) => a.data.resource.id < b.data.resource.id ? -1 : a.data.resource.id > b.data.resource.id ? 1 : 0);
        for (const issue of error.issues) {
          const resourceIndex = issue.path[0] === 'resources' && typeof issue.path[1] === 'number' ? issue.path[1] : -1;
          const sidecar = orderedExtra[resourceIndex - entry.problem.resources.length];
          report(sidecar?.file ?? entry.file, entry.problem.id, issue.path.map(String).join('.'), issue.message, sidecar?.data.resource.id);
        }
      } else {
        report(extra[0]?.file ?? entry.file, entry.problem.id, 'resources', messageOf(error));
      }
    }
  }
  for (const { file, problem } of entries) {
    for (const [index, relation] of problem.relations.entries()) {
      for (const field of ['from', 'to']) {
        const endpoint = parseRelationEndpoint(relation[field]);
        if (endpoint.kind === 'problem' && !validIds.has(endpoint.id)) {
          report(file, problem.id, `relations.${index}.${field}`, `Unknown or invalid Problem ${endpoint.id}.`);
        }
      }
    }

    for (const [index, resource] of problem.resources.entries()) {
      const resourceFile = resourceFiles.get(`${problem.id}/${resource.id}`) ?? file;
      const location = parseResourcePath(resource.path);
      // External and ordinary site links (including /blog/...) are format-checked only.
      if (location.kind === 'external') continue;
      if (location.kind === 'internal' && !location.pathname.startsWith('/acm-assets/')) continue;

      const url = new URL(resolveProblemResourceUrl(problem, resource), 'https://acm.invalid');
      const asset = path.join(root, 'public', decodeURIComponent(url.pathname));
      const assetBase = path.join(root, 'public', getProblemAssetBase(problem));
      const field = `resources.${index}.path`;
      const relativeAsset = posixPath(path.relative(root, asset));
      try {
        const [assetStat, actualAsset, actualBase, actualAssetRoot, actualPublic] = await Promise.all([
          stat(asset), realpath(asset), realpath(assetBase),
          realpath(path.join(root, 'public/acm-assets')), realpath(path.join(root, 'public'))
        ]);
        if (!assetStat.isFile()) {
          report(resourceFile, problem.id, field, `Asset is not a regular file: ${relativeAsset}`, resource.id);
        } else if (
          !isInside(actualPublic, actualAssetRoot) ||
          actualAssetRoot !== path.join(actualPublic, 'acm-assets') ||
          !isInside(actualAssetRoot, actualBase) ||
          actualBase !== path.join(actualAssetRoot, problem.platform, problem.contest.id, problem.problem.id) ||
          !isInside(actualBase, actualAsset)
        ) {
          report(resourceFile, problem.id, field, `Asset resolves outside this problem's directory (symlink traversal): ${relativeAsset}`, resource.id);
        }
      } catch (error) {
        report(resourceFile, problem.id, field,
          error.code === 'ENOENT' ? `Missing asset:\n${relativeAsset}` : `Cannot inspect asset ${relativeAsset}: ${messageOf(error)}`,
          resource.id);
      }
    }
  }
  // Reserved importer namespace: detect partial publication left by failures/SIGKILL.
  // Dependencies beneath a registered resource directory are not separate resources.
  async function scanAssetDirectories(directory, segments = []) {
    let children;
    try {
      if ((await lstat(directory)).isSymbolicLink()) throw new Error('Asset directory symlink traversal is not allowed.');
      children = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code !== 'ENOENT') report(directory, segments.join('/') || '(unknown)', 'assets', messageOf(error));
      return;
    }
    if (segments.length < 3) {
      for (const child of children) if (child.isDirectory() || child.isSymbolicLink()) await scanAssetDirectories(path.join(directory, child.name), [...segments, child.name]);
      return;
    }
    const namespace = path.join(directory, 'resources');
    if (!children.some(child => child.name === 'resources')) return;
    const id = segments.join('/'), problem = entries.find(entry => entry.problem.id === id)?.problem;
    try {
      if ((await lstat(namespace)).isSymbolicLink()) throw new Error('Resource namespace symlink traversal is not allowed.');
      for (const child of await readdir(namespace, { withFileTypes: true })) {
        const target = path.join(namespace, child.name);
        if (child.isSymbolicLink()) { report(target, id, 'assets', 'Resource directory symlink traversal is not allowed.'); continue; }
        const prefix = `/acm-assets/${id}/resources/${child.name}/`;
        const registered = problem?.resources.some(resource => decodeURIComponent(resolveProblemResourceUrl(problem, resource)).startsWith(prefix));
        if (!registered) report(target, id, 'orphan resources', 'Unregistered resource directory/file; possible interrupted import. RECOVERY_REQUIRED: inspect staging recovery.json and current files manually; do not auto-delete.', child.name);
      }
    } catch (error) { report(namespace, id, 'assets', messageOf(error)); }
  }
  await scanAssetDirectories(path.join(root, 'public/acm-assets'));
  return { fileCount: files.length + sidecarFiles.length, problemCount: entries.length, sidecarCount: sidecars.length,
    problems: entries.map(entry => entry.problem), errors };
}

export function formatValidationError(error) {
  return [
    '[ACM validation error]',
    `Problem: ${error.problemId}`,
    `File: ${error.file}`,
    `Field: ${error.field}`,
    ...(error.resource ? [`Resource: ${error.resource}`] : []),
    error.message
  ].join('\n');
}

async function main() {
  const result = await validateAcm();
  if (result.errors.length) {
    console.error(result.errors.map(formatValidationError).join('\n\n'));
    console.error(`\nACM validation failed: ${result.errors.length} error(s) in ${result.fileCount} metadata file(s).`);
    process.exitCode = 1;
  } else if (!result.fileCount) {
    console.log('No ACM problem metadata found.');
  } else {
    console.log(`ACM validation passed: ${result.problemCount} problem(s), including drafts.`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`[ACM validation error]\nFile: src/content/problems\nField: validator\n${messageOf(error)}`);
    process.exitCode = 1;
  });
}

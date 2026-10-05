import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { problemSchema, parseRelationEndpoint } from '../src/lib/acm-schema.ts';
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
  const errors = [];
  const entries = [];
  const files = [];
  const ids = new Map();
  const contests = new Map();

  function report(file, problemId, field, message, resource) {
    errors.push({ file: posixPath(path.relative(root, file)), problemId, field, message, resource });
  }

  async function collect(directory) {
    let children;
    try {
      children = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (directory === metadataRoot && error.code === 'ENOENT') return;
      report(directory, '(unknown)', 'metadata', `Cannot read metadata directory: ${messageOf(error)}`);
      return;
    }
    for (const child of children.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const file = path.join(directory, child.name);
      if (child.isSymbolicLink()) {
        report(file, '(unknown)', 'metadata', 'Metadata symlinks are not allowed.');
      } else if (child.isDirectory()) {
        await collect(file);
      } else if (child.isFile() && child.name.endsWith('.json')) {
        files.push(file);
      }
    }
  }

  await collect(metadataRoot);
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
    const result = problemSchema.safeParse(raw);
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
          report(file, problem.id, field, `Asset is not a regular file: ${relativeAsset}`, resource.id);
        } else if (
          !isInside(actualPublic, actualAssetRoot) ||
          actualAssetRoot !== path.join(actualPublic, 'acm-assets') ||
          !isInside(actualAssetRoot, actualBase) ||
          actualBase !== path.join(actualAssetRoot, problem.platform, problem.contest.id, problem.problem.id) ||
          !isInside(actualBase, actualAsset)
        ) {
          report(file, problem.id, field, `Asset resolves outside this problem's directory (symlink traversal): ${relativeAsset}`, resource.id);
        }
      } catch (error) {
        report(file, problem.id, field,
          error.code === 'ENOENT' ? `Missing asset:\n${relativeAsset}` : `Cannot inspect asset ${relativeAsset}: ${messageOf(error)}`,
          resource.id);
      }
    }
  }
  return { fileCount: files.length, problemCount: entries.length, errors };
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

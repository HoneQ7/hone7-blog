import { spawn } from 'node:child_process';
import { cp, mkdir, open, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
export const fixtureTag = '动态规划 & 空格';

function metadata(platform, contest, id, status, overrides = {}) {
  return {
    id: `${platform}/${contest}/${id}`, platform,
    contest: { id: contest, name: `Example / Template ${contest}`, url: `https://example.com/${contest}` },
    problem: { id, title: `Example / Template ${id}`, url: `https://example.com/${contest}/${id}` },
    status, difficulty: null, ...overrides
  };
}

const resource = (id, path, overrides = {}) => ({
  id, path, type: 'other', title: `Example resource ${id}`, description: 'Temporary test fixture.', ...overrides
});

export function getUiFixtureMetadata() {
  return [
    metadata('example-platform', 'template-contest', '1', 'todo', {
      problem: { id: '1', title: `Segment Tree ${'很长的示例题目名称'.repeat(10)}`, url: 'https://example.com/problem/1' },
      difficulty: { system: 'fixture', label: 'medium', value: 123 },
      tags: [fixtureTag, '长知识点'.repeat(20)],
      resources: [
        resource('visualization', 'visualization.html', { type: 'visualization', format: 'html', display: 'iframe' }),
        resource('code', 'main.cpp', { type: 'code', format: 'source', display: 'download' }),
        resource('external', 'https://example.com/code.cpp', { type: 'code', format: 'source', display: 'download' }),
        resource('source-preview', 'main.cpp', { type: 'code', format: 'source', display: 'iframe' }),
        resource('article', '/blog/welcome/', { type: 'article', format: 'link' })
      ],
      relations: [
        { from: 'resource:code', to: `tag:${fixtureTag}`, type: 'uses' },
        { from: 'problem:example-platform/template-contest/1', to: 'problem:example-platform/template-contest/draft-problem', type: 'related' }
      ]
    }),
    metadata('example-platform', 'template-contest', '2', 'solved', { tags: [fixtureTag] }),
    metadata('example-platform', 'template-contest', '10', 'reviewed', { tags: ['图论'] }),
    metadata('example-platform', 'second-contest', 'a', 'in-progress'),
    metadata('second-platform', 'third-contest', 'z', 'reviewed'),
    metadata('example-platform', 'template-contest', 'draft-problem', 'solved', { draft: true, tags: ['Private fixture tag'] }),
    metadata('example-platform', 'draft-only-contest', 'a', 'solved', { draft: true }),
    metadata('draft-only-platform', 'draft-only-contest', 'a', 'reviewed', { draft: true })
  ];
}

/** Real ACM templates, temporary metadata, isolated Astro cache; no repository writes. */
export async function buildAcmUiFixture(directory, { empty = false, graphRelations = false } = {}) {
  await mkdir(path.join(directory, 'src/content/problems'), { recursive: true });
  const metadata = empty ? [] : getUiFixtureMetadata();
  if (graphRelations && !empty) {
    metadata[0].relations.push({ from: `problem:${metadata[0].id}`, to: `problem:${metadata[1].id}`, type: 'related' });
    metadata[1].relations = [{ from: `problem:${metadata[1].id}`, to: `problem:${metadata[5].id}`, type: 'prerequisite' }];
  }
  for (const problem of metadata) {
    const file = path.join(directory, 'src/content/problems', `${problem.id}.json`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(problem));
  }
  const assetBase = path.join(directory, 'public/acm-assets/example-platform/template-contest/1');
  await mkdir(assetBase, { recursive: true });
  await writeFile(path.join(assetBase, 'visualization.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fixture visualization</title><style>body{font-family:system-ui;margin:24px;background:#f7f5ef}button{padding:12px}svg{max-width:100%}</style><h1>Example visualization</h1><svg viewBox="0 0 400 100"><path d="M60 50H340" stroke="#168997"/><circle cx="60" cy="50" r="20" fill="#d46b27"/><circle cx="340" cy="50" r="20" fill="#467a49"/></svg><button id="step">下一步</button><p id="counter">0</p><script>document.querySelector('#step').onclick=()=>document.querySelector('#counter').textContent=String(Number(document.querySelector('#counter').textContent)+1)</script></html>`);
  await writeFile(path.join(assetBase, 'main.cpp'), '// Temporary fixture source\nint main() { return 0; }\n');
  await cp(path.join(root, 'public/images'), path.join(directory, 'public/images'), { recursive: true });
  await cp(path.join(root, 'public/favicon.svg'), path.join(directory, 'public/favicon.svg'));
  await symlink(path.join(root, 'node_modules'), path.join(directory, 'node_modules'));
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ type: 'module' }));
  await writeFile(path.join(directory, 'astro.config.mjs'), "export default { cacheDir: './.cache/' };");
  await writeFile(path.join(directory, 'src/content.config.ts'), await readFile(path.join(root, 'src/content.config.ts')));
  await mkdir(path.join(directory, 'src/content/blog'), { recursive: true });
  await writeFile(path.join(directory, 'src/content/blog/welcome.md'), await readFile(path.join(root, 'src/content/blog/welcome.md')));
  await mkdir(path.join(directory, 'src/pages'), { recursive: true });
  await cp(path.join(root, 'src/pages/acm'), path.join(directory, 'src/pages/acm'), { recursive: true });
  for (const name of ['components', 'layouts', 'lib', 'styles', 'scripts']) {
    await cp(path.join(root, 'src', name), path.join(directory, 'src', name), { recursive: true });
  }
  const env = { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' };
  delete env.NODE_TEST_CONTEXT;
  const logFile = path.join(directory, 'build.log');
  const log = await open(logFile, 'w');
  let code;
  try {
    code = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(root, 'node_modules/astro/bin/astro.mjs'), 'build', '--root', directory], {
        cwd: directory, env, timeout: 60000, stdio: ['ignore', log.fd, log.fd]
      });
      child.once('error', reject);
      child.once('close', resolve);
    });
  } finally { await log.close(); }
  if (code !== 0) throw new Error(`Fixture Astro build failed:\n${await readFile(logFile, 'utf8')}`);
  return metadata;
}

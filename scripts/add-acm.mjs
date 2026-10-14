import { createInterface } from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { segmentSchema, httpUrlSchema, problemSchema, resourceSchema, difficultySchema } from '../src/lib/acm-schema.ts';
import { STATUS_LABELS, RESOURCE_TYPE_LABELS } from '../src/lib/acm-ui.ts';
import { prepareAcmImport, executeAcmImport, readImportCatalog } from './acm-importer.mjs';
import { checkPath } from './acm-import-assets.mjs';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
export class ImportCancelled extends Error { constructor() { super('已取消，未确认的导入不会写入。'); } }

export function parseImportArgs(args) {
  const options = { dryRun: false, help: false };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === '--dry-run') options.dryRun = true;
    else if (argument === '--help' || argument === '-h') options.help = true;
    else if (['--file', '--dir', '--entry'].includes(argument)) {
      const key = argument.slice(2), value = args[++index];
      if (!value || value.startsWith('--') || options[key]) throw new Error(`${argument} 缺少参数或重复。`);
      options[key] = value;
    } else throw new Error(`未知参数：${argument}。使用 --help 查看说明。`);
  }
  if (options.file && options.dir) throw new Error('--file 与 --dir 不能同时使用。');
  if (options.entry && !options.dir) throw new Error('--entry 只能与 --dir 一起使用。');
  return options;
}

const help = `ACM Problem Importer
用法：npm run acm:add -- [--file <文件> | --dir <目录> [--entry <相对 HTML 入口>]] [--dry-run]
须使用交互终端填写真实 metadata；完成前预览，默认不写入。
输入 :cancel 随时取消；Ctrl+C 同样取消。--dry-run 只检查与预览，不创建任何文件。
单文件保留文件名；目录保持结构，依赖仅复制。默认 display=link，不保证 iframe 兼容。
追加已有 Problem 独占创建 Resource sidecar 与隔离资源目录，不修改主 Problem JSON。
`;

/** Injectable questions enable deterministic tests without terminal UI dependencies. */
export async function runImportWizard({ args = [], root = projectRoot, ask, output = console.log, signal } = {}) {
  const options = parseImportArgs(args);
  if (options.help) { output(help); return { written: false, reason: 'help' }; }
  if (!ask) throw new Error('非交互环境：请在终端运行 npm run acm:add；仅 --file/--dir 不足以安全创建 metadata。');
  output('ACM Problem Importer\n输入 :cancel 可随时取消。');
  const catalog = await readImportCatalog(root);
  async function input(label, { defaultValue = '', validate = value => value } = {}) {
    for (;;) {
      if (signal?.aborted) throw new ImportCancelled();
      const answer = await ask(`? ${label}${defaultValue ? ` [${defaultValue}]` : ''}：`);
      if (answer === null || answer === undefined || answer.trim() === ':cancel') throw new ImportCancelled();
      const value = answer.trim() || defaultValue;
      try { return await validate(value); }
      catch (error) { output(`输入无效：${error.message}`); }
    }
  }
  async function choose(label, choices, defaultIndex = 0) {
    output(`${label}\n${choices.map((choice, i) => `  ${i + 1}. ${choice.label}`).join('\n')}`);
    return input('请选择序号', { defaultValue: String(defaultIndex + 1), validate: value => {
      if (!/^[1-9]\d*$/.test(value) || Number(value) > choices.length) throw new Error('请输入列表中的序号。');
      return choices[Number(value) - 1].value;
    } });
  }
  const mode = await choose('操作类型', [{ label: '创建新 Problem', value: 'create' }, { label: '向已有 Problem 添加资源（独立 sidecar）', value: 'append' }]);
  let problem, problemId;
  if (mode === 'append') {
    if (!catalog.length) throw new Error('暂无已有 Problem，请使用创建模式。');
    problemId = await choose('选择已有 Problem（含 draft，本地编辑不等于资源访问保护）', catalog.map(item => ({ label: `${item.id} · ${item.problem.title}`, value: item.id })));
    problem = catalog.find(item => item.id === problemId);
  } else {
    const platforms = [...new Set(catalog.map(item => item.platform))].sort();
    const platformChoice = await choose('平台', [...platforms.map(value => ({ label: value, value })), { label: '输入平台 ID', value: '' }]);
    const platform = platformChoice || await input('平台 ID（小写英文/数字/连字符）', { validate: value => segmentSchema.parse(value) });
    const contests = [...new Map(catalog.filter(item => item.platform === platform).map(item => [item.contest.id, item.contest])).values()];
    let contest = await choose('比赛', [...contests.map(value => ({ label: `${value.id} · ${value.name}`, value })), { label: '创建新比赛', value: null }]);
    if (!contest) {
      const id = await input('比赛 ID', { validate: value => {
        segmentSchema.parse(value);
        if (contests.some(item => item.id === value)) throw new Error('比赛已存在，请取消后选择已有比赛。');
        return value;
      } });
      const name = await input('真实比赛名称', { validate: value => { if (!value) throw new Error('比赛名称不能为空。'); return value; } });
      const url = await input('真实比赛 URL', { validate: value => httpUrlSchema.parse(value) });
      contest = { id, name, url };
    }
    const id = await input('题号 ID', { validate: value => {
      segmentSchema.parse(value);
      if (catalog.some(item => item.id === `${platform}/${contest.id}/${value}`)) throw new Error('Problem 已存在；请 :cancel 并使用追加模式。');
      return value;
    } });
    const title = await input('正式题名', { validate: value => { if (!value) throw new Error('题名不能为空。'); return value; } });
    const url = await input('原题 URL', { validate: value => httpUrlSchema.parse(value) });
    const status = await choose('补题状态', Object.entries(STATUS_LABELS).map(([value, label]) => ({ label: `${value} · ${label}`, value })));
    const difficulty = await input('难度 JSON（不确定则 null）', { defaultValue: 'null', validate: value => difficultySchema.parse(JSON.parse(value)) });
    const tags = await input('知识点 JSON 数组', { defaultValue: '[]', validate: value => {
      const tags = JSON.parse(value);
      return problemSchema.parse({ id: `${platform}/${contest.id}/${id}`, platform, contest, problem: { id, title, url }, status, difficulty, tags }).tags;
    } });
    problem = problemSchema.parse({ id: `${platform}/${contest.id}/${id}`, platform, contest, problem: { id, title, url }, status, difficulty, tags });
  }
  const type = await choose('资源类型', resourceSchema.shape.type.options.map(value => ({ label: `${value} · ${RESOURCE_TYPE_LABELS[value]}`, value })), resourceSchema.shape.type.options.indexOf('explanation'));
  const id = await input('resource.id（须唯一）', { defaultValue: type, validate: value => {
    segmentSchema.parse(value);
    if (problem.resources.some(item => item.id === value)) throw new Error('resource.id 已存在，不能覆盖；请使用新的唯一 ID。');
    return value;
  } });
  const sourceMode = options.file ? 'file' : options.dir ? 'dir' : await choose('源资源', [{ label: '单个文件（HTML / 源码等）', value: 'file' }, { label: '完整 HTML 资源目录', value: 'dir' }]);
  const sourcePath = options[sourceMode] ?? await input('当前主机可访问的资源路径', { validate: async value => {
    if (!value) throw new Error('路径不能为空。');
    const stat = await checkPath(value);
    if (sourceMode === 'dir' ? !stat.isDirectory() : !stat.isFile()) throw new Error('路径类型与所选模式不匹配。');
    return value;
  } });
  const entry = sourceMode === 'dir' ? options.entry ?? await input('主要 HTML 入口（相对目录；只有一个 HTML 可留空）') : undefined;
  const title = await input('资源标题', { defaultValue: path.basename(entry || sourcePath, path.extname(entry || sourcePath)) });
  const description = await input('资源描述（可以为空）');
  output('iframe 使用现有 sandbox="allow-scripts"。Storage/CDN/fetch/同源依赖必须另外浏览器验收；工具不会改写 HTML。');
  const display = await choose('资源展示方式', resourceSchema.shape.display.removeDefault().options.map(value => ({ label: value, value })));
  const plan = await prepareAcmImport(root, { mode, ...(mode === 'create' ? { problem } : { problemId }),
    resource: { id, type, title, description, display }, source: { [sourceMode]: sourcePath, ...(entry ? { entry } : {}) } });
  output(`\n导入预览\nProblem: ${plan.metadata.id}\nContest: ${plan.metadata.contest.name}\nResource: ${plan.resource.id} · ${plan.resource.title}\nSource: ${path.resolve(sourcePath)}\n入口: ${plan.source.entry}\nURL: ${plan.url}\nMetadata: ${path.relative(root, plan.metadataFile)}\n资源目标: ${plan.assetBase}\n复制文件: ${plan.source.files.length}（${plan.source.totalSize} bytes）\n${mode === 'append' ? '创建 sidecar: 1；主 Problem JSON 不变' : '创建 metadata: 1'}\nDisplay: ${display}`);
  for (const file of plan.source.files) output(`  ${file.relative} · ${file.size} bytes · SHA-256 ${file.hash}`);
  for (const warning of plan.source.warnings) output(`警告：${warning}`);
  output('公开性提示：资源将进入 public，部署后可直接访问；draft 不提供访问保护。未准备公开的资源不要导入。');
  if (options.dryRun) { output('Dry-run 完成，没有写入任何文件。'); return executeAcmImport(plan, { dryRun: true }); }
  const answer = await input('确认写入？y/N', { defaultValue: 'N' });
  const result = await executeAcmImport(plan, { confirmed: /^(?:y|yes)$/i.test(answer), signal });
  if (result.written) {
    output(`导入成功\nProblem: ${plan.metadata.id}\nResource: ${plan.resource.id}\n${mode === 'append' ? 'Sidecar' : 'Metadata'}: ${plan.metadataFile}\n资源目录: ${plan.assetBase}\n题目 URL: ${plan.problemUrl}`);
    for (const hash of result.hashes) output(`${hash.file}\n源 SHA-256: ${hash.source}\n目标 SHA-256: ${hash.target}`);
    output('validator 与全部 SHA-256 校验通过。下次 build 自动更新页面和关系图；仍需部署，尚未上线。');
  } else output('已取消，没有写入。');
  return result;
}

async function main() {
  const options = parseImportArgs(process.argv.slice(2));
  if (options.help) { console.log(help); return; }
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('需要交互终端。运行 npm run acm:add -- --help 查看用法；不会在非交互环境等待输入或写入。');
  const controller = new AbortController();
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  const cancel = () => { controller.abort(); readline.close(); };
  readline.on('SIGINT', cancel); process.once('SIGINT', cancel); process.once('SIGTERM', cancel);
  try { await runImportWizard({ args: process.argv.slice(2), ask: question => readline.question(question, { signal: controller.signal }), signal: controller.signal }); }
  finally { readline.close(); process.removeListener('SIGINT', cancel); process.removeListener('SIGTERM', cancel); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { console.error(`ACM 导入停止：${error.message}`); process.exitCode = error instanceof ImportCancelled || error.name === 'AbortError' ? 0 : 1; });
}

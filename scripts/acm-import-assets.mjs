import { constants } from 'node:fs';
import { lstat, readdir, open, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parseResourcePath, isHttpUrl } from '../src/lib/acm-paths.ts';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const inside = (base, target) => {
  const relative = path.relative(base, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};
export const portable = value => value.split(path.sep).join('/');
export const sameFilesystemPath = (left, right, platform = process.platform) =>
  platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;

/** Reject symlinks in every existing ancestor, not just the leaf. Never follows a link. */
export async function checkPath(file, { missing = false } = {}) {
  const absolute = path.resolve(file);
  const { root } = path.parse(absolute);
  let current = root;
  for (const segment of path.relative(root, absolute).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    let info;
    try { info = await lstat(current); }
    catch (error) { if (missing && error.code === 'ENOENT') return; throw error; }
    if (info.isSymbolicLink()) throw new Error(`拒绝符号链接：${current}`);
    if (current !== absolute && !info.isDirectory()) throw new Error(`父路径不是目录：${current}`);
  }
  return lstat(absolute);
}

/** Filename-based refusals also cover binary credential stores and opaque archives. */
function checkFilename(relative) {
  for (const name of relative.split('/')) {
    if (name.startsWith('.') || /^(?:node_modules|credentials?(?:[._-].*)?|cookies?(?:[._-].*)?|sessions?(?:[._-].*)?|login data|web data|local storage|session storage|indexeddb|preferences|history|visited links|id_(?:rsa|dsa|ecdsa|ed25519)(?:\..*)?)$/i.test(name)
      || /\.(?:pem|key|p12|pfx|keystore|sqlite(?:3)?|db|log|zip|tar|gz|7z|rar)$/i.test(name)) {
      throw new Error(`疑似敏感/临时文件或无法检查的归档，停止导入：${relative}`);
    }
    if (/[\\:<>"|?*\u0000-\u001f]/.test(name) || /[. ]$/.test(name)
      || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
      throw new Error(`文件名不能安全跨平台复制：${relative}`);
    }
  }
}

/** Bounded reads, O_NOFOLLOW where supported, and identity checks against swaps. */
export async function readSafeFile(file) {
  const info = await checkPath(file);
  if (!info?.isFile()) throw new Error(`不是普通文件：${file}`);
  if (info.size > 64 * 1024 * 1024) throw new Error(`文件超过 64 MiB 安全上限：${file}`);
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat();
    if (before.dev !== info.dev || before.ino !== info.ino || !sameFilesystemPath(await realpath(file), path.resolve(file))) throw new Error(`读取时路径发生变化：${file}`);
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (bytes.length > 64 * 1024 * 1024 || before.size !== after.size || before.mtimeMs !== after.mtimeMs) throw new Error(`读取时文件发生变化：${file}`);
    return bytes;
  } finally { await handle.close(); }
}

export function checkPublicContent(bytes, relative) {
  // Scan bytes as text even for binary formats: key/token markers must not be silently published.
  const text = bytes.toString('utf8');
  const secrets = /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----|\bAKIA[A-Z0-9]{16}\b|\bgh[pousr]_[A-Za-z0-9]{25,}\b|\bsk-[A-Za-z0-9]{20,}\b|["']?(?:api[_-]?key|(?:access[_-]?)?token|(?:aws[_-]?)?secret[_-]?(?:access[_-]?)?key|client[_-]?secret|password|authorization|cookie)["']?\s*[:=]\s*["'][^"']+["']/i;
  if (secrets.test(text)) throw new Error(`疑似凭据内容，停止导入（不输出凭据）：${relative}`);
  if (/["'(=]\s*(?:file:\/\/|[a-z]:[\\/]|\/(?:home|Users|root|tmp|etc|var|usr|opt|private|mnt|media|windows|program files)\/)/i.test(text)) {
    throw new Error(`存在本机绝对路径/file:// 引用：${relative}`);
  }
  return text;
}

const entities = text => text.replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, number) => String.fromCodePoint(number[0].toLowerCase() === 'x' ? parseInt(number.slice(1), 16) : Number(number)))
  .replace(/&(?:amp|quot|apos|lt|gt);/g, value => ({ '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' })[value]);

/** Conservative static inspection, not a JS interpreter or a browser compatibility guarantee. */
function references(text, filename, entry) {
  const refs = [];
  const add = (value, base = filename, navigation = false) => refs.push({ value: entities(value.trim()), base, navigation });
  if (/\.(?:html?|svg)$/i.test(filename)) {
    if (/<base\b|\bsrcdoc\s*=|<script\b[^>]*\btype\s*=\s*["']?importmap/i.test(text)) throw new Error(`不支持静态确认 base/srcdoc/importmap 的依赖：${filename}`);
    for (const tag of text.matchAll(/<([a-z][\w:-]*)\b([^>]*?)>/gi)) {
      for (const attr of tag[2].matchAll(/\b(src|href|xlink:href|poster|data|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
        const value = attr[2] ?? attr[3] ?? attr[4];
        if (attr[1].toLowerCase() === 'srcset') {
          // Data URLs contain commas; refuse ambiguity instead of guessing file boundaries.
          if (/data:/i.test(value)) throw new Error(`srcset data URL 无法可靠静态拆分：${filename}`);
          for (const candidate of value.split(',')) add(candidate.trim().split(/\s+/)[0]);
        } else if (attr[1].toLowerCase() !== 'data' || tag[1].toLowerCase() === 'object') add(value, filename, tag[1].toLowerCase() === 'a' && attr[1].toLowerCase() === 'href');
      }
    }
  }
  for (const ref of text.matchAll(/\burl\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)/gi)) add(ref[1] ?? ref[2] ?? ref[3]);
  for (const ref of text.matchAll(/@import\s*["']([^"']+)["']/gi)) add(ref[1]);
  if (/\.(?:html?|[cm]?js)$/i.test(filename)) {
    for (const ref of text.matchAll(/\b(?:import|export)\s+(?:[^;\n]*?\sfrom\s*)?["']([^"']+)["']/g)) {
      if (!/^(?:\.|\/|https?:\/\/)/i.test(ref[1])) throw new Error(`无法静态解析裸 module 依赖：${filename}`);
      add(ref[1]);
    }
    // Multiline import/export clauses must not silently bypass the dependency boundary check.
    for (const ref of text.matchAll(/\bfrom\s*["']([^"']+)["']/g)) {
      if (!/^(?:\.|\/|https?:\/\/)/i.test(ref[1])) throw new Error(`无法静态解析裸 module 依赖：${filename}`);
      add(ref[1]);
    }
    const calls = /\b(fetch|import|Worker|SharedWorker|importScripts|URL)\s*\(/g;
    for (const call of text.matchAll(calls)) {
      const tail = text.slice(call.index + call[0].length);
      const literal = tail.match(/^\s*(["'`])([^"'`\n]*)\1\s*([,)])/);
      if (!literal || /\$\{|\\/.test(literal[2])) throw new Error(`无法确定动态 ${call[1]} 依赖，请人工检查后整理为可静态验证的资源：${filename}`);
      if (call[1] === 'URL' && !/^\s*import\.meta\.url\s*\)/.test(tail.slice(literal[0].length))) throw new Error(`无法确定 URL 的基准路径：${filename}`);
      add(literal[2], ['import', 'URL', 'importScripts'].includes(call[1]) ? filename : entry);
      if (call[1] === 'importScripts' && literal[3] !== ')') throw new Error(`暂不支持多参数 importScripts：${filename}`);
    }
    if (/\b(?:XMLHttpRequest|serviceWorker|sendBeacon|WebSocket|EventSource)\b|\.(?:src|href)\s*=|\[\s*["'](?:src|href|srcset|poster)["']\s*\]\s*=|\.setAttribute\s*\(\s*["'](?:src|href|srcset|poster|data)["']/.test(text)) throw new Error(`存在无法可靠静态解析的动态资源加载：${filename}`);
  }
  return refs;
}

export async function inspectImportSource(source, projectRoot) {
  if (Boolean(source.file) === Boolean(source.dir)) throw new Error('必须且只能提供 file 或 dir。');
  const supplied = source.file ?? source.dir;
  if (process.platform !== 'win32' && path.win32.isAbsolute(supplied) && !path.isAbsolute(supplied)) throw new Error('Windows 路径只能在 Windows 主机读取；请提供当前主机可访问的路径。');
  const absolute = path.resolve(supplied);
  const info = await checkPath(absolute);
  if (source.dir ? !info.isDirectory() : !info.isFile()) throw new Error(`输入类型不匹配：${absolute}`);
  const base = source.dir ? absolute : path.dirname(absolute);
  checkFilename(path.basename(absolute));
  const files = [];
  const directories = [];
  let totalSize = 0;
  async function collect(file) {
    const relative = portable(path.relative(base, file));
    const stat = await checkPath(file);
    if (stat.isDirectory()) {
      if (relative) { checkFilename(relative); directories.push(relative); }
      for (const child of (await readdir(file)).sort()) await collect(path.join(file, child));
    } else {
      checkFilename(relative);
      const bytes = await readSafeFile(file);
      totalSize += bytes.length;
      if (files.length >= 2000 || totalSize > 256 * 1024 * 1024) throw new Error('资源目录超过 2000 文件/256 MiB 安全上限。');
      const text = checkPublicContent(bytes, relative);
      files.push({ relative, source: file, size: bytes.length, hash: sha256(bytes), text: /\.(?:html?|css|[cm]?js|svg)$/i.test(relative) ? text : undefined });
    }
  }
  await collect(absolute);
  const unique = new Set();
  for (const relative of [...directories, ...files.map(f => f.relative)]) {
    const key = relative.normalize('NFC').toLowerCase();
    if (unique.has(key)) throw new Error(`目录包含跨平台大小写/Unicode 文件名冲突：${relative}`);
    unique.add(key);
  }
  const html = files.filter(f => /\.html?$/i.test(f.relative));
  let entry = source.file ? files[0].relative : source.entry;
  if (!entry && html.length === 1) entry = html[0].relative;
  if (!entry) throw new Error(`请通过 --entry 指定主要 HTML，相对于目录；候选：${html.map(f => f.relative).join('、') || '无 HTML'}`);
  if (path.sep === '\\') entry = entry.replace(/\\/g, '/');
  const location = parseResourcePath(entry.split('/').map(encodeURIComponent).join('/'));
  if (location.kind !== 'asset' || location.suffix || location.pathname !== entry || !files.some(f => f.relative === entry)) throw new Error('入口必须是导入目录内实际存在的规范相对文件路径。');
  if (source.dir && !/\.html?$/i.test(entry)) throw new Error('目录导入的主要入口必须为 HTML。');
  const fileSet = new Set(files.map(f => f.relative));
  const usesWorkers = files.some(file => /\b(?:Worker|SharedWorker|importScripts)\s*\(/.test(file.text ?? ''));
  if (usesWorkers && files.some(file => /\b(?:fetch|importScripts)\s*\(/.test(file.text ?? ''))) {
    // Worker globals resolve runtime URLs against the worker entry, not the HTML or imported script.
    // Without executing/fully interpreting JS, refuse ambiguous scope rather than accept an escape.
    throw new Error('Worker 与 fetch/importScripts 的运行时 URL 基准无法可靠静态确认，停止导入。');
  }
  const warnings = new Set();
  const external = new Set();
  for (const file of files) {
    if (file.text === undefined) continue;
    if (/\b(?:localStorage|sessionStorage|indexedDB|parent|top|document\.cookie)\b/.test(file.text)) warnings.add(`${file.relative}：存在 Storage/父窗口/同源相关代码，iframe 需浏览器验收。`);
    for (const { value, base: refBase, navigation } of references(file.text, file.relative, entry)) {
      if (!value || value.startsWith('#') || value.startsWith('data:')) continue;
      if (/^https?:\/\//i.test(value)) {
        const url = new URL(value);
        if (!isHttpUrl(value) || url.username || url.password) throw new Error(`不安全的外部资源 URL：${file.relative}`);
        if ([...url.searchParams.keys()].some(key => /^(?:token|access[_-]?token|api[_-]?key|password|secret|signature|x-amz-security-token)$/i.test(key))) throw new Error(`外部 URL 疑似含凭据参数：${file.relative}`);
        external.add(value); continue;
      }
      if (value.startsWith('//') || /^[a-z][\w+.-]*:/i.test(value) || value.includes('\\')) throw new Error(`不安全或不明确的资源引用：${file.relative}`);
      let decoded;
      try { decoded = decodeURIComponent(value.split(/[?#]/)[0]); } catch { throw new Error(`资源引用编码无效：${file.relative}`); }
      if (/%[a-f0-9]{2}|[\u0000-\u001f\u007f\\]/i.test(decoded)) throw new Error(`资源引用包含嵌套编码或不安全字符：${file.relative}`);
      if (decoded.startsWith('/')) {
        const parsed = parseResourcePath(value);
        if (parsed.kind !== 'internal') throw new Error(`不合法的根路径引用：${file.relative}`);
        if (!navigation) {
          const publicRoot = path.join(projectRoot, 'public'), target = path.join(publicRoot, parsed.pathname);
          if (!inside(publicRoot, target) || !(await checkPath(target))?.isFile()) throw new Error(`站点根路径依赖缺失：${file.relative}`);
        }
        warnings.add(`${file.relative}：站点根路径引用 ${value}，独立打开时依赖当前博客。`); continue;
      }
      const dependency = path.posix.normalize(path.posix.join(path.posix.dirname(refBase), decoded));
      if (dependency === '..' || dependency.startsWith('../') || path.posix.isAbsolute(dependency)) throw new Error(`相对引用越出导入目录：${file.relative} → ${value}`);
      if (!fileSet.has(dependency)) throw new Error(`缺失本地依赖：${file.relative} → ${value}；请提供包含依赖的完整目录。`);
    }
  }
  if (external.size) warnings.add('存在外部 HTTP/CDN 依赖，离线可用性与 iframe 兼容性需浏览器验收。');
  return { entry, files: files.map(({ text, ...file }) => file), directories, totalSize, warnings: [...warnings], external: [...external].sort() };
}

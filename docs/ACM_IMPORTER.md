# ACM 本地资源导入 CLI

在项目根目录运行（沿用 package.json 的 Node/npm 版本要求，无新增依赖）：

```bash
npm run acm:add
npm run acm:add -- --file "/path/to/题解.html"
npm run acm:add -- --dir "/path/to/problem" --entry "docs/main.html"
npm run acm:add -- --file "/path/to/题解.html" --dry-run
npm run acm:add -- --help
```

以上路径仅为示例。Windows 主机可以传入本机的盘符路径，例如
`"G:\\example\\problem.html"`；Linux 无法直接读取 Windows 盘符路径，需提供当前主机
可访问的路径。中文、空格、Unicode 文件名保留；metadata 路径使用 URL 编码，现有 resolver
负责生成最终资源 URL。目录入口相对于输入目录，不能为绝对路径或越界路径。

## 流程

1. 选择创建 Problem 或通过独立 Resource sidecar 向已有 Problem 追加资源。
2. 平台、比赛、已有题目来自当前通过 validator 的 metadata（包含 draft）。已有比赛名称、URL
   自动复用；新比赛及正式题名、URL 由用户填写，工具不联网猜测或抓题。
3. 输入 ID、状态、difficulty JSON（默认 `null`）、tags JSON（默认 `[]`）及真实资源信息。
4. 检查输入、依赖、目标冲突，显示文件数量、大小、目标、警告和每个 SHA-256。
5. 默认 `N`，只有输入 `y` / `yes` 才执行；`:cancel` 或 Ctrl+C 可以取消。
   两种模式均只创建新文件；追加不会修改主 Problem JSON。
6. 资源全部复制且 SHA-256 通过后才发布 metadata/sidecar；完成前运行 validator 并再次核对 hash。

输入错误会提示重填；资源预检的安全错误会停止导入，需要整理输入后重跑。
不支持静默的非交互写入，缺少终端时明确退出，不等待输入。dry-run 仍需交互填写 metadata，
但仅检查和预览，不创建 lock、staging、目录、metadata 或资产。

创建模式的 metadata 使用现有 `problemSchema`，ID 和目录规则见
[metadata 文档](./ACM_PROBLEM_METADATA.md)。只登记本次实际入口，relations 默认为空。
追加模式完全不改写已有 JSON。新 sidecar 保存 `problemId` 和一个复用 `resourceSchema` 的
`resource`；旧 resources 原序保留，sidecar 按 resource.id 稳定排序后合并。
tags、relations、status、difficulty、draft 全部仍由主文件决定。

单文件保持原文件名、逐字节复制，也支持 C++ 等源码、Markdown、PDF，自动选择对应 format。
目录导入复制所有普通文件及空目录，不扁平化，只登记选定 HTML；只有一个 HTML 时可以省略
入口。多个 HTML 必须选择一个，其他 HTML 和 CSS/JS/SVG/图片/字体/JSON 只作为依赖文件复制。
不会执行任何导入脚本，不会修改 HTML、CSS、JS 或公式，不生成图谱 JSON。
下一次 build 自然更新 Problem 页面及单题/全局图。

## 显示与公开性

display 默认 `link`，用户可以明确选择 `iframe` 或 `download`。
iframe 继续使用网站现有 `sandbox="allow-scripts"`，不增加 `allow-same-origin`。
静态分析不保证浏览器兼容：Storage、CDN、fetch、同源需求都需人工浏览器验收。
外部 HTTP/CDN 依赖会在预览中提示，不下载、不执行、不保证离线可用。

**public 中的所有资源会部署；draft 不是访问控制。** 未准备公开的学习资料不要导入 public。

**仅导入可信来源的 HTML。** 直接打开 `public/acm-assets/` 对应的 HTML URL 时，脚本在博客
自身 origin 下运行，能够拥有该 origin 的权限。iframe sandbox 只限制嵌入上下文，
并不隔离独立打开的 HTML。静态检查不会自动让任意下载网页变得可信。

## 安全与冲突

- 全路径祖先及目录内部的符号链接默认拒绝，包括目标目录中的链接。
- file://、本机绝对资源引用、越界依赖、协议相对 URL、缺失本地依赖会阻止导入。
  相对 `../` 仅在仍位于输入目录内部时允许（例如 CSS 引用同目录树中的图片）。
- 根路径资源需在当前 `public` 内真实存在；普通站内导航链接只校验格式。
  根路径引用会警告其依赖当前博客，不被改写。
- 保守识别 HTML 属性、srcset、CSS url/@import、静态 module/import、字面量 fetch/Worker/
  importScripts 等。动态路径、无法确定 URL 基准、base/srcdoc/importmap、裸 module、动态 src/href、
  Service Worker、混合 Worker 与 fetch/importScripts 等无法可靠确定运行时 URL 基准的写法会停止。
  检查不是完整 HTML/JS 解释器，可能保守拒绝
  可运行的文件；工具不会自动改写或提供绕过安全检查的参数。
- 隐藏文件（含 `.env`、`.git`）、node_modules、凭据/密钥/浏览器存储文件、日志、数据库和
  无法检查的归档默认拒绝。扫描常见私钥、API key/token/密码字段及凭据 URL，错误不输出凭据值。
  这是疑似秘密检查，不能证明任意文件绝无秘密，发布前仍需用户审阅。
- 文件名拒绝 Windows 不兼容字符、保留名称、尾随空格/点及大小写/Unicode 规范化冲突。
- 单文件上限 64 MiB，总上限 256 MiB、2000 文件；超过限制明确停止，不静默漏文件。
- 已有 Problem 不允许创建覆盖；须主动选择追加模式。重复 resource.id、已有目标文件，即使
  内容相同也拒绝。不自动重命名、不提供覆盖选项。

## 并发正确性与 Sidecar 追加

旧版“读 hash → 比较 → rename 覆盖”存在 TOCTOU：外部编辑器可在比较后、覆盖前写入，
导致它的修改被旧快照静默替换。再读一次 hash、mtime 或缩短间隔都不是原子 CAS。
通用 Node 文件 API 没有跨目标平台的“仅在内容仍等于指定 hash 时替换文件”操作。
CLI 自建锁只约束遵守同一协议的进程，不约束普通编辑器。

Task 6A.2 因此暂停了覆盖式追加。现在恢复的自动追加只创建独立 sidecar，不再返回旧版
`MANUAL_MERGE_REQUIRED`，也绝不覆盖主 JSON。

1. 从通过 validator 的合并 catalog 检查 Problem、旧资源与全部 sidecar ID。
2. 预览目标 `src/content/problem-resources/<platform>/<contest>/<problem>/<resource-id>.json`，
   以及 `public/acm-assets/<platform>/<contest>/<problem>/resources/<resource-id>/`。
3. 独占创建整个新资源目录（已有目录即使为空也拒绝），保持输入内部结构并逐文件独占发布。
4. 校验全部源/目标 SHA 后，最后独占创建 sidecar，运行完整 validator，再检查 hash。
5. 成功输出题目/资源 ID、sidecar 和目录路径、源/目标 SHA、Problem URL。
   下次 build 自动更新页面和图谱；仍需部署。

外部进程可以同时编辑主文件的 status/tags，CLI 不会覆盖它们。两个 CLI 竞争同一个资源 ID
时由目录独占创建及 sidecar 独占发布阻止覆盖。已有 sidecar 也从不被本工具改写。
这不保证多文件事务或全仓库串行一致性：外部进程仍可能删除主文件、修改已发布资源，或把
同一个 ID 写进主 resources。当前观察到的冲突会使 validator/导入失败，保留恢复资料；
检查之后再发生的编辑只能由下一次 validator/build 发现。构建时应保持输入文件稳定。

## 新建发布与失败恢复

两种模式确认后再次预检，在项目根的私有 `.acm-import-*` 目录中准备完整文件和恢复清单
`recovery.json`。源文件只读。正式目标通过 **同文件系统的独占 hard link** 创建，
目标已存在时原子失败，绝不替换。实际发布前检查设备一致，跨文件系统或不支持 hard link
均安全失败，没有复制或覆盖式 rename 降级。Windows 尚无实机结果；具体文件系统必须支持该操作。
资源先发布并验证，metadata/sidecar 最后发布。恢复快照使用独立 inode，不与正式文件共享可变内容。

新版不创建共享 `.acm-import.lock`：独占创建负责目标冲突防护，避免“检查锁归属后 unlink”
的另一处竞态。若发现旧版遗留锁，导入会拒绝继续，不删除、不接管。预检并非全仓库串行锁；
不同导入可交错，validator 检测到不一致就失败。不要同时运行旧版 importer。

**不保证 metadata 和资源的跨文件事务原子性。** 失败处理遵循：

- 发布尚未开始：只清理本次私有 staging，不触及正式数据。
- 发布已开始：返回失败 `RECOVERY_REQUIRED`，保留 staging、可能已创建的文件及目录。
  不按 hash/inode 再去 unlink，不恢复旧 metadata，不递归删除正式目录。
  即使目标看似未变，也无法证明检查后的删除仍安全；因此放弃自动回滚。
- 错误包含恢复目录、原始错误；API 还返回本次已发布路径/创建目录作为错误属性。
  `recovery.json` 是**计划清单而非所有权证明**。目标也可能由外部进程创建或后来替换。
  先停止并发写入，逐项对照清单、独立快照、源文件和当前目标，人工决定保留、合并或清理。
  不得对照清单批量删除。完成核查并通过 validator 后，才可人工删除明确指出的恢复目录。
  恢复目录含本机路径和副本，仅供本地处理；不得提交 Git 或放入 public/Content Collection。
- 成功前校验源/目标 SHA-256 和 metadata，随后只清理本次私有 staging。成功表示校验时通过，
  不阻止后续外部编辑，也不表示已经 build 或部署。

断电 / SIGKILL 无法执行失败处理，可能留下私有 staging、空目录、未登记资源或已经发布的
metadata；不保证断电持久性（没有跨文件日志提交/fsync 协议）。先停其他写入，对照恢复清单
人工核查，不能盲目重试或删目录。不提供自动清理、强制覆盖或夺锁功能。
validator 会检查保留命名空间 `resources/<resource-id>/`：没有资源 metadata 指向的目录/文件
会报告 orphan resources / RECOVERY_REQUIRED（包括未知 Problem 下的目录）。不要自动清理，
应对照清单确认是否需要人工补完 sidecar 或保留外部修改。普通旧 assets 的依赖文件不被当作独立资源。

这是可信本机工作区工具，假设项目父目录与私有 staging 命名空间稳定；不防御恶意进程用
目录替换/挂载变化发动文件系统攻击。允许普通外部进程随时编辑或替换正式文件：工具不会
覆盖或删除这些目标。没有任何检查能够冻结外部进程自身之后的写入。

## 验证

```bash
npm run validate:acm
npm run test:acm
npm run typecheck
npm run build
git diff --check
```

导入单元/交互/端到端测试全部使用临时目录，自动清理 fixture，不在正式 collection 中造题。
正式 HTML 的独立打开、iframe、窄屏表现仍需按既有验收流程检查。

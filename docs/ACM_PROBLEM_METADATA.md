# ACM Problem metadata

本地交互式导入可使用 `npm run acm:add`，详见 [CLI 文档](./ACM_IMPORTER.md)。

资源可同时来自主 JSON 的 `resources` 和独立 Resource sidecar：
`src/content/problem-resources/<platform>/<contest>/<problem>/<resource-id>.json`。
Sidecar 严格包含 `{ "problemId": "<完整 Problem ID>", "resource": { /* 原 resourceSchema 字段 */ } }`
（结构示意，注释不是有效 JSON）。每个文件只描述一个资源，不能覆盖主文件或其他 sidecar 的 ID。
主文件中的 resources 保持原序，sidecar 按资源 ID 排序追加；统一入口 `getPublicProblems()`
先合并并以完整 `problemSchema` 校验，再过滤 draft。relations 可引用合并后的资源。
所有页面与图谱使用该结果；draft 题目的 sidecar 不产生公开题目，但 public 文件仍会部署。
Astro 的两个 ACM collection 均在加载时清空旧缓存，删除最后一份 JSON 后不会保留旧条目。
新资源的 CLI 追加目录为 `public/acm-assets/<完整 Problem ID>/resources/<resource-id>/`，
该命名空间中未登记的目录会由 validator 提示人工恢复。现有题解无需迁移。

当前提供数据模型、Content Collection、完整性校验、`/acm/` 层级页面、单题关系图
与 `/acm/graph/` 全局知识图谱。尚未添加全站导航入口。
主 Problem JSON 与 Resource sidecar 共同构成题目、资源和额外关系的唯一数据源，不另行维护 graph JSON。基础类型由
`src/lib/acm-schema.ts` 的 Zod schema 推导；路径规则集中在 `src/lib/acm-paths.ts`。

## ID 与目录规则

```text
id = <platform>/<contest.id>/<problem.id>

src/content/problems/<platform>/<contest.id>/<problem.id>.json
public/acm-assets/<platform>/<contest.id>/<problem.id>/<resource files>
```

平台、比赛 ID、题目 ID、资源 ID 必须符合 `^[a-z0-9]+(?:-[a-z0-9]+)*$`。
ID 用稳定的小写英文、数字、连字符；显示名称可以使用中文。
同一平台的同一比赛 ID 必须对应一致的 `contest.name` 和 `contest.url`。

Astro `CollectionEntry.id` 由 `generateId` 读取 metadata 的 `id`，不会由文件名生成。
重命名文件不会改变逻辑身份，但 validator 会要求文件回到上述规范位置。
更改显示标题不会改变页面路由；更改 ID 会改变路由，应作为迁移处理。

## Example / Template（虚构模板）

以下使用 `example-platform` 和 `example.com`，不代表任何真实比赛或题目。
不要将其直接放入正式集合。JSON 的资源必须有对应文件才能通过完整校验。

```json
{
  "id": "example-platform/template-contest/template-problem",
  "platform": "example-platform",
  "contest": {
    "id": "template-contest",
    "name": "Example / Template Contest",
    "url": "https://example.com/contest"
  },
  "problem": {
    "id": "template-problem",
    "title": "Example / Template Problem",
    "url": "https://example.com/problem"
  },
  "status": "todo",
  "difficulty": null,
  "tags": ["示例知识点"],
  "resources": [
    {
      "id": "visualization",
      "type": "visualization",
      "title": "Example visualization",
      "path": "visualization.html",
      "description": "仅用于演示 metadata 结构。",
      "format": "html",
      "display": "link"
    },
    {
      "id": "proof",
      "type": "proof",
      "title": "Example proof",
      "path": "proof.html",
      "description": "示例证明文档。",
      "format": "html"
    }
  ],
  "relations": [
    {
      "from": "resource:proof",
      "to": "resource:visualization",
      "type": "supports"
    },
    {
      "from": "resource:visualization",
      "to": "tag:示例知识点",
      "type": "uses"
    }
  ],
  "draft": true
}
```

## 字段

- `id`、`platform`、`contest`、`problem`、`status`、`difficulty` 必填。
- `status`：`todo`、`in-progress`、`solved`、`reviewed`。
- `difficulty`：`null` 或 `{ "system": "personal", "label": "medium", "value": 123 }`。
  `value` 可省略；不要将不同 OJ 的难度系统当作同一尺度。
- `tags`、`resources`、`relations` 默认 `[]`，`draft` 默认 `false`。
- `contest.url`、`problem.url` 必须是完整 HTTP/HTTPS URL。
- resource 的 `id`、`type`、`title`、`path`、`description` 必填；说明可以是空字符串。
- resource type：`visualization`、`explanation`、`code`、`debug`、`note`、`proof`、`article`、`other`。
- 可选 format：`html`、`source`、`markdown`、`pdf`、`link`、`other`。
- display：`link`、`iframe`、`download`，默认 `link`。`html` + `iframe` 在题目页独立预览区显示。
  iframe 使用 `sandbox="allow-scripts"`，默认不开放同源权限；资源始终可以独立打开。
  download 属性仅用于当前题的本地资源，外部下载链接不强制该属性。
- relation type：`explains`、`supports`、`implements`、`debugs`、`uses`、`related`、`prerequisite`。
- 对象采用严格 schema；拼错字段会报错，扩展字段应先显式扩展 schema。

## 添加 Problem 与 HTML

1. 确定稳定的三个 ID，按规范位置创建 JSON。
2. 填写真实题目和比赛信息，尚未确定难度时填写 `null`。
3. 将准备公开的 HTML、CPP 及其依赖文件原样复制到对应的资源目录。
   如确需兼容性修复，须先确认，只修改部署副本；原始学习文件保持不变，分别记录 SHA-256。
4. 在 `resources` 中列出入口文件；保留 HTML 原有文件名和内部目录结构。
5. 添加知识点 tags，以及需要表达的额外 relations。
6. 运行 `npm run validate:acm`、`npm run typecheck`、`npm run build`。

validator 检查入口文件存在，不改写 HTML，也不验证 HTML 内部的每个引用或交互。
HTML 的相对依赖应一起复制；本机路径、站点根路径和外部 CDN 仍需后续浏览器验证。

## resource.path 解析

| 输入 | 结果 |
| --- | --- |
| `visualization.html` | 当前题的 `/acm-assets/<platform>/<contest>/<problem>/visualization.html` |
| `assets/demo.html` | 当前题资源目录中的 `assets/demo.html` |
| `./assets/demo.html` | 同上 |
| `/blog/existing-article/#proof` | 保持站内 URL |
| `https://example.com/document` | 保持外部 URL |
| `/acm-assets/.../file.html` | 仅允许当前题自己的资源目录，并检查文件存在 |

相对文件名中的中文、空格会按路径段进行 URL 编码。查询参数和 fragment 保留，
文件存在性检查忽略它们。站内链接只验证路径格式，本阶段不重新计算 Blog ID。
引用现有文章时使用当前文章 URL，而非自行从 Markdown 文件名生成。

禁止 `..` 路径段、反斜杠、协议相对 URL、非 HTTP/HTTPS 协议、Windows 盘符、
`/home/...`、`/Users/...` 等本机绝对路径，以及编码后的越界路径。
不接受编码的路径分隔符、嵌套百分号编码或不合法百分号编码。
本地资源必须存在且为文件；符号链接不能将入口资源导向题目目录之外。

## Relation endpoints

- `problem:<platform>/<contest>/<problem>`：本题或其他题目，目标必须存在且 metadata 有效。
- `resource:<resource-id>`：当前题的资源，必须出现在当前 `resources`。
- `tag:<tag-name>`：当前题的知识点，必须出现在当前 `tags`，大小写与文字完全匹配。

Problem → Resource、Problem → Tag 是隐含归属，由 graph builder 自动生成，
不必在 relations 中重复录入。relations 用于证明、实现、调试、依赖等额外语义。
资源 ID、tags 和完整 `(from, to, type)` 三元组不允许重复。
资源端点在 metadata 中是题内 ID，图构建时增加题目命名空间。

## draft 与 public

`draft: true` 仅使 `getPublicProblems()` 不返回该题。draft 条目仍须通过所有校验。
它不提供访问控制：`public/` 下所有文件仍会进入部署产物。
未准备公开的 HTML、CPP、笔记不得放入 `public/acm-assets/`。

## Helpers 与页面路由

`getPublicProblems()` 返回 `CollectionEntry<'problems'>[]`，调用方使用 `entry.data`
传入其他纯函数：`getProblemRoute`、`getContestRoute`、`getPlatformRoute`、
`getProblemAssetBase`、`resolveProblemResourceUrl` 和分组 helpers。
platform 分组 Map 的 key 是平台 ID；contest 分组 key 是 `<platform>/<contest.id>`，
避免跨平台同名比赛冲突。helpers 不修改输入。

题目路由为 `/acm/<platform>/<contest>/<problem>/`，比赛和平台路由逐级缩短。
动态页面统一从 `getPublicProblems()` 生成，draft 不生成页面、不进入列表或统计。
比赛完成度只统计知识库已记录题目，不代表比赛官方总题数。题号使用自然排序。

首页支持 `q`、`tag`、`status`、`platform` 查询参数，例如 `/acm/?status=reviewed`。
原生客户端筛选同步 URL，无需整页刷新；关闭 JavaScript 仍可浏览所有公开题目。
知识点链接指向 `/acm/?tag=...`，不会进入博客的 `/tags/`。
显式 relations 的文字列表继续保留；单题知识关系图提供等价文本与节点链接，关闭
JavaScript 时仍可访问原有资源、标签和关系说明。

## 单题知识关系图

`src/lib/acm-graph.ts` 的纯函数 `buildProblemGraph(problem, publicProblems)` 直接派生图数据，
不维护第二份 graph JSON，也不自动推断额外 relations。

- 当前题：`problem:<完整 Problem ID>`。
- 资源：`resource:<完整 Problem ID>:<resource.id>`；URL 复用资源 resolver。
- 知识点：`tag:<tag>`；链接复用 `/acm/?tag=...` helper。
- 关联题：仅从公开 Problem 中解析；draft 或缺失目标不输出身份、标题或链接，
  也不会展开对方的资源或知识点。validator 仍要求跨题 metadata 存在且有效。
- 边 ID 使用 `(source, target, type)` 的 JSON 元组，与显示标题及数组顺序无关。
  自动生成 `has-resource`（资料）、`has-tag`（知识点）隐式边。
  重复三元组去重；与隐式归属重复的 Problem → Resource/Tag `related` 和
  Problem → Tag `uses` 不重复绘制，其他显式语义和反向关系保留。

仅含图组件的 Problem 页面加载客户端入口，图接近视口时才动态加载 Cytoscape。
使用内置 `breadthfirst` 布局，无前端框架或布局插件。图支持主题同步、平移、缩放、
重置与节点跳转；安全序列化的 JSON、文本关系和普通链接均来自同一份派生数据。

## 校验命令

全局图由 `buildGlobalProblemGraph(publicProblems)` 派生，只包含公开题目、合并后的知识点
与两端均公开的显式 Problem → Problem 关系；资源仍在单题图中展示，不推断额外关系。
全局图支持 `q`、`platform`、`contest`（平台/比赛 ID）、`status`、`tag` 组合筛选，
以及 `problem=<完整 Problem ID>` 一跳聚焦。筛选只改变视图，不删除原始派生数据；
无可见题目时不保留孤立知识点。点击节点先聚焦、显示详情，再由普通链接跳转。
查询参数使用 `replaceState` 同步，`popstate` 恢复状态；无 JavaScript 时保留全部公开链接。
布局使用确定性初始位置与 `cose` 的 `randomize: false`，主题和运行时与单题图共享。
没有公开题目时显示空状态，不加载 Cytoscape；非图页面也不加载 Cytoscape。

```bash
npm run validate:acm
npm run test:acm
npm run typecheck
npm run build
```

validator 直接读取所有 `src/content/problems/**/*.json`，共享同一份 Zod schema，
再检查全局 ID、规范目录、比赛一致性、跨题关系和本地资源（包括符号链接边界）。
错误给出 Problem ID、metadata 文件、字段与资源 ID；失败退出码为 1。
空集合输出 `No ACM problem metadata found.` 并正常退出。
`prebuild` 自动运行 validator，避免 Astro glob loader 先覆盖重复 ID。

运行要求沿用项目的 Node >=22.12.0；脚本使用 `--experimental-strip-types`
加载共享 TypeScript schema，无需额外依赖。Node 22 可能打印实验功能提示。
`typecheck` 执行 `astro sync && tsc --noEmit`，检查 TS 与集合类型；未安装
`@astrojs/check`，所以它不是所有 `.astro` 模板的独立诊断命令。
`test:acm` 的虚构 fixture 仅写入系统临时目录并自动清理，不进入正式集合。

# Task 6S — 隔离依赖安全升级审计

## Task 7A.2 · css-what 临时安全例外（仅限 Preview）

**本次 npm audit 未通过。** 用户于 2026-12-12 在本次会话中明确批准了一次限时的 Preview 风险接受。批准记录时间为 2026-12-12 21:10:11（北京时间，本地首次核对时间）。这项授权只覆盖下列三条公告。

| 条件 | 限制 |
|---|---|
| 适用版本 | `release/acm-v1` 的整合基线 `34c1a735876ebdcea2b8b6500ace761df1588077`，仅附加本记录和已审查的 ACM 导航变更 |
| 有效期 | 按北京时间将批准日计为第一个自然日，2026-12-12 至 2026-12-18（含），2026-12-19 00:00 失效 |
| 复核 | 推送前及 2026-12-18 复核。上游发布兼容修复时立即提前终止，禁止延长或自动续期 |
| 禁止扩展 | 不适用于其他分支、依赖版本、公告、外部 PR 或生产部署。依赖树、构建输入或执行路径变化须停止并重新审查 |
| Production | 发布前须另行通过零告警审计并取得正式批准。不得凭此例外合并或提升 Preview |

### 公告、实际路径与修复条件

| GitHub 公告 | 受影响的处理方式 | 受影响的 css-what 版本 |
|---|---|---|
| [GHSA-4x64-245j-54h4](https://github.com/advisories/GHSA-4x64-245j-54h4) | 将不可信选择器重新写入样式表时可能发生 CSS 注入 | `>=3.0.0 <8.1.0` |
| [GHSA-2xp8-p559-r942](https://github.com/advisories/GHSA-2xp8-p559-r942) | 解析深层嵌套的选择器可能耗尽调用栈 | `>=2.0.0 <8.1.0` |
| [GHSA-9j36-46c5-8qff](https://github.com/advisories/GHSA-9j36-46c5-8qff) | 序列化深层选择器语法树可能耗尽调用栈 | `>=3.0.0 <8.1.0` |

`npm explain css-what` 和 `npm ls --all` 确认项目存在两条路径。

- `astro@7.4.13 → svgo@4.1.0 → css-what@7.0.0`
- `astro@7.4.13 → svgo@4.1.0 → css-select@6.0.0 → css-what@7.0.0`

四条 Moderate 记录对应下表四个包位置。三条 GHSA 均直接列在 `css-what` 的 `via` 中，另外三个包通过依赖关系受影响。锁文件和已安装文件树都只有一个 `css-what` 包目录。从 `svgo` 和 `css-select` 分别解析 `css-what`，得到相同的真实文件路径、设备号和 inode。

| npm audit 位置 | 锁定版本 | package-lock.json integrity |
|---|---|---|
| `node_modules/astro` | `7.4.13` | `sha512-tcpMXEB9jypYzbnzT/g6yxL0jRkFlj3WsvxcWgsxRjPBUE6r81qLo/7kN5GMWz6hC7spzrg6fvCeL2HG0Bl68g==` |
| `node_modules/svgo` | `4.1.0` | `sha512-bkxnTg1kSU0guhIBmibA6UUhrQmPVA1XsQLN+ylCd+UWzbnLkySOcXpyk1mrl05f+pcaCx2eHb+sp6BgMZWX+Q==` |
| `node_modules/css-select` | `6.0.0` | `sha512-rZZVSLle8v0+EY8QAkDWrKhpgt6SA5OtHsgBnsj6ZaLb5dmDVOWUDtQitd9ydxxvEjhewNudS6eTVU7uOyzvXw==` |
| `node_modules/css-what` | `7.0.0` | `sha512-wD5oz5xibMOPHzy13CyGmogB3phdvcDaB5t0W/Nr5Z2O/agcB8YwOz6e2Lsp10pNDzBoDO9nVa3RGs/2BttpHQ==` |

三条公告的修复版本均为 `css-what@8.1.0`。2026-12-12 复核时，`svgo@4.1.0` 直接要求 `css-what@^7.0.0`，同时要求 `css-select@^6.0.0`，后者也要求 `css-what@^7.0.0`。8.1.0 已发布，但无法满足这两项约束。兼容修复须覆盖两条路径。不得用强制覆盖、删减依赖或 npm 建议的 Astro 5.15.9 降级规避告警。

### 本地执行证据与部署前提

- 在 Linux x64、Node 26.15.0、npm 12.2.3 下，`npm run build` 报告 `output` 和 `mode` 均为 `static`。项目未配置 SSR 适配器、服务端路由或部署函数。构建生成静态页面、资源、RSS 和 Sitemap，访客请求无需执行这些 Node 模块。
- 构建使用已审查的仓库内容。唯一独立 SVG 文件 `public/favicon.svg` 直接复制，组件内联图标来自固定模板。未启用 `experimental.svgOptimizer`。禁止引入不可信 SVG 或 CSS 选择器。
- 用 Node 模块加载钩子记录构建，再用 Linux inotify 独立检查默认构建的文件打开事件。两次均观察到 Astro 自带的 `astro/dist/assets/svg/svgo.js` 包装模块及 Rolldown Linux x64 GNU 原生绑定。包装模块只在实际优化时动态导入 `svgo`。未观察到加载或读取 `svgo`、`css-select`、`css-what` 三个包的代码。检查客户端脚本和生成的 HTML 也未发现它们的引用。
- 上述观测只覆盖本地构建。推送前须核实 Vercel 项目的 [Git Fork Protection](https://vercel.com/docs/project-configuration/security-settings#git-fork-protection) 已开启，外部 fork PR 必须先经团队授权才能部署。未经确认不得推送。不得将例外用于未经审查的 PR。
- Preview 还须根据实际日志检查 Node 26、架构、libc、原生绑定、WASM 回退和静态部署类型。若启用 SVG 优化、发现 Functions、新告警或不可信输入，立即停止。本次记录不证明远端已通过验收。

### 2026-12-12 原始审计结果

`npm audit --json` 与 `npm audit --omit=dev --json` 均返回退出码 `1`。两份标准输出逐字节相同，SHA-256 均为 `4ddea3d4e72ae2d7a0d782b04f5fb430d24f08facc9bc0d4a81481ebf70a33bc`。本次锁文件 SHA-256 为 `300e3f26fc61e12d18fb2bef04f3824a4bc0e1667f362abd3b70069c9d190125`。

<details>
<summary>全量与生产依赖共用的原始 npm audit JSON</summary>

```json
{
  "auditReportVersion": 2,
  "vulnerabilities": {
    "astro": {
      "name": "astro",
      "severity": "moderate",
      "isDirect": true,
      "via": [
        "svgo"
      ],
      "effects": [],
      "range": ">=5.16.0",
      "nodes": [
        "node_modules/astro"
      ],
      "fixAvailable": {
        "name": "astro",
        "version": "5.15.9",
        "isSemVerMajor": true
      }
    },
    "css-select": {
      "name": "css-select",
      "severity": "moderate",
      "isDirect": false,
      "via": [
        "css-what"
      ],
      "effects": [
        "svgo"
      ],
      "range": "2.1.0 - 6.0.0",
      "nodes": [
        "node_modules/css-select"
      ],
      "fixAvailable": {
        "name": "astro",
        "version": "5.15.9",
        "isSemVerMajor": true
      }
    },
    "css-what": {
      "name": "css-what",
      "severity": "moderate",
      "isDirect": false,
      "via": [
        {
          "source": 1252497,
          "name": "css-what",
          "dependency": "css-what",
          "title": "css-what accepts and re-emits raw CSS structural delimiters in selectors (scope-escape / CSS injection in consumers)",
          "url": "https://github.com/advisories/GHSA-4x64-245j-54h4",
          "severity": "moderate",
          "cwe": [
            "CWE-116"
          ],
          "cvss": {
            "score": 5.3,
            "vectorString": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:L/A:N"
          },
          "range": ">=3.0.0 <8.1.0"
        },
        {
          "source": 1252498,
          "name": "css-what",
          "dependency": "css-what",
          "title": "css-what: Deeply nested selectors overflow the parser call stack",
          "url": "https://github.com/advisories/GHSA-2xp8-p559-r942",
          "severity": "moderate",
          "cwe": [
            "CWE-674"
          ],
          "cvss": {
            "score": 5.3,
            "vectorString": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L"
          },
          "range": ">=2.0.0 <8.1.0"
        },
        {
          "source": 1252499,
          "name": "css-what",
          "dependency": "css-what",
          "title": "css-what: Serializing deeply nested selector ASTs exhausts the call stack",
          "url": "https://github.com/advisories/GHSA-9j36-46c5-8qff",
          "severity": "moderate",
          "cwe": [
            "CWE-674"
          ],
          "cvss": {
            "score": 5.3,
            "vectorString": "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L"
          },
          "range": ">=3.0.0 <8.1.0"
        }
      ],
      "effects": [
        "css-select",
        "svgo"
      ],
      "range": "2.0.0 - 8.0.0",
      "nodes": [
        "node_modules/css-what"
      ],
      "fixAvailable": {
        "name": "astro",
        "version": "5.15.9",
        "isSemVerMajor": true
      }
    },
    "svgo": {
      "name": "svgo",
      "severity": "moderate",
      "isDirect": false,
      "via": [
        "css-select",
        "css-what"
      ],
      "effects": [
        "astro"
      ],
      "range": ">=2.0.0",
      "nodes": [
        "node_modules/svgo"
      ],
      "fixAvailable": {
        "name": "astro",
        "version": "5.15.9",
        "isSemVerMajor": true
      }
    }
  },
  "metadata": {
    "vulnerabilities": {
      "info": 0,
      "low": 0,
      "moderate": 4,
      "high": 0,
      "critical": 0,
      "total": 4
    },
    "dependencies": {
      "prod": 196,
      "dev": 1,
      "optional": 111,
      "peer": 0,
      "peerOptional": 0,
      "total": 307
    }
  }
}
```

</details>

## Task 6S.3 最终专项审查与本地 Checkpoint（2026-11-24）

**Task 6S Security Checkpoint: PASS（本地审查与验证）。** 用户在 Task 6S.3 明确授权当前已报告的五个预发布依赖位置；本轮逐项审查及完整验证通过。此结论不代表 Vercel Preview 或生产环境已经验收，也不是绝对安全保证。下方 Task 6S.2/6S.1/6S 章节保留为历史，旧的“未批准/NOT PASS”不覆盖本节新的精确批准范围。

### 不变的依赖树与本轮证据

本轮没有 npm update、audit fix、npm ci、覆盖、删减可选依赖或手工修改 lockfile；仅补充本维护文档。Node 26.13.1 / npm 12.2.3、项目配置、业务代码与实际安装树均与 Task 6S.2 一致。

| 文件 | 审查开始与结束相同的 SHA-256 |
|---|---|
| package.json | `48e20a1e61384fd590be7dbcd464b7b3a196cd3aed0c851ff1dfec7b8dd43b38` |
| package-lock.json | `300e3f26fc61e12d18fb2bef04f3824a4bc0e1667f362abd3b70069c9d190125` |

### 三项精确例外：来源、完整性与公告

- get-tsconfig 的官方仓库仍为 [privatenumber/get-tsconfig](https://github.com/privatenumber/get-tsconfig)，发布维护者 hirokiosame。
- EMNAPI 两个包均来自官方 [toyobayashi/emnapi](https://github.com/toyobayashi/emnapi)，npm 发布维护者 toyobayashi；Rolldown 绑定来源为 [rolldown/rolldown](https://github.com/rolldown/rolldown)。
- 本轮实际下载下表三个 tarball，计算 SHA-512，并以只读方式检查归档文件清单及包内 package.json。实际摘要、registry metadata、所有对应 lockfile 位置均一致；没有安装或执行下载的 WASM 包。get-tsconfig tarball 与前一轮相同。
- 三个包均未发现 preinstall/install/postinstall/prepare 安装生命周期钩子。EMNAPI manifest 的 build/test 是开发命令，不是安装钩子，本轮没有执行。
- 本轮全量与生产 npm audit 都为零；GitHub 官方 Advisory API 对这三个精确版本均返回 HTTP 200、空列表。只说明当前所查数据库没有已知条目，不保证没有潜在漏洞或未来供应链风险。

| 精确包 | Registry resolved URL | 实际 tarball / registry / lockfile 一致的 integrity |
|---|---|---|
| get-tsconfig@5.0.0-beta.6 | https://registry.npmjs.org/get-tsconfig/-/get-tsconfig-5.0.0-beta.6.tgz | `sha512-X6fBC0pmImC70gvX2zm56go9hx0MyoGVdG0tUCkg/D+Xnh5TJsOZ7iDbOdI3PvmtrDxnu1YdDufpK2QJX1Meqw==` |
| @emnapi/core@2.0.0-beta.2 | https://registry.npmjs.org/@emnapi/core/-/core-2.0.0-beta.2.tgz | `sha512-MzCVoWtcg4Pm2B3je5mMvYMvj3MmBKw+fU7vbsJc9/iT8ip6/eYIHo/Dsm/mr+wsHB6SEyJDuxB09Yy6r/8+4A==` |
| @emnapi/runtime@2.0.0-beta.2 | https://registry.npmjs.org/@emnapi/runtime/-/runtime-2.0.0-beta.2.tgz | `sha512-JcrSPzPvZuNZvJqPTF9Fw25LbOJ8avzFVlaf2grmH4Cku0oGP47tRgqPZadcfj3YoZMHkFVnCYFbQM8I+i5QEw==` |

### 仅允许的完整依赖链与五个位置

1. Astro 7.4.13 → get-tsconfig 5.0.0-beta.6。
2. Astro 7.4.13 → rolldown 1.3.3 → 可选 @rolldown/binding-wasm32-wasi 1.3.3 → @emnapi/core 2.0.0-beta.2、@emnapi/runtime 2.0.0-beta.2。
3. Astro 7.4.13 → Vite 8.3.8 → rolldown 1.2.19 → 可选 @rolldown/binding-wasm32-wasi 1.2.19 → 同两个精确 EMNAPI 包。
4. Astro 7.4.13 → @astrojs/vite-plugin-astro 0.1.3 → rolldown 1.2.19，复用上一条同一可选绑定分支与物理条目。

本轮重新核对 Astro 及两个 WASM binding 的 registry 上游精确声明，与 lockfile 一致。完整 lockfile 按 SemVer valid/prerelease 检查，严格等于以下清单，没有新预发布依赖：

| Lockfile 位置 | 精确版本 | 例外状态 |
|---|---|---|
| node_modules/@rolldown/binding-wasm32-wasi/node_modules/@emnapi/core | 2.0.0-beta.2 | 已获 Task 6S.3 精确链授权，本轮专项审查通过 |
| node_modules/@rolldown/binding-wasm32-wasi/node_modules/@emnapi/runtime | 2.0.0-beta.2 | 已获 Task 6S.3 精确链授权，本轮专项审查通过 |
| node_modules/astro/node_modules/@emnapi/core | 2.0.0-beta.2 | 已获 Task 6S.3 精确链授权，本轮专项审查通过 |
| node_modules/astro/node_modules/@emnapi/runtime | 2.0.0-beta.2 | 已获 Task 6S.3 精确链授权，本轮专项审查通过 |
| node_modules/get-tsconfig | 5.0.0-beta.6 | 已获 Task 6S.3 精确链授权，本轮专项审查通过 |

get-tsconfig 仍限于 Astro Node 端本地 tsconfig/jsconfig/extends 配置读取，不接收网站访客输入；配置或仓库来自不可信 PR 时仍需审查。上述包、路径、版本和链以外的预发布依赖不获批准，不得用 overrides 延伸本例外。

### Linux x64 实际加载与 WASM 条件

本轮主机为 Linux x64、glibc 2.44。分别实际初始化两个 Rolldown loader，检查其 `__napiBindingTarget`、Native 包版本和 Node require cache：

| Rolldown | 当前实际 Native 包 | Native 包版本 | 实测目标 |
|---|---|---|---|
| 1.2.19（Vite / Astro Vite plugin） | @rolldown/binding-linux-x64-gnu | 1.2.19 | native |
| 1.3.3（Astro） | @rolldown/binding-linux-x64-gnu | 1.3.3 | native |

两个 WASM binding 以及四个 beta EMNAPI 位置在当前实际安装环境中均不存在，Node 加载缓存没有 WASM/EMNAPI。可选包在其他平台、显式安装或 fallback 环境仍可能安装和执行，不能把 optional 解释为永久禁用。

已逐项阅读两个 loader 的加载控制：
- 正常先按平台/架构和 libc 加载 Native；Native 失败会尝试本地 WASI 入口和已安装的 WASM 包。
- `NAPI_RS_FORCE_WASI=true` 优先尝试 WASI；WASI 不可用时仍可回退 Native。`NAPI_RS_FORCE_WASI=error` 或非空的 `NAPI_RS_WASI_FLAVOR=wasm32-wasi` 强制要求相应 WASI 可用，否则抛错；未知 flavor 拒绝。
- `NAPI_RS_NATIVE_LIBRARY_PATH` 可以覆盖加载模块，应视为独立执行路径；`NAPI_RS_ENFORCE_VERSION_CHECK` 控制绑定版本检查，不是 WASM 开关。
- 在 WebContainer 标识存在且其他 binding 未加载时，上游还可能经 pnpm 下载并加载 WASM fallback。本轮没有 WebContainer 标识，没有触发该下载/执行分支；此环境不在本轮实际 Native 验收范围内。
- 当前上述四个 NAPI_RS 环境变量全部 unset；没有通过修改环境强制绕过 fallback 或安装缺失包。

最终所有浏览器 JS 检索未见 emnapi、NAPI_RS、binding-wasm32-wasi、get-tsconfig 或 Node fs；这些是工具链分支，不进入当前静态站点的 client bundle。

### 当前审计、回归与证据复用

| 本轮实际执行 | 结果 |
|---|---|
| npm audit --json / npm audit --omit=dev --json | 都为 Critical 0 / High 0 / Moderate 0 / Low 0 |
| npm ls --all | exit 0，无 problems/invalid；JSON 安装树与 Task 6S.2 完全相同 |
| npm run validate:acm | exit 0，1 正式 Problem、0 Sidecar |
| npm run test:acm | exit 0，230/230：54 + 33 + 41 + 102 |
| npm run test:security | exit 0，明确为 2 tests / 2 pass / 0 fail |
| npm run typecheck / npm run build | exit 0；29 页面 |
| git diff --check | PASS |
| 构建图数据 | 单题 4 nodes / 3 edges，全局 3 / 2 |
| RSS / Sitemap | 7 篇文章 / 28 个 URL，原有页面 URL 保留 |

上一轮报告中 `ysig` 为报告文本异常，不是测试结果。本轮直接执行并记录的 test:security 确实为两项测试、零失败、退出码 0；总计 232 项测试通过，没有修改或降低测试标准。

本轮重新构建的 **45 个产物与 Task 6S.2 最终产物逐字节一致**。项目与 lockfile SHA-256、实际 npm 安装树、Node/npm、业务代码与配置未变；据 Task 6S.3 授权，复用 Task 6S.2 的 Firefox 160.0.1 四宽度/主题/交互/MathJax/no-JS 浏览器证据。本轮没有把复用描述为新跑的浏览器交互验收。

真实原始 HTML SHA-256 仍为 `83c3a752e1f4523a7e85f334baae36a67ecb43fc2d4127a8a4278486cbd13357`，部署及 dist 仍为 `e1612a5582953fa8e3ef3755ecb2a6707bc02d3e5a298ce18491289dc4c422ec`。67 个公式、ACM 320px、普通博客原有窄屏表现依据一致产物与上一轮证据保持；本轮构建再次确认 iframe sandbox 仍仅 allow-scripts。

### 生效条件、复查与部署边界

本次用户授权与专项审查仅对上表五个位置、三个精确版本及完整依赖链生效，前提是来源/integrity 一致、无相关已知公告、无其他未批准预发布依赖、数据和核心功能回归通过，以及当前实际使用已验证的 Native Binding。审查不能防止未来公告、上游账号或发布链被入侵，也不覆盖不可信仓库配置及任意 WASM 执行环境。

以下任一条件触发复查：Astro/Rolldown/绑定/EMNAPI/get-tsconfig 版本或依赖链变化；兼容正式版本发布；出现新 GHSA/CVE；resolved/integrity、安装脚本或环境变量变化；平台/架构/libc/Native 加载行为变化；发现新的预发布依赖。不得自动扩展批准范围。

**Vercel Preview 实际构建环境尚未验收。Task 7 必须核对 Node 26、Linux 架构/libc、实际依赖安装树、两个 Native Binding 的版本和加载状态、相关 NAPI_RS 环境变量及构建日志。若部署实际启用 WASM fallback，必须重新评估此次例外，不能以本地 PASS 代替。** 本阶段不修改 Vercel Dashboard、不部署、不 merge、不 push。原稳定 main 工作区与聊天历史保持不动。



## Task 6S.2 增量修复与本轮最终门禁（2026-11-24）

**Task 6S Security Checkpoint: NOT PASS。未创建 commit。** 三条新增 advisory 已修复，安装、audit、232 项测试、构建和浏览器回归均通过；阻塞项变为完整 lockfile 中新出现的、未经批准的 WASM 间接预发布依赖。以下 Task 6S.1 与 Task 6S 内容保留为历史记录，不能替代本节的本轮结论。

### 已完成的增量修复与环境统一

- Astro 7.3.8 → **7.4.13**（精确固定），RSS 保持 **4.0.19**；在 RSS 的 `^5.5.7` 约束内将唯一 fast-xml-parser 实例 5.8.0 → **5.12.1**。
- [GHSA-mh32-jxcr-mh9f](https://github.com/advisories/GHSA-mh32-jxcr-mh9f) 在 Astro 7.4.5 修复，[GHSA-r3h5-4585-7x3w](https://github.com/advisories/GHSA-r3h5-4585-7x3w) 在 7.4.7 修复；当前 7.4.13 已覆盖。[GHSA-474x-hrwr-fgx4](https://github.com/advisories/GHSA-474x-hrwr-fgx4) 在 parser 5.12.0 修复，当前唯一实例 5.12.1 不在受影响范围。
- Cytoscape **3.34.3**、TypeScript **6.0.3**、Sitemap **3.7.3** 保持不变；没有新增直接依赖、overrides 或执行 audit fix。
- 本轮实测 Node **26.13.1** / npm **12.2.3**；package.json 与 lockfile 根 engines.node 均为 **26.x**，.nvmrc 为 **26**，README 同步 Node 26 LTS。npm 最低要求保留 **>=10.8.2**。当前 Linux x64 相关依赖的 Node engines 检查无不匹配。
- [Vercel 已正式支持 Node 26 LTS](https://vercel.com/changelog/node-js-26-lts-is-now-generally-available-on-vercel)。没有修改或验证实际 Vercel Dashboard；Task 7 仍需核对实际 Node、Astro preset、安装/构建命令、dist 目录与真实构建日志。

### 本轮重新审查的 get-tsconfig 例外

- **适用链仅为** `astro@7.4.13 → get-tsconfig@5.0.0-beta.6`，依据 Task 6S.2 的明确授权重新审查，不继承 7.3.8 的批准范围。
- [Astro 7.4.13 官方声明](https://github.com/withastro/astro/blob/astro%407.4.13/packages/astro/package.json)、registry 元数据与最终 lockfile 均固定该精确版本。
- 来源仍为 `https://registry.npmjs.org/get-tsconfig/-/get-tsconfig-5.0.0-beta.6.tgz`，仓库 privatenumber/get-tsconfig，维护者 hirokiosame。
- 本轮实际下载 tarball 的 SHA-512 与 registry、lockfile 及 Task 6S.1 的实际 tarball hash 全部相同：`sha512-X6fBC0pmImC70gvX2zm56go9hx0MyoGVdG0tUCkg/D+Xnh5TJsOZ7iDbOdI3PvmtrDxnu1YdDufpK2QJX1Meqw==`。
- registry / 已安装包没有 scripts、安装钩子；最终 npm audit 未列出该包，GitHub Advisory API 对精确版本返回 HTTP 200、空列表。没有已知条目不等于绝对安全保证。
- 实际调用仍位于 Astro 的 `core/config/tsconfig.js`、`settings.js` 及 CLI add 的配置读取流程，使用 `readTsconfig()` 解析本地配置与 extends，未发现接入站点访客输入或扩大到浏览器运行。最终所有 client JS 未检出 get-tsconfig/readTsconfig/resolve-pkg-maps/node:fs。
- **该精确例外专项审查通过**；不包括下列 EMNAPI beta。复查触发包括 Astro 或 get-tsconfig 更新、兼容正式版发布、相关 GHSA/CVE、依赖链/来源/integrity/安装行为变化；触发后重新审查，不能自动扩大授权。

### 未经批准的新增预发布依赖：发布阻塞

完整 lockfile 使用 SemVer `valid()` / `prerelease()` 检查得到 **3 种包版本、5 个位置**，包括可选平台包，未仅检查当前主机实际安装树：

| Lockfile 位置 | 精确版本 | 批准状态 |
|---|---|---|
| node_modules/get-tsconfig | 5.0.0-beta.6 | 仅上述 Astro 7.4.13 精确链已批准专项审查 |
| node_modules/@rolldown/binding-wasm32-wasi/node_modules/@emnapi/core | 2.0.0-beta.2 | 未批准 |
| node_modules/@rolldown/binding-wasm32-wasi/node_modules/@emnapi/runtime | 2.0.0-beta.2 | 未批准 |
| node_modules/astro/node_modules/@emnapi/core | 2.0.0-beta.2 | 未批准 |
| node_modules/astro/node_modules/@emnapi/runtime | 2.0.0-beta.2 | 未批准 |

实际链为：

1. Astro 7.4.13 → rolldown 1.3.3 → 可选 @rolldown/binding-wasm32-wasi 1.3.3 → @emnapi/core、@emnapi/runtime 2.0.0-beta.2。
2. Astro 7.4.13 → Vite 8.3.8 / @astrojs/vite-plugin-astro 0.1.3 → rolldown 1.2.19 → 可选 @rolldown/binding-wasm32-wasi 1.2.19 → 同两个 beta 包。

它们在本次 Linux x64 安装树中未实际安装，但存在于跨平台可选 WASM 闭包，仍受完整 lockfile 门禁约束，不能因当前平台不使用而忽略。
只读 registry 核实：Astro 允许的 `~1.3.2` 当前正式版本为 1.3.2、1.3.3，它们的 WASM binding 均精确要求这两个 beta。EMNAPI 当前正式 1.11.3 不能满足精确的 2.0.0-beta.2 约束。
没有用 overrides、删除可选分支、修改 lockfile 隐藏条目或降回易受攻击的 Astro 来制造通过。需等待上游正式兼容依赖，或另行获得这两种包及实际精确链的专项审查授权，才能解除阻塞。

长期门禁按 Task 6S.2 执行：Critical/High 阻止发布；Moderate/Low 优先修复，不能合理修复的残留需明确风险评估与用户批准；未经批准的预发布依赖、数据完整性或核心功能问题阻止发布。零 npm 告警不能替代其他门禁。

### 本轮实际验证结果

| 项目 | 结果 |
|---|---|
| npm ci / npm ls --all | PASS；重新按 lockfile 安装成功，依赖树无 problems/invalid |
| 全量 / omit=dev audit | 均为 Critical 0 / High 0 / Moderate 0 / Low 0 |
| test:acm | 230/230 PASS，原有测试未修改或删减，包含 102 项 Importer/Sidecar 测试及确定性并发验收 |
| test:security | 2/2 PASS；总数 232，未新增或降低测试标准 |
| validate:acm / typecheck / build | PASS；1 正式 Problem、0 Sidecar、29 页面 |
| git diff --check | PASS |
| 单题 / 全局 Graph | 构建数据和 Firefox 实际 Core 均为 4 nodes / 3 edges、3 nodes / 2 edges；共用一个 Cytoscape vendor |
| Importer 安全 | 无覆盖创建/追加、源/目标 SHA、外部编辑保护、双进程竞争、RECOVERY_REQUIRED、孤立资源与 Sidecar 缓存清理测试通过 |
| RSS / Sitemap / URL | RSS 7 篇文章、Sitemap 28 条 URL，结构及顺序保持不变；所有原有页面 URL 集合一致 |

使用 **Firefox 160.0.1** 实测本轮同日构建基线与升级结果：29 页的标题、SEO、链接、标题层级、正文、代码文本/主题/前景背景、表格与日期一致；首页使用同日每日一句，未引用旧浏览器结果代替本轮验收。
10 条主路由 × 4 种宽度 × 两主题 × 两版本，共 160 次布局检查通过。ACM 在 1280/768/390/320px 无整体横向溢出；普通博客原有 320px 溢出前后相同，未扩大。
单题与全局图的 lazy load、主题、平移/缩放/reset、组合筛选、query、节点聚焦/详情和资源节点实际跳转通过；另用禁用 JavaScript 的独立配置验证 ACM 首页与两种图的普通链接/fallback。
浏览器 Console error=0、fetchError=0；独立原 HTML 引发的自动 /favicon.ico 请求仍是既有 404，单独记录，未修改 HTML 掩盖。

真实 HTML 的 iframe 和独立打开均在四种宽度渲染 67 个公式（5 展示 / 62 行内）；字体加载正常、长公式只在自身区域滚动，表格/代码保留。
320px 时 Problem 父页面 clientWidth/scrollWidth=308/308，iframe=270/270，独立 HTML=308/308。sandbox 仍仅 allow-scripts，访问父页面 DOM 被阻止。
原始学习文件 SHA-256 仍为 `83c3a752e1f4523a7e85f334baae36a67ecb43fc2d4127a8a4278486cbd13357`；部署和 dist 副本仍相同：`e1612a5582953fa8e3ef3755ecb2a6707bc02d3e5a298ce18491289dc4c422ec`。
5 个 public 文件均与稳定工作区及最终 dist 逐字节一致；正式 L 题主 JSON 字节不变。构建产物前后各 45 个，39 个原路径产物字节一致；剩余变化为图谱脚本引用及构建 chunk，不是页面语义变化。

增量 lockfile 相对于本轮开始的 7.3.8 状态新增 36 个条目、移除 5 个、85 个条目版本变化；其中大部分为 Astro 指定的 Rust/Sätteri/Shiki/Vite、双 Rolldown 版本及其多平台 binding，另有 XML parser 的兼容传递依赖。这不是所有直接依赖升级到 latest，受保护的三个包均未变。
本轮安全修复与功能证据保留在隔离 worktree 和仓库外临时报告中；未暂存、commit、merge、push 或部署。原稳定工作区仍保持基线，聊天历史未读取或操作。下一步仅能处理未批准的 WASM 依赖门禁，不能直接宣称已可进入 Task 7 发布流程。

## Task 6S.1 最终门禁复核（2026-11-24）

**Task 6S Security Checkpoint: NOT PASS。未创建 commit。** 下文 2026-10-24 的零告警、232 项测试及浏览器结果是历史记录，不代表本轮重新验收。
本轮通过 registry 重新审计：全量与 `--omit=dev` 均为 Critical 0 / High 0 / Moderate 1 / Low 1；2 个受影响包对应 3 条 advisory。
发现新漏洞后按本任务停止条件保留诊断，不升级依赖、不暂存、不提交，也没有将旧测试结果充当本轮结果。

| 当前包 / 依赖链 | 公告 | 严重程度 | 修复版本与实际暴露面 |
|---|---|---|---|
| astro@7.3.8 | [GHSA-mh32-jxcr-mh9f / CVE-2026-126361](https://github.com/advisories/GHSA-mh32-jxcr-mh9f) | Low | <=7.4.4 受影响，7.4.5 修复。动态标签名接受不可信输入时可注入属性；当前源码检查未发现由不可信输入选择动态标签名的路径。 |
| astro@7.3.8 | [GHSA-r3h5-4585-7x3w / CVE-2026-126364](https://github.com/advisories/GHSA-r3h5-4585-7x3w) | Moderate | 5.14.3–7.4.6 受影响，7.4.7 修复。需要 @astrojs/node 按需渲染、大小写敏感文件系统及特定相邻目录；当前纯静态项目未安装该适配器，公告中的服务端利用前提未见。不能因此删除 audit 告警。 |
| @astrojs/rss@4.0.19 → fast-xml-parser@5.8.0 | [GHSA-474x-hrwr-fgx4 / CVE-2026-126066](https://github.com/advisories/GHSA-474x-hrwr-fgx4) | Low | <=5.11.2 受影响，5.12.0 修复。非默认 stopNodes 解析畸形 XML 可造成 CPU DoS；本项目和当前 RSS 解析选项未配置 stopNodes，仍需处理依赖告警。 |

Registry 当前正式 Astro 为 7.4.13；逐个查询 7.3.8–7.4.13 的正式版本，都仍精确依赖 get-tsconfig@5.0.0-beta.6。
get-tsconfig 的 latest 为 4.14.3、beta 为 5.0.0-beta.6，未发现这个范围内已移除 beta 的正式 Astro 替代版本。
至少需要评估 Astro 7.4.7（覆盖上述两个 Astro 修复）以及 fast-xml-parser >=5.12.0，不能继续把 7.3.8 当作当前无漏洞版本。
升级到 7.4 涉及 devalue 6 等依赖变化及完整功能复测，不在本次 checkpoint 审查中自动实施；变更 Astro 后也必须重新审查下述精确链例外。

### get-tsconfig 精确依赖例外

- **Package / 版本：** `get-tsconfig@5.0.0-beta.6`。
- **唯一适用链：** `astro@7.3.8 → get-tsconfig@5.0.0-beta.6`。用户在 Task 6S.1 明确允许对这一条上游间接依赖作专项例外，不能扩展到其他框架版本、包或预发布版本。
- **官方依据：** registry 元数据与 [Astro 7.3.8 官方 package.json](https://github.com/withastro/astro/blob/astro%407.3.8/packages/astro/package.json) 均固定精确版本，4.14.3 不满足约束。未设置 overrides。
- **来源 / 维护者：** [privatenumber/get-tsconfig](https://github.com/privatenumber/get-tsconfig)，npm 维护者 `hirokiosame`，包作者 Hiroki Osame；registry 与仓库来源一致。
- **Resolved：** `https://registry.npmjs.org/get-tsconfig/-/get-tsconfig-5.0.0-beta.6.tgz`。
- **Integrity：** `sha512-X6fBC0pmImC70gvX2zm56go9hx0MyoGVdG0tUCkg/D+Xnh5TJsOZ7iDbOdI3PvmtrDxnu1YdDufpK2QJX1Meqw==`。本轮只读下载 tarball 计算 SHA-512，与 registry 元数据和 lockfile 三者一致；没有安装或执行下载内容。
- **安装行为：** registry / 已安装 package.json 均无 scripts，lockfile 未声明安装脚本；未发现 preinstall/install/postinstall 钩子。
- **实际调用：** Astro `dist/core/config/settings.js` 调用 `loadTSConfig()`；`dist/core/config/tsconfig.js` 调用该库的 `readTsconfig(tsconfigPath)`，解析本地 tsconfig/jsconfig 及 extends。此路径作用于本地开发、sync 和构建，不接收站点访客请求或资源 HTML 的运行时输入。
- **边界：** 输入是本地仓库配置和被 extends 的包配置，构建不可信仓库/PR 仍属于需要审查的输入。库另有文件系统大小写探测辅助逻辑，不能把整个包描述为绝对无文件系统副作用；当前 Astro 定位到的调用为配置读取。
- **浏览器 bundle：** 该导入位于 Astro 的 Node 配置加载模块；本轮检查当前已存在的全部 client JS，未见 get-tsconfig/readTsconfig/resolve-pkg-maps/node:fs。此项是既有产物检查，不是本轮重新构建或完整浏览器复测。
- **已知公告：** 本轮 npm audit 未列出 get-tsconfig；GitHub Advisory API 对该精确版本返回 HTTP 200、空列表。表示当前所查数据库没有已知条目，不构成无漏洞保证。
- **完整预发布清单：** 使用 SemVer `valid()` 和 `prerelease()` 检查完整 lockfile，包括可选/平台包，只有 `node_modules/get-tsconfig@5.0.0-beta.6` 一项；未用“版本含连字符”的简单判断。
- **专项结论：** 本轮来源、完整性、脚本、依赖链及暴露面审查未见阻塞异常，可记录这条有条件的专项例外；不批准带有新 audit 告警的整体 checkpoint。
- **批准条件：** 精确链及 integrity 保持一致、没有其他未经授权的预发布依赖或覆盖、没有相关已知公告，并在整体提交前重新通过安装、安全审计和完整回归。当前整体零告警条件未满足。
- **复查触发：** Astro 更新、get-tsconfig 发布兼容正式版本、出现相关 GHSA/CVE、上游链/来源/integrity/安装脚本变化。触发后重新评估，不能自动沿用例外。

### 环境统一与本轮停止边界

本轮实际环境为 Node 26.13.1 / npm 12.2.3。[Vercel 官方 2026-10-29 公告](https://vercel.com/changelog/node-js-26-lts-is-now-generally-available-on-vercel)
确认 Node 26 LTS 已支持 builds，项目目标可以采用 `engines.node: "26.x"`，同时将 .nvmrc 设为 26、README 与 lockfile 根 engines 同步，保留合理的 npm 最低要求。
但本轮发现新漏洞后已停止配置发布流程：现有隔离分支的 Node >=22.19.0 配置尚未改成 26.x，也没有修改 Vercel Dashboard。
仓库未发现 vercel.json 或 .vercel/project.json；Task 7 需要核对实际项目 Node 版本、Astro preset、安装/构建命令与 dist 输出目录，并查看真实构建日志，不能声称线上已验证。

本轮已执行 registry 依赖/版本查询、npm ls/explain get-tsconfig、全量及生产 audit、来源 tarball hash、完整 SemVer 预发布清单和 Git 检查。
没有执行新的 npm ci、完整 npm ls --all、232 项测试、typecheck、build 或浏览器回归；它们不得引用下方历史结果替代。
main 与隔离分支 HEAD 均保持基线，未暂存任何文件；正式 metadata、HTML、文章和 Header 没有修改。

## Task 6S 历史审计（2026-10-24）

审计日期：2026-10-24。基线：`2b49b696c5c97961f51407be66d04a49f890c555`。
隔离分支：`chore/acm-dependency-security`。没有提交、合并、push 或部署。

**状态：Task 6S: NOT PASS（版本政策门禁待处理）**。npm 全量及 omit=dev 均零告警，功能回归通过；但正式 Astro 本身精确依赖预发布 get-tsconfig，不能将其隐瞒或用未经许可的覆盖规避。

## 环境与版本选择

- 实测 Node 26.12.1 / npm 12.2.1。Astro 7.3.8 官方 engines 为 Node >=22.12.0；实际依赖 `astro → unifont@0.7.5 → undici@8.12.3` 要求 >=22.19.0。隔离分支同步 package engines、.nvmrc 与 README 到 22.19.0；没有调整线上/Vercel Dashboard。Node 22 尚未实机复测。
- Registry 最新 Astro 正式版为 7.4.2。选择 7.3.8：覆盖本次全部 Astro advisory，避免 7.4 的 devalue 6、unifont 1 及额外 Node 最低版本变化。
- RSS 4.0.18 → 4.0.19（先单独构建并验证 XML 字节一致），Astro 6.4.6 → 7.3.8；均精确固定。Sitemap 3.7.3、Cytoscape 3.34.3、TypeScript 6.0.3 不变。
- 只额外更新已有 ^4.2.0 约束内的 http-cache-semantics；没有 overrides、audit fix、force 或批量 latest。Sharp 最终 0.35.5，覆盖 0.35.4 之后的 librsvg 修复。
- 上游固定 `get-tsconfig@5.0.0-beta.6`，registry latest 正式版只有 4.14.3，不满足 Astro 的精确 5.0.0-beta.6 约束。基线已使用 beta.4；本次 beta.6 仍违反“无 beta”的严格门禁。逐一查询覆盖全部当前 Astro advisory 的正式版本：7.3.2–7.3.5 固定 beta.4，7.3.6–7.4.2 固定 beta.6；没有降级覆盖为 4.x。需要上游使用正式依赖，或由用户另行明确调整这条政策后才能给出 PASS。

## 审计统计

| 阶段 | Critical | High | Moderate | Low | 总数 |
|---|---:|---:|---:|---:|---:|
| 当前基线全量/生产 | 1 | 11 | 1 | 1 | 14 |
| 升级后全量/生产 | 0 | 0 | 0 | 0 | 0 |

旧记录为 12，本轮新增受影响包为 Vite 和 Zod；原有 Astro/devalue 也出现新增 advisory。14 是受影响包数量，本轮底层独立 advisory 共 39 条。以下为实际安装链和暴露面，不以静态部署代替构建风险判断。

| 包 | 基线 → 升级后 | 严重程度 | 实际依赖链 | 暴露面 / 处理 |
|---|---|---|---|---|
| @astrojs/rss | 4.0.18 → 4.0.19 | moderate | @astrojs/rss | 本地/CI RSS 生成会执行；输入来自受版本控制的公开文章。字段被恶意编辑时有 XML 注入风险。静态部署分发结果，不执行 RSS npm 包。 |
| astro | 6.4.6 → 7.3.8 | critical | astro | 本地/CI 图像优化与模板编译可触达；本项目无 Image/Picture、无导入 AVIF、无 SSR/Actions/Transitions。public 文件直拷贝，当前静态部署不提供易受攻击的图像转换服务；未来处理不可信 AVIF/模板仍有构建风险。 |
| devalue | 5.8.1 → 5.9.4 | high | astro → devalue | Astro Content Layer 序列化/构建缓存；本项目无运行时 session/actions。主要为不可信构建数据导致的内存/CPU/信息泄露风险。 |
| esbuild | 0.27.7 → 已移除 | low | astro → esbuild<br>astro → vite → esbuild<br>astro → vitefu → vite → esbuild | Astro/Vite 开发与构建；Windows 开发服务器特定任意读取风险，不在最终静态页面运行。 |
| http-cache-semantics | 4.2.0 → 4.3.0 | high | astro → http-cache-semantics | Astro 图像/远程资源缓存；当前没有带认证的共享响应缓存，跨用户缓存泄露利用前提未见，但构建依赖仍更新。 |
| js-yaml | 4.2.0 → 已移除 | high | astro → js-yaml<br>astro → @astrojs/internal-helpers → js-yaml<br>astro → @astrojs/markdown-remark → @astrojs/internal-helpers → js-yaml | Astro 旧内部配置解析/构建；不可信 YAML 的 CPU DoS 风险。新版依赖树移除此包。 |
| nanoid | 3.3.12 → 3.3.20 | high | astro → vite → postcss → nanoid<br>astro → vitefu → vite → postcss → nanoid | Vite → PostCSS 内部 ID 生成；本项目未向生成器传递外部 size，畸形参数 DoS 的直接输入路径未见。 |
| postcss | 8.5.15 → 8.5.31 | high | astro → vite → postcss<br>astro → vitefu → vite → postcss | Vite CSS 构建会执行；不可信 CSS/sourceMappingURL 可影响本地与 CI 文件读取，不在静态站点浏览器运行。 |
| sharp | 0.34.5 → 0.35.5 | high | astro → sharp | Astro 可选图像处理；当前 public HTML/SVG/图片不经 Sharp，但恶意 AVIF/SVG 一旦进入图像优化会影响本地/CI。 |
| smol-toml | 1.6.1 → 1.9.1 | high | astro → smol-toml<br>astro → @astrojs/internal-helpers → smol-toml<br>astro → @astrojs/markdown-remark → @astrojs/internal-helpers → smol-toml | Astro 配置/字体解析相关构建依赖；不可信 TOML 的 CPU DoS，当前无外部 TOML 上传服务。 |
| source-map-js | 1.2.1 → 1.2.2 | high | astro → svgo → css-tree → source-map-js<br>astro → unifont → css-tree → source-map-js<br>astro → magicast → source-map-js<br>astro → vite → postcss → source-map-js<br>astro → vitefu → vite → postcss → source-map-js<br>astro → svgo → csso → css-tree → source-map-js | magicast、SVGO/css-tree、PostCSS 的构建期 sourcemap 解析；恶意 map 可导致事件循环 DoS。 |
| svgo | 4.0.1 → 4.1.0 | high | astro → svgo | Astro SVG 编译/优化依赖；本项目 public SVG 直接分发，未配置将该优化器作为不可信 SVG 的消毒器；构建导入不可信 SVG 时仍需防护。 |
| vite | 7.3.5 → 8.3.5 | high | astro → vite（vitefu 为兼容 peer） | Astro 开发服务器与构建；新增 advisory 涉及开发文件访问、Windows 编辑器启动及 middleware，不是部署后静态文件服务中的 npm 代码。 |
| zod | 4.4.3 → 4.6.7 | high | astro / @astrojs/rss / @astrojs/sitemap → zod | Astro/RSS/Sitemap 及 ACM schema/CLI/validator；大体积不可信集合可引起内存耗尽，更新后保留原 schema 语义并测试。 |

## Advisory 明细

GitHub Advisory API 当日复核；CVE 为官方记录，没有 CVE 时保留 GHSA。修复版本为 advisory 对对应 npm 包给出的 first patched version，最终 lockfile 另按上表验证。

| 包 | GHSA / CVE | 严重程度 | 受影响范围 | 首个修复版本 |
|---|---|---|---|---|
| @astrojs/rss | [GHSA-8j5q-mfj2-5q9q](https://github.com/advisories/GHSA-8j5q-mfj2-5q9q) / CVE-2026-59728 | moderate | >= 1.0.0, < 4.0.19 | 4.0.19 |
| astro | [GHSA-f48w-9m4c-m7f5](https://github.com/advisories/GHSA-f48w-9m4c-m7f5) / CVE-2026-59729 | moderate | < 7.0.6 | 7.0.6 |
| astro | [GHSA-7pw4-f3q4-r2p2](https://github.com/advisories/GHSA-7pw4-f3q4-r2p2) / CVE-2026-59727 | low | >= 3.10.0, < 7.0.4 | 7.0.4 |
| astro | [GHSA-4g3v-8h47-v7g6](https://github.com/advisories/GHSA-4g3v-8h47-v7g6) / CVE-2026-73422 | moderate | >= 2.9.0, <= 7.0.9 | 7.1.0 |
| astro | [GHSA-26w7-cxv4-gfx2](https://github.com/advisories/GHSA-26w7-cxv4-gfx2) | critical | < 7.2.8 | 7.2.8 |
| astro | [GHSA-376h-93r7-7g6f](https://github.com/advisories/GHSA-376h-93r7-7g6f) / CVE-2026-84376 | moderate | <= 7.2.3 | 7.2.4 |
| astro | [GHSA-98hj-9722-w3j8](https://github.com/advisories/GHSA-98hj-9722-w3j8) / CVE-2026-114128 | moderate | < 7.3.2 | 7.3.2 |
| devalue | [GHSA-9rgm-9g3h-6x36](https://github.com/advisories/GHSA-9rgm-9g3h-6x36) / CVE-2026-81176 | moderate | < 5.9.1 | 5.9.2 |
| devalue | [GHSA-j22f-vq7h-c4qm](https://github.com/advisories/GHSA-j22f-vq7h-c4qm) / CVE-2026-92708 | high | >= 5.1.0, <= 5.9.2 | 5.9.3 |
| devalue | [GHSA-hx4r-w6wj-j8fg](https://github.com/advisories/GHSA-hx4r-w6wj-j8fg) | moderate | <= 5.9.2 | 5.9.3 |
| devalue | [GHSA-mcm9-63f2-9j32](https://github.com/advisories/GHSA-mcm9-63f2-9j32) | high | <= 5.9.2 | 5.9.3 |
| devalue | [GHSA-wf3x-273g-mvxv](https://github.com/advisories/GHSA-wf3x-273g-mvxv) | low | >= 1.0.0, <= 5.9.2 | 5.9.3 |
| devalue | [GHSA-x5rw-q4pp-hg5g](https://github.com/advisories/GHSA-x5rw-q4pp-hg5g) | high | >= 5.8.0, <= 5.9.2 | 5.9.3 |
| devalue | [GHSA-4q55-j62x-fr9h](https://github.com/advisories/GHSA-4q55-j62x-fr9h) | moderate | <= 5.9.2 | 5.9.3 |
| devalue | [GHSA-r9w8-h9r3-54w4](https://github.com/advisories/GHSA-r9w8-h9r3-54w4) | high | <= 5.9.2 | 5.9.3 |
| esbuild | [GHSA-g7r4-m6w7-qqqr](https://github.com/advisories/GHSA-g7r4-m6w7-qqqr) | low | >= 0.27.3, < 0.28.1 | 0.28.1 |
| http-cache-semantics | [GHSA-ch52-4w7c-c8xp](https://github.com/advisories/GHSA-ch52-4w7c-c8xp) / CVE-2026-93748 | high | <= 4.2.0 | 未声明 |
| js-yaml | [GHSA-52cp-r559-cp3m](https://github.com/advisories/GHSA-52cp-r559-cp3m) / CVE-2026-59869 | high | >= 3.0.0, < 3.15.0<br>>= 4.0.0, < 4.3.0 | 3.15.0<br>4.3.0 |
| js-yaml | [GHSA-5p4m-2wfm-xmqj](https://github.com/advisories/GHSA-5p4m-2wfm-xmqj) | high | >= 4.0.0, < 4.3.1<br>>= 3.0.0, < 3.15.1 | 4.3.1<br>3.15.1 |
| js-yaml | [GHSA-2883-xcg3-v3hh](https://github.com/advisories/GHSA-2883-xcg3-v3hh) / CVE-2026-84375 | high | >= 4.0.0, < 4.3.2<br>>= 3.0.0, < 3.15.2 | 4.3.2<br>3.15.2 |
| nanoid | [GHSA-28wg-ghj8-5hjv](https://github.com/advisories/GHSA-28wg-ghj8-5hjv) / CVE-2026-67214 | high | < 3.3.16<br>>= 4.0.0, < 5.1.16 | 3.3.16<br>5.1.16 |
| nanoid | [GHSA-2v37-7h3g-55p8](https://github.com/advisories/GHSA-2v37-7h3g-55p8) / CVE-2026-67213 | high | >= 4.0.0, < 5.1.6<br>< 3.3.18 | 5.1.6<br>3.3.18 |
| postcss | [GHSA-fxqj-rqcc-2cmp](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp) / CVE-2026-69153 | moderate | <= 8.5.22 | 8.5.23 |
| postcss | [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849) / CVE-2026-73646 | high | <= 8.5.17 | 8.5.18 |
| sharp | [GHSA-f88m-g3jw-g9cj](https://github.com/advisories/GHSA-f88m-g3jw-g9cj) | high | < 0.35.0 | 0.35.0 |
| sharp | [GHSA-rgj7-g3m4-5g8c](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c) | high | < 0.35.4 | 0.35.4 |
| sharp | [GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w) | high | < 0.35.5 | 0.35.5 |
| smol-toml | [GHSA-7w5x-hrqm-74c2](https://github.com/advisories/GHSA-7w5x-hrqm-74c2) / CVE-2026-85730 | high | <= 1.7.0 | 1.7.1 |
| smol-toml | [GHSA-r4xh-jqrq-34v2](https://github.com/advisories/GHSA-r4xh-jqrq-34v2) | moderate | <= 1.8.0 | 1.9.0 |
| source-map-js | [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) / CVE-2026-93749 | high | >= 1.0.0, < 1.2.2 | 1.2.2 |
| svgo | [GHSA-2p49-hgcm-8545](https://github.com/advisories/GHSA-2p49-hgcm-8545) / CVE-2026-73650 | high | >= 1.0.0, < 2.8.3<br>>= 3.0.0, < 3.3.4<br>>= 4.0.0, < 4.0.2 | 2.8.3<br>3.3.4<br>4.0.2 |
| svgo | [GHSA-w27v-7q3p-w38r](https://github.com/advisories/GHSA-w27v-7q3p-w38r) / CVE-2026-84370 | high | >= 1.0.0, < 2.8.4<br>>= 3.0.0, < 3.3.5<br>>= 4.0.0, < 4.1.0 | 2.8.4<br>3.3.5<br>4.1.0 |
| svgo | [GHSA-4vpr-x523-8j87](https://github.com/advisories/GHSA-4vpr-x523-8j87) / CVE-2026-84369 | moderate | >= 1.0.0, < 2.8.4<br>>= 3.0.0, < 3.3.5<br>>= 4.0.0, < 4.1.0 | 2.8.4<br>3.3.5<br>4.1.0 |
| vite | [GHSA-698v-4r3x-3vcv](https://github.com/advisories/GHSA-698v-4r3x-3vcv) / CVE-2026-112943 | moderate | >= 8.3.0, <= 8.3.2<br>>= 8.2.0, <= 8.2.3<br>>= 8.0.0, <= 8.1.5<br>>= 7.0.0, <= 7.3.6<br><= 6.4.3 | 8.3.3<br>8.2.4<br>8.1.6<br>7.3.7<br>6.4.4 |
| vite | [GHSA-r825-w8mm-5pxw](https://github.com/advisories/GHSA-r825-w8mm-5pxw) / CVE-2026-112944 | moderate | >= 8.3.0, <= 8.3.2<br>>= 8.2.0, <= 8.2.3<br>>= 8.0.0, <= 8.1.5<br>>= 7.0.0, <= 7.3.6<br><= 6.4.3 | 8.3.3<br>8.2.4<br>8.1.6<br>7.3.7<br>6.4.4 |
| vite | [GHSA-587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm) / CVE-2026-112942 | high | >= 8.3.0, <= 8.3.2<br>>= 8.2.0, <= 8.2.3<br>>= 8.0.0, <= 8.1.5<br>>= 7.0.0, <= 7.3.6<br><= 6.4.3 | 8.3.3<br>8.2.4<br>8.1.6<br>7.3.7<br>6.4.4 |
| vite | [GHSA-9jrq-w75r-8gcw](https://github.com/advisories/GHSA-9jrq-w75r-8gcw) / CVE-2026-112945 | low | >= 8.3.0, <= 8.3.2<br>>= 8.2.0, <= 8.2.3<br>>= 8.0.0, <= 8.1.5<br>>= 7.0.0, <= 7.3.6<br><= 6.4.3 | 8.3.3<br>8.2.4<br>8.1.6<br>7.3.7<br>6.4.4 |
| vite | [GHSA-rq7h-c2jc-7f22](https://github.com/advisories/GHSA-rq7h-c2jc-7f22) / CVE-2026-112946 | moderate | >= 8.3.0, <= 8.3.2<br>>= 8.2.0, <= 8.2.3<br>>= 8.0.0, <= 8.1.5<br>>= 7.0.0, <= 7.3.6<br><= 6.4.3 | 8.3.3<br>8.2.4<br>8.1.6<br>7.3.7<br>6.4.4 |
| zod | [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) / CVE-2023-54404 | high | < 4.6.6 | 4.6.6 |

## 迁移与兼容性

- 依据 [Astro 7 官方迁移指南](https://docs.astro.build/en/guides/upgrade-to/v7/) 检查 Vite 8、Rust 编译器、Content Layer、Sätteri Markdown 和 compressHTML。模板无需修改；显式 `compressHTML: true` 保留 Astro 6 的 HTML 空白规则。没有现有 remark/rehype 插件，因此保留默认 Sätteri；没有安装旧处理器。
- 三个 collection 的 ID、loader、draft、sidecar 合并/排序、重复/孤立拒绝及清空最后条目后的缓存测试均通过；页面继续使用同一合并入口。
- Importer 无覆盖发布、双进程竞争、外部 status/tags 修改保留、SHA、dry-run、RECOVERY_REQUIRED、孤立资源测试全部通过，安全代码未修改。
- 完整现有测试 230/230；新增 2 项 RSS XML 注入回归测试通过，总计 232。validate:acm、typecheck、build、diff check 通过；正式数据 1 Problem / 0 sidecar，29 HTML 页面。
- Firefox 158.0.1 实测 29 个页面 DOM 对比，10 条主路由 × 四宽度 × 两主题 × 前后两版本，共 160 次布局测量。所有 title、description、canonical、SEO、heading、链接、table 和 time 一致。所有代码文本、github-dark 主题和前景/背景色一致。
- 可解释差异：Rust CSS scope/hash 与 Vite/Rolldown chunk/hash/minification；Shiki 4 token 切分/少量语法着色；Sätteri 将一篇中文文章中原先错误的右引号改为左引号，源 Markdown 未修改；一处 HTML preview 块间空白。不是内容丢失、路由或数据变化。首页每日一句在同日基线比较。
- 29 个 HTML URL 集合不变；RSS 7 篇文章集合、标题、日期、URL、顺序及 XML 结构不变，无重复；Sitemap 28 条 URL 和 sitemap index、robots 保持不变。
- 总构建产物前后各 45，9 个原路径文件 hash 不变；7 个旧构建资源名由7个新资源名替换，其余 HTML 主要因引用hash/CSS scope/编译格式而变化。public 资源未改。
- 单题图实际 Core 4 nodes / 3 edges，全局图 3 / 2；共用单个 Cytoscape vendor，主题无需重载、平移/缩放/reset、搜索/组合过滤/焦点/详情链接与 no-JS fallback 正常。所有 ACM 页面四宽度无溢出。
- 基线已存在的普通页面 320px 问题未扩大：Firefox clientWidth 308；首页/Blog scrollWidth 331，Tags/Projects/About 320，升级前后相同。此维护任务没有修改全站 UI 来消除旧问题。
- 真实 HTML 四宽度、iframe/独立页面各 67 个公式（5 展示/62 行内），局部滚动有效；320px iframe 270/270，独立 308/308。sandbox=allow-scripts，访问父 DOM 被拒绝。
- 完整导航矩阵曾因跳页取消一个尚未完成的 MathJax 字体请求（NS_BINDING_ABORTED）并产生对应 console 日志。定点等待 MathJax startup + fonts.ready 后复测，console error=0、fetchError=0，字体可用。独立原 HTML 没有 favicon 声明，浏览器自动请求 /favicon.ico 的既有 404 单独保留在原始报告中，未修改 HTML 或伪造成功。

## 资源完整性与 bundle

原始学习文件 SHA-256：`83c3a752e1f4523a7e85f334baae36a67ecb43fc2d4127a8a4278486cbd13357`。
部署及 dist 副本 SHA-256：`e1612a5582953fa8e3ef3755ecb2a6707bc02d3e5a298ce18491289dc4c422ec`，前后不变。

| JS 文件 | bytes | gzip bytes |
|---|---:|---:|
| GlobalProblemGraph.astro_astro_type_script_index_0_lang.CTVmZC1G.js | 5402 | 2397 |
| ProblemGraph.astro_astro_type_script_index_0_lang.BtQLW32U.js | 852 | 643 |
| acm-graph-runtime.CJek6vo_.js | 5403 | 2341 |
| acm-search.BySVyvgi.js | 641 | 373 |
| cytoscape.esm.D--ZPFRV.js | 434575 | 136239 |
| index.astro_astro_type_script_index_0_lang.BXuBmUSW.js | 1712 | 834 |

两种图均通过同一 acm-graph-runtime 动态导入唯一 cytoscape.esm chunk；普通首页/Blog/Platform/Contest 不加载图谱 runtime/vendor。

## Lockfile 与交付边界

Lockfile 条目新增 69、移除 137、实际版本变化 80；正常上游重解析，不是全依赖 latest。旧 esbuild、js-yaml 和 unified Markdown 相关树移除；增加 Rust/Sätteri/Rolldown 正常编译依赖。npm ci 重装通过，无额外直接运行时依赖或布局插件。

原 main 工作区/HEAD 保持原样；聊天历史不读取、不改、不暂存。正式 metadata、HTML、文章、Header、Importer 安全代码及 Graph 语义不改。测试报告、构建快照与浏览器记录保存在工作区外临时目录，未加入 Git。Vercel 没有本地部署配置文件；Dashboard 的 Node 版本本轮无法读取，也没有改动。部署前须单独核对实际 Node 满足新最低要求。

最终仍保留版本政策门禁与既有320px布局事实，不能将零 npm 告警解释为已获得上线批准。等待审查，不提交、不 push、不部署。
